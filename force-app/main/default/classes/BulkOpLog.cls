/** Lifecycle log stored as a JSON array on the operation (keeps storage to one record per run). */
public with sharing class BulkOpLog {
    public static void append(Bulk_Operation__c op, String event, String actor, String detail) {
        List<Object> entries = new List<Object>();
        if (String.isNotBlank(op.Lifecycle_Log__c)) {
            try { entries = (List<Object>) JSON.deserializeUntyped(op.Lifecycle_Log__c); } catch (Exception e) { entries = new List<Object>(); }
        }
        entries.add(new Map<String, Object>{
            'ts' => System.now().getTime(), 'event' => event, 'actor' => actor, 'detail' => detail
        });
        while (entries.size() > 300) entries.remove(0);
        op.Lifecycle_Log__c = JSON.serialize(entries);
    }
    public static String currentUser() { return UserInfo.getName(); }
}
