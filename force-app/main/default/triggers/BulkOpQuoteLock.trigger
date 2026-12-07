trigger BulkOpQuoteLock on Quote (before update, before delete) {
    if (Trigger.isUpdate) BulkOpLockGuard.checkQuotes(Trigger.new, Trigger.oldMap);
    else BulkOpLockGuard.checkQuotes(Trigger.old, null);
}
