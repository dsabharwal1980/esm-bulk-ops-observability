# Bulk Price Adjustment with Bulk Ops Observability – User Guide

Revision 2 · 7 December 2026 (includes the changes from the UX review with Anagha Kateel).

This guide walks through the complete flow on an Enterprise Quote: selecting lines, designing the adjustment, following progress while the quote is locked, reviewing outcomes, retrying failed lines (including per-line edits), cancelling safely and using the Bulk Operations dashboard.

> Scope: price adjustment only (Percentage or Absolute Amount, Discount or Upcharge, on the monthly recurring or one-time charge). Discounts and promotions are out of scope.

## Where to find the screens

Log in to the ESM 264 org first.

| Screen | Link |
|---|---|
| Summary workspace (pick a quote) | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace |
| Summary workspace – demo quote *Bulkpriceadjument_01* | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace?c__quoteId=0Q0Ws000009lPR4KAM |
| Summary workspace – 820-site volume quote | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace?c__quoteId=0Q0Ws00000AmbynKAB |
| Bulk Operations dashboard | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations |
| Dashboard filtered to the demo quote | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations?c__quoteId=0Q0Ws000009lPR4KAM |
| Dashboard opened on BOP-00019 (partial run + 2 retries) | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations?c__quoteId=0Q0Ws000009lPR4KAM&c__operationId=a7tWs0000003DyPIAU |
| Dashboard opened on BOP-00015 (4,920-line volume run) | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations?c__quoteId=0Q0Ws00000AmbynKAB&c__operationId=a7tWs0000003BGfIAM |
| React app (Multi-Framework, standalone) | https://esm264--c.my.salesforce.app/app/c__bulkOpsReact |
| React app embedded in Lightning | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_React_In_Lightning |
| Bulk Operation records | https://esm264.my.salesforce.com/lightning/o/Bulk_Operation__c/list |
| Framework settings (custom metadata) | https://esm264.my.salesforce.com/lightning/setup/CustomMetadata/home |

---

## 1. Today's native behaviour (for comparison)

Native Pricing Controls → Bulk Adjust Price runs as a hidden job behind a spinner. There is no per-line result, no retry, and the "lock" only exists in the browser tab that started the run.

![Native pricing controls](../screens/native/N2-native-pricing-controls.png)
![Native selection mode](../screens/native/N1-native-selection-mode.png)
![Native spinner](../screens/native/N3-native-spinner.png)

## 2. Open the quote in the summary workspace

Pick an Enterprise Quote. The workspace replicates the quote header, the summary and Pricing Controls.

* **View By** defaults to **Root products (as in summary)**, like the out-of-the-box summary. Choose *All lines incl. child items* to see child lines.
* **Pricing Status** shows the latest outcome of each line (Adjusted, Failed with the reason, Not applicable, Not processed, Adjusting / Paused while a run is active).
* **Child Lines Status** rolls the child lines up onto their root, for example *"4 child lines: 4 not applicable"* or *"5 child lines: 3 adjusted · 2 failed"*.
* **Bulk Operations dashboard** (header button) opens the dashboard filtered to this quote.

![Quote picker](../screens/release-1/G02-quote-picker.png)
![Summary with child roll-up](../screens/revision-2/R02-summary-child-rollup.png)

## 3. Select lines and choose the selection mode

Select one or more root lines; **Apply Bulk Adjust Price** is enabled only when lines are selected.

* **Standard selection** – the selected root products, optionally **adding the adjustment to their child items**.
* **Advanced selection** – choose specific products (root or child) using the attribute grid, quick filters, search and *View selected*.

![Standard selection](../screens/release-1/G04-selection-mode-standard.png)
![Advanced selection](../screens/release-1/G05-advanced-grid.png)
![Advanced – child product](../screens/release-1/G05b-advanced-grid-child-product.png)

## 4. Design the adjustment and check applicability

Choose **One Time** or **Monthly**, **Adjust By** (Percentage or Absolute Amount), **Discount** or **Upcharge** and the value, then **Add**.

The applicability note tells you how many lines carry the targeted charge and will be adjusted, and how many will be skipped as *not applicable*. If nothing applies, **Save** is disabled.

![Adjustment step](../screens/release-1/G06-adjustment-step.png)
![Nothing applicable](../screens/release-1/G18-nothing-applicable-save-disabled.png)

## 5. Follow progress – the quote is locked for everyone

