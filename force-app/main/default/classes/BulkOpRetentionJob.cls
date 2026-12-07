/** Purges finished bulk operations older than the retention window (default 90 days). Schedule daily. */
public without sharing class BulkOpRetentionJob implements Schedulable {
    public void execute(SchedulableContext ctx) { purge(); }
    public static Integer purge() {
        DateTime cutoff = System.now().addDays(-BulkOpSettings.get().retentionDays);
        List<Bulk_Operation__c> old = [SELECT Id FROM Bulk_Operation__c WHERE CreatedDate < :cutoff
                                       AND Status__c IN ('Completed', 'Partially Completed', 'Failed', 'Cancelled') LIMIT 5000];
        delete old;
        return old.size();
    }
}
