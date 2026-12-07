/**
 * REST facade over BulkPriceAdjustmentService for non-LWC front ends (Salesforce Multi-Framework / React UI bundle).
 * Same service, same records, same server-side lock as the LWC experience.
 *   GET  /bulkops/quotes                     recent Enterprise Quotes
 *   GET  /bulkops/quote/{quoteId}            quote header, lines, per-line status, operations
 *   GET  /bulkops/operation/{operationId}    progress, ETA, items, lifecycle, current prices
 *   GET  /bulkops/operations?status=All      dashboard
 *   POST /bulkops/start                      {quoteId, lineItemIds[], spec{}, injectDemoFailures}
 *   POST /bulkops/retry                      {operationId, itemIds[], spec{}?, lineOverrides{itemId: [adjustment]}?}
 *   POST /bulkops/pause|resume|cancel|forceRelease   {operationId}
 */
@RestResource(urlMapping='/bulkops/*')
global with sharing class BulkOpsRestApi {

    @HttpGet
    global static void doGet() {
        RestRequest req = RestContext.request;
        List<String> parts = path(req);
        try {
            String r = parts.isEmpty() ? '' : parts[0];
            Object body;
            if (r == 'quotes') body = BulkPriceAdjustmentService.getRecentQuotes();
            else if (r == 'quote' && parts.size() > 1) body = BulkPriceAdjustmentService.getQuoteContext((Id) parts[1]);
            else if (r == 'operation' && parts.size() > 1) body = BulkPriceAdjustmentService.getOperation((Id) parts[1]);
            else if (r == 'operations') body = BulkPriceAdjustmentService.listOperations(req.params.get('status'), 200);
            else { respond(404, new Map<String, Object>{ 'message' => 'Unknown resource' }); return; }
            respond(200, body);
        } catch (Exception e) { respond(400, new Map<String, Object>{ 'message' => e.getMessage() }); }
    }

    @HttpPost
    global static void doPost() {
        RestRequest req = RestContext.request;
        List<String> parts = path(req);
        try {
            Map<String, Object> b = req.requestBody == null || req.requestBody.size() == 0
                ? new Map<String, Object>() : (Map<String, Object>) JSON.deserializeUntyped(req.requestBody.toString());
            String r = parts.isEmpty() ? '' : parts[0];
            Id opId = b.get('operationId') == null ? null : (Id) String.valueOf(b.get('operationId'));
            Object result;
            if (r == 'start') {
                result = new Map<String, Object>{ 'operationId' => BulkPriceAdjustmentService.startAdjustment(
                    (Id) String.valueOf(b.get('quoteId')), strings(b.get('lineItemIds')), JSON.serialize(b.get('spec')), b.get('injectDemoFailures') == true) };
            } else if (r == 'retry') {
                result = new Map<String, Object>{ 'operationId' => BulkPriceAdjustmentService.retryFailedWithOverrides(
                    opId, strings(b.get('itemIds')), b.get('spec') == null ? null : JSON.serialize(b.get('spec')),
                    b.get('lineOverrides') == null ? null : JSON.serialize(b.get('lineOverrides'))) };
            } else if (r == 'pause') { BulkPriceAdjustmentService.pauseOperation(opId); result = ok(); }
            else if (r == 'resume') { BulkPriceAdjustmentService.resumeOperation(opId); result = ok(); }
            else if (r == 'cancel') { BulkPriceAdjustmentService.cancelOperation(opId); result = ok(); }
            else if (r == 'forceRelease') { BulkPriceAdjustmentService.forceRelease(opId); result = ok(); }
            else { respond(404, new Map<String, Object>{ 'message' => 'Unknown action' }); return; }
            respond(200, result);
        } catch (Exception e) { respond(400, new Map<String, Object>{ 'message' => e.getMessage() }); }
    }

    static Map<String, Object> ok() { return new Map<String, Object>{ 'ok' => true }; }

    static List<String> path(RestRequest req) {
        String uri = req.requestURI == null ? '' : req.requestURI;
        Integer i = uri.indexOf('/bulkops');
        String rest = i < 0 ? '' : uri.substring(i + 8);
        List<String> out = new List<String>();
        for (String p : rest.split('/')) if (String.isNotBlank(p)) out.add(p);
        return out;
    }

    static List<String> strings(Object o) {
        List<String> out = new List<String>();
        if (o instanceof List<Object>) for (Object x : (List<Object>) o) out.add(String.valueOf(x));
        return out;
    }

    static void respond(Integer status, Object body) {
        RestResponse res = RestContext.response;
        if (res == null) return;
        res.statusCode = status;
        res.addHeader('Content-Type', 'application/json');
        res.responseBody = Blob.valueOf(JSON.serialize(body));
    }
}
