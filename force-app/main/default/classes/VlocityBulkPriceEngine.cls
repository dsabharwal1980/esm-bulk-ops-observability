/**
 * Calls the SAME integration procedure the packaged Bulk Adjust Price uses per chunk
 * (ESM_ExecuteApplyAdjustmentsToLineItems -> B2BCmexAppHandler.applyAdjustmentsToLineItems),
 * for a chunk of lines; the framework falls back to one line per call when a chunk fails.
 */
public with sharing class VlocityBulkPriceEngine implements BulkPriceEngine {
    public static final String PROCEDURE = 'ESM_ExecuteApplyAdjustmentsToLineItems';

    public BulkPriceEngineResult apply(Id quoteId, List<Id> lineItemIds, List<Map<String, Object>> adjustments) {
        List<Object> ids = new List<Object>();
        for (Id i : lineItemIds) ids.add(String.valueOf(i));
        Map<String, Object> input = new Map<String, Object>{
            'itemsToProcessSubsetList' => ids,
            'additionalData' => new Map<String, Object>{
                'appliedAdjustments' => adjustments,
                'cartId' => String.valueOf(quoteId),
                'targetType' => 'Quote'
            }
        };
        try {
            Object res = vlocity_cmt.IntegrationProcedureService.runIntegrationService(PROCEDURE, input, new Map<String, Object>());
            return interpret(res);
        } catch (Exception e) {
            return new BulkPriceEngineResult(false, 500, e.getTypeName() + ': ' + e.getMessage());
        }
    }

    public static BulkPriceEngineResult interpret(Object res) {
        if (res instanceof Map<String, Object>) {
            Map<String, Object> m = (Map<String, Object>) res;
            if (m.get('Failed') == true || m.get('failed') == true) {
                Object code = m.get('statusCode');
                return new BulkPriceEngineResult(false, code == null ? 500 : Integer.valueOf(String.valueOf(code)), String.valueOf(m.get('statusMessage')));
            }
            return new BulkPriceEngineResult(true, 200, 'OK');
        }
        return new BulkPriceEngineResult(res != null, res != null ? 200 : 500, res != null ? 'OK' : 'Empty response from pricing engine');
    }
}
