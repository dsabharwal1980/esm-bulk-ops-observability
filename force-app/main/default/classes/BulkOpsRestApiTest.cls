@IsTest
private class BulkOpsRestApiTest {
    class OkEngine implements BulkPriceEngine {
        public BulkPriceEngineResult apply(Id quoteId, List<Id> lineItemIds, List<Map<String, Object>> adjustments) {
            List<QuoteLineItem> ls = [SELECT Id, vlocity_cmt__RecurringCharge__c FROM QuoteLineItem WHERE Id IN :lineItemIds];
            for (QuoteLineItem l : ls) if (l.vlocity_cmt__RecurringCharge__c == 5) return new BulkPriceEngineResult(false, 500, 'Invalid result object null');
            for (QuoteLineItem l : ls) l.vlocity_cmt__RecurringCharge__c = l.vlocity_cmt__RecurringCharge__c - 1;
            update ls;
            return new BulkPriceEngineResult(true, 200, 'OK');
        }
    }
    @TestSetup
    static void setup() {
        Account a = new Account(Name = 'Rest Acct'); insert a;
        Product2 p = new Product2(Name = 'Rest Product', IsActive = true); insert p;
        PricebookEntry pbe = new PricebookEntry(Pricebook2Id = Test.getStandardPricebookId(), Product2Id = p.Id, UnitPrice = 10, IsActive = true); insert pbe;
        Opportunity o = new Opportunity(Name = 'Rest Opp', AccountId = a.Id, StageName = 'Prospecting', CloseDate = Date.today().addDays(5), Pricebook2Id = Test.getStandardPricebookId()); insert o;
        Quote q = new Quote(Name = 'Rest Quote', OpportunityId = o.Id, Pricebook2Id = Test.getStandardPricebookId()); insert q;
        insert new List<QuoteLineItem>{
            new QuoteLineItem(QuoteId = q.Id, PricebookEntryId = pbe.Id, Product2Id = p.Id, Quantity = 1, UnitPrice = 10, vlocity_cmt__RecurringCharge__c = 10, vlocity_cmt__LineNumber__c = '0001'),
            new QuoteLineItem(QuoteId = q.Id, PricebookEntryId = pbe.Id, Product2Id = p.Id, Quantity = 1, UnitPrice = 10, vlocity_cmt__RecurringCharge__c = 5, vlocity_cmt__LineNumber__c = '0002')
        };
    }
    static Map<String, Object> call(String method, String uri, String body) {
        RestRequest req = new RestRequest();
        req.requestURI = '/services/apexrest' + uri;
        req.httpMethod = method;
        if (uri.contains('?')) { req.requestURI = '/services/apexrest' + uri.substringBefore('?'); req.addParameter('status', uri.substringAfter('status=')); }
        if (body != null) req.requestBody = Blob.valueOf(body);
        RestContext.request = req;
        RestContext.response = new RestResponse();
        if (method == 'GET') BulkOpsRestApi.doGet(); else BulkOpsRestApi.doPost();
        Map<String, Object> out = new Map<String, Object>{ 'status' => RestContext.response.statusCode };
        Object parsed = JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        out.put('body', parsed);
        return out;
    }
    @IsTest
    static void endToEnd() {
        BulkPriceAdjustmentService.engineOverride = new OkEngine();
        Quote q = [SELECT Id FROM Quote WHERE Name = 'Rest Quote'];
        List<String> lineIds = new List<String>();
        for (QuoteLineItem l : [SELECT Id FROM QuoteLineItem WHERE QuoteId = :q.Id]) lineIds.add(l.Id);
        System.assertEquals(200, call('GET', '/bulkops/quotes', null).get('status'));
        System.assertEquals(200, call('GET', '/bulkops/quote/' + q.Id, null).get('status'));
        String spec = '{"chargeType":"Monthly","adjustments":[{"method":"Percent","direction":"Discount","value":5}]}';
        Map<String, Object> started = call('POST', '/bulkops/start', '{"quoteId":"' + q.Id + '","lineItemIds":' + JSON.serialize(lineIds) + ',"spec":' + spec + ',"injectDemoFailures":false}');
        System.assertEquals(200, started.get('status'), started);
        Id opId = (Id) String.valueOf(((Map<String, Object>) started.get('body')).get('operationId'));
        System.assertEquals(200, call('POST', '/bulkops/pause', '{"operationId":"' + opId + '"}').get('status'));
        System.assertEquals(200, call('POST', '/bulkops/resume', '{"operationId":"' + opId + '"}').get('status'));
        BulkOpLockGuard.bypass = true;
        BulkPriceAdjustmentJob.runSync(opId);
        BulkOpLockGuard.bypass = false;
        System.assertEquals(200, call('GET', '/bulkops/operation/' + opId, null).get('status'));
        System.assertEquals(200, call('GET', '/bulkops/operations?status=All', null).get('status'));
        List<String> failed = new List<String>();
        for (Bulk_Operation_Item__c it : [SELECT Id FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :opId AND Status__c = 'Failed']) failed.add(it.Id);
        Map<String, Object> retry = call('POST', '/bulkops/retry', '{"operationId":"' + opId + '","itemIds":' + JSON.serialize(failed) + ',"spec":' + spec + '}');
        System.assertEquals(200, retry.get('status'), retry);
        Id childId = (Id) String.valueOf(((Map<String, Object>) retry.get('body')).get('operationId'));
        System.assertEquals(200, call('POST', '/bulkops/cancel', '{"operationId":"' + childId + '"}').get('status'));
        System.assertEquals(400, call('POST', '/bulkops/forceRelease', '{"operationId":"' + childId + '"}').get('status'));
        System.assertEquals(404, call('GET', '/bulkops/nothing', null).get('status'));
        System.assertEquals(404, call('POST', '/bulkops/nothing', '{}').get('status'));
        System.assertEquals(400, call('GET', '/bulkops/quote/bad', null).get('status'));
    }
}
