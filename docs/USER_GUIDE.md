# Bulk Price Adjustment with Bulk Ops Observability – User Guide

7 December 2026. Covers the current build, including the changes from the UX review with Anagha Kateel and the removal of Pause.

This guide walks through the full flow on an Enterprise Quote:

* selecting lines and designing the adjustment;
* following progress while the quote is locked;
* reviewing outcomes and retrying failed lines (including per-line edits);
* cancelling safely;
* using the Bulk Operations dashboard.

> **Scope:** price adjustment only (Percentage or Absolute Amount, Discount or Upcharge, on the monthly recurring or one-time charge). Discounts and promotions are out of scope.

## Where to find the screens

Log in to the ESM 264 org first.

| Screen | Link |
|---|---|
| Summary workspace (pick a quote) | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace |
| Summary workspace, demo quote *Bulkpriceadjument_01* | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace?c__quoteId=0Q0Ws000009lPR4KAM |
| Summary workspace, 820-site volume quote | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace?c__quoteId=0Q0Ws00000AmbynKAB |
| Bulk Operations dashboard | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations |
| Dashboard filtered to the demo quote, on BOP-00025 | https://esm264.my.salesforce.com/lightning/n/Bulk_Operations?c__quoteId=0Q0Ws000009lPR4KAM&c__operationId=a7tWs0000003ERRIA2 |
| React app (Multi-Framework, standalone) | https://esm264--c.my.salesforce.app/app/c__bulkOpsReact |
| React app embedded in Lightning | https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_React_In_Lightning |
| Bulk Operation records | https://esm264.my.salesforce.com/lightning/o/Bulk_Operation__c/list |
| Framework settings (custom metadata) | https://esm264.my.salesforce.com/lightning/setup/CustomMetadata/home |

---

## 1. Today's native behaviour (for comparison)

Native Pricing Controls → Bulk Adjust Price runs as a hidden job behind a spinner:

* there is no result per line;
* failed lines can't be retried;
* the "lock" exists only in the browser tab that started the run.

![Native pricing controls](../screens/native/N2-native-pricing-controls.png)
![Native selection mode](../screens/native/N1-native-selection-mode.png)
![Native spinner](../screens/native/N3-native-spinner.png)

## 2. Open the quote in the summary workspace

Pick an Enterprise Quote. The workspace replicates the quote header, the summary and Pricing Controls.

* **View By** defaults to **Root products (as in summary)**, like the out-of-the-box summary. Choose *All lines incl. child items* to see the child lines.
* **Pricing Status** shows the latest outcome of each line: Adjusted, Failed (with the reason), Not applicable, Not processed, or Adjusting while a run is active.
* **Child Lines Status** rolls the child lines up onto their root, for example *"4 child lines: 4 not applicable"* or *"5 child lines: 3 adjusted · 2 failed"*.
* **Bulk Operations dashboard** (header button) opens the dashboard filtered to this quote.
* **Pricing Controls** shows Bulk Adjust Price, the latest run and the bulk operation history of the quote.

![Quote picker](../screens/current/S01-quote-picker.png)
![Summary with child roll-up](../screens/current/S02-workspace-summary.png)
![Pricing Controls](../screens/current/S02b-workspace-pricing-controls.png)

## 3. Select lines and choose the selection mode

Select one or more root lines. **Apply Bulk Adjust Price** is enabled only when lines are selected.

* **Standard selection:** the selected root products, optionally **adding the adjustment to their child items**.
* **Advanced selection:** choose specific products, root or child, using the attribute grid, column filters, the product list and *View Selected*.

![Standard selection](../screens/current/S03-selection-standard.png)
![Advanced selection](../screens/current/S04-selection-advanced.png)

## 4. Design the adjustment and check applicability

Choose **One Time** or **Monthly**, then **Adjust By** (Percentage or Absolute Amount), **Discount** or **Upcharge**, and the value. Then click **Add**.

The applicability note shows how many lines carry the targeted charge and will be adjusted, and how many will be skipped as *not applicable*. If nothing applies, **Save** stays disabled.

![Adjustment and applicability](../screens/current/S05-adjustment-applicability.png)
![Nothing applicable](../screens/current/S15-nothing-applicable.png)

## 5. Follow progress – the quote is locked for everyone

