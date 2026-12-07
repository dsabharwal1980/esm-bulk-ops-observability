import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ACTIVE, type OperationDetail, type Item } from '@/api/bulkOps';
import { money, time, duration } from '@/lib/format';
import { notifyLightning, onLightningMessage } from '@/lib/hostBridge';
import { Icon, ButtonIconInline } from '@/components/slds/Icon';
import { RetryModal } from './RetryModal';
import { useToast } from '@/components/slds/Toast';

export const STATUS_PILL: Record<string, string> = {
  Queued: 'pill pill_neutral', Running: 'pill pill_info', Paused: 'pill pill_warning', Cancelling: 'pill pill_warning',
  Completed: 'pill pill_success', 'Partially Completed': 'pill pill_warning', Failed: 'pill pill_error', Cancelled: 'pill pill_neutral',
};
const CAT_PILL: Record<string, string> = { 'Business Rule': 'pill pill_warning', Transient: 'pill pill_info', 'Engine Error': 'pill pill_error' };

type Props = { operationId: string; onStatusChange?: (status: string) => void; onSelectOperation?: (id: string) => void };

export function OperationPanel({ operationId, onStatusChange, onSelectOperation }: Props) {
  const [data, setData] = useState<OperationDetail | null>(null);
  const [error, setError] = useState<string>();
  const [now, setNow] = useState(Date.now());
  const [tab, setTab] = useState<'failed' | 'all' | 'log'>('failed');
  const [busy, setBusy] = useState(false);
  const [showRetry, setShowRetry] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [tech, setTech] = useState<Record<string, boolean>>({});
  const lastStatus = useRef<string | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const toast = useToast();

  const load = useCallback(async () => {
    window.clearTimeout(timer.current);
    try {
      const d = await api.operation(operationId);
      setData(d); setError(undefined);
      const st = d.operation.Status__c;
      if (lastStatus.current === undefined) setTab(d.operation.Failed_Items__c || !ACTIVE.includes(st) ? 'failed' : 'all');
      if (lastStatus.current && lastStatus.current !== st) {
        onStatusChange?.(st);
        notifyLightning({ type: 'operationChanged', operationId, quoteId: d.operation.Quote__c, status: st });
      }
      lastStatus.current = st;
      if (ACTIVE.includes(st)) timer.current = window.setTimeout(load, 2000);
    } catch (e: any) { setError(e.message); timer.current = window.setTimeout(load, 5000); }
  }, [operationId, onStatusChange]);

  useEffect(() => { lastStatus.current = undefined; setData(null); load(); return () => window.clearTimeout(timer.current); }, [operationId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  useEffect(() => onLightningMessage(m => { if (!m.operationId || m.operationId.slice(0, 15) === operationId.slice(0, 15)) load(); }), [operationId, load]);

  const op = data?.operation;
  const c = useMemo(() => {
    const total = op?.Total_Items__c ?? 0, ok = op?.Succeeded_Items__c ?? 0, fail = op?.Failed_Items__c ?? 0, np = op?.Not_Processed_Items__c ?? 0, na = op?.Not_Applicable_Items__c ?? 0;
    const app = Math.max(0, total - na); // progress over applicable lines; not-applicable reported separately
    return { total, app, ok, fail, np, na, pending: Math.max(0, app - ok - fail - np), processed: ok + fail, pct: app ? Math.round(((ok + fail + np) / app) * 100) : 100 };
  }, [op]);

  if (error && !data) return <div className="slds-text-color_error slds-p-around_small">{error}</div>;
  if (!op || !data) return <div className="slds-is-relative" style={{ minHeight: 80 }}><div role="status" className="slds-spinner slds-spinner_small"><span className="slds-assistive-text">Loading</span><div className="slds-spinner__dot-a" /><div className="slds-spinner__dot-b" /></div></div>;

  const active = ACTIVE.includes(op.Status__c);
  const failed = data.items.filter(i => i.Status__c === 'Failed');
  const openFailed = failed.filter(i => !(data.retriedLines || {})[i.Quote_Line_Item_Id__c]);
  const start = new Date(op.Started_At__c || op.CreatedDate || Date.now()).getTime();
  const end = op.Completed_At__c ? new Date(op.Completed_At__c).getTime() : now;
  let eta = 'Calculating…', etaHint = '';
  if (op.Completed_At__c) eta = `Finished ${time(op.Completed_At__c)}`;
  else if (op.Status__c === 'Paused') eta = 'Paused — resumes on request';
  else if (op.Estimated_Completion__c) {
    const left = (new Date(op.Estimated_Completion__c).getTime() - now) / 1000;
    eta = `${time(op.Estimated_Completion__c)} · ${left > 5 ? 'about ' + duration(left) + ' left' : 'finishing'}`;
    etaHint = op.Avg_Seconds_Per_Item__c ? `Based on ${op.Avg_Seconds_Per_Item__c}s / line × ${c.pending} pending` : 'Initial estimate from a 3s/line baseline; refines after the first lines';
  }
  const w = (n: number) => ({ width: `${c.app ? (n / c.app) * 100 : 0}%` });
  const isChild = (i: { Line_Number__c?: string }) => String(i.Line_Number__c || '').includes('.');
  const breakdown = [['Root lines', data.items.filter(i => !isChild(i))], ['Child lines', data.items.filter(isChild)]].filter(([, l]) => (l as any[]).length).map(([label, l]) => {
    const list = l as typeof data.items; const n = (st: string) => list.filter(i => i.Status__c === st).length;
    const parts = [['Succeeded', 'adjusted'], ['Failed', 'failed'], ['Pending', 'pending'], ['Not Processed', 'not processed'], ['Not Applicable', 'not applicable']].filter(([st]) => n(st)).map(([st, t]) => `${n(st)} ${t}`);
    return { label: label as string, total: list.length, text: parts.join(' · ') || '—' };
  });
  const canRetry = !active && openFailed.length > 0;

  const run = async (fn: (id: string) => Promise<unknown>, msg: string) => {
    setBusy(true);
    try { await fn(operationId); toast(msg, 'info'); await load(); } catch (e: any) { toast(e.message, 'error'); }
    setBusy(false);
  };
  const exportCsv = () => {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const rows = [['Bulk Operation', 'Line', 'Product', 'Location', 'Category', 'Failure reason', 'Retries', 'Before', 'Processed at', 'Technical error', 'Quote Line Item Id'],
      ...failed.map(i => [op.Name, i.Line_Number__c, i.Product_Name__c, i.Location__c, i.Error_Category__c, i.Error_Message__c, i.Retry_Count__c, i.Before_Value__c, i.Processed_At__c, (i.Technical_Error__c || '').replace(/\s+/g, ' '), i.Quote_Line_Item_Id__c])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.map(r => r.map(esc).join(',')).join('\n')], { type: 'text/csv' }));
    a.download = `${op.Name}-failure-report.csv`; a.click();
  };

  return (
    <div className="bop">
      <div className="slds-grid slds-grid_align-spread slds-grid_vertical-align-start">
        <div>
          <div className="slds-grid slds-grid_vertical-align-center slds-gutters_xx-small">
            <Icon name="multi" size="x-small" className="slds-m-right_x-small" />
            <h3 className="slds-text-heading_small slds-m-right_small">{op.Name}</h3>
            <span className={STATUS_PILL[op.Status__c]}>{op.Status__c}</span>
          </div>
          <div className="slds-text-body_small slds-text-color_weak slds-m-top_xxx-small">
            {op.Adjustment_Summary__c}
            {op.Parent_Operation__r && <> · retry of <a onClick={() => op.Parent_Operation__c && onSelectOperation?.(op.Parent_Operation__c)}>{op.Parent_Operation__r.Name}</a></>}
          </div>
        </div>
        {active && <span className="live"><span className="dot" />Live</span>}
      </div>

      <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={c.pct} aria-label="Bulk operation progress">
        <div className="bar-ok" style={w(c.ok)} /><div className="bar-fail" style={w(c.fail)} /><div className="bar-np" style={w(c.np)} />
      </div>
      <div className="counts slds-text-body_small" aria-live="polite">
        <span><b>{c.processed}</b> of {c.app} applicable lines processed · {c.pct}%</span>
        <span className="c-ok">● {c.ok} succeeded</span><span className="c-fail">● {c.fail} failed</span><span className="c-pend">● {c.pending} pending</span>
        {c.np > 0 && <span className="c-np">● {c.np} not processed</span>}
      </div>
      {c.na > 0 && <div className="slds-text-body_small slds-text-color_weak slds-m-top_xxx-small">{c.na} line{c.na === 1 ? '' : 's'} skipped – no charge of this type to adjust (not applicable)</div>}
      {breakdown.length > 1 && <div className="breakdown slds-text-body_small">{breakdown.map(b => <div key={b.label}><b>{b.label} ({b.total})</b> {b.text}</div>)}</div>}
      {op.Status__c === 'Paused' && op.Last_Error__c && <div className="slds-notify slds-notify_alert slds-alert_warning bop-alert" role="alert">{op.Last_Error__c}</div>}

      <div className="timing">
        <div className="eta"><div className="lbl">Estimated completion</div><div className="val eta-val">{eta}</div><div className="hint">{etaHint}</div></div>
        <div><div className="lbl">Started</div><div className="val">{op.Started_At__c ? time(op.Started_At__c) : '—'}</div></div>
        <div><div className="lbl">Elapsed</div><div className="val">{duration((end - start) / 1000)}</div></div>
        <div><div className="lbl">Throughput</div><div className="val">{op.Avg_Seconds_Per_Item__c ? `${op.Avg_Seconds_Per_Item__c}s / line` : 'measuring…'}</div></div>
      </div>

      {data.stalled && (
        <div className="slds-notify slds-notify_alert slds-alert_warning bop-alert" role="alert">
          <span>No progress for several minutes. Stop this run and unlock the quote? Lines already adjusted are kept.</span>
          <button className="slds-button slds-button_neutral slds-m-left_small" disabled={busy} onClick={() => run(api.forceRelease, 'Stalled operation stopped and quote unlocked.')}>Stop &amp; unlock</button>
        </div>
      )}

      <div className="actions">
        {(op.Status__c === 'Running' || op.Status__c === 'Queued') && <button className="slds-button slds-button_neutral" disabled={busy} onClick={() => run(api.pause, 'Pausing — the line in progress finishes first.')}><ButtonIconInline name="pause" />Pause</button>}
        {op.Status__c === 'Paused' && <button className="slds-button slds-button_neutral" disabled={busy} onClick={() => run(api.resume, 'Resumed.')}><ButtonIconInline name="play" />Resume</button>}
        {active && op.Status__c !== 'Cancelling' && <button className="slds-button slds-button_neutral" disabled={busy} onClick={() => setShowCancel(true)}><ButtonIconInline name="close" />Cancel</button>}
        {canRetry && <button className="slds-button slds-button_brand" disabled={busy} onClick={() => setShowRetry(true)}><ButtonIconInline name="refresh" />Retry failed ({openFailed.length})</button>}
        {c.fail > 0 && <button className="slds-button slds-button_neutral" onClick={exportCsv}><ButtonIconInline name="download" />Export failures</button>}
        {data.children.length > 0 && <span className="slds-text-body_small slds-text-color_weak">Retried in {data.children.map(ch => <a key={ch.Id} className="slds-m-left_xx-small" onClick={() => onSelectOperation?.(ch.Id)}>{ch.Name} ({ch.Status__c})</a>)}</span>}
      </div>

      <div className="slds-tabs_scoped">
        <ul className="slds-tabs_scoped__nav" role="tablist">
          {([['failed', `Failed lines (${c.fail})`], ['all', `All lines (${c.total})`], ['log', `Lifecycle (${data.log.length})`]] as const).map(([k, label]) => (
            <li key={k} className={`slds-tabs_scoped__item ${tab === k ? 'slds-is-active' : ''}`} role="presentation">
              <a className="slds-tabs_scoped__link" role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>{label}</a>
            </li>
          ))}
        </ul>
        <div className="slds-tabs_scoped__content">
          {tab === 'failed' && (failed.length === 0 ? <p className="slds-text-color_weak">No failed lines.</p> : (
            <div className="fail-list">
              {failed.map((f: Item) => (
                <div key={f.Id} className="fail">
                  <div className="slds-grid slds-grid_align-spread">
                    <div><b>Line {f.Line_Number__c}</b> · {f.Product_Name__c}<div className="slds-text-body_small slds-text-color_weak">{f.Location__c}</div></div>
                    <div className="slds-grid slds-grid_vertical-align-start"><span className={CAT_PILL[f.Error_Category__c || ''] || 'pill'}>{f.Error_Category__c}</span><span className="slds-text-body_small slds-text-color_weak slds-m-left_x-small">retries {f.Retry_Count__c ?? 0}</span></div>
                  </div>
                  <div className="slds-m-top_xx-small">{f.Error_Message__c}</div>
                  {(data.retriedLines || {})[f.Quote_Line_Item_Id__c] && <div className="slds-text-body_small slds-text-color_weak">Retried in {(data.retriedLines || {})[f.Quote_Line_Item_Id__c]}</div>}
                  {f.Technical_Error__c && <>
                    <a className="slds-text-body_small" onClick={() => setTech(t => ({ ...t, [f.Id]: !t[f.Id] }))}>Technical details</a>
                    {tech[f.Id] && <pre className="tech">{f.Technical_Error__c}</pre>}
                  </>}
                </div>
              ))}
            </div>
          ))}
          {tab === 'all' && (
            <div className="tbl-wrap">
              <table className="slds-table slds-table_cell-buffer slds-table_bordered slds-table_striped slds-table_fixed-layout">
                <thead><tr className="slds-line-height_reset"><th style={{ width: '6.5rem' }}>Line</th><th>Product</th><th style={{ width: '7rem' }}>Status</th><th className="r" style={{ width: '5.5rem' }}>Before</th><th className="r" style={{ width: '5.5rem' }}>After</th></tr></thead>
                <tbody>
                  {data.items.map(i => (
                    <tr key={i.Id} title={i.Error_Message__c || ''}>
                      <td>{i.Line_Number__c}</td><td className="slds-truncate">{i.Product_Name__c}</td>
                      <td><span className={i.Status__c === 'Succeeded' ? 'pill pill_success' : i.Status__c === 'Failed' ? 'pill pill_error' : 'pill pill_neutral'}>{i.Status__c === 'Pending' && active ? 'Waiting…' : i.Status__c}</span></td>
                      <td className="r">{money(i.Before_Value__c)}</td><td className="r">{i.After_Value__c != null ? money(i.After_Value__c) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {tab === 'log' && (
            <ul className="slds-timeline log">
              {[...data.log].reverse().map((l, idx) => (
                <li key={idx}><span className="log-time">{time(l.ts, true)}</span><b className="slds-m-right_x-small">{l.event}</b><span className="slds-text-color_weak">{l.actor}</span>
                  {l.detail && <div className="slds-text-body_small slds-text-color_weak">{l.detail}</div>}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {showCancel && (
        <>
          <section role="alertdialog" aria-modal="true" aria-labelledby="cancel-title" className="slds-modal slds-fade-in-open slds-modal_small">
            <div className="slds-modal__container">
              <header className="slds-modal__header"><h2 id="cancel-title" className="slds-modal__title">Cancel {op.Name}?</h2></header>
              <div className="slds-modal__content slds-p-around_medium">
                <p>{c.ok} line{c.ok === 1 ? ' is' : 's are'} already adjusted and will stay changed (nothing is rolled back).</p>
                <p className="slds-m-top_x-small">{c.pending} pending line{c.pending === 1 ? '' : 's'} will not be processed and will be marked "Not processed". You can retry them later.</p>
                {c.fail > 0 && <p className="slds-m-top_x-small">{c.fail} failed line{c.fail === 1 ? '' : 's'} stay failed and can be retried.</p>}
              </div>
              <footer className="slds-modal__footer">
                <button className="slds-button slds-button_neutral" onClick={() => setShowCancel(false)}>Keep running</button>
                <button className="slds-button slds-button_destructive" disabled={busy} onClick={() => { setShowCancel(false); run(api.cancel, 'Cancelling — lines already adjusted are kept.'); }}>Cancel remaining lines</button>
              </footer>
            </div>
          </section>
          <div className="slds-backdrop slds-backdrop_open" />
        </>
      )}
      {showRetry && (
        <RetryModal detail={data} onClose={() => setShowRetry(false)}
          onStarted={childId => { setShowRetry(false); notifyLightning({ type: 'operationStarted', operationId: childId, quoteId: op.Quote__c }); onSelectOperation?.(childId); }} />
      )}
    </div>
  );
}
