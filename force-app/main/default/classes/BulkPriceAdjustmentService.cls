/**
 * Bulk Price Adjustment with observability, per-line failure tracking, retry of failed lines only,
 * and a server-side quote lock. Wraps the existing ESM pricing engine (additive, no engine changes).
 */
public with sharing class BulkPriceAdjustmentService {
    public static final Set<String> ACTIVE = new Set<String>{ 'Queued', 'Running', 'Paused', 'Cancelling' };
    public static final Set<String> TERMINAL = new Set<String>{ 'Completed', 'Partially Completed', 'Failed', 'Cancelled' };
    @TestVisible static BulkPriceEngine engineOverride;

    public static BulkPriceEngine engine() { return engineOverride != null ? engineOverride : new VlocityBulkPriceEngine(); }

    // ------------------------------------------------------------------ read APIs
    @AuraEnabled
    public static Map<String, Object> getQuoteContext(Id quoteId) {
        try {
            Quote q = [SELECT Id, Name, QuoteNumber, Status, Account.Name, Active_Bulk_Operation__c,
                              vlocity_cmt__EffectiveOneTimeTotal__c, vlocity_cmt__EffectiveRecurringTotal__c, vlocity_cmt__EffectiveQuoteTotal__c
                       FROM Quote WHERE Id = :quoteId];
            List<QuoteLineItem> lines = [
                SELECT Id, vlocity_cmt__LineNumber__c, Product2.Name, Quantity, vlocity_cmt__Action__c,
                       vlocity_cmt__ServiceAccountId__r.Name, vlocity_cmt__ServiceAccountId__r.ShippingStreet, vlocity_cmt__ServiceAccountId__r.ShippingCity,
                       vlocity_cmt__OneTimeCharge__c, vlocity_cmt__OneTimeTotal__c, vlocity_cmt__RecurringCharge__c, vlocity_cmt__RecurringTotal__c,
                       vlocity_cmt__ParentItemId__c, vlocity_cmt__RootItemId__c, vlocity_cmt__AssetReferenceId__c, Product2Id, vlocity_cmt__AttributeSelectedValues__c,
                       vlocity_cmt__QuoteMemberId__c, vlocity_cmt__QuoteMemberId__r.Name, vlocity_cmt__QuoteMemberId__r.vlocity_cmt__Address1__c, vlocity_cmt__QuoteMemberId__r.vlocity_cmt__City__c
                FROM QuoteLineItem WHERE QuoteId = :quoteId ORDER BY vlocity_cmt__LineNumber__c LIMIT 6000];
            // attribute labels for the Advanced selection grid (codes -> names)
            Set<String> codes = new Set<String>();
            for (QuoteLineItem l : lines) {
                if (String.isBlank(l.vlocity_cmt__AttributeSelectedValues__c)) continue;
                try { codes.addAll(((Map<String, Object>) JSON.deserializeUntyped(l.vlocity_cmt__AttributeSelectedValues__c)).keySet()); } catch (Exception ignore) {}
            }
            Map<String, String> attributeLabels = new Map<String, String>();
            if (!codes.isEmpty()) {
                for (vlocity_cmt__Attribute__c a : [SELECT Name, vlocity_cmt__Code__c FROM vlocity_cmt__Attribute__c WHERE vlocity_cmt__Code__c IN :codes LIMIT 2000]) {
                    attributeLabels.put(a.vlocity_cmt__Code__c, a.Name);
                }
            }
            List<Bulk_Operation__c> ops = [
                SELECT Id, Name, Status__c, Total_Items__c, Succeeded_Items__c, Failed_Items__c, Not_Processed_Items__c, Not_Applicable_Items__c,
                       Adjustment_Summary__c, Parent_Operation__c, Parent_Operation__r.Name, CreatedDate, Completed_At__c, Initiated_By__r.Name
                FROM Bulk_Operation__c WHERE Quote__c = :quoteId ORDER BY CreatedDate DESC LIMIT 20];
            // latest per-line outcome across recent runs
            Map<String, Object> lineStatus = new Map<String, Object>();
            if (!ops.isEmpty()) {
                List<Id> recent = new List<Id>();
                for (Integer i = 0; i < Math.min(ops.size(), 8); i++) recent.add(ops[i].Id);
                for (Bulk_Operation_Item__c it : [
                        SELECT Quote_Line_Item_Id__c, Status__c, Error_Message__c, Error_Category__c, Bulk_Operation__c, Bulk_Operation__r.Name, Bulk_Operation__r.CreatedDate
                        FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c IN :recent
                        ORDER BY Bulk_Operation__r.CreatedDate DESC LIMIT 5000]) {
                    if (lineStatus.containsKey(it.Quote_Line_Item_Id__c)) continue;
                    lineStatus.put(it.Quote_Line_Item_Id__c, new Map<String, Object>{
                        'status' => it.Status__c, 'message' => it.Error_Message__c, 'category' => it.Error_Category__c,
                        'operationId' => it.Bulk_Operation__c, 'operationName' => it.Bulk_Operation__r.Name });
                }
            }
            return new Map<String, Object>{
                'quote' => q, 'lines' => lines, 'operations' => ops, 'lineStatus' => lineStatus, 'attributeLabels' => attributeLabels,
                'activeOperationId' => q.Active_Bulk_Operation__c, 'currentUserId' => UserInfo.getUserId(),
                'maxItems' => BulkOpSettings.get().maxItems
            };
        } catch (Exception e) { throw aura(e); }
    }

    @AuraEnabled
    public static Map<String, Object> getOperation(Id operationId) {
        try {
            Bulk_Operation__c op = loadOp(operationId);
            List<Bulk_Operation_Item__c> items = [
                SELECT Id, Name, Quote_Line_Item_Id__c, Line_Number__c, Product_Name__c, Location__c, Status__c, Error_Category__c,
                       Error_Message__c, Technical_Error__c, Before_Value__c, After_Value__c, Retry_Count__c, Processed_At__c, Duration_Ms__c, Sequence__c, Adjustment_Override__c
                FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :operationId ORDER BY Sequence__c LIMIT 5000];
            List<Bulk_Operation__c> children = [SELECT Id, Name, Status__c FROM Bulk_Operation__c WHERE Parent_Operation__c = :operationId ORDER BY CreatedDate];
            Map<String, String> retried = retriedLines(operationId); // line id -> retry operation that took it
            BulkOpSettings s = BulkOpSettings.get();
            Boolean stalled = ACTIVE.contains(op.Status__c) && op.Status__c != 'Paused'
                && (op.Last_Progress_At__c != null ? op.Last_Progress_At__c : op.CreatedDate) < System.now().addMinutes(-s.stallMinutes);
            // current prices for the retry preview / staleness check
            Set<Id> lineIds = new Set<Id>();
            for (Bulk_Operation_Item__c it : items) if (it.Status__c == 'Failed') lineIds.add((Id) it.Quote_Line_Item_Id__c);
            Map<String, Object> current = new Map<String, Object>();
            if (!lineIds.isEmpty()) {
                for (QuoteLineItem l : [SELECT Id, vlocity_cmt__OneTimeCharge__c, vlocity_cmt__RecurringCharge__c FROM QuoteLineItem WHERE Id IN :lineIds]) {
                    current.put(l.Id, new Map<String, Object>{ 'oneTime' => l.vlocity_cmt__OneTimeCharge__c, 'monthly' => l.vlocity_cmt__RecurringCharge__c });
                }
            }
            return new Map<String, Object>{
                'operation' => op, 'items' => items, 'children' => children, 'stalled' => stalled,
                'log' => String.isBlank(op.Lifecycle_Log__c) ? new List<Object>() : (List<Object>) JSON.deserializeUntyped(op.Lifecycle_Log__c),
                'currentPrices' => current, 'retriedLines' => retried, 'serverNow' => System.now().getTime()
            };
        } catch (Exception e) { throw aura(e); }
    }

    @AuraEnabled
    public static Map<String, Object> listOperations(String statusFilter, Integer limitSize) {
        try {
            Integer lim = limitSize == null ? 200 : Math.min(limitSize, 1000);
            String soql = 'SELECT Id, Name, Operation_Type__c, Status__c, Quote__c, Quote__r.Name, Quote__r.Account.Name, Total_Items__c, Succeeded_Items__c, Failed_Items__c, '
                + 'Not_Processed_Items__c, Not_Applicable_Items__c, Percent_Complete__c, Estimated_Completion__c, Started_At__c, Completed_At__c, Initiated_By__r.Name, Parent_Operation__r.Name, Adjustment_Summary__c, CreatedDate '
                + 'FROM Bulk_Operation__c';
            if (String.isNotBlank(statusFilter) && statusFilter != 'All') soql += ' WHERE Status__c = :statusFilter';
            soql += ' ORDER BY CreatedDate DESC LIMIT :lim';
            List<Bulk_Operation__c> ops = Database.query(soql);
            Map<String, Integer> byStatus = new Map<String, Integer>();
            for (AggregateResult ar : [SELECT Status__c st, COUNT(Id) c FROM Bulk_Operation__c GROUP BY Status__c]) byStatus.put((String) ar.get('st'), (Integer) ar.get('c'));
            Decimal ok = 0, failed = 0;
            for (AggregateResult ar : [SELECT SUM(Succeeded_Items__c) s, SUM(Failed_Items__c) f FROM Bulk_Operation__c WHERE CreatedDate = LAST_N_DAYS:30]) {
                ok = (Decimal) ar.get('s'); failed = (Decimal) ar.get('f');
            }
            List<Map<String, Object>> reasons = new List<Map<String, Object>>();
            for (AggregateResult ar : [SELECT Error_Message__c m, Error_Category__c c, COUNT(Id) n FROM Bulk_Operation_Item__c
                                       WHERE Status__c = 'Failed' AND CreatedDate = LAST_N_DAYS:30 GROUP BY Error_Message__c, Error_Category__c ORDER BY COUNT(Id) DESC LIMIT 6]) {
                reasons.add(new Map<String, Object>{ 'message' => ar.get('m'), 'category' => ar.get('c'), 'count' => ar.get('n') });
            }
            return new Map<String, Object>{ 'operations' => ops, 'byStatus' => byStatus,
                'itemsSucceeded30d' => ok == null ? 0 : ok, 'itemsFailed30d' => failed == null ? 0 : failed, 'topReasons' => reasons };
        } catch (Exception e) { throw aura(e); }
    }

    @AuraEnabled
    public static List<Quote> getRecentQuotes() {
        return [SELECT Id, Name, QuoteNumber, Account.Name, LineItemCount, Active_Bulk_Operation__c, LastModifiedDate
                FROM Quote WHERE RecordType.DeveloperName = 'EnterpriseQuote' AND LineItemCount > 0 ORDER BY LastModifiedDate DESC LIMIT 50];
    }

    // ------------------------------------------------------------------ commands
    @AuraEnabled
    public static Id startAdjustment(Id quoteId, List<String> lineItemIds, String specJson, Boolean injectDemoFailures) {
        try {
            BulkOpSpec spec = BulkOpSpec.parse(specJson);
            if (spec.adjustments.isEmpty()) throw new BulkOpException('Add at least one price adjustment.');
            Set<Id> ids = new Set<Id>();
            for (String s : lineItemIds) ids.add((Id) s);
            if (spec.includeChildItems) {
                // ESM links children to the root by record Id or by the root's Asset Reference Id
                Set<String> rootKeys = new Set<String>(lineItemIds);
                for (QuoteLineItem r : [SELECT Id, vlocity_cmt__AssetReferenceId__c FROM QuoteLineItem WHERE Id IN :ids]) {
                    rootKeys.add(r.Id); if (r.vlocity_cmt__AssetReferenceId__c != null) rootKeys.add(r.vlocity_cmt__AssetReferenceId__c);
                }
                for (QuoteLineItem c : [SELECT Id FROM QuoteLineItem WHERE QuoteId = :quoteId AND vlocity_cmt__RootItemId__c IN :rootKeys]) ids.add(c.Id);
            }
            return createAndStart(quoteId, ids, spec, null, injectDemoFailures == true);
        } catch (Exception e) { throw aura(e); }
    }

    @AuraEnabled
    public static Id retryFailed(Id operationId, List<String> itemIds, String specJsonOverride) {
        return retryFailedWithOverrides(operationId, itemIds, specJsonOverride, null);
    }

    /**
     * Retry selected failed lines as a new child operation.
     * specJsonOverride: edited adjustment for all selected lines (optional).
     * lineOverridesJson: {"<failed item id>": [ {method, direction, value}, ... ]} - per-line edited adjustment (optional, same charge type).
     */
    @AuraEnabled
    public static Id retryFailedWithOverrides(Id operationId, List<String> itemIds, String specJsonOverride, String lineOverridesJson) {
        try {
            Bulk_Operation__c parent = loadOp(operationId);
            if (!TERMINAL.contains(parent.Status__c)) throw new BulkOpException('Retry is available once the operation has finished.');
            Map<String, Object> overridesByItem = String.isBlank(lineOverridesJson) ? new Map<String, Object>() : (Map<String, Object>) JSON.deserializeUntyped(lineOverridesJson);
            Set<Id> lineIds = new Set<Id>();
            Map<Id, String> overrideByLine = new Map<Id, String>();
            for (Bulk_Operation_Item__c it : [SELECT Id, Quote_Line_Item_Id__c FROM Bulk_Operation_Item__c
                                              WHERE Bulk_Operation__c = :operationId AND Id IN :itemIds AND Status__c IN ('Failed', 'Not Processed')]) {
                lineIds.add((Id) it.Quote_Line_Item_Id__c);
                Object o = overridesByItem.get(it.Id);
                if (o == null) o = overridesByItem.get(String.valueOf(it.Id).left(15));
                if (o != null) overrideByLine.put((Id) it.Quote_Line_Item_Id__c, JSON.serialize(o));
            }
            Map<String, String> retried = retriedLines(operationId);
            Set<String> already = new Set<String>();
            for (Id l : new List<Id>(lineIds)) if (retried.containsKey(l)) { already.add(retried.get(l)); lineIds.remove(l); overrideByLine.remove(l); }
            if (lineIds.isEmpty() && !already.isEmpty()) throw new BulkOpException('These lines were already retried in ' + String.join(new List<String>(already), ', ') + '. Retry from that operation instead.');
            if (lineIds.isEmpty()) throw new BulkOpException('Select at least one failed line to retry.');
            BulkOpSpec spec = BulkOpSpec.parse(String.isNotBlank(specJsonOverride) ? specJsonOverride : parent.Request_Spec__c);
            spec.includeChildItems = false; // retry exactly the failed lines
            for (String ov : overrideByLine.values()) spec.withOverride(ov); // validates the JSON before anything is created
            Id childId = createAndStart(parent.Quote__c, lineIds, spec, parent.Id, parent.Inject_Transient_Failures__c);
            if (!overrideByLine.isEmpty()) {
                List<Bulk_Operation_Item__c> upd = new List<Bulk_Operation_Item__c>();
                List<String> notes = new List<String>();
                for (Bulk_Operation_Item__c ci : [SELECT Id, Quote_Line_Item_Id__c, Line_Number__c FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :childId]) {
                    String ov = overrideByLine.get((Id) ci.Quote_Line_Item_Id__c);
                    if (ov == null) continue;
                    upd.add(new Bulk_Operation_Item__c(Id = ci.Id, Adjustment_Override__c = ov));
                    notes.add(ci.Line_Number__c + ' ' + spec.withOverride(ov).summary().substringAfter(' · '));
                }
                update upd;
                Bulk_Operation__c c = [SELECT Id, Adjustment_Summary__c, Lifecycle_Log__c FROM Bulk_Operation__c WHERE Id = :childId];
                c.Adjustment_Summary__c = (c.Adjustment_Summary__c + ' · ' + upd.size() + ' line(s) edited').left(255);
                BulkOpLog.append(c, 'Per-line adjustments', BulkOpLog.currentUser(), String.join(notes, '; ').left(240));
                update c;
            }
            Bulk_Operation__c p = new Bulk_Operation__c(Id = parent.Id, Lifecycle_Log__c = parent.Lifecycle_Log__c);
            BulkOpLog.append(p, 'Retry Failed', BulkOpLog.currentUser(), 'New operation created for ' + lineIds.size() + ' failed line(s)'
                + (String.isNotBlank(specJsonOverride) ? ' with edited adjustment ' + spec.summary() : '')
                + (overrideByLine.isEmpty() ? '' : ' · ' + overrideByLine.size() + ' line(s) with their own edited adjustment'));
            update p;
            return childId;
        } catch (Exception e) { throw aura(e); }
    }

    /** failed lines of an operation that a retry operation has already taken (so they are never retried twice from the parent) */
    public static Map<String, String> retriedLines(Id operationId) {
        Map<String, String> res = new Map<String, String>();
        for (Bulk_Operation_Item__c it : [SELECT Quote_Line_Item_Id__c, Bulk_Operation__r.Name FROM Bulk_Operation_Item__c
                                          WHERE Bulk_Operation__r.Parent_Operation__c = :operationId]) {
            res.put(it.Quote_Line_Item_Id__c, it.Bulk_Operation__r.Name);
        }
        return res;
    }

    @AuraEnabled
    public static void pauseOperation(Id operationId) {
        try {
            Bulk_Operation__c op = lockOp(operationId);
            if (op.Status__c != 'Running' && op.Status__c != 'Queued') throw new BulkOpException('Only a running operation can be paused (current status: ' + op.Status__c + ').');
            Bulk_Operation__c u = new Bulk_Operation__c(Id = op.Id, Status__c = 'Paused', Lifecycle_Log__c = op.Lifecycle_Log__c);
            BulkOpLog.append(u, 'Paused', BulkOpLog.currentUser(), 'The lines in progress finish; no further lines are picked up. The quote stays locked.');
            update u;
            op.Status__c = 'Paused'; publish(op);
        } catch (Exception e) { throw aura(e); }
    }

    /** Fresh copy of the operation with a row lock, so concurrent job / user updates never overwrite each other. */
    public static Bulk_Operation__c lockOp(Id opId) {
        return [SELECT Id, Name, Quote__c, Status__c, Total_Items__c, Succeeded_Items__c, Failed_Items__c, Not_Processed_Items__c, Not_Applicable_Items__c,
                       Lifecycle_Log__c, Started_At__c, Initiated_By__c FROM Bulk_Operation__c WHERE Id = :opId FOR UPDATE];
    }

    @AuraEnabled
    public static void resumeOperation(Id operationId) {
        try {
            Bulk_Operation__c op = lockOp(operationId);
            if (op.Status__c != 'Paused') throw new BulkOpException('Only a paused operation can be resumed (current status: ' + op.Status__c + ').');
            Bulk_Operation__c u = new Bulk_Operation__c(Id = op.Id, Status__c = 'Running', Last_Progress_At__c = System.now(), Last_Error__c = null, Lifecycle_Log__c = op.Lifecycle_Log__c);
            BulkOpLog.append(u, 'Resumed', BulkOpLog.currentUser(), '');
            update u;
            Bulk_Operation__c withJob = [SELECT Active_Job_Id__c FROM Bulk_Operation__c WHERE Id = :op.Id];
            if (!jobActive(withJob.Active_Job_Id__c)) enqueue(op.Id); // a batch still finishing its scopes simply continues
            op.Status__c = 'Running'; publish(op);
        } catch (Exception e) { throw aura(e); }
    }

    @AuraEnabled
    public static void cancelOperation(Id operationId) {
        try {
            Bulk_Operation__c op = lockOp(operationId);
            if (!ACTIVE.contains(op.Status__c)) throw new BulkOpException('This operation has already finished (' + op.Status__c + ').');
            if (op.Status__c == 'Running') {
                Bulk_Operation__c u = new Bulk_Operation__c(Id = op.Id, Status__c = 'Cancelling', Lifecycle_Log__c = op.Lifecycle_Log__c);
                BulkOpLog.append(u, 'Cancel requested', BulkOpLog.currentUser(), 'Stops after the lines in progress. Already adjusted lines are kept (no rollback).');
                update u;
                op.Status__c = 'Cancelling'; publish(op);
            } else {
                op = loadOp(operationId);
                BulkOpLog.append(op, 'Cancel requested', BulkOpLog.currentUser(), '');
                finishCancel(op, BulkOpLog.currentUser());
            }
        } catch (Exception e) { throw aura(e); }
    }

    /** Recovery for a stalled run (no progress within the stall threshold). */
    @AuraEnabled
    public static void forceRelease(Id operationId) {
        try {
            Bulk_Operation__c op = loadOp(operationId);
            if (!ACTIVE.contains(op.Status__c)) throw new BulkOpException('This operation has already finished.');
            markRemaining(op.Id, 'Not Processed');
            refreshCounts(op);
            op.Status__c = op.Succeeded_Items__c > 0 ? 'Partially Completed' : 'Failed';
            op.Completed_At__c = System.now();
            op.Last_Error__c = 'Stopped manually after no progress; remaining lines not processed.';
            BulkOpLog.append(op, 'Lock force-released', BulkOpLog.currentUser(), op.Last_Error__c);
            update op;
            releaseLock(op);
            publish(op);
        } catch (Exception e) { throw aura(e); }
    }

    // ------------------------------------------------------------------ internals
    public static Id createAndStart(Id quoteId, Set<Id> lineIds, BulkOpSpec spec, Id parentId, Boolean inject) {
        BulkOpSettings s = BulkOpSettings.get();
        if (lineIds.isEmpty()) throw new BulkOpException('Select at least one line.');
        if (lineIds.size() > s.maxItems) throw new BulkOpException(lineIds.size() + ' lines exceeds the limit of ' + s.maxItems + ' lines per bulk operation.');
        Quote q = [SELECT Id, Active_Bulk_Operation__c, Active_Bulk_Operation__r.Name FROM Quote WHERE Id = :quoteId FOR UPDATE];
        if (q.Active_Bulk_Operation__c != null) throw new BulkOpException('Bulk operation ' + q.Active_Bulk_Operation__r.Name + ' is already running on this quote.');

        List<QuoteLineItem> lines = [
            SELECT Id, vlocity_cmt__LineNumber__c, Product2.Name, vlocity_cmt__ServiceAccountId__r.Name, vlocity_cmt__ServiceAccountId__r.ShippingStreet,
                   vlocity_cmt__QuoteMemberId__r.Name, vlocity_cmt__QuoteMemberId__r.vlocity_cmt__Address1__c, vlocity_cmt__OneTimeCharge__c, vlocity_cmt__RecurringCharge__c
            FROM QuoteLineItem WHERE Id IN :lineIds AND QuoteId = :quoteId ORDER BY vlocity_cmt__LineNumber__c];
        Bulk_Operation__c op = new Bulk_Operation__c(
            Quote__c = quoteId, Operation_Type__c = 'Bulk Price Adjustment', Status__c = 'Queued', Total_Items__c = lines.size(),
            Succeeded_Items__c = 0, Failed_Items__c = 0, Not_Processed_Items__c = 0, Not_Applicable_Items__c = 0, Request_Spec__c = JSON.serialize(spec),
            Adjustment_Summary__c = spec.summary().left(255), Parent_Operation__c = parentId, Initiated_By__c = UserInfo.getUserId(),
            Correlation_Id__c = UUID.randomUUID().toString(), Inject_Transient_Failures__c = inject == true,
            Estimated_Completion__c = System.now().addSeconds((Integer) (lines.size() * s.baselineSecondsPerItem)),
            Last_Progress_At__c = System.now());
        BulkOpLog.append(op, 'Created (Queued)', BulkOpLog.currentUser(),
            lines.size() + ' line(s) · ' + spec.summary() + (parentId != null ? ' · retry of failed lines' : ''));
        insert op;

        List<Bulk_Operation_Item__c> items = new List<Bulk_Operation_Item__c>();
        Integer seq = 1;
        for (QuoteLineItem l : lines) {
            String loc = l.vlocity_cmt__QuoteMemberId__r != null
                ? l.vlocity_cmt__QuoteMemberId__r.Name + (String.isNotBlank(l.vlocity_cmt__QuoteMemberId__r.vlocity_cmt__Address1__c) ? ' · ' + l.vlocity_cmt__QuoteMemberId__r.vlocity_cmt__Address1__c : '')
                : l.vlocity_cmt__ServiceAccountId__r != null
                ? l.vlocity_cmt__ServiceAccountId__r.Name + (String.isNotBlank(l.vlocity_cmt__ServiceAccountId__r.ShippingStreet) ? ' · ' + l.vlocity_cmt__ServiceAccountId__r.ShippingStreet : '') : null;
            items.add(new Bulk_Operation_Item__c(
                Bulk_Operation__c = op.Id, Quote_Line_Item_Id__c = l.Id, Line_Number__c = l.vlocity_cmt__LineNumber__c,
                Product_Name__c = l.Product2 != null ? l.Product2.Name.left(255) : null, Location__c = loc == null ? null : loc.left(255),
                Status__c = 'Pending', Retry_Count__c = 0, Sequence__c = seq++,
                Before_Value__c = (Decimal) l.get(spec.chargeField())));
        }
        // lines without the targeted charge are known up front: mark them Not Applicable now so progress and ETA
        // are measured over the applicable lines from the very first second
        Integer na = 0;
        for (Bulk_Operation_Item__c it : items) {
            if (it.Before_Value__c == null || it.Before_Value__c == 0) {
                it.Status__c = 'Not Applicable'; it.Processed_At__c = System.now(); na++;
                it.Error_Message__c = 'Not applicable: this line has no ' + spec.chargeLabel() + ' charge to adjust.';
            }
        }
        if (na == items.size()) throw new BulkOpException('None of the selected lines has a ' + spec.chargeLabel() + ' charge to adjust.');
        insert items;
        if (na > 0) {
            op.Not_Applicable_Items__c = na;
            op.Estimated_Completion__c = System.now().addSeconds((Integer) ((items.size() - na) * s.baselineSecondsPerItem));
            BulkOpLog.append(op, 'Applicability checked', 'System', (items.size() - na) + ' line(s) to adjust · ' + na + ' not applicable (no ' + spec.chargeLabel() + ' charge), skipped');
            update op;
        }

        BulkOpLockGuard.bypass = true;
        try { update new Quote(Id = quoteId, Active_Bulk_Operation__c = op.Id); } finally { BulkOpLockGuard.bypass = false; }
        enqueue(op.Id);
        publish(op);
        return op.Id;
    }

    public static void finishCancel(Bulk_Operation__c op, String actor) {
        markRemaining(op.Id, 'Not Processed');
        refreshCounts(op);
        op.Status__c = 'Cancelled';
        op.Completed_At__c = System.now();
        BulkOpLog.append(op, 'Cancelled', actor, (op.Succeeded_Items__c + op.Failed_Items__c) + ' line(s) already processed are kept (not rolled back); '
            + op.Not_Processed_Items__c + ' line(s) not processed.');
        update op;
        releaseLock(op);
        publish(op);
        notify(op);
    }

    public static void markRemaining(Id opId, String status) {
        List<Bulk_Operation_Item__c> rest = [SELECT Id FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :opId AND Status__c = 'Pending'];
        for (Bulk_Operation_Item__c it : rest) it.Status__c = status;
        if (!rest.isEmpty()) update rest;
    }

    public static void refreshCounts(Bulk_Operation__c op) {
        op.Succeeded_Items__c = 0; op.Failed_Items__c = 0; op.Not_Processed_Items__c = 0; op.Not_Applicable_Items__c = 0;
        Integer total = 0;
        for (AggregateResult ar : [SELECT Status__c st, COUNT(Id) c FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :op.Id GROUP BY Status__c]) {
            String st = (String) ar.get('st'); Integer c = (Integer) ar.get('c'); total += c;
            if (st == 'Succeeded') op.Succeeded_Items__c = c;
            else if (st == 'Failed') op.Failed_Items__c = c;
            else if (st == 'Not Processed') op.Not_Processed_Items__c = c;
            else if (st == 'Not Applicable') op.Not_Applicable_Items__c = c;
        }
        op.Total_Items__c = total;
    }

    public static void releaseLock(Bulk_Operation__c op) {
        List<Quote> qs = [SELECT Id FROM Quote WHERE Id = :op.Quote__c AND Active_Bulk_Operation__c = :op.Id];
        if (qs.isEmpty()) return;
        BulkOpLockGuard.bypass = true;
        try { update new Quote(Id = op.Quote__c, Active_Bulk_Operation__c = null); } finally { BulkOpLockGuard.bypass = false; }
    }

    public static void publish(Bulk_Operation__c op) {
        try {
            EventBus.publish(new Bulk_Operation_Event__e(Operation_Id__c = op.Id, Quote_Id__c = op.Quote__c, Status__c = op.Status__c,
                Processed__c = (op.Succeeded_Items__c == null ? 0 : op.Succeeded_Items__c) + (op.Failed_Items__c == null ? 0 : op.Failed_Items__c),
                Total__c = op.Total_Items__c));
        } catch (Exception e) { System.debug(LoggingLevel.WARN, 'Bulk op event publish failed: ' + e.getMessage()); }
    }

    public static void notify(Bulk_Operation__c op) {
        try {
            List<CustomNotificationType> t = [SELECT Id FROM CustomNotificationType WHERE DeveloperName = 'ESM_Quote_Job_Update' LIMIT 1];
            if (t.isEmpty() || op.Initiated_By__c == null) return;
            Messaging.CustomNotification n = new Messaging.CustomNotification();
            n.setNotificationTypeId(t[0].Id);
            n.setTargetId(op.Quote__c);
            n.setTitle('Bulk Price Adjustment ' + op.Name + ': ' + op.Status__c);
            n.setBody(op.Succeeded_Items__c + ' of ' + op.Total_Items__c + ' line(s) adjusted'
                + (op.Not_Applicable_Items__c > 0 ? ', ' + op.Not_Applicable_Items__c + ' not applicable' : '')
                + (op.Failed_Items__c > 0 ? ', ' + op.Failed_Items__c + ' failed. Open the quote to see the reasons and retry the failed lines.' : '.'));
            n.send(new Set<String>{ op.Initiated_By__c });
        } catch (Exception e) { System.debug(LoggingLevel.WARN, 'Notification failed: ' + e.getMessage()); }
    }

    /** starts the Batch Apex runner (no chaining-depth limit); scope = lines per job execution */
    public static void enqueue(Id opId) {
        if (Test.isRunningTest() && (System.isBatch() || System.isQueueable())) return; // chained jobs don't run in tests
        Integer scope = Test.isRunningTest() ? 200 : Math.max(1, Math.min(BulkOpSettings.get().itemsPerExecution, 200)); // tests allow one execute per batch
        Id jobId = Database.executeBatch(new BulkPriceAdjustmentBatch(opId), scope);
        update new Bulk_Operation__c(Id = opId, Active_Job_Id__c = jobId);
    }

    /** true while the operation's batch job is still queued or processing */
    public static Boolean jobActive(String jobId) {
        if (String.isBlank(jobId)) return false;
        List<AsyncApexJob> j = [SELECT Status FROM AsyncApexJob WHERE Id = :jobId];
        return !j.isEmpty() && new Set<String>{ 'Holding', 'Queued', 'Preparing', 'Processing' }.contains(j[0].Status);
    }

    public static Bulk_Operation__c loadOp(Id opId) {
        return [SELECT Id, Name, Quote__c, Quote__r.Name, Operation_Type__c, Status__c, Total_Items__c, Succeeded_Items__c, Failed_Items__c,
                       Not_Processed_Items__c, Not_Applicable_Items__c, Processed_Items__c, Pending_Items__c, Percent_Complete__c, Started_At__c, Completed_At__c,
                       Last_Progress_At__c, Estimated_Completion__c, Avg_Seconds_Per_Item__c, Request_Spec__c, Adjustment_Summary__c, Active_Job_Id__c,
                       Parent_Operation__c, Parent_Operation__r.Name, Initiated_By__c, Initiated_By__r.Name, Correlation_Id__c,
                       Lifecycle_Log__c, Inject_Transient_Failures__c, Last_Error__c, CreatedDate
                FROM Bulk_Operation__c WHERE Id = :opId];
    }

    static AuraHandledException aura(Exception e) {
        String msg = e instanceof BulkOpException ? e.getMessage() : e.getTypeName() + ': ' + e.getMessage();
        AuraHandledException a = new AuraHandledException(msg);
        a.setMessage(msg);
        return a;
    }

    public class BulkOpException extends Exception {}
}
