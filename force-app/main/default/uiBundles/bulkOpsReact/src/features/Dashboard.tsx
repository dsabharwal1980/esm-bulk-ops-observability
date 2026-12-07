import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, ACTIVE, type Dashboard as D } from '@/api/bulkOps';
import { time, dateTime } from '@/lib/format';
import { onLightningMessage, reportHeight } from '@/lib/hostBridge';
import { Icon } from '@/components/slds/Icon';
import { OperationPanel, STATUS_PILL } from './OperationPanel';

const STATUSES = ['All', 'Queued', 'Running', 'Cancelling', 'Completed', 'Partially Completed', 'Failed', 'Cancelled'];

export default function Dashboard() {
  const [data, setData] = useState<D | null>(null);
  const [status, setStatus] = useState('All');
  const [sel, setSel] = useState<string>();
  const [error, setError] = useState<string>();
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    window.clearTimeout(timer.current);
    try {
      const d = await api.operations(status);
      setData(d); setError(undefined);
      const anyActive = d.operations.some(o => ACTIVE.includes(o.Status__c));
      timer.current = window.setTimeout(load, anyActive ? 3000 : 15000);
    } catch (e: any) { setError(e.message); }
  }, [status]);
  useEffect(() => { load(); return () => window.clearTimeout(timer.current); }, [load]);
  useEffect(() => onLightningMessage(() => load()), [load]);
  useEffect(() => { reportHeight(); });

  const ops = data?.operations ?? [];
  // lines already taken by retries, per parent: a parent needs a decision while failures exceed retried lines
  const retriedCount: Record<string, number> = {};
  ops.filter(o => o.Parent_Operation__r).forEach(o => { const k = o.Parent_Operation__r!.Name; retriedCount[k] = (retriedCount[k] || 0) + (o.Total_Items__c ?? 0); });
  const openFailures = (o: typeof ops[number]) => (o.Failed_Items__c ?? 0) - (retriedCount[o.Name] || 0);
  const by = data?.byStatus ?? {};
  const n = (...k: string[]) => k.reduce((s, x) => s + (by[x] || 0), 0);
  const ok = Number(data?.itemsSucceeded30d ?? 0), fail = Number(data?.itemsFailed30d ?? 0);
  const needRetry = ops.filter(o => (o.Status__c === 'Partially Completed' || o.Status__c === 'Failed') && openFailures(o) > 0).length;
  const selected = ops.find(o => o.Id === sel);

  return (
    <div className="dash">
      <div className="hero">
        <div className="eyebrow">ESM · Bulk Ops Observability</div>
        <h1>Bulk Operations</h1>
        <p>Every bulk price adjustment with live progress, estimated completion, per-line failures and retry lineage — no waiting on a spinner.</p>
      </div>
      <div className="kpis">
        {[['Running now', n('Queued', 'Running', 'Cancelling')], ['Completed', n('Completed')], ['Need a retry decision', needRetry], ['Line success rate (30 days)', ok + fail ? `${Math.round((ok / (ok + fail)) * 1000) / 10}%` : '—', `${ok + fail} lines · ${fail} failed`]].map(([l, v, s]) => (
          <article key={String(l)} className="slds-card kpi"><div className="slds-text-body_small slds-text-color_weak">{l}</div><div className="num">{v}</div>{s && <div className="slds-text-body_small slds-text-color_weak">{s}</div>}</article>
        ))}
      </div>
      {error && <p className="slds-text-color_error">{error}</p>}
      <div className="layout">
        <article className="slds-card card-main">
          <div className="slds-card__header slds-grid"><header className="slds-media slds-media_center slds-has-flexi-truncate">
            <div className="slds-media__figure"><Icon name="dashboard" category="standard" size="small" /></div>
            <div className="slds-media__body"><h2 className="slds-card__header-title">All bulk operations</h2></div></header>
            <div className="slds-select_container filter"><select className="slds-select" value={status} onChange={e => setStatus(e.target.value)}>{STATUSES.map(s => <option key={s} value={s}>{s === 'All' ? 'All statuses' : s}</option>)}</select></div>
          </div>
          <div className="slds-card__body">
            <table className="slds-table slds-table_cell-buffer slds-table_bordered">
              <thead><tr className="slds-line-height_reset"><th>Operation</th><th>Quote</th><th>Status</th><th style={{ width: '14rem' }}>Progress</th><th>Completed / ETA</th><th>Initiated by</th></tr></thead>
              <tbody>
                {ops.map(o => {
                  const na = o.Not_Applicable_Items__c ?? 0, t = Math.max(0, (o.Total_Items__c ?? 0) - na), s = o.Succeeded_Items__c ?? 0, f = o.Failed_Items__c ?? 0, active = ACTIVE.includes(o.Status__c); // progress over applicable lines
                  return (
                    <tr key={o.Id} className={`slds-hint-parent row ${o.Id === sel ? 'on' : ''}`} onClick={() => setSel(o.Id)}>
                      <td><b>{o.Name}</b>{o.Parent_Operation__r && <div className="slds-text-body_small slds-text-color_weak">retry of {o.Parent_Operation__r.Name}</div>}<div className="slds-text-body_small slds-text-color_weak">{o.Adjustment_Summary__c}</div></td>
                      <td>{o.Quote__r?.Name}<div className="slds-text-body_small slds-text-color_weak">{o.Quote__r?.Account?.Name}</div></td>
                      <td><span className={STATUS_PILL[o.Status__c]}>{o.Status__c}</span>{(o.Status__c === 'Partially Completed' || o.Status__c === 'Failed') && openFailures(o) > 0 && <div className="slds-text-body_small retry">retry pending</div>}</td>
                      <td><div className="mini"><div className="ok" style={{ width: `${t ? (s / t) * 100 : 0}%` }} /><div className="fail" style={{ width: `${t ? (f / t) * 100 : 0}%` }} /></div><div className="slds-text-body_small slds-text-color_weak">{s + f}/{t} applicable · {f} failed{na ? ` · ${na} n/a` : ''}</div></td>
                      <td className="slds-text-body_small">{active ? (o.Estimated_Completion__c ? `ETA ${time(o.Estimated_Completion__c)}` : 'ETA calculating') : dateTime(o.Completed_At__c)}</td>
                      <td className="slds-text-body_small">{o.Initiated_By__r?.Name}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {ops.length === 0 && <p className="slds-p-around_medium slds-text-color_weak">No bulk operations yet.</p>}
            {(data?.topReasons.length ?? 0) > 0 && (
              <div className="slds-p-around_medium">
                <h3 className="slds-text-heading_small slds-m-bottom_x-small"><b>Top failure reasons (30 days)</b></h3>
                <table className="slds-table slds-table_cell-buffer slds-table_bordered">
                  <thead><tr className="slds-line-height_reset"><th>Reason</th><th>Category</th><th className="r">Lines</th></tr></thead>
                  <tbody>{data!.topReasons.map((r, i) => <tr key={i}><td className="slds-cell-wrap">{r.message}</td><td>{r.category}</td><td className="r">{r.count}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </div>
        </article>
        {selected && (
          <article className="slds-card detail">
            <div className="slds-card__header slds-grid"><header className="slds-media slds-media_center slds-has-flexi-truncate"><div className="slds-media__body"><h2 className="slds-card__header-title">{selected.Name} · {selected.Quote__r?.Name}</h2></div></header>
              <Link className="slds-button slds-button_neutral" to={`/?quoteId=${selected.Quote__c}`}>Open quote</Link>
              <button className="slds-button slds-button_icon slds-m-left_x-small" onClick={() => setSel(undefined)} title="Close">✕</button></div>
            <div className="slds-card__body slds-card__body_inner"><OperationPanel key={sel} operationId={sel!} onStatusChange={load} onSelectOperation={setSel} /></div>
          </article>
        )}
      </div>
    </div>
  );
}
