/** Abstraction over the pricing engine so the framework stays additive and testable. */
public interface BulkPriceEngine {
    /** applies the adjustments to all given lines in one call (chunk) */
    BulkPriceEngineResult apply(Id quoteId, List<Id> lineItemIds, List<Map<String, Object>> adjustments);
}
