/**
 * Processing logic for a Bulk Price Adjustment chunk (called by BulkPriceAdjustmentBatch).
 * - Per-line pre-validation: missing line, not applicable (no targeted charge), negative price, demo injection.
 * - One engine call for all applicable lines of the chunk; verifies every line changed.
 * - If the chunk call fails, rolls back and retries those lines one by one (own savepoint each) to attribute failures.
 * - Updates counts / throughput / ETA and publishes progress after every chunk; honours Pause/Cancel under a row lock.
 */
public without sharing class BulkPriceAdjustmentJob {

    public static void processChunk(Id opId, Set<Id> itemIds) {
        BulkOpSettings s = BulkOpSettings.get();
        Bulk_Operation__c op = BulkPriceAdjustmentService.loadOp(opId);
        if (op.Status__c == 'Queued') {
            Bulk_Operation__c f = BulkPriceAdjustmentService.lockOp(opId);
            if (f.Status__c == 'Queued') {
                Bulk_Operation__c u = new Bulk_Operation__c(Id = opId, Status__c = 'Running', Started_At__c = System.now(), Lifecycle_Log__c = f.Lifecycle_Log__c);
                BulkOpLog.append(u, 'Started', 'System', 'Batch processing · up to ' + s.itemsPerExecution + ' lines per pricing call, per-line fallback on failure');
                update u;
            }
            op = BulkPriceAdjustmentService.loadOp(opId);
        }
        if (op.Status__c != 'Running') return; // paused / cancelling / finished: leave lines pending

        BulkOpSpec spec = BulkOpSpec.parse(op.Request_Spec__c);
        // row-lock the items: a second job can never process the same line twice
        List<Bulk_Operation_Item__c> items = [
            SELECT Id, Quote_Line_Item_Id__c, Line_Number__c, Sequence__c, Retry_Count__c, Before_Value__c, Status__c, Adjustment_Override__c
            FROM Bulk_Operation_Item__c WHERE Id IN :itemIds AND Status__c = 'Pending' FOR UPDATE];
        if (items.isEmpty()) return;
        // process in line order (ORDER BY is not allowed with FOR UPDATE)
        for (Integer i = 1; i < items.size(); i++) {
            Bulk_Operation_Item__c k = items[i]; Integer j = i - 1;
            while (j >= 0 && items[j].Sequence__c > k.Sequence__c) { items[j + 1] = items[j]; j--; }
            items[j + 1] = k;
        }

        Set<Id> lineIds = new Set<Id>();
        for (Bulk_Operation_Item__c it : items) lineIds.add((Id) it.Quote_Line_Item_Id__c);
        String field = spec.chargeField();
        Map<Id, QuoteLineItem> lines = new Map<Id, QuoteLineItem>((List<QuoteLineItem>) Database.query('SELECT Id, ' + field + ' FROM QuoteLineItem WHERE Id IN :lineIds'));

        Long t0 = System.currentTimeMillis();
        Map<Id, BulkOpSpec> specOf = new Map<Id, BulkOpSpec>();          // per-line adjustment (retry edits) or the operation's
        Map<Id, Decimal> retriesBefore = new Map<Id, Decimal>();
        Map<String, List<Bulk_Operation_Item__c>> groups = new Map<String, List<Bulk_Operation_Item__c>>(); // one engine call per distinct adjustment
        Integer toEngineCount = 0;
        for (Bulk_Operation_Item__c item : items) {
            item.Processed_At__c = System.now();
            retriesBefore.put(item.Id, item.Retry_Count__c);
            BulkOpSpec is = spec.withOverride(item.Adjustment_Override__c);
            specOf.put(item.Id, is);
            QuoteLineItem l = lines.get((Id) item.Quote_Line_Item_Id__c);
            if (l == null) { fail(item, 'Business Rule', 'This line no longer exists on the quote.', null, t0); continue; }
            Decimal before = (Decimal) l.get(field);
            item.Before_Value__c = before;
            if (before == null || before == 0) { notApplicable(item, is, t0); continue; }
            Decimal predicted = is.predict(before);
            if (predicted < 0) { fail(item, 'Business Rule', 'The adjustment would make the ' + is.chargeLabel() + ' price negative (' + predicted + ').', null, t0); continue; }
            if (op.Inject_Transient_Failures__c == true && op.Parent_Operation__c == null && Math.mod(item.Sequence__c.intValue(), 4) == 2) {
                transientOrFail(op, item, s, 'UNABLE_TO_LOCK_ROW: unable to obtain exclusive access to this record (simulated for demo)', t0); continue;
            }
            String key = String.isBlank(item.Adjustment_Override__c) ? '' : item.Adjustment_Override__c;
            if (!groups.containsKey(key)) groups.put(key, new List<Bulk_Operation_Item__c>());
            groups.get(key).add(item);
            toEngineCount++;
        }

        List<Bulk_Operation_Item__c> lockedItems = new List<Bulk_Operation_Item__c>();
        for (String key : groups.keySet()) {
            List<Bulk_Operation_Item__c> toEngine = groups.get(key);
            BulkOpSpec gs = specOf.get(toEngine[0].Id);
            List<Id> ids = new List<Id>();
            for (Bulk_Operation_Item__c it : toEngine) ids.add((Id) it.Quote_Line_Item_Id__c);
            List<Bulk_Operation_Item__c> fallback = new List<Bulk_Operation_Item__c>();
            Savepoint sp = Database.setSavepoint();
            BulkPriceEngineResult r = callEngine(op.Quote__c, ids, gs);
            if (r.success) {
                Map<Id, QuoteLineItem> after = new Map<Id, QuoteLineItem>((List<QuoteLineItem>) Database.query('SELECT Id, ' + field + ' FROM QuoteLineItem WHERE Id IN :ids'));
                Long per = (System.currentTimeMillis() - t0) / toEngine.size();
                for (Bulk_Operation_Item__c it : toEngine) {
                    Decimal a = (Decimal) after.get((Id) it.Quote_Line_Item_Id__c).get(field);
                    if (a == it.Before_Value__c && !gs.isNetZero()) { fallback.add(it); continue; }
                    succeed(it, a, per);
                }
            } else {
                Database.rollback(sp);
                fallback.addAll(toEngine);
                if (toEngine.size() > 1) BulkOpLog.append(op, 'Chunk retried line by line', 'System', toEngine.size() + ' line(s) · ' + String.valueOf(r.message).left(120));
            }
            for (Bulk_Operation_Item__c it : fallback) if (processSingle(op, gs, it, s)) lockedItems.add(it);
        }

        // every line of this chunk (2+ lines) was blocked by a record lock held by another process: the quote itself is locked,
        // so pause instead of failing lines. A single locked line is a line-level lock and keeps the normal transient handling.
        Boolean autoPause = lockedItems.size() >= 2 && lockedItems.size() == toEngineCount;
        if (autoPause) {
            for (Bulk_Operation_Item__c it : lockedItems) {
                it.Status__c = 'Pending'; it.Error_Category__c = null; it.Error_Message__c = null;
                it.Retry_Count__c = retriesBefore.get(it.Id); it.After_Value__c = null;
            }
        }
        update items;
        saveProgress(opId, op);
        if (autoPause) pauseForLock(opId, lockedItems.size());
    }

    /** Puts a running operation into Paused because the quote/lines are locked by another process; the user resumes it. */
    static void pauseForLock(Id opId, Integer n) {
        Bulk_Operation__c f = BulkPriceAdjustmentService.lockOp(opId);
        if (f.Status__c != 'Running') return;
        String why = 'Paused automatically: the quote is locked by another process (' + n + ' line(s) could not be updated). '
            + 'Nothing was changed on those lines. Resume once the other process has finished.';
        Bulk_Operation__c u = new Bulk_Operation__c(Id = opId, Status__c = 'Paused', Last_Error__c = why, Lifecycle_Log__c = f.Lifecycle_Log__c);
        BulkOpLog.append(u, 'Paused automatically', 'System', why);
        update u;
        f.Status__c = 'Paused';
        BulkPriceAdjustmentService.publish(f);
    }

    /** one line, own savepoint: attributes a chunk failure to the exact line(s). Returns true when the line was blocked by a record lock. */
    static Boolean processSingle(Bulk_Operation__c op, BulkOpSpec spec, Bulk_Operation_Item__c item, BulkOpSettings s) {
        Long t0 = System.currentTimeMillis();
        String field = spec.chargeField();
        Savepoint sp = Database.setSavepoint();
        BulkPriceEngineResult r = callEngine(op.Quote__c, new List<Id>{ (Id) item.Quote_Line_Item_Id__c }, spec);
        if (r.success) {
            Decimal a = (Decimal) Database.query('SELECT ' + field + ' FROM QuoteLineItem WHERE Id = \'' + String.escapeSingleQuotes(item.Quote_Line_Item_Id__c) + '\'')[0].get(field);
            if (a == item.Before_Value__c && !spec.isNetZero()) {
                Database.rollback(sp);
                fail(item, 'Engine Error', 'The pricing engine reported success but the price did not change.', 'before=' + item.Before_Value__c + ' after=' + a, t0); return false;
            }
            succeed(item, a, System.currentTimeMillis() - t0);
            return false;
        }
        Database.rollback(sp);
        String tech = '[statusCode ' + r.statusCode + '] ' + r.message;
        if (r.message != null && (r.message.contains('UNABLE_TO_LOCK_ROW') || r.message.contains('Record Currently Unavailable'))) { transientOrFail(op, item, s, tech, t0); return true; }
        fail(item, 'Engine Error', 'The pricing engine could not apply the adjustment to this line. See technical details.', tech, t0);
        return false;
    }

    static BulkPriceEngineResult callEngine(Id quoteId, List<Id> lineIds, BulkOpSpec spec) {
        try { return BulkPriceAdjustmentService.engine().apply(quoteId, lineIds, spec.toEngine()); }
        catch (Exception e) { return new BulkPriceEngineResult(false, 500, e.getTypeName() + ': ' + e.getMessage()); }
    }

    /** counts, throughput, ETA; never overwrites a Pause/Cancel issued meanwhile */
    static void saveProgress(Id opId, Bulk_Operation__c op) {
        Bulk_Operation__c fresh = BulkPriceAdjustmentService.lockOp(opId);
        Bulk_Operation__c u = new Bulk_Operation__c(Id = opId, Total_Items__c = 0);
        u.Lifecycle_Log__c = mergeLog(op.Lifecycle_Log__c, fresh.Lifecycle_Log__c);
        BulkPriceAdjustmentService.refreshCounts(u);
        Decimal done = u.Succeeded_Items__c + u.Failed_Items__c; // throughput over processed lines only (not-applicable lines cost nothing)
        Decimal pending = u.Total_Items__c - done - u.Not_Processed_Items__c - u.Not_Applicable_Items__c;
        DateTime started = fresh.Started_At__c != null ? fresh.Started_At__c : System.now();
        if (done > 0) {
            Decimal elapsed = (System.now().getTime() - started.getTime()) / 1000.0;
            u.Avg_Seconds_Per_Item__c = (elapsed / done).setScale(2);
            u.Estimated_Completion__c = System.now().addSeconds((Integer) (u.Avg_Seconds_Per_Item__c * pending));
        }
        u.Last_Progress_At__c = System.now();
        update u;
        fresh.Succeeded_Items__c = u.Succeeded_Items__c; fresh.Failed_Items__c = u.Failed_Items__c; fresh.Total_Items__c = u.Total_Items__c;
        BulkPriceAdjustmentService.publish(fresh);
    }

    /**
     * After a batch run: honour Cancel/Pause, give left-over lines (transient errors or chunks lost to a platform limit)
     * bounded extra rounds, otherwise complete the operation and unlock the quote.
     * @return true when another round is needed (caller starts it)
     */
    public static Boolean afterRun(Id opId, Boolean startBatch) {
        Bulk_Operation__c fresh = BulkPriceAdjustmentService.lockOp(opId);
        if (fresh.Status__c == 'Cancelling') { BulkPriceAdjustmentService.finishCancel(BulkPriceAdjustmentService.loadOp(opId), 'System'); return false; }
        if (fresh.Status__c == 'Paused') { update new Bulk_Operation__c(Id = opId, Active_Job_Id__c = null); BulkPriceAdjustmentService.publish(fresh); return false; }
        if (fresh.Status__c != 'Running' && fresh.Status__c != 'Queued') return false;
        BulkOpSettings s = BulkOpSettings.get();
        List<Bulk_Operation_Item__c> left = [SELECT Id, Retry_Count__c FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :opId AND Status__c = 'Pending' FOR UPDATE];
        Boolean again = false;
        for (Bulk_Operation_Item__c it : left) {
            if (it.Retry_Count__c <= s.autoRetryTransient) { it.Retry_Count__c += 1; again = true; }
            else { it.Status__c = 'Failed'; it.Error_Category__c = 'Transient'; it.Error_Message__c = 'Not processed after automatic retries (lock or platform limit). Safe to retry.'; it.Processed_At__c = System.now(); }
        }
        if (!left.isEmpty()) update left;
        if (again) {
            Bulk_Operation__c u = new Bulk_Operation__c(Id = opId, Lifecycle_Log__c = fresh.Lifecycle_Log__c);
            BulkOpLog.append(u, 'Automatic retry round', 'System', left.size() + ' line(s) re-queued');
            update u;
            if (startBatch) BulkPriceAdjustmentService.enqueue(opId);
            return true;
        }
        Bulk_Operation__c op = BulkPriceAdjustmentService.loadOp(opId);
        BulkPriceAdjustmentService.refreshCounts(op);
        op.Active_Job_Id__c = null;
        finish(op);
        return false;
    }

    /** synchronous runner (tests / diagnostics): processes every chunk and retry round in the current transaction */
    @TestVisible
    static void runSync(Id opId) {
        Integer guard = 0;
        do {
            List<Bulk_Operation_Item__c> pending = [SELECT Id FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :opId AND Status__c = 'Pending' ORDER BY Sequence__c];
            Integer size = BulkOpSettings.get().itemsPerExecution;
            for (Integer i = 0; i < pending.size(); i += size) {
                Set<Id> chunk = new Set<Id>();
                for (Integer j = i; j < Math.min(i + size, pending.size()); j++) chunk.add(pending[j].Id);
                processChunk(opId, chunk);
            }
        } while (afterRun(opId, false) && ++guard < 5);
    }

    /** keeps entries appended by users (pause/cancel) while this chunk ran, plus entries added by the job */
    static String mergeLog(String jobLog, String dbLog) {
        List<Object> a = String.isBlank(jobLog) ? new List<Object>() : (List<Object>) JSON.deserializeUntyped(jobLog);
        List<Object> b = String.isBlank(dbLog) ? new List<Object>() : (List<Object>) JSON.deserializeUntyped(dbLog);
        Map<String, Object> byKey = new Map<String, Object>();
        for (Object o : b) byKey.put(JSON.serialize(o), o);
        for (Object o : a) byKey.put(JSON.serialize(o), o);
        List<Map<String, Object>> typed = new List<Map<String, Object>>();
        for (Object o : byKey.values()) typed.add((Map<String, Object>) o);
        for (Integer i = 1; i < typed.size(); i++) {
            Map<String, Object> key = typed[i]; Integer j = i - 1;
            while (j >= 0 && (Long) typed[j].get('ts') > (Long) key.get('ts')) { typed[j + 1] = typed[j]; j--; }
            typed[j + 1] = key;
        }
        while (typed.size() > 300) typed.remove(0);
        return JSON.serialize(typed);
    }

    public static void finish(Bulk_Operation__c op) {
        op.Status__c = op.Failed_Items__c == 0 ? 'Completed' : (op.Succeeded_Items__c == 0 ? 'Failed' : 'Partially Completed');
        op.Completed_At__c = System.now();
        op.Estimated_Completion__c = op.Completed_At__c;
        BulkOpLog.append(op, op.Status__c, 'System', op.Succeeded_Items__c + ' succeeded · ' + op.Failed_Items__c + ' failed' + (op.Not_Applicable_Items__c > 0 ? ' · ' + op.Not_Applicable_Items__c + ' not applicable (skipped)' : '') + '. Quote unlocked.');
        update op;
        BulkPriceAdjustmentService.releaseLock(op);
        BulkPriceAdjustmentService.publish(op);
        BulkPriceAdjustmentService.notify(op);
    }

    static void succeed(Bulk_Operation_Item__c item, Decimal after, Long ms) {
        item.Status__c = 'Succeeded'; item.After_Value__c = after;
        item.Error_Category__c = null; item.Error_Message__c = null; item.Technical_Error__c = null;
        item.Duration_Ms__c = ms;
    }
    static void notApplicable(Bulk_Operation_Item__c item, BulkOpSpec spec, Long t0) {
        item.Status__c = 'Not Applicable'; item.Error_Category__c = null;
        item.Error_Message__c = 'Not applicable: this line has no ' + spec.chargeLabel() + ' charge to adjust.';
        item.Duration_Ms__c = System.currentTimeMillis() - t0;
    }
    static void transientOrFail(Bulk_Operation__c op, Bulk_Operation_Item__c item, BulkOpSettings s, String tech, Long t0) {
        if (item.Retry_Count__c < s.autoRetryTransient) {
            item.Retry_Count__c += 1; item.Status__c = 'Pending'; item.Technical_Error__c = tech;
            item.Duration_Ms__c = System.currentTimeMillis() - t0;
            BulkOpLog.append(op, 'Auto-retry ' + item.Retry_Count__c.intValue() + '/' + s.autoRetryTransient, 'System', 'Line ' + item.Line_Number__c + ' · transient lock error');
            return;
        }
        fail(item, 'Transient', 'The line was locked by another process. Safe to retry.', tech, t0);
    }
    static void fail(Bulk_Operation_Item__c item, String category, String message, String tech, Long t0) {
        item.Status__c = 'Failed'; item.Error_Category__c = category; item.Error_Message__c = message.left(255);
        item.Technical_Error__c = tech; item.After_Value__c = null;
        item.Duration_Ms__c = System.currentTimeMillis() - t0;
    }
}
