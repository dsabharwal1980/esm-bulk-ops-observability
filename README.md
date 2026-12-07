# ESM Bulk Ops Observability & Lifecycle Framework

Working implementation of the ESM Bulk Ops Observability & Lifecycle Framework, with **Bulk Price Adjustment** as the first enrolled use case. It replaces the native client-side spinner with tracked, recoverable bulk operations:

* live progress over the lines the adjustment applies to, with an estimated completion time from the start;
* a per-line outcome and reason, with the before and after price and a root/child roll-up;
* **Retry failed** for the failed lines only, with an optional edited adjustment for all lines or per line; lines left out can be retried later;
* **Cancel** with a confirmation (committed lines are kept and nothing is rolled back); there is no pause, so a quote is never left half-adjusted;
* a **server-side quote lock** for every user and API while a run is active;
* a lifecycle timeline, CSV failure export, notifications, and a Bulk Operations dashboard you can open from the quote;
* the UI in Lightning (LWC) and as a Salesforce Multi-Framework React app (SLDS).

Status: current build as of 7 December 2026, including the changes from the UX review with Anagha Kateel ([docs/UX-REVIEW-CHANGES.md](docs/UX-REVIEW-CHANGES.md)).

## Contents

| Path | What |
|---|---|
| [docs/Bulk_Ops_Observability_Framework.docx](docs/Bulk_Ops_Observability_Framework.docx) / [.pdf](docs/Bulk_Ops_Observability_Framework.pdf) | Solution document: what was built, every screen, supported / not supported, locking, data integrity, volume test, other use cases, roadmap |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | End-to-end user guide with screenshots and links to every screen |
| [docs/UX-REVIEW-CHANGES.md](docs/UX-REVIEW-CHANGES.md) | What changed after the 7-Dec UX review |
| [screens/current/](screens/current) | Current screens: Lightning S01–S17, React X1, X2 and X4 |
| [screens/native/](screens/native) | Today's native Bulk Adjust Price, for comparison |
| [screens/diagrams/](screens/diagrams) | Architecture and volume-test charts |
| [force-app/](force-app) | Salesforce metadata (source format, API 68.0), identical to what is deployed in the org |

## Links to the screens (ESM 264 org)

| Screen | Link |
|---|---|
| Summary workspace | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace |
| Demo quote *Bulkpriceadjument_01* | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace?c__quoteId=0Q0Ws000009lPR4KAM |
| 820-site volume quote | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace?c__quoteId=0Q0Ws00000AmbynKAB |
| Bulk Operations dashboard | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations |
| Dashboard on BOP-00025 (demo quote) | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations?c__quoteId=0Q0Ws000009lPR4KAM&c__operationId=a7tWs0000003ERRIA2 |
| React app (standalone) | https://esm264--c.my.salesforce.app/app/c__bulkOpsReact |
| React app in Lightning | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_React_In_Lightning |

## Lifecycle

`Queued → Running → Completed | Partially Completed | Failed`, or `Running → Cancelling → Cancelled`. **Retry failed** creates a new linked operation and never changes the original.

| Outcome per line | Meaning |
|---|---|
| Succeeded | Adjusted; before and after price recorded |
| Not applicable | The line has no charge of the targeted type (identified when the run is created) |
| Failed – Business Rule / Transient / Engine Error | With reason and technical details; all can be retried |
| Not processed | The run was cancelled before reaching the line |

## Architecture

![Architecture](screens/diagrams/architecture.png)

| Layer | Components |
|---|---|
| Data model | `Bulk_Operation__c` (BOP-#####), `Bulk_Operation_Item__c` (one per line, incl. `Adjustment_Override__c` for per-line retry edits), `Quote.Active_Bulk_Operation__c`, `QuoteLineItem.Quote_Bulk_Locked__c`, `Bulk_Operation_Event__e`, `Bulk_Operation_Setting__mdt` |
| Service | `BulkPriceAdjustmentService` (start, retry, retry with per-line overrides, cancel, stop & unlock, quote context, operations), `BulkOpsRestApi` (`/bulkops/*`) |
| Runner | `BulkPriceAdjustmentBatch` + `BulkPriceAdjustmentJob` (chunked pricing calls, verification of every line, per-line fallback, automatic retry rounds for locked lines) |
| Engine adapter | `BulkPriceEngine` interface; `VlocityBulkPriceEngine` calls the same native adjustment procedure as Bulk Adjust Price |
| Lock | `BulkOpLockGuard` with triggers `BulkOpQuoteLock` and `BulkOpQuoteLineItemLock` |
| UI (Lightning) | `bulkOpsQuoteWorkspace`, `bulkOpsAdjustWizard`, `bulkOpsProgress`, `bulkOpsDashboard`, `bulkOpsReactHost` |
| UI (React) | `uiBundles/bulkOpsReact` (React 19, Vite, SLDS) |
| Ops | `BulkOpRetentionJob` (daily purge, 90 days by default), permission set `Bulk_Operations_Access` |

## Deploying

1. The org needs Communications Cloud / ESM (`vlocity_cmt`) and API version 68.0 (for the UI bundle).
2. Build the React bundle in `force-app/main/default/uiBundles/bulkOpsReact`: install the dependencies, then run `npm run build`.
3. Deploy `force-app` with your usual Salesforce deployment tooling. In production-type orgs, run the tests `BulkPriceAdjustmentTest` and `BulkOpsRestApiTest` (9 test methods; 83–100% coverage on the framework classes).
4. If the daily retention job is already scheduled, pause it before deploying Apex and reschedule it afterwards.
5. Assign the permission set **Bulk Operations Access**.

## Known limitations

These are covered in detail in the solution document, section 6.

* The native Pricing Controls button is not enrolled; that needs a change in the managed package.
* Adjustment Code is not supported, and request payload snapshots are not stored.
* There is no ELF / Splunk telemetry.
* The per-line retry editor is in Lightning and the REST API only, not yet in React.
* On large quotes, the native engine adjusts child lines only for the first ~100 lines of a run. The framework detects this and flags the affected lines.
* Only Bulk Price Adjustment is enrolled; MACD, Submit, Clone and Asset Transfer are the next candidates.
