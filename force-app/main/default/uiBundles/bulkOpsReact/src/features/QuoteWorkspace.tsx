import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router';
import { api, type QuoteContext, type QuoteSummary } from '@/api/bulkOps';
import { money } from '@/lib/format';
import { isEmbedded, notifyLightning, onLightningMessage, reportHeight } from '@/lib/hostBridge';
import { Icon, ButtonIcon } from '@/components/slds/Icon';
import { useToast } from '@/components/slds/Toast';
import { OperationPanel, STATUS_PILL } from './OperationPanel';
import { AdjustWizard } from './AdjustWizard';

export type LineVM = { id: string; lineNumber?: string; product: string; action?: string; location: string; isChild: boolean; rootId?: string;
  recurringCharge?: number; oneTimeCharge?: number; recurringTotal?: number; oneTimeTotal?: number; recurringLabel: string; oneTimeLabel: string;
  attrs: Record<string, unknown>;
  status?: { kind: 'run' | 'ok' | 'fail' | 'np' | 'na'; text: string; operationId: string } };

export default function QuoteWorkspace() {
  const [params, setParams] = useSearchParams();
  const quoteId = params.get('quoteId') || params.get('c__quoteId') || '';
  const [ctx, setCtx] = useState<QuoteContext | null>(null);
  const [quotes, setQuotes] = useState<QuoteSummary[]>([]);
  const [error, setError] = useState<string>();
  const [selected, setSelected] = useState<string[]>([]);
  const [opId, setOpId] = useState<string>();
  const [tab, setTab] = useState<'summary' | 'location'>('summary');
  const [rootsOnly, setRootsOnly] = useState(true); // as in the out-of-the-box summary: roots, with child status rolled up
  const [search, setSearch] = useState('');
  const [panel, setPanel] = useState(true);
  const [wizard, setWizard] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const toast = useToast();

  const load = useCallback(async () => {
    if (!quoteId) return;
    window.clearTimeout(timer.current);
    try {
      const c = await api.quote(quoteId);
      setCtx(c); setError(undefined);
      setOpId(prev => c.activeOperationId || prev || c.operations[0]?.Id);
      // poll faster while a run is active (also catches runs started by another user or from the Lightning UI)
      timer.current = window.setTimeout(load, c.activeOperationId ? 3000 : 15000);
    } catch (e: any) { setError(e.message); }
  }, [quoteId]);

  useEffect(() => { setCtx(null); setSelected([]); setOpId(undefined); if (quoteId) load(); else api.quotes().then(setQuotes).catch(e => setError(e.message)); return () => window.clearTimeout(timer.current); }, [quoteId, load]);
  useEffect(() => onLightningMessage(m => { if (!m.quoteId || !quoteId || m.quoteId.slice(0, 15) === quoteId.slice(0, 15)) load(); }), [quoteId, load]);
  useEffect(() => { reportHeight(); });

  const locked = !!ctx?.activeOperationId;
  const activeOp = ctx?.operations.find(o => o.Id === ctx.activeOperationId);
  const lines: LineVM[] = useMemo(() => (ctx?.lines ?? []).map(l => {
    const s = ctx?.lineStatus[l.Id];
    let status: LineVM['status'];
    if (s) {
      if (locked && s.operationId === ctx?.activeOperationId && s.status === 'Pending') status = { kind: 'run', text: `Adjusting · ${s.operationName}`, operationId: s.operationId };
      else if (s.status === 'Succeeded') status = { kind: 'ok', text: `Adjusted · ${s.operationName}`, operationId: s.operationId };
      else if (s.status === 'Failed') status = { kind: 'fail', text: s.message || 'Failed', operationId: s.operationId };
      else if (s.status === 'Not Processed') status = { kind: 'np', text: `Not processed (${s.operationName} cancelled)`, operationId: s.operationId };
      else if (s.status === 'Not Applicable') status = { kind: 'na', text: `Not applicable · ${s.operationName}`, operationId: s.operationId };
    }
    const sa = l.vlocity_cmt__ServiceAccountId__r;
    let attrs: Record<string, unknown> = {};
    try { attrs = l.vlocity_cmt__AttributeSelectedValues__c ? JSON.parse(l.vlocity_cmt__AttributeSelectedValues__c) : {}; } catch { attrs = {}; }
    return { id: l.Id, lineNumber: l.vlocity_cmt__LineNumber__c, product: l.Product2?.Name ?? '', action: l.vlocity_cmt__Action__c,
      location: sa ? sa.Name + (sa.ShippingStreet ? ' · ' + sa.ShippingStreet : '') : '—', isChild: !!l.vlocity_cmt__ParentItemId__c, rootId: l.vlocity_cmt__RootItemId__c, assetRef: (l as any).vlocity_cmt__AssetReferenceId__c, rawStatus: s?.status,
      recurringCharge: l.vlocity_cmt__RecurringCharge__c, oneTimeCharge: l.vlocity_cmt__OneTimeCharge__c, recurringTotal: l.vlocity_cmt__RecurringTotal__c, oneTimeTotal: l.vlocity_cmt__OneTimeTotal__c,
      recurringLabel: money(l.vlocity_cmt__RecurringCharge__c), oneTimeLabel: money(l.vlocity_cmt__OneTimeCharge__c), attrs, status };
  }), [ctx, locked]);
  // roll-up of child line outcomes onto each root line
  const childLabel = useMemo(() => {
    const byRoot = new Map<string, any[]>();
    (lines as any[]).filter(l => l.isChild).forEach(c => { const k = c.rootId; if (!byRoot.has(k)) byRoot.set(k, []); byRoot.get(k)!.push(c); });
    const out: Record<string, string> = {};
    (lines as any[]).filter(l => !l.isChild).forEach(r => {
      const kids = byRoot.get(r.assetRef) || byRoot.get(r.id) || [];
      if (!kids.length) { out[r.id] = '—'; return; }
      const n = (st: string) => kids.filter(k => k.rawStatus === st).length;
      const parts = [['Succeeded', 'adjusted'], ['Failed', 'failed'], ['Pending', 'adjusting'], ['Not Applicable', 'not applicable'], ['Not Processed', 'not processed']].filter(([st]) => n(st)).map(([st, t]) => `${n(st)} ${t}`);
      out[r.id] = `${kids.length} child line${kids.length === 1 ? '' : 's'}${parts.length ? ': ' + parts.join(' · ') : ''}`;
    });
    return out;
  }, [lines]);
  const visible = lines.filter(l => (!rootsOnly || !l.isChild) && (!search || `${l.product} ${l.location} ${l.lineNumber}`.toLowerCase().includes(search.toLowerCase())));
  const allVisibleSelected = visible.length > 0 && visible.every(l => selected.includes(l.id));
  const locations = useMemo(() => {
    const m = new Map<string, { location: string; lines: number; monthly: number; oneTime: number; failed: number }>();
    lines.forEach(l => { const r = m.get(l.location) ?? { location: l.location, lines: 0, monthly: 0, oneTime: 0, failed: 0 }; r.lines++; r.monthly += Number(l.recurringTotal || 0); r.oneTime += Number(l.oneTimeTotal || 0); if (l.status?.kind === 'fail') r.failed++; m.set(l.location, r); });
    return [...m.values()];
  }, [lines]);

  if (!quoteId) {
    return (
      <div className="slds-p-around_medium">
        <article className="slds-card"><div className="slds-card__header slds-grid"><header className="slds-media slds-media_center slds-has-flexi-truncate">
          <div className="slds-media__figure"><Icon name="quotes" category="standard" size="small" /></div>
          <div className="slds-media__body"><h2 className="slds-card__header-title">Select an Enterprise Quote</h2></div></header></div>
          <div className="slds-card__body slds-card__body_inner">
            {error && <p className="slds-text-color_error">{error}</p>}
            <ul className="slds-has-dividers_bottom-space">
              {quotes.map(q => (
                <li key={q.Id} className="slds-item quote-pick" onClick={() => setParams({ quoteId: q.Id })}>
                  <div className="slds-grid slds-grid_align-spread"><span><b>{q.Name}</b> <span className="slds-text-color_weak">· {q.Account?.Name} · {q.LineItemCount} lines</span></span>
                    {q.Active_Bulk_Operation__c && <span className="pill pill_warning">Locked</span>}</div>
                </li>
              ))}
            </ul>
          </div>
        </article>
      </div>
    );
  }
  if (!ctx) return <div className="slds-p-around_large">{error ? <p className="slds-text-color_error">{error}</p> : <div role="status" className="slds-spinner slds-spinner_medium"><span className="slds-assistive-text">Loading</span><div className="slds-spinner__dot-a" /><div className="slds-spinner__dot-b" /></div>}</div>;

  const q = ctx.quote;
  return (
    <div className={`ws ${isEmbedded ? 'ws-embedded' : ''}`}>
      <div className="slds-page-header slds-page-header_record-home">
        <div className="slds-page-header__row">
          <div className="slds-page-header__col-title">
            <div className="slds-media">
              <div className="slds-media__figure"><Icon name="quotes" category="standard" size="medium" /></div>
              <div className="slds-media__body"><span className="slds-text-body_small">Enterprise Quote</span><h1 className="slds-page-header__title slds-truncate">{q.Name}</h1></div>
            </div>
          </div>
          <div className="slds-page-header__col-actions">
            <div className="slds-button-group" role="group">
              {!isEmbedded && <Link className="slds-button slds-button_neutral" to="/">Change Quote</Link>}
              <button className={`slds-button ${panel ? 'slds-button_brand' : 'slds-button_neutral'}`} onClick={() => setPanel(p => !p)}>Pricing Controls</button>
              <ButtonIcon name="refresh" title="Refresh" onClick={load} />
            </div>
          </div>
        </div>
        <div className="slds-page-header__row slds-page-header__row_gutters">
          <div className="slds-page-header__col-details">
            <ul className="slds-page-header__detail-row">
              <li className="slds-page-header__detail-block"><div className="slds-text-title">One Time Total</div><div className="tot">{money(q.vlocity_cmt__EffectiveOneTimeTotal__c)}</div></li>
              <li className="slds-page-header__detail-block"><div className="slds-text-title">Monthly Total</div><div className="tot">{money(q.vlocity_cmt__EffectiveRecurringTotal__c)}</div></li>
              <li className="slds-page-header__detail-block"><div className="slds-text-title">Quote Total</div><div className="tot">{money(q.vlocity_cmt__EffectiveQuoteTotal__c)}</div></li>
              <li className="slds-page-header__detail-block"><div className="slds-text-title">Account</div><div className="tot small">{q.Account?.Name}</div></li>
            </ul>
          </div>
        </div>
      </div>

      {locked && (
        <div className="slds-notify slds-notify_alert slds-alert_warning lock" role="status" aria-live="polite">
          <Icon name="lock" size="small" className="slds-m-right_small" />
          <div className="slds-text-align_left"><b>Quote locked while a bulk price adjustment runs.</b>
            <div>{activeOp ? `${activeOp.Name} (${activeOp.Adjustment_Summary__c}) started by ${activeOp.Initiated_By__r?.Name ?? 'a user'} is ${activeOp.Status__c.toLowerCase()}. ` : ''}The quote and its lines are read-only for all users until it finishes — enforced on the server, not just on this screen. You can keep browsing; progress is shown in Pricing Controls.</div></div>
        </div>
      )}
      {error && <p className="slds-text-color_error slds-m-vertical_x-small">{error}</p>}

      <div className="body">
        <article className="slds-card main">
          <div className="slds-tabs_default slds-p-horizontal_small">
            <ul className="slds-tabs_default__nav" role="tablist">
              <li className={`slds-tabs_default__item ${tab === 'summary' ? 'slds-is-active' : ''}`}><a className="slds-tabs_default__link" role="tab" onClick={() => setTab('summary')}>Summary ({lines.length})</a></li>
              <li className={`slds-tabs_default__item ${tab === 'location' ? 'slds-is-active' : ''}`}><a className="slds-tabs_default__link" role="tab" onClick={() => setTab('location')}>Location ({locations.length})</a></li>
            </ul>
          </div>
          {tab === 'summary' ? (
            <>
              <div className="toolbar">
                <div className="slds-form-element slds-form-element_horizontal viewby"><label className="slds-form-element__label">View By</label>
                  <div className="slds-form-element__control"><div className="slds-select_container"><select className="slds-select" value={rootsOnly ? 'root' : 'all'} onChange={e => setRootsOnly(e.target.value === 'root')}><option value="root">Root products (as in summary)</option><option value="all">All lines incl. child items</option></select></div></div></div>
                <div className="slds-form-element search"><div className="slds-form-element__control slds-input-has-icon slds-input-has-icon_left">
                  <span className="slds-input__icon slds-input__icon_left"><Icon name="search" size="xx-small" /></span>
                  <input className="slds-input" type="search" placeholder="Search this list" value={search} onChange={e => setSearch(e.target.value)} /></div></div>
                <span className="slds-text-body_small slds-text-color_weak sel">{selected.length} selected</span>
                <button className="slds-button" onClick={() => setSelected([])}>Clear</button>
              </div>
              <div className="grid">
                <table className="slds-table slds-table_cell-buffer slds-table_bordered slds-table_fixed-layout slds-table_header-fixed_container" role="grid">
                  <thead><tr className="slds-line-height_reset">
                    <th style={{ width: '2.75rem' }}>{!locked && <div className="slds-checkbox"><input type="checkbox" id="sel-all" checked={allVisibleSelected} onChange={e => setSelected(s => e.target.checked ? [...new Set([...s, ...visible.map(l => l.id)])] : s.filter(id => !visible.some(l => l.id === id)))} /><label className="slds-checkbox__label" htmlFor="sel-all"><span className="slds-checkbox_faux" /><span className="slds-assistive-text">Select all</span></label></div>}</th>
                    <th style={{ width: '6rem' }}>Line</th><th style={{ width: '11rem' }}>Member/Group</th><th>Product Name</th><th style={{ width: '6rem' }}>Action</th>
                    <th className="r" style={{ width: '8rem' }}>Recurring Total</th><th className="r" style={{ width: '8rem' }}>One Time Total</th><th style={{ width: '17rem' }}>Pricing Status</th><th style={{ width: '14rem' }}>Child Lines Status</th></tr></thead>
                  <tbody>
                    {visible.map(l => (
                      <tr key={l.id} className={`slds-hint-parent ${l.status?.kind === 'run' ? 'row-run' : ''}`} aria-selected={selected.includes(l.id)}>
                        <td>{!locked && <div className="slds-checkbox"><input type="checkbox" id={`s-${l.id}`} checked={selected.includes(l.id)} onChange={e => setSelected(s => e.target.checked ? [...s, l.id] : s.filter(x => x !== l.id))} /><label className="slds-checkbox__label" htmlFor={`s-${l.id}`}><span className="slds-checkbox_faux" /><span className="slds-assistive-text">Select line {l.lineNumber}</span></label></div>}</td>
                        <td className={l.isChild ? 'child' : ''}>{l.lineNumber}</td>
                        <td className="slds-truncate" title={l.location}>{l.location}</td>
                        <td className={`slds-truncate ${l.isChild ? 'child' : ''}`} title={l.product}>{l.product}</td>
                        <td>{l.action}</td>
                        <td className="r">{money(l.recurringTotal)}</td><td className="r">{money(l.oneTimeTotal)}</td>
                        <td className="slds-truncate" title={l.status?.text}>
                          {l.status && <span className={`st st-${l.status.kind}`} onClick={() => setOpId(l.status!.operationId)}>
                            <Icon name={l.status.kind === 'ok' ? 'success' : l.status.kind === 'fail' ? 'warning' : l.status.kind === 'run' ? 'sync' : 'ban'} size="xx-small" variant={l.status.kind === 'ok' ? 'success' : l.status.kind === 'fail' ? 'warning' : 'default'} className="slds-m-right_xx-small" />
                            {l.status.kind === 'fail' ? 'Failed: ' : ''}{l.status.text}</span>}
                        </td>
                        <td className="slds-truncate slds-text-body_small" title={childLabel[l.id] || ''}>{l.isChild ? '' : childLabel[l.id]}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <table className="slds-table slds-table_cell-buffer slds-table_bordered">
              <thead><tr className="slds-line-height_reset"><th>Location</th><th className="r">Lines</th><th className="r">Monthly</th><th className="r">One Time</th><th className="r">Failed lines</th></tr></thead>
              <tbody>{locations.map(r => <tr key={r.location}><td>{r.location}</td><td className="r">{r.lines}</td><td className="r">{money(r.monthly)}</td><td className="r">{money(r.oneTime)}</td><td className="r">{r.failed}</td></tr>)}</tbody>
            </table>
          )}
        </article>

        {panel && (
          <article className="slds-card side">
            <div className="slds-card__header slds-grid"><header className="slds-media slds-media_center slds-has-flexi-truncate"><div className="slds-media__body"><h2 className="slds-card__header-title">Pricing Controls</h2></div></header>
              <button className="slds-button slds-button_icon" title="Close Pricing Controls" onClick={() => setPanel(false)}>✕</button></div>
            <div className="slds-card__body slds-card__body_inner">
              <div className="bap">
                <div className="slds-grid slds-grid_align-spread slds-grid_vertical-align-center">
                  <h3 className="slds-text-heading_small"><b>Bulk Adjust Price</b></h3>
                  <button className="slds-button slds-button_outline-brand" disabled={locked || selected.length === 0} onClick={() => setWizard(true)}>Apply Bulk Adjust Price</button>
                </div>
                <div className="slds-box slds-box_x-small slds-theme_info-light info"><Icon name="info" size="xx-small" className="slds-m-right_x-small" />Bulk Price Adjustment applies only to selected line items. {locked ? 'Locked while the current bulk operation runs.' : selected.length ? `${selected.length} line item(s) selected.` : 'Select line items in the Summary to enable Bulk Adjust Price.'}</div>
              </div>
              {opId && <div className="slds-box progress-box"><OperationPanel key={opId} operationId={opId} onStatusChange={load} onSelectOperation={setOpId} /></div>}
              {ctx.operations.length > 0 && (
                <div className="history">
                  <div className="slds-text-title_caps slds-m-bottom_x-small"><Icon name="clock" size="xx-small" className="slds-m-right_x-small" />Bulk operation history ({ctx.operations.length})</div>
                  {ctx.operations.map(o => (
                    <div key={o.Id} className={`hist ${o.Id === opId ? 'on' : ''}`} onClick={() => setOpId(o.Id)}>
                      <span>{o.Parent_Operation__c && <Icon name="levelDown" size="xx-small" className="slds-m-right_xx-small" />}<b>{o.Name}</b> <span className="slds-text-color_weak">{o.Adjustment_Summary__c}</span>
                        <div className="slds-text-body_small slds-text-color_weak">{o.Succeeded_Items__c ?? 0}/{o.Total_Items__c ?? 0} adjusted{o.Failed_Items__c ? ` · ${o.Failed_Items__c} failed` : ''}</div></span>
                      <span className={STATUS_PILL[o.Status__c]}>{o.Status__c}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </article>
        )}
      </div>

      {wizard && (
        <AdjustWizard quoteId={quoteId} lines={lines} selectedIds={selected} attributeLabels={ctx.attributeLabels ?? {}} maxItems={ctx.maxItems} onClose={() => setWizard(false)}
          onStarted={id => {
            setWizard(false); setSelected([]); setOpId(id);
            toast('Bulk price adjustment started. Progress, estimated completion and any failed lines are shown in Pricing Controls. The quote is locked for all users until it finishes.', 'success');
            notifyLightning({ type: 'operationStarted', operationId: id, quoteId });
            load();
          }} />
      )}
    </div>
  );
}
