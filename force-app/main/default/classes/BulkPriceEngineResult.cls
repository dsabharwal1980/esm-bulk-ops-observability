public with sharing class BulkPriceEngineResult {
    public Boolean success;
    public Integer statusCode;
    public String message;
    public BulkPriceEngineResult(Boolean success, Integer statusCode, String message) {
        this.success = success; this.statusCode = statusCode; this.message = message;
    }
}
