/**
 * Server-side quote lock for bulk operations.
 * - Zero polling: the check only runs when a Quote / QuoteLineItem is written.
 * - Update/delete of lines uses the Quote_Bulk_Locked__c formula (no SOQL) as a fast path.
 * - Writes from the bulk job itself (and other async system processing) are allowed.
 */
public without sharing class BulkOpLockGuard {
    /** Set by the bulk service while it sets/clears the lock in the user's transaction. */
    public static Boolean bypass = false;

    public static Boolean isSystemContext() {
        return bypass || System.isQueueable() || System.isFuture() || System.isBatch() || System.isScheduled();
    }

    /**
     * @param targets       records to add errors to (Trigger.new for insert/update, Trigger.old for delete)
     * @param formulaSource records carrying Quote_Bulk_Locked__c (Trigger.old) for the zero-SOQL fast path; null = always check
     */
    public static void checkLines(List<QuoteLineItem> targets, List<QuoteLineItem> formulaSource) {
        if (isSystemContext() || targets == null) return;
        Set<Id> quoteIds = new Set<Id>();
        for (Integer i = 0; i < targets.size(); i++) {
            QuoteLineItem l = targets[i];
            if (l.QuoteId == null) continue;
            if (formulaSource == null || formulaSource[i].Quote_Bulk_Locked__c == true) quoteIds.add(l.QuoteId);
        }
        if (quoteIds.isEmpty()) return;
        Map<Id, Quote> locked = lockedQuotes(quoteIds);
        if (locked.isEmpty()) return;
        for (QuoteLineItem l : targets) {
            Quote q = locked.get(l.QuoteId);
            if (q != null) l.addError(message(q));
        }
    }

    public static void checkQuotes(List<Quote> records, Map<Id, Quote> oldMap) {
        if (isSystemContext() || records == null) return;
        Set<Id> ids = new Set<Id>();
        for (Quote q : records) {
            Quote o = oldMap != null ? oldMap.get(q.Id) : q;
            if (o != null && o.Active_Bulk_Operation__c != null) ids.add(q.Id);
        }
        if (ids.isEmpty()) return;
        Map<Id, Quote> locked = lockedQuotes(ids);
        for (Quote q : records) {
            Quote lq = locked.get(q.Id);
            if (lq != null) q.addError(message(lq));
        }
    }

    public static Map<Id, Quote> lockedQuotes(Set<Id> quoteIds) {
        return new Map<Id, Quote>([
            SELECT Id, Name, Active_Bulk_Operation__c, Active_Bulk_Operation__r.Name,
                   Active_Bulk_Operation__r.Initiated_By__r.Name, Active_Bulk_Operation__r.Processed_Items__c,
                   Active_Bulk_Operation__r.Total_Items__c, Active_Bulk_Operation__r.Estimated_Completion__c,
                   Active_Bulk_Operation__r.Status__c
            FROM Quote WHERE Id IN :quoteIds AND Active_Bulk_Operation__c != null
        ]);
    }

    public static String message(Quote q) {
        Bulk_Operation__c op = q.Active_Bulk_Operation__r;
        String who = op.Initiated_By__r != null ? op.Initiated_By__r.Name : 'another user';
        String eta = op.Estimated_Completion__c != null ? ', estimated completion ' + op.Estimated_Completion__c.format('HH:mm') : '';
        Integer done = op.Processed_Items__c == null ? 0 : op.Processed_Items__c.intValue();
        Integer total = op.Total_Items__c == null ? 0 : op.Total_Items__c.intValue();
        return 'This quote is locked by Bulk Price Adjustment ' + op.Name + ' (' + op.Status__c + ', started by ' + who + ', '
            + done + ' of ' + total + ' lines processed' + eta + '). Changes are blocked for all users until it completes or is cancelled.';
    }
}
