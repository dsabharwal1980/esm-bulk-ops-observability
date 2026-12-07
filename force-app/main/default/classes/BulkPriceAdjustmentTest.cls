@IsTest
private class BulkPriceAdjustmentTest {

    /** Stand-in for the ESM pricing engine: applies the adjustment, or fails for configured lines. */
    class MockEngine implements BulkPriceEngine {
        Set<Id> engineFail = new Set<Id>();
        Set<Id> lockFail = new Set<Id>();
        public BulkPriceEngineResult apply(Id quoteId, List<Id> lineItemIds, List<Map<String, Object>> adjustments) {
            for (Id i : lineItemIds) {   // a bad line fails the whole chunk call, like the real engine
                if (engineFail.contains(i)) return new BulkPriceEngineResult(false, 500, 'Invalid result object null');
                if (lockFail.contains(i)) return new BulkPriceEngineResult(false, 500, 'UNABLE_TO_LOCK_ROW: unable to obtain exclusive access');
            }
            List<QuoteLineItem> ls = [SELECT Id, vlocity_cmt__RecurringCharge__c FROM QuoteLineItem WHERE Id IN :lineItemIds];
            Decimal v = (Decimal) adjustments[0].get('adjustmentValue');
            for (QuoteLineItem l : ls) l.vlocity_cmt__RecurringCharge__c = (l.vlocity_cmt__RecurringCharge__c * (1 + v / 100)).setScale(2);
            update ls;
            return new BulkPriceEngineResult(true, 200, 'OK');
        }
    }

    @TestSetup
    static void setup() {
        Account a = new Account(Name = 'Bulk Test Acct');
        insert a;
        Product2 p = new Product2(Name = 'Bulk Test Product', IsActive = true);
        insert p;
        PricebookEntry pbe = new PricebookEntry(Pricebook2Id = Test.getStandardPricebookId(), Product2Id = p.Id, UnitPrice = 100, IsActive = true);
        insert pbe;
        Opportunity o = new Opportunity(Name = 'Bulk Test Opp', AccountId = a.Id, StageName = 'Prospecting', CloseDate = Date.today().addDays(30), Pricebook2Id = Test.getStandardPricebookId());
        insert o;
        Quote q = new Quote(Name = 'Bulk Test Quote', OpportunityId = o.Id, Pricebook2Id = Test.getStandardPricebookId());
        insert q;
        List<QuoteLineItem> lines = new List<QuoteLineItem>();
        for (Integer i = 0; i < 5; i++) {
            lines.add(new QuoteLineItem(QuoteId = q.Id, PricebookEntryId = pbe.Id, Product2Id = p.Id, Quantity = 1, UnitPrice = 100,
                vlocity_cmt__RecurringCharge__c = (i == 4 ? 0 : 100), vlocity_cmt__LineNumber__c = '000' + (i + 1)));
        }
        insert lines;
    }

    static Quote quote() { return [SELECT Id FROM Quote WHERE Name = 'Bulk Test Quote']; }
    static List<QuoteLineItem> lines() { return [SELECT Id, vlocity_cmt__RecurringCharge__c FROM QuoteLineItem WHERE QuoteId = :quote().Id ORDER BY vlocity_cmt__LineNumber__c]; }
    static String spec(Decimal pct) {
        return '{"chargeType":"Monthly","selectionMode":"Standard","includeChildItems":false,"adjustments":[{"method":"Percent","direction":"Discount","value":' + pct + '}]}';
    }
    static List<String> ids(List<QuoteLineItem> ls) { List<String> r = new List<String>(); for (QuoteLineItem l : ls) r.add(l.Id); return r; }
    static void runJob(Id opId) {
        BulkOpLockGuard.bypass = true; // the real job runs async (allowed by the lock); simulate that here
        BulkPriceAdjustmentJob.runSync(opId);
        BulkOpLockGuard.bypass = false;
    }

