trigger BulkOpQuoteLineItemLock on QuoteLineItem (before insert, before update, before delete) {
    // insert: one selective query; update/delete: zero-SOQL fast path via the Quote_Bulk_Locked__c formula
    if (Trigger.isInsert) BulkOpLockGuard.checkLines(Trigger.new, null);
    else if (Trigger.isUpdate) BulkOpLockGuard.checkLines(Trigger.new, Trigger.old);
    else BulkOpLockGuard.checkLines(Trigger.old, Trigger.old);
}
