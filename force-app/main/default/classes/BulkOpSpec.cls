/** Adjustment request as captured from the Bulk Adjust Price wizard. */
public with sharing class BulkOpSpec {
    public String chargeType = 'Monthly';          // Monthly | OneTime
    public String selectionMode = 'Standard';      // Standard | Advanced
    public Boolean includeChildItems = false;
    public List<Adjustment> adjustments = new List<Adjustment>();

    public class Adjustment {
        public String method = 'Percent';          // Percent | Absolute
        public String direction = 'Discount';      // Discount | Upcharge
        public Decimal value = 0;
    }

    public static BulkOpSpec parse(String json) {
        BulkOpSpec s = (BulkOpSpec) System.JSON.deserialize(json, BulkOpSpec.class);
        if (s.adjustments == null) s.adjustments = new List<Adjustment>();
        if (s.includeChildItems == null) s.includeChildItems = false;
        return s;
    }

    /** Copy of this spec with the adjustments replaced by a per-line override (JSON list of adjustments); same charge type. */
    public BulkOpSpec withOverride(String adjustmentsJson) {
        if (String.isBlank(adjustmentsJson)) return this;
        BulkOpSpec c = parse(System.JSON.serialize(this));
        c.adjustments = (List<Adjustment>) System.JSON.deserialize(adjustmentsJson, List<Adjustment>.class);
        return c;
    }

    public String chargeField() {
        return chargeType == 'OneTime' ? 'vlocity_cmt__OneTimeCharge__c' : 'vlocity_cmt__RecurringCharge__c';
    }
    public String chargeLabel() { return chargeType == 'OneTime' ? 'one-time' : 'monthly'; }

    public List<Map<String, Object>> toEngine() {
        List<Map<String, Object>> out = new List<Map<String, Object>>();
        for (Adjustment a : adjustments) {
            Decimal v = a.value == null ? 0 : a.value;
            out.add(new Map<String, Object>{
                'field' => chargeField(),
                'detailType' => 'ADJUSTMENT',
                'adjustmentType' => 'Adjustment',
                'adjustmentValue' => a.direction == 'Upcharge' ? v : -v,
                'adjustmentMethod' => a.method == 'Absolute' ? 'Absolute' : 'Percent'
            });
        }
        return out;
    }

    /** Predicted price after adjustments (used for validation and the retry preview). */
    public Decimal predict(Decimal price) {
        Decimal p = price == null ? 0 : price;
        for (Adjustment a : adjustments) {
            Decimal v = a.value == null ? 0 : a.value;
            Decimal signed = a.direction == 'Upcharge' ? v : -v;
            p = a.method == 'Absolute' ? p + signed : p * (1 + signed / 100);
        }
        return p.setScale(2);
    }

    public Boolean isNetZero() {
        for (Adjustment a : adjustments) if (a.value != null && a.value != 0) return false;
        return true;
    }

    public String summary() {
        List<String> parts = new List<String>();
        for (Adjustment a : adjustments) {
            String sign = a.direction == 'Upcharge' ? '+' : '-';
            parts.add(a.method == 'Absolute' ? sign + '€' + String.valueOf(a.value) : sign + String.valueOf(a.value) + '%');
        }
        return (chargeType == 'OneTime' ? 'One Time' : 'Monthly') + ' · ' + String.join(parts, ', ');
    }
}