    @IsTest
    static void partialFailureThenRetryFailedOnly() {
        MockEngine m = new MockEngine();
        List<QuoteLineItem> ls = lines();
        m.engineFail.add(ls[1].Id);
        m.lockFail.add(ls[2].Id);
        BulkPriceAdjustmentService.engineOverride = m;

        Id opId = BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(ls), spec(10), false);
        System.assertEquals(opId, [SELECT Active_Bulk_Operation__c FROM Quote WHERE Id = :quote().Id].Active_Bulk_Operation__c, 'quote locked');
        runJob(opId); // first pass: transient line auto-retried once (stays pending)
        runJob(opId); // second pass: transient fails again
        Bulk_Operation__c op = BulkPriceAdjustmentService.loadOp(opId);
        System.assertEquals('Partially Completed', op.Status__c);
        System.assertEquals(2, op.Succeeded_Items__c);
        System.assertEquals(2, op.Failed_Items__c);
        System.assertEquals(1, op.Not_Applicable_Items__c);
        System.assertEquals(null, [SELECT Active_Bulk_Operation__c FROM Quote WHERE Id = :quote().Id].Active_Bulk_Operation__c, 'unlocked');
        Map<String, Bulk_Operation_Item__c> byLine = new Map<String, Bulk_Operation_Item__c>();
        for (Bulk_Operation_Item__c it : [SELECT Quote_Line_Item_Id__c, Status__c, Error_Category__c, Retry_Count__c, After_Value__c FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :opId]) byLine.put(it.Quote_Line_Item_Id__c, it);
        System.assertEquals(90.00, byLine.get(ls[0].Id).After_Value__c);
        System.assertEquals('Engine Error', byLine.get(ls[1].Id).Error_Category__c);
        System.assertEquals('Transient', byLine.get(ls[2].Id).Error_Category__c);
        System.assert(byLine.get(ls[2].Id).Retry_Count__c >= 1, 'transient line was auto-retried');
        System.assertEquals('Not Applicable', byLine.get(ls[4].Id).Status__c);

        Map<String, Object> detail = BulkPriceAdjustmentService.getOperation(opId);
        System.assertEquals(5, ((List<Object>) detail.get('items')).size());

        // retry only the transient + engine failures; line 0 must not be adjusted twice
        m.engineFail.clear(); m.lockFail.clear();
        List<String> retryIds = new List<String>();
        for (Bulk_Operation_Item__c it : [SELECT Id FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :opId AND Error_Category__c IN ('Engine Error', 'Transient')]) retryIds.add(it.Id);
        Id childId = BulkPriceAdjustmentService.retryFailed(opId, retryIds, null);
        runJob(childId);
        Bulk_Operation__c child = BulkPriceAdjustmentService.loadOp(childId);
        System.assertEquals(opId, child.Parent_Operation__c);
        System.assertEquals('Completed', child.Status__c);
        System.assertEquals(2, child.Total_Items__c);
        System.assertEquals(90.00, [SELECT vlocity_cmt__RecurringCharge__c FROM QuoteLineItem WHERE Id = :ls[0].Id].vlocity_cmt__RecurringCharge__c, 'not double-adjusted');
        System.assertEquals('Partially Completed', BulkPriceAdjustmentService.loadOp(opId).Status__c, 'parent log untouched');

        // lines already taken by a retry are reported and can never be retried twice from the parent
        Map<String, Object> afterRetry = BulkPriceAdjustmentService.getOperation(opId);
        System.assertEquals(2, ((Map<String, String>) afterRetry.get('retriedLines')).size());
        Boolean refused = false;
        try { BulkPriceAdjustmentService.retryFailed(opId, retryIds, null); } catch (AuraHandledException e) { refused = true; }
        System.assert(refused, 'second retry of the same lines is refused');

