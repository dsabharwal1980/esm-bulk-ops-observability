/** Recovers from uncatchable platform errors: fails only the in-flight line and lets the run continue. */
public without sharing class BulkOpJobFinalizer implements System.Finalizer {
    private final Id opId;
    public Id currentItemId;
    public BulkOpJobFinalizer(Id opId) { this.opId = opId; }

    public void execute(System.FinalizerContext ctx) {
        if (ctx.getResult() == System.ParentJobResult.SUCCESS) return;
        handleFailure(ctx.getException() != null ? ctx.getException().getTypeName() + ': ' + ctx.getException().getMessage() : 'Unknown error');
    }

    public void handleFailure(String error) {
        Bulk_Operation__c op = BulkPriceAdjustmentService.loadOp(opId);
        if (currentItemId != null) {
            update new Bulk_Operation_Item__c(Id = currentItemId, Status__c = 'Failed', Error_Category__c = 'Engine Error',
                Error_Message__c = 'Unexpected platform error while processing this line.', Technical_Error__c = error, Processed_At__c = System.now());
            BulkOpLog.append(op, 'Line failed (platform error)', 'System', error.left(200));
            op.Last_Error__c = error.left(255);
            op.Last_Progress_At__c = System.now();
            update op;
            if (op.Status__c == 'Running') BulkPriceAdjustmentService.enqueue(opId);
            return;
        }
        // error outside a line: stop safely and unlock
        BulkPriceAdjustmentService.markRemaining(opId, 'Not Processed');
        BulkPriceAdjustmentService.refreshCounts(op);
        op.Status__c = op.Succeeded_Items__c > 0 ? 'Partially Completed' : 'Failed';
        op.Completed_At__c = System.now();
        op.Last_Error__c = error.left(255);
        BulkOpLog.append(op, 'Stopped (platform error)', 'System', error.left(200));
        update op;
        BulkPriceAdjustmentService.releaseLock(op);
        BulkPriceAdjustmentService.publish(op);
    }
}
