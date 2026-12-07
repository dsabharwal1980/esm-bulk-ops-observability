# Changes from the 7-Dec UX review (Deepak / Anagha)

Everything below was built, deployed with tests and verified in the ESM 264 org on 7 December 2026. Screen IDs refer to [`screens/current/`](../screens/current) and the [user guide](USER_GUIDE.md).

| # | Feedback | Change | Screens |
|---|---|---|---|
| 1 | Confirm before cancelling ("only 3 done, 5 pending – do you really want to cancel?") | Cancel opens a confirmation that lists the lines already adjusted (they stay changed), the pending lines that won't be processed, and the failed lines that can still be retried | S13, S14 |
| 2 | "27 not applicable" makes a finished run look incomplete | Progress is measured over applicable lines only ("8 of 8 applicable lines processed · 100%"); skipped lines are shown separately. Not-applicable lines are identified when the run is created, so progress and ETA are right from the start. Both dashboards (Lightning and React) use the same rule. | S06, S07, S16, S17 |
| 3 | Root vs child lines: the summary shows roots only | Root view by default, a **Child Lines Status** roll-up on every root (Lightning and React), and a root/child breakdown in the progress panel | S02, S06, S12, X2 |
| 4 | When retrying, go back to the adjustment of a specific line and change its value | **Edit for this line** in the retry dialog, with the resulting price and prediction updating live. The edit is stored on the line and applied by the job. | S09, S10 |
| 5 | The adjustment can only be changed when retrying | Confirmed | S09 |
| 6 | Retry the remaining failed lines later | Retry stays available until every failed line has been retried; no line is ever retried twice ("Retried in BOP-…") | S07, S10 |
| 7 | Pause brings more problems than it solves (decision after the review) | **Pause and Resume are removed.** A run either completes or is cancelled, so a quote is never left locked and half-adjusted. Lines blocked by a lock held by another process are retried automatically, then failed as Transient (safe to retry), and the run finishes and unlocks the quote. | S06, S13 |
| 8 | Lifecycle as a timeline | Timeline with an icon and colour per event, plus date, time, actor and details | S11 |
| 9 | Dashboard reachable from the summary workspace | A **Bulk Operations dashboard** button in the quote header opens the dashboard filtered to the quote and the active run, with a link back to the quote | S02, S17 |

## Runs used for the screens

* **BOP-00024** (demo quote, −€4 on 8 bundles): 5 adjusted, 3 failed, 27 not applicable.
* **BOP-00025**: retried all 3 failed lines, with line 0003 using its own −10%. All 3 succeeded; line 0003 went from €3.35 to €3.01.
* **BOP-00026** (820 sites, 4,920 lines, −1%): ETA of about 39 minutes. It was cancelled from the confirmation after about 2 minutes: 156 lines adjusted (kept), 204 failed, 4,560 not processed, and the quote was unlocked.

Not part of this framework: Project Codey (the health-check UI), which was discussed in the same meeting as a separate UX track.