        Map<String, Object> ctx = BulkPriceAdjustmentService.getQuoteContext(quote().Id);
        System.assertEquals(2, ((List<Object>) ctx.get('operations')).size());
        System.assert(((Map<String, Object>) ctx.get('lineStatus')).size() >= 4);
        Map<String, Object> list1 = BulkPriceAdjustmentService.listOperations('All', 50);
        System.assertEquals(2, ((List<Object>) list1.get('operations')).size());
        BulkPriceAdjustmentService.listOperations('Completed', 50);
        BulkPriceAdjustmentService.getRecentQuotes();
    }

    @IsTest
    static void lockBlocksConcurrentEdits() {
        BulkPriceAdjustmentService.engineOverride = new MockEngine();
        List<QuoteLineItem> ls = lines();
        Id opId = BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(ls), spec(5), false);
        QuoteLineItem l = ls[0];
        l.Description = 'edit while locked';
        Database.SaveResult r = Database.update(l, false);
        System.assert(!r.isSuccess(), 'line edit must be blocked');
        System.assert(r.getErrors()[0].getMessage().contains('locked'), r.getErrors()[0].getMessage());
        Database.DeleteResult d = Database.delete(ls[1], false);
        System.assert(!d.isSuccess(), 'line delete must be blocked');
        Database.SaveResult rq = Database.update(new Quote(Id = quote().Id, Name = 'Renamed'), false);
        System.assert(!rq.isSuccess(), 'quote edit must be blocked');
        System.assert(!Database.delete(quote().Id, false).isSuccess(), 'quote delete must be blocked');
        try {
            BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(ls), spec(5), false);
            System.assert(false, 'second run must be rejected');
        } catch (AuraHandledException e) { System.assert(e.getMessage().contains('already running')); }

        BulkPriceAdjustmentService.cancelOperation(opId); // queued -> cancelled immediately
        Bulk_Operation__c op = BulkPriceAdjustmentService.loadOp(opId);
        System.assertEquals('Cancelled', op.Status__c);
        System.assertEquals(4, op.Not_Processed_Items__c);
        System.assertEquals(1, op.Not_Applicable_Items__c, 'zero-charge line marked not applicable at creation');
        System.assert(Database.update(new QuoteLineItem(Id = ls[0].Id, Description = 'after unlock'), false).isSuccess(), 'edit allowed after unlock');
    }

    @IsTest
    static void autoPauseWhenQuoteLockedByAnotherProcess() {
        MockEngine m = new MockEngine();
        List<QuoteLineItem> ls = lines();
        for (Integer i = 0; i < 4; i++) m.lockFail.add(ls[i].Id); // every chargeable line is locked elsewhere
        BulkPriceAdjustmentService.engineOverride = m;
        Id opId = BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(ls), spec(10), false);
        runJob(opId);
        Bulk_Operation__c op = BulkPriceAdjustmentService.loadOp(opId);
        System.assertEquals('Paused', op.Status__c, 'paused instead of failing lines');
        System.assert(op.Last_Error__c.startsWith('Paused automatically'));
        System.assertEquals(0, op.Failed_Items__c);
        System.assertEquals(4, [SELECT COUNT() FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :opId AND Status__c = 'Pending']);
        System.assertEquals(100, [SELECT vlocity_cmt__RecurringCharge__c FROM QuoteLineItem WHERE Id = :ls[0].Id].vlocity_cmt__RecurringCharge__c, 'nothing changed');

        m.lockFail.clear(); // the other process finished
        BulkPriceAdjustmentService.resumeOperation(opId);
        System.assertEquals(null, BulkPriceAdjustmentService.loadOp(opId).Last_Error__c, 'reason cleared on resume');
        runJob(opId);
        op = BulkPriceAdjustmentService.loadOp(opId);
        System.assertEquals('Completed', op.Status__c);
        System.assertEquals(4, op.Succeeded_Items__c);
    }

    @IsTest
    static void retryWithPerLineEditedAdjustment() {
        MockEngine m = new MockEngine();
        List<QuoteLineItem> ls = lines();
        m.engineFail.add(ls[0].Id); m.engineFail.add(ls[1].Id);
        BulkPriceAdjustmentService.engineOverride = m;
        Id opId = BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(ls), spec(10), false);
        runJob(opId);
        Map<Id, Id> itemByLine = new Map<Id, Id>();
        for (Bulk_Operation_Item__c it : [SELECT Id, Quote_Line_Item_Id__c FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :opId AND Status__c = 'Failed']) itemByLine.put((Id) it.Quote_Line_Item_Id__c, it.Id);
        System.assertEquals(2, itemByLine.size());

        m.engineFail.clear();
        String overrides = '{"' + itemByLine.get(ls[0].Id) + '":[{"method":"Percent","direction":"Discount","value":20}]}';
        Id childId = BulkPriceAdjustmentService.retryFailedWithOverrides(opId, new List<String>{ itemByLine.get(ls[0].Id), itemByLine.get(ls[1].Id) }, null, overrides);
        Integer withOverride = 0;
        for (Bulk_Operation_Item__c ci : [SELECT Adjustment_Override__c FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :childId]) if (String.isNotBlank(ci.Adjustment_Override__c)) withOverride++;
        System.assertEquals(1, withOverride);
        System.assert(BulkPriceAdjustmentService.loadOp(childId).Adjustment_Summary__c.contains('1 line(s) edited'));
        runJob(childId);
        System.assertEquals('Completed', BulkPriceAdjustmentService.loadOp(childId).Status__c);
        System.assertEquals(80.00, [SELECT vlocity_cmt__RecurringCharge__c FROM QuoteLineItem WHERE Id = :ls[0].Id].vlocity_cmt__RecurringCharge__c, 'own edited adjustment');
        System.assertEquals(90.00, [SELECT vlocity_cmt__RecurringCharge__c FROM QuoteLineItem WHERE Id = :ls[1].Id].vlocity_cmt__RecurringCharge__c, 'operation adjustment');
    }

    @IsTest
    static void pauseResumeCancelRunning() {
        BulkPriceAdjustmentService.engineOverride = new MockEngine();
        Id opId = BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(lines()), spec(5), true);
        BulkPriceAdjustmentService.pauseOperation(opId);
        runJob(opId); // paused: nothing happens
        System.assertEquals(0, BulkPriceAdjustmentService.loadOp(opId).Succeeded_Items__c);
        BulkPriceAdjustmentService.resumeOperation(opId);
        update new Bulk_Operation__c(Id = opId, Status__c = 'Running');
        BulkPriceAdjustmentService.cancelOperation(opId); // running -> cancelling
        System.assertEquals('Cancelling', BulkPriceAdjustmentService.loadOp(opId).Status__c);
        runJob(opId); // job completes the cancel
        System.assertEquals('Cancelled', BulkPriceAdjustmentService.loadOp(opId).Status__c);
        try { BulkPriceAdjustmentService.pauseOperation(opId); System.assert(false); } catch (AuraHandledException e) {}
        try { BulkPriceAdjustmentService.resumeOperation(opId); System.assert(false); } catch (AuraHandledException e) {}
        try { BulkPriceAdjustmentService.cancelOperation(opId); System.assert(false); } catch (AuraHandledException e) {}
        try { BulkPriceAdjustmentService.forceRelease(opId); System.assert(false); } catch (AuraHandledException e) {}
    }

    @IsTest
    static void demoInjectionAndForceReleaseAndFinalizer() {
        BulkPriceAdjustmentService.engineOverride = new MockEngine();
        Id opId = BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(lines()), spec(5), true);
        runJob(opId); runJob(opId);
        Bulk_Operation__c op = BulkPriceAdjustmentService.loadOp(opId);
        System.assert(op.Failed_Items__c >= 1 && op.Not_Applicable_Items__c == 1, 'injected transient fails, $0 line not applicable');

        Id op2 = BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(lines()), spec(1), false);
        BulkOpJobFinalizer f = new BulkOpJobFinalizer(op2);
        f.currentItemId = [SELECT Id FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :op2 ORDER BY Sequence__c LIMIT 1].Id;
        f.handleFailure('System.LimitException: Apex CPU time limit exceeded');
        System.assertEquals(1, [SELECT COUNT() FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :op2 AND Status__c = 'Failed']);
        BulkPriceAdjustmentService.forceRelease(op2);
        System.assertEquals(null, [SELECT Active_Bulk_Operation__c FROM Quote WHERE Id = :quote().Id].Active_Bulk_Operation__c);

        Id op3 = BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(lines()), spec(1), false);
        new BulkOpJobFinalizer(op3).handleFailure('boom'); // failure outside a line -> stop + unlock
        System.assertEquals('Failed', BulkPriceAdjustmentService.loadOp(op3).Status__c);
    }

    @IsTest
    static void queueableAsyncPathAndValidation() {
        BulkPriceAdjustmentService.engineOverride = new MockEngine();
        Test.startTest();
        Id opId = BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(lines()), spec(10), false);
        Test.stopTest(); // runs the queueable (async context passes the lock)
        System.assertNotEquals('Queued', BulkPriceAdjustmentService.loadOp(opId).Status__c);
        try { BulkPriceAdjustmentService.startAdjustment(quote().Id, new List<String>(), spec(10), false); System.assert(false); } catch (AuraHandledException e) {}
        try { BulkPriceAdjustmentService.startAdjustment(quote().Id, ids(lines()), '{"chargeType":"Monthly","adjustments":[]}', false); System.assert(false); } catch (AuraHandledException e) {}
        try { BulkPriceAdjustmentService.retryFailed(opId, new List<String>(), null); } catch (AuraHandledException e) {}
    }

    @IsTest
    static void specEngineAndRetention() {
        BulkOpSpec s = BulkOpSpec.parse('{"chargeType":"OneTime","includeChildItems":true,"adjustments":[{"method":"Absolute","direction":"Upcharge","value":5},{"method":"Percent","direction":"Discount","value":10}]}');
        System.assertEquals('vlocity_cmt__OneTimeCharge__c', s.chargeField());
        System.assertEquals(94.50, s.predict(100));
        System.assertEquals(2, s.toEngine().size());
        System.assert(s.summary().startsWith('One Time'));
        System.assert(!s.isNetZero());
        System.assertEquals(false, VlocityBulkPriceEngine.interpret(new Map<String, Object>{ 'Failed' => true, 'statusCode' => 500, 'statusMessage' => 'x' }).success);
        System.assertEquals(true, VlocityBulkPriceEngine.interpret(new Map<String, Object>{ 'actions' => new Map<String, Object>() }).success);
        System.assertEquals(false, VlocityBulkPriceEngine.interpret(null).success);
        BulkPriceEngineResult r = new VlocityBulkPriceEngine().apply(quote().Id, new List<Id>{ lines()[0].Id }, s.toEngine()); // real engine path (no config in tests)
        System.assertNotEquals(null, r);
        System.assertEquals(0, BulkOpRetentionJob.purge());
        new BulkOpRetentionJob().execute(null);
        BulkOpLog.append(new Bulk_Operation__c(Lifecycle_Log__c = 'not json'), 'x', 'y', 'z');
    }
}