**Save** creates a Bulk Operation (BOP-#####) and locks the quote on the server. No user, screen or integration can change the quote or its lines until the run finishes. Anyone who tries sees which run is in progress, who started it, its progress and the expected completion time.

The progress panel shows:

* **"X of N applicable lines processed · %"**: progress counts only the lines the adjustment applies to. Skipped lines are shown separately, e.g. *"27 lines skipped – no monthly charge to adjust (not applicable)"*, so a finished run always reads 100%.
* the succeeded, failed and pending counts, plus a **Root lines / Child lines** breakdown;
* the **estimated completion** (time of day and time left), started, elapsed and throughput;
* **Cancel**, the only action while a run is in progress. There is no pause.

You can leave the page; the run carries on, and a notification arrives when it finishes. On a large quote (820 sites, 4,920 lines) the ETA is shown from the start, about 39 minutes.

![Running, quote locked](../screens/current/S06-running-locked.png)
![Large run with ETA](../screens/current/S12-large-run-eta.png)

### When another process has locked the quote

Lines that can't be updated because another process holds a lock are retried automatically. If they are still blocked, they fail as **Transient – safe to retry**. The run always finishes and unlocks the quote, so it never sits half-adjusted waiting for someone.

## 6. Cancel safely

**Cancel** asks for confirmation and states exactly what will happen:

* lines already adjusted **stay changed**; nothing is rolled back;
* pending lines **will not be processed** and are marked *Not processed*; they can be retried later;
* failed lines stay failed and can be retried.

The lines being processed right now finish first, and the quote unlocks when the cancel completes.

![Cancel confirmation](../screens/current/S13-cancel-confirmation.png)
![Cancelled](../screens/current/S14-cancelled.png)

## 7. Review outcomes

When the run ends, the quote unlocks and the status is **Completed**, **Partially Completed** or **Failed**.

* **Failed lines:** each failed line with its category (*Business Rule*, *Transient* or *Engine Error*), the reason, the number of retries and technical details.
* **All lines:** every line with its status and before and after price.
* **Lifecycle:** a timeline of every event, with date, time, actor and details.
* **Export failures:** a CSV failure report.

![Partially completed](../screens/current/S07-completed-partial.png)
![Failed lines](../screens/current/S08-failed-lines.png)
![Lifecycle timeline](../screens/current/S11-lifecycle-timeline.png)

## 8. Retry only the failed lines

**Retry failed (n)** opens the retry dialog. It lists only the failed lines that haven't been retried yet; lines that succeeded can never be adjusted again.

For each line you see:

* the current price, and whether it has changed since the failure;
* the **expected outcome**: *likely to succeed*, *will fail again – price would be …*, or *not applicable*.

Lines that can succeed are pre-selected.

You can change the adjustment in two ways:

* **Edit adjustment for this retry:** one new adjustment for all the selected lines.
* **Edit for this line:** go back to the adjustment of that specific line and change its method, type and value. The resulting price and the prediction update immediately, and the line is tagged *edited*. Lines can mix the run's adjustment and their own.

The adjustment can only be changed here, in the retry dialog.

The retry runs as a **new operation** linked to the original ("retry of BOP-…"), and the original keeps its own history. If you retry only some of the failed lines, **Retry failed** stays available for the rest. Lines already retried show *"Retried in BOP-…"*.

![Retry dialog with a per-line edit](../screens/current/S09-retry-dialog-per-line.png)
![Retry completed](../screens/current/S10-retry-completed.png)

**Example from the org:**

1. BOP-00024 applied −€4 to 8 bundles: 5 lines adjusted, 3 failed and 27 skipped as not applicable. Two lines failed with transient lock errors; line 0003 failed because −€4 would make its price negative.
2. BOP-00025 retried all 3 lines, with line 0003 using its own −10%. All 3 succeeded, and 0003 went from €3.35 to €3.01.

## 9. Bulk Operations dashboard

Open it from the quote header, which filters it to that quote and offers *Back to quote workspace* and *Show all quotes*, or from the app navigation.

* **Cards:** running now, completed, runs still needing a retry decision, and the line success rate over 30 days.
* **All runs:** each run with its quote, status, progress over applicable lines (*"8/8 applicable · 3 failed · 27 n/a"*), completion time or ETA, and owner. Click a run to open its full panel, including retry.
* **Top failure reasons** over the last 30 days.

![Dashboard](../screens/current/S16-dashboard-all.png)
![Dashboard from the quote](../screens/current/S17-dashboard-from-quote.png)

## 10. React app (Salesforce Multi-Framework)

The same experience is built in React with SLDS, both as its own app and embedded in Lightning. It uses the same data, so a run started in one UI is visible in the other. It is kept separate from the Coworker and ESM Agentic Workspace apps.

Today the per-line retry editor is only in Lightning and the REST API; the React retry dialog applies one edited adjustment to all selected lines.

![React quote picker](../screens/current/X1-react-quote-picker.png)
![React workspace](../screens/current/X2-react-workspace.png)
![React dashboard](../screens/current/X4-react-dashboard.png)

## Line outcomes at a glance

| Outcome | Meaning | What to do |
|---|---|---|
| Succeeded | Adjusted; the before and after price are recorded | – |
| Not applicable | The line has no charge of the targeted type | Nothing; this is not a failure |
| Failed – Business Rule | For example, the adjustment would make the price negative | Retry with an edited adjustment |
| Failed – Transient | Record locked by another process, still blocked after the automatic retries | Retry unchanged |
| Failed – Engine Error | The engine returned an error, or reported success but the price didn't change | Retry; escalate if it repeats |
| Not processed | The run was cancelled before reaching the line | Retry |
