# Revision 2 – changes from the 7-Dec UX review (Deepak / Anagha)

All points below were implemented, deployed with tests and verified in the ESM 264 org on 7 December 2026.

| # | Feedback | Change | Screen |
|---|---|---|---|
| 1 | Confirm before cancelling ("only 3 done, 5 pending – do you really want to cancel?") | Cancel confirmation showing already-adjusted lines (they stay changed), pending lines that will not be processed, and failed lines that can still be retried | [R08](../screens/revision-2/R08-cancel-confirmation.png) |
| 2 | "27 not applicable" makes a finished run look incomplete | Progress is measured over applicable lines ("8 of 8 applicable lines processed · 100%"); skipped lines are shown separately. Not-applicable lines are identified when the run is created, so progress and ETA are right from the start. The dashboard uses the same rule. | [R01](../screens/revision-2/R01-workspace-root-rollup.png), [R06](../screens/revision-2/R06-dashboard-from-quote.png), [R07](../screens/revision-2/R07-paused-locked.png) |
| 3 | Root vs child lines (the summary shows roots only) | Root view by default, a **Child Lines Status** roll-up on every root, and a root/child breakdown in the progress panel | [R02](../screens/revision-2/R02-summary-child-rollup.png) |
| 4 | Edit the adjustment of a specific line when retrying | **Edit for this line** in the Retry dialog, with a live price and prediction; stored per line (`Adjustment_Override__c`) and applied by the job | [R04](../screens/revision-2/R04-retry-per-line-edit.png), [R05](../screens/revision-2/R05-retry-per-line-result.png) |
| 5 | Edit only on retry, not on pause | Confirmed behaviour | – |
| 6 | Retry the remaining lines later | Retry stays available until every failed line has been retried; never twice for the same line ("Retried in BOP-…") | [R01](../screens/revision-2/R01-workspace-root-rollup.png) |
| 7 | Automatic pause when the quote is locked by another process | A batch fully blocked by record locks (2+ lines) pauses the run with the reason, instead of failing lines; resume is manual | covered by automated test |
| 8 | Lifecycle as a timeline | Timeline with icon and colour per event, date and time, actor and details | [R03](../screens/revision-2/R03-lifecycle-timeline.png) |
| 9 | Dashboard reachable from the summary workspace | **Bulk Operations dashboard** button opens the dashboard filtered to the quote and the active run, with a back link | [R06](../screens/revision-2/R06-dashboard-from-quote.png) |

Verified runs: BOP-00019 (−€5 on 8 bundles: 5 adjusted, 3 failed, 27 not applicable) → BOP-00020 (2 lock failures retried, 2/2) → BOP-00021 (line 0003 retried with its own −10 %: €3.72 → €3.35). BOP-00022 and BOP-00023 were paused and then cancelled from the confirmation, with no lines changed.

Not part of this framework: Project Codey (health-check UI), which was discussed in the same meeting as a separate UX track.
