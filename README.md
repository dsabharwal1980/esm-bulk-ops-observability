# ESM Bulk Ops Observability & Lifecycle Framework

Working implementation of the ESM Bulk Ops Observability & Lifecycle Framework, with **Bulk Price Adjustment** as the first enrolled use case. It replaces the native client-side spinner with tracked, recoverable bulk operations:

* live progress over applicable lines, with an estimated completion time;
* a per-line outcome and reason, with the before and after price;
* **Retry failed** for only the failed lines, with an optional edited adjustment (for all lines or per line);
* Pause / Resume / Cancel with a confirmation (no rollback of committed lines);
* a **server-side quote lock** for every user and API while a run is active, with an automatic pause when another process holds the lock;
* a lifecycle timeline, CSV failure export, notifications and a Bulk Operations dashboard;
* the UI in Lightning (LWC) and as a Salesforce Multi-Framework React app (SLDS).

Status: revision 2, 7 December 2026. It includes the changes from the UX review with Anagha Kateel; see [docs/REVISION-2.md](docs/REVISION-2.md).

## Contents

| Path | What |
|---|---|
| [docs/Bulk_Ops_Observability_Framework.docx](docs/Bulk_Ops_Observability_Framework.docx) / [.pdf](docs/Bulk_Ops_Observability_Framework.pdf) | Solution document: what was built, every screen, supported / not supported, locking, data integrity, volume test, other use cases, roadmap |
| [docs/USER_GUIDE.md](docs/USER_GUIDE.md) | End-to-end user guide with screenshots and links to every screen |
| [docs/REVISION-2.md](docs/REVISION-2.md) | Changes from the 7-Dec UX review |
| [docs/design/bulk-ops-design.html](docs/design/bulk-ops-design.html) | Original design document (HTML) |
| [docs/prototype/App.tsx](docs/prototype/App.tsx) | Original interactive prototype (React) |
| [screens/](screens) | Screenshots: `revision-2/` (R01–R08), `release-1/` (G02–G20), `native/`, `react/`, `diagrams/` |
| [force-app/](force-app) | Salesforce metadata (source format, API 68.0) |

## Links to the screens (ESM 264 org)

| Screen | Link |
|---|---|
| Summary workspace | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace |
| Demo quote *Bulkpriceadjument_01* | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace?c__quoteId=0Q0Ws000009lPR4KAM |
| 820-site volume quote | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace?c__quoteId=0Q0Ws00000AmbynKAB |
| Bulk Operations dashboard | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations |
| Dashboard on BOP-00019 | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations?c__quoteId=0Q0Ws000009lPR4KAM&c__operationId=a7tWs0000003DyPIAU |
| React app (standalone) | https://esm264--c.my.salesforce.app/app/c__bulkOpsReact |
| React app in Lightning | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_React_In_Lightning |

## Architecture

![Architecture](screens/diagrams/architecture.png)

| Layer | Components |
|---|---|
| Data model | `Bulk_Operation__c` (BOP-#####), `Bulk_Operation_Item__c` (one per line, incl. `Adjustment_Override__c` for per-line retry edits), `Quote.Active_Bulk_Operation__c`, `QuoteLineItem.Quote_Bulk_Locked__c`, `Bulk_Operation_Event__e`, `Bulk_Operation_Setting__mdt` |
| Service | `BulkPriceAdjustmentService` (start, retry, retry with per-line overrides, pause, resume, cancel, stop & unlock, context), `BulkOpsRestApi` (`/bulkops/*`) |
| Runner | `BulkPriceAdjustmentBatch` + `BulkPriceAdjustmentJob` (chunked pricing calls, verification, per-line fallback, automatic retry rounds, automatic pause on quote lock) |
| Engine adapter | `BulkPriceEngine` interface; `VlocityBulkPriceEngine` calls the same native adjustment procedure as Bulk Adjust Price |
| Lock | `BulkOpLockGuard` with triggers `BulkOpQuoteLock` and `BulkOpQuoteLineItemLock` |
| UI (Lightning) | `bulkOpsQuoteWorkspace`, `bulkOpsAdjustWizard`, `bulkOpsProgress`, `bulkOpsDashboard`, `bulkOpsReactHost` |
| UI (React) | `uiBundles/bulkOpsReact` (React 19, Vite, SLDS) |
| Ops | `BulkOpRetentionJob` (daily purge, 90 days by default), permission set `Bulk_Operations_Access` |

## Deploying

1. The org needs Communications Cloud / ESM (`vlocity_cmt`) and API version 68.0 (for the UI bundle).
2. Build the React bundle in `force-app/main/default/uiBundles/bulkOpsReact`: install the dependencies, then run `npm run build`.
3. Deploy `force-app` with your usual Salesforce deployment tooling. In production-type orgs, run the tests `BulkPriceAdjustmentTest` and `BulkOpsRestApiTest` (9 test methods; 83–100 % coverage on the changed classes).
4. If the daily retention job is already scheduled, pause it before deploying Apex and reschedule it afterwards.
5. Assign the permission set **Bulk Operations Access**.

## Known limitations

These are covered in detail in the solution document, section 6:

* The native Pricing Controls button is not enrolled; that needs a change in the managed package.
* Adjustment Code is not supported, and request payload snapshots are not stored.
* There is no ELF / Splunk telemetry.
* On large quotes, the native engine adjusts child lines only for the first ~100 lines of a run. The framework detects this and flags the affected lines.
* Only Bulk Price Adjustment is enrolled; MACD, Submit, Clone and Asset Transfer are the next candidates.
