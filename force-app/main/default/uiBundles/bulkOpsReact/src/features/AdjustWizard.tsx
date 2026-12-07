import { useMemo, useState } from 'react';
import { api, type Adjustment, type Spec } from '@/api/bulkOps';
import { Icon, ButtonIconInline } from '@/components/slds/Icon';
import type { LineVM } from './QuoteWorkspace';

type Props = { quoteId: string; lines: LineVM[]; selectedIds: string[]; attributeLabels: Record<string, string>; maxItems: number; onClose: () => void; onStarted: (operationId: string) => void };
const pretty = (code: string) => code.replace(/^(VEPC_|VPL_)?ATTR_/, '').split('_').map(w => w.charAt(0) + w.slice(1).toLowerCase()).join(' ');

export function AdjustWizard({ quoteId, lines, selectedIds, attributeLabels, maxItems, onClose, onStarted }: Props) {
  const [step, setStep] = useState(1);
  const [mode, setMode] = useState<'Standard' | 'Advanced'>('Standard');
  const [includeChildren, setIncludeChildren] = useState(false);
  /** every line in the bundles of the selected root lines (root + child items) */
  const candidates = useMemo(() => { const roots = new Set(selectedIds); return lines.filter(l => roots.has(l.id) || (l.rootId && roots.has(l.rootId))); }, [lines, selectedIds]);
  const roots = lines.filter(l => selectedIds.includes(l.id));
  const [advanced, setAdvanced] = useState<string[]>(() => candidates.map(l => l.id));
  const [product, setProduct] = useState('__all');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [chargeType, setChargeType] = useState<Spec['chargeType']>('OneTime');
  const [method, setMethod] = useState<Adjustment['method']>('Percent');
  const [direction, setDirection] = useState<Adjustment['direction']>('Discount');
  const [value, setValue] = useState('');
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]);
  const [demo, setDemo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const standardIds = includeChildren ? candidates.map(l => l.id) : selectedIds;
  const finalIds = mode === 'Standard' ? standardIds : advanced;
  const finalLines = lines.filter(l => finalIds.includes(l.id));
  const steps = mode === 'Advanced' ? 3 : 2;
  const current = mode === 'Advanced' ? step : step === 1 ? 1 : 2;
  const isAdjust = (step === 2 && mode === 'Standard') || step === 3;
  const over = finalIds.length > maxItems;
  const field = chargeType === 'OneTime' ? 'oneTimeCharge' : 'recurringCharge';
  const chargeName = chargeType === 'OneTime' ? 'one-time' : 'monthly';
  const applicable = finalLines.filter(l => Number(l[field]) > 0).length;
  const skipped = finalLines.length - applicable;

  // advanced grid
  const products = useMemo(() => {
    const m = new Map<string, { name: string; count: number; selected: number }>();
    candidates.forEach(l => { const r = m.get(l.product) ?? { name: l.product, count: 0, selected: 0 }; r.count++; if (advanced.includes(l.id)) r.selected++; m.set(l.product, r); });
    return [{ key: '__all', name: 'All products', count: candidates.length, selected: advanced.length }, ...[...m.values()].map(r => ({ key: r.name, ...r }))];
  }, [candidates, advanced]);
  const productLines = product === '__all' ? candidates : candidates.filter(l => l.product === product);
  const attrKeys = useMemo(() => product === '__all' ? [] : [...new Set(productLines.flatMap(l => Object.keys(l.attrs ?? {})))], [product, productLines]);
  const has = (v: unknown, q?: string) => !q || String(v ?? '').toLowerCase().includes(q.toLowerCase());
  const rows = productLines.filter(l => (!selectedOnly || advanced.includes(l.id)) && has(l.location, filters.loc) && has(l.lineNumber, filters.line) && has(l.product, filters.product) && attrKeys.every(k => has(l.attrs?.[k], filters[k])));
  const allVisible = rows.length > 0 && rows.every(r => advanced.includes(r.id));
  const setFilter = (k: string, v: string) => setFilters(f => ({ ...f, [k]: v }));

  const add = () => {
    const v = Number(value);
    if (!value || isNaN(v) || v <= 0) { setError('Enter a value greater than 0.'); return; }
    setError(undefined); setAdjustments(a => [...a, { method, direction, value: v }]); setValue('');
  };
  const save = async () => {
    setBusy(true); setError(undefined);
    try {
      // explicit line list: Standard = roots (+ child items when ticked); Advanced = exactly the chosen root/child lines
      const r = await api.start(quoteId, finalIds, { chargeType, selectionMode: mode, includeChildItems: false, adjustments }, demo);
      onStarted(r.operationId);
    } catch (e: any) { setError(e.message); }
    setBusy(false);
  };
  const seg = (on: boolean) => `slds-button ${on ? 'slds-button_brand' : 'slds-button_neutral'}`;
  const banner = mode === 'Standard'
    ? (includeChildren ? `${roots.length} Selected Quote Line Items + ${candidates.length - roots.length} child items` : `${roots.length} Selected Quote Line Items`)
    : `${advanced.length} of ${candidates.length} line items selected (root and child)`;

  return (
    <>
      <section role="dialog" aria-modal="true" aria-labelledby="bap-h" className="slds-modal slds-fade-in-open slds-modal_large">
        <div className="slds-modal__container">
          <button className="slds-button slds-button_icon slds-modal__close" onClick={onClose} title="Close"><span className="slds-assistive-text">Close</span>✕</button>
          <div className="slds-modal__header">
            <h1 id="bap-h" className="slds-modal__title">Bulk Adjust Price</h1>
            <p className="slds-m-top_x-small slds-text-color_weak">{step === 2 && mode === 'Advanced' ? 'Choose specific root and child line items using the attribute grid and filter as needed.' : 'Configure how the price adjustment applies to your selected line items.'}</p>
          </div>
          <div className="slds-modal__content slds-p-around_medium">
            <div className="slds-box slds-box_x-small slds-theme_shade slds-m-bottom_small slds-grid slds-grid_vertical-align-center">
              <Icon name="info" size="x-small" className="slds-m-right_x-small" /><b>{banner}</b>
            </div>

            {step === 1 && (
              <div className="slds-box slds-theme_shade">
                <div className="slds-text-title_bold slds-m-bottom_small slds-grid slds-grid_vertical-align-center"><Icon name="list" className="slds-m-right_x-small" />Selection Mode</div>
                <div className="slds-grid slds-gutters">
                  {([['Standard', 'Standard Selection', 'Apply adjustment to all selected root products.', 'multi'], ['Advanced', 'Advanced Selection', 'Choose specific child line items using attribute grid and filter as needed.', 'table']] as const).map(([k, t, d, ic]) => (
                    <div key={k} className="slds-col">
                      <button className={`mode ${mode === k ? 'on' : ''}`} onClick={() => setMode(k)}>
                        <Icon name={ic} size="small" className="slds-m-right_small" />
                        <span><b>{t}</b><br /><span className="slds-text-body_small slds-text-color_weak">{d}</span></span>
                      </button>
                    </div>
                  ))}
                </div>
                {mode === 'Standard' && (
                  <div className="slds-checkbox slds-m-top_small">
                    <input type="checkbox" id="kids" checked={includeChildren} onChange={e => setIncludeChildren(e.target.checked)} />
                    <label className="slds-checkbox__label" htmlFor="kids"><span className="slds-checkbox_faux" /><span className="slds-form-element__label">Add Adjustments to the child items of the parent child product line items</span></label>
                  </div>
                )}
              </div>
            )}

            {step === 2 && mode === 'Advanced' && (
              <div className="adv">
                <div className="adv-products">
                  <div className="adv-title">Product</div>
                  {products.map(p => (
                    <button key={p.key} className={`prod ${p.key === product ? 'on' : ''}`} onClick={() => { setProduct(p.key); setFilters({}); }}>
                      <span>{p.name}</span><span className="pcount">{p.selected}/{p.count}</span>
                    </button>
                  ))}
                </div>
                <div className="adv-grid">
                  <div className="adv-bar">
                    <span className="slds-text-body_small slds-text-color_weak">Showing {rows.length} line items</span>
                    <button className="slds-button" onClick={() => setSelectedOnly(v => !v)}>{selectedOnly ? `Show all (${candidates.length})` : `View Selected (${advanced.length})`}</button>
                  </div>
                  <div className="grid-wrap">
                    <table className="slds-table slds-table_cell-buffer slds-table_bordered">
                      <thead>
                        <tr className="slds-line-height_reset">
                          <th style={{ width: '2.5rem' }}><div className="slds-checkbox"><input type="checkbox" id="adv-all" checked={allVisible} onChange={e => setAdvanced(s => e.target.checked ? [...new Set([...s, ...rows.map(r => r.id)])] : s.filter(x => !rows.some(r => r.id === x)))} /><label className="slds-checkbox__label" htmlFor="adv-all"><span className="slds-checkbox_faux" /><span className="slds-assistive-text">Select all visible</span></label></div></th>
                          <th>Line</th><th>Member/Group</th>{product === '__all' && <th>Product</th>}
                          {attrKeys.map(k => <th key={k}>{attributeLabels[k] || pretty(k)}</th>)}
                          <th className="r">Monthly</th><th className="r">One Time</th>
                        </tr>
                        <tr>
                          <th />
                          <th><input className="slds-input fil" placeholder="Search" value={filters.line ?? ''} onChange={e => setFilter('line', e.target.value)} /></th>
                          <th><input className="slds-input fil" placeholder="Search Member/Group" value={filters.loc ?? ''} onChange={e => setFilter('loc', e.target.value)} /></th>
                          {product === '__all' && <th><input className="slds-input fil" placeholder="Search Product" value={filters.product ?? ''} onChange={e => setFilter('product', e.target.value)} /></th>}
                          {attrKeys.map(k => <th key={k}><input className="slds-input fil" placeholder="Search" value={filters[k] ?? ''} onChange={e => setFilter(k, e.target.value)} /></th>)}
                          <th /><th />
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map(l => (
                          <tr key={l.id}>
                            <td><div className="slds-checkbox"><input type="checkbox" id={`a-${l.id}`} checked={advanced.includes(l.id)} onChange={e => setAdvanced(s => e.target.checked ? [...s, l.id] : s.filter(x => x !== l.id))} /><label className="slds-checkbox__label" htmlFor={`a-${l.id}`}><span className="slds-checkbox_faux" /><span className="slds-assistive-text">Select</span></label></div></td>
                            <td className={l.isChild ? 'child' : ''}>{l.lineNumber}</td><td>{l.location}</td>
                            {product === '__all' && <td className={l.isChild ? 'child' : ''}>{l.product}</td>}
                            {attrKeys.map(k => <td key={k}>{l.attrs?.[k] === undefined ? '' : String(l.attrs[k])}</td>)}
                            <td className="r">{l.recurringLabel}</td><td className="r">{l.oneTimeLabel}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {isAdjust && (
              <div className="slds-box slds-theme_shade adj-box">
                <div className="slds-button-group" role="group">
                  <button className={seg(chargeType === 'OneTime')} onClick={() => setChargeType('OneTime')}>One Time</button>
                  <button className={seg(chargeType === 'Monthly')} onClick={() => setChargeType('Monthly')}>Monthly</button>
                </div>
                {adjustments.length > 0 && (
                  <div className="applied">
                    <div className="applied-title"><Icon name="moneybag" className="slds-m-right_x-small" />Applied Adjustments</div>
                    {adjustments.map((a, i) => (
                      <div key={i} className="applied-row">
                        <span>Price Adjustment<div className="slds-text-body_small slds-text-color_weak">{a.method === 'Absolute' ? 'Absolute Amount' : 'Percentage'} · {a.direction}</div></span>
                        <span><b>{a.direction === 'Upcharge' ? '+' : '−'}{a.method === 'Absolute' ? '€' + a.value : a.value + '%'}</b>
                          <button className="slds-button slds-button_icon slds-m-left_x-small" title="Remove" onClick={() => setAdjustments(x => x.filter((_, j) => j !== i))}>✕</button></span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="adj">
                  <div className="slds-text-title_bold">Price Adjustment</div>
                  <div className="slds-form-element"><label className="slds-form-element__label">Adjust By</label>
                    <div className="slds-select_container"><select className="slds-select" value={method} onChange={e => setMethod(e.target.value as Adjustment['method'])}><option value="Percent">Percentage</option><option value="Absolute">Absolute Amount</option></select></div></div>
                  <div className="slds-button-group" role="group">
                    <button className={seg(direction === 'Discount')} onClick={() => setDirection('Discount')}>Discount</button>
                    <button className={seg(direction === 'Upcharge')} onClick={() => setDirection('Upcharge')}>Upcharge</button>
                  </div>
                  <div className="slds-form-element"><label className="slds-form-element__label" htmlFor="val">{method === 'Percent' ? 'Value (%)' : 'Value (€)'}</label>
                    <input id="val" className="slds-input" type="number" step="0.01" value={value} onChange={e => setValue(e.target.value)} /></div>
                  <button className="slds-button slds-button_neutral" onClick={add}><ButtonIconInline name="add" />Add</button>
                </div>
                <p className="applic"><Icon name="info" size="xx-small" className="slds-m-right_xx-small" />
                  {applicable} of {finalLines.length} selected line(s) carry a {chargeName} charge and will be adjusted.{skipped ? ` ${skipped} line(s) without a ${chargeName} charge will be skipped as not applicable.` : ''}</p>
                <div className="demo slds-form-element">
                  <label className="slds-checkbox_toggle slds-grid">
                    <span className="slds-form-element__label slds-m-bottom_none">Demo: simulate transient lock errors on some lines (to show automatic + manual retry)</span>
                    <input type="checkbox" checked={demo} onChange={e => setDemo(e.target.checked)} />
                    <span className="slds-checkbox_faux_container"><span className="slds-checkbox_faux" /></span>
                  </label>
                </div>
              </div>
            )}
            {over && <p className="slds-text-color_error slds-m-top_small">{finalIds.length} lines exceeds the limit of {maxItems} lines per bulk operation.</p>}
            {error && <p className="slds-text-color_error slds-m-top_small">{error}</p>}
          </div>
          <div className="slds-modal__footer foot">
            <div>{step > 1 && <button className="slds-button slds-button_neutral" onClick={() => setStep(s => s - 1)}>Previous</button>}</div>
            <div className="dots" aria-label={`Step ${current} of ${steps}`}>{Array.from({ length: steps }, (_, i) => <span key={i} className={`stepdot ${i < current ? 'on' : ''}`} />)}</div>
            <div>{current < steps
              ? <button className="slds-button slds-button_brand" disabled={!finalIds.length} onClick={() => setStep(s => s + 1)}>Next</button>
              : <button className="slds-button slds-button_brand" disabled={busy || !adjustments.length || !finalIds.length || over || applicable === 0} onClick={save}>Save</button>}</div>
          </div>
        </div>
      </section>
      <div className="slds-backdrop slds-backdrop_open" role="presentation" />
    </>
  );
}
