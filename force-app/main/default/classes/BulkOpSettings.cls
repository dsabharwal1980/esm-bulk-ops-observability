/** Tenant-level thresholds for bulk operations (Bulk_Operation_Setting__mdt.Default) with safe fallbacks. */
public with sharing class BulkOpSettings {
    public Integer maxItems = 5000;
    public Integer autoRetryTransient = 1;
    public Integer retentionDays = 90;
    public Integer cpuBudgetMs = 30000;
    public Integer stallMinutes = 5;
    /** lines per queueable execution: small chunks give live progress/ETA and fast pause/cancel (native ESM uses 3) */
    public Integer itemsPerExecution = 3;
    /** Baseline seconds per line used for the initial ETA before real timings exist (measured ~2.7s/line in this org). */
    public Decimal baselineSecondsPerItem = 3;

    private static BulkOpSettings cached;
    public static BulkOpSettings get() {
        if (cached != null) return cached;
        BulkOpSettings s = new BulkOpSettings();
        Bulk_Operation_Setting__mdt m = Bulk_Operation_Setting__mdt.getInstance('Default');
        if (m != null) {
            if (m.Max_Items__c != null) s.maxItems = m.Max_Items__c.intValue();
            if (m.Auto_Retry_Transient__c != null) s.autoRetryTransient = m.Auto_Retry_Transient__c.intValue();
            if (m.Retention_Days__c != null) s.retentionDays = m.Retention_Days__c.intValue();
            if (m.Cpu_Budget_Ms__c != null) s.cpuBudgetMs = m.Cpu_Budget_Ms__c.intValue();
            if (m.Stall_Minutes__c != null) s.stallMinutes = m.Stall_Minutes__c.intValue();
            if (m.Items_Per_Execution__c != null && m.Items_Per_Execution__c > 0) s.itemsPerExecution = m.Items_Per_Execution__c.intValue();
        }
        cached = s;
        return s;
    }
}