After **Save** a Bulk Operation (BOP-#####) is created and the quote is locked on the server: every user, screen and integration is blocked from changing the quote or its lines until the run finishes, and sees who is running what, the progress and the expected completion.

The progress panel shows:

* **"X of N applicable lines processed · %"** – progress counts only the lines the adjustment applies to. Skipped lines are shown separately (*"27 lines skipped – no monthly charge to adjust (not applicable)"*), so a finished run always shows 100 %.
* succeeded / failed / pending counts, and a **Root lines / Child lines** breakdown;
* **estimated completion** (time of day and time left), started, elapsed and throughput;
* **Pause**, **Resume**, **Cancel**.

You can leave the page; progress continues and a notification arrives when the run finishes.

![Paused run, quote locked](../screens/revision-2/R07-paused-locked.png)
![Running and locked (release 1)](../screens/release-1/G07-running-locked.png)

### Automatic pause when the quote is locked by another process

If every line of a batch is blocked by a record lock held by another process (for example another job on the same quote), the run **pauses itself** instead of failing lines. Nothing is changed on those lines, and the panel shows *"Paused automatically: the quote is locked by another process…"*. Resume once the other process has finished.

## 6. Cancel safely

**Cancel** asks for confirmation and tells you exactly what will happen:

* lines already adjusted **stay changed** (nothing is rolled back);
* pending lines **will not be processed** and are marked *Not processed* – they can be retried later;
* failed lines stay failed and can be retried.

![Cancel confirmation](../screens/revision-2/R08-cancel-confirmation.png)

## 7. Review outcomes

When the run ends the quote unlocks and the status is **Completed**, **Partially Completed** or **Failed**.

* **Failed lines** – each failed line with product, location, category (*Business Rule*, *Transient*, *Engine Error*), the reason, retries and technical details.
* **All lines** – every line with status and before / after price.
* **Lifecycle** – a timeline of every event with date, time, actor and details.
* **Export failures** – CSV failure report.

![Panel after a partial run](../screens/revision-2/R01-workspace-root-rollup.png)
![Failed lines](../screens/release-1/G09-failed-lines.png)
![Business rule failure](../screens/release-1/G14-business-rule-failure.png)
![Lifecycle timeline](../screens/revision-2/R03-lifecycle-timeline.png)

## 8. Retry only the failed lines

**Retry failed (n)** opens the retry dialog. Only failed lines that have not been retried yet are listed; lines that succeeded can never be re-adjusted.

For every line you see the current price, whether it changed since the failure, and the **expected outcome** (*likely to succeed*, *will fail again – price would be …*, *not applicable*). Lines that can succeed are pre-selected.

You can change the adjustment in two ways:

* **Edit adjustment for this retry** – one new adjustment for all selected lines.
* **Edit for this line** – go back to the adjustment of that specific line and change its method, type and value. The resulting price and the prediction update immediately, and the line is tagged *edited*. Lines can mix the operation's adjustment and their own.

Editing is only possible when retrying – never on pause.

The retry runs as a **new operation** linked to the original ("retry of BOP-…"); the original keeps its own history. If you retry only some failed lines, **Retry failed** stays available for the rest; lines already retried show *"Retried in BOP-…"*.

![Retry dialog](../screens/release-1/G10-retry-dialog.png)
![Will fail again](../screens/release-1/G15-retry-will-fail-again.png)
![Per-line edit](../screens/revision-2/R04-retry-per-line-edit.png)
![Per-line retry result](../screens/revision-2/R05-retry-per-line-result.png)

Example from the org: BOP-00019 (−€5 on 8 bundles) failed on 3 lines. BOP-00020 retried the two lock failures unchanged (2/2 succeeded). BOP-00021 retried line 0003 with its own −10 % (the −€5 would have made the price negative): €3.72 → €3.35.

## 9. Bulk Operations dashboard

Open it from the quote header (filtered to that quote, with *Back to quote workspace* and *Show all quotes*) or from the app navigation.

* KPIs: running now, paused, runs that still need a retry decision, line success rate (30 days).
* Every run with quote, status, progress over applicable lines (*"8/8 applicable · 3 failed · 27 n/a"*), completion / ETA and owner; click a run to open its full panel, including retry.
* Top failure reasons (30 days).

![Dashboard from the quote](../screens/revision-2/R06-dashboard-from-quote.png)
![Dashboard (all quotes)](../screens/release-1/G20-dashboard.png)

## 10. React app (Salesforce Multi-Framework)

The same experience in React + SLDS, as its own app and embedded in Lightning. It uses the same data, so a run started in one UI is visible in the other. It is kept separate from the Coworker and ESM Agentic Workspace apps.

![React quote picker](../screens/react/X1-react-quote-picker.png)
![React workspace](../screens/react/X2-react-workspace.png)
![React advanced selection](../screens/react/X3-react-advanced-selection.png)
![React running, locked](../screens/react/X4-react-running-locked.png)
![React in Lightning](../screens/react/X5-react-in-lightning.png)

Revision 2 in React: progress over applicable lines, root/child breakdown, cancel confirmation, automatic-pause banner and retry of remaining lines. The per-line retry editor is currently in Lightning (and the REST API) only.

## Line outcomes at a glance

| Outcome | Meaning | What to do |
|---|---|---|
| Succeeded | Adjusted; before / after price recorded | – |
| Not applicable | The line has no charge of the targeted type | Nothing; not a failure |
| Failed – Business Rule | e.g. the adjustment would make the price negative | Retry with an edited adjustment |
| Failed – Transient | Record locked by another process after automatic retries | Retry unchanged |
| Failed – Engine Error | Engine error, or the engine reported success but the price did not change | Retry; escalate if it repeats |
| Not processed | The run was cancelled before reaching the line | Retry |
