/**
 * Batch Apex runner for a Bulk Price Adjustment. Each execute() handles one chunk of lines (scope = Lines Per Job Execution):
 * one pricing-engine call for the whole chunk, falling back to per-line calls when the chunk fails so every line still gets
 * its own outcome. Batch Apex has no chaining-depth limit and scales to very large volumes.
 */
public without sharing class BulkPriceAdjustmentBatch implements Database.Batchable<SObject>, Database.Stateful {
    private final Id opId;
    public BulkPriceAdjustmentBatch(Id opId) { this.opId = opId; }

    public Database.QueryLocator start(Database.BatchableContext bc) {
        return Database.getQueryLocator([SELECT Id FROM Bulk_Operation_Item__c WHERE Bulk_Operation__c = :opId AND Status__c = 'Pending' ORDER BY Sequence__c]);
    }
    public void execute(Database.BatchableContext bc, List<Bulk_Operation_Item__c> scope) {
        BulkPriceAdjustmentJob.processChunk(opId, new Map<Id, Bulk_Operation_Item__c>(scope).keySet());
    }
    public void finish(Database.BatchableContext bc) {
        BulkPriceAdjustmentJob.afterRun(opId, true);
    }
}
