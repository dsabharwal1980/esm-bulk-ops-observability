import { useMemo, useState } from 'react';
import { api, type OperationDetail, type Spec } from '@/api/bulkOps';
import { money, describeSpec } from '@/lib/format';
import { useToast } from '@/components/slds/Toast';

const CAT_PILL: Record<string, string> = { 'Business Rule': 'pill pill_warning', Transient: 'pill pill_info', 'Engine Error': 'pill pill_error' };

export function RetryModal({ detail, onClose, onStarted }: { detail: OperationDetail; onClose: () => void; onStarted: (childId: string) => void }) {
  const op = detail.operation;
  const original: Spec = useMemo(() => { try { return JSON.parse(op.Request_Spec__c || ''); } catch { return { chargeType: 'Monthly', adjustments: [] }; } }, [op.Request_Spec__c]);
  const [edit, setEdit] = useState(false);
  const [spec, setSpec] = useState<Spec>(original);
  const effective = edit ? spec : original;
  const key = effective.chargeType === 'OneTime' ? 'oneTime' : 'monthly';
  const failed = detail.items.filter(i => i.Status__c === 'Failed' && !(detail.retriedLines || {})[i.Quote_Line_Item_Id__c]);
  const [selected, setSelected] = useState<string[]>(() => failed.filter(i => {
    const cur = detail.currentPrices[i.Quote_Line_Item_Id__c]?.[original.chargeType === 'OneTime' ? 'oneTime' : 'monthly'];
    if (cur == null || Number(cur) === 0) return false;
    const after = original.adjustments.reduce((p, a) => { const sv = a.direction === 'Upcharge' ? a.value : -a.value; return a.method === 'Absolute' ? p + sv : p * (1 + sv / 100); }, Number(cur));
    return after >= 0;
  }).map(i => i.Id));
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const adj = spec.adjustments[0] || { method: 'Percent', direction: 'Discount', value: 0 };
  const setAdj = (patch: Partial<typeof adj>) => setSpec(s => ({ ...s, adjustments: [{ ...adj, ...patch } as Spec['adjustments'][number]] }));

  const confirm = async () => {
    setBusy(true);
    try {
      const r = await api.retry(op.Id, selected, edit ? spec : undefined);
      toast(`Retry started: only the ${selected.length} selected failed line(s) are re-processed in a new operation.`, 'success');
      onStarted(r.operationId);
    } catch (e: any) { toast(e.message, 'error'); }
    setBusy(false);
  };

  return (
    <>
      <section role="dialog" aria-modal="true" aria-labelledby="retry-h" className="slds-modal slds-fade-in-open slds-modal_medium">
        <div className="slds-modal__container">
          <button className="slds-button slds-button_icon slds-modal__close" onClick={onClose} title="Close"><span className="slds-assistive-text">Close</span>✕</button>
          <div className="slds-modal__header">
            <h1 id="retry-h" className="slds-modal__title slds-hyphenate">Retry failed lines · {op.Name}</h1>
            <p className="slds-m-top_x-small slds-text-color_weak">Creates a new operation (new transaction log) containing only the lines you select. Lines that already succeeded are not touched.</p>
          </div>
          <div className="slds-modal__content slds-p-around_medium">
            <div className="retry-spec">
              <span>Adjustment: <b>{describeSpec(effective)}</b></span>
              <div className="slds-form-element">
                <label className="slds-checkbox_toggle slds-grid">
                  <span className="slds-form-element__label slds-m-bottom_none">Edit adjustment for this retry</span>
                  <input type="checkbox" checked={edit} onChange={e => setEdit(e.target.checked)} />
                  <span className="slds-checkbox_faux_container"><span className="slds-checkbox_faux" /></span>
                </label>
              </div>
            </div>
            {edit && (
              <div className="slds-grid slds-gutters slds-m-bottom_small">
                <div className="slds-col"><label className="slds-form-element__label">Charge</label><div className="slds-select_container"><select className="slds-select" value={spec.chargeType} onChange={e => setSpec(s => ({ ...s, chargeType: e.target.value as Spec['chargeType'] }))}><option value="Monthly">Monthly</option><option value="OneTime">One Time</option></select></div></div>
                <div className="slds-col"><label className="slds-form-element__label">Adjust by</label><div className="slds-select_container"><select className="slds-select" value={adj.method} onChange={e => setAdj({ method: e.target.value as 'Percent' | 'Absolute' })}><option value="Percent">Percentage</option><option value="Absolute">Amount</option></select></div></div>
                <div className="slds-col"><label className="slds-form-element__label">Type</label><div className="slds-select_container"><select className="slds-select" value={adj.direction} onChange={e => setAdj({ direction: e.target.value as 'Discount' | 'Upcharge' })}><option>Discount</option><option>Upcharge</option></select></div></div>
                <div className="slds-col"><label className="slds-form-element__label">Value</label><input className="slds-input" type="number" step="0.01" value={adj.value} onChange={e => setAdj({ value: Number(e.target.value) })} /></div>
              </div>
            )}
            <table className="slds-table slds-table_cell-buffer slds-table_bordered">
              <thead><tr className="slds-line-height_reset"><th /><th>Line</th><th>Failure reason</th><th>Category</th><th className="r">Price now</th><th>Since failure</th><th>Expected on retry</th></tr></thead>
              <tbody>
                {failed.map(i => {
                  const cur = detail.currentPrices[i.Quote_Line_Item_Id__c]?.[key];
                  const changed = i.Before_Value__c != null && cur != null && Number(cur) !== Number(i.Before_Value__c);
                  const after = cur == null ? null : effective.adjustments.reduce((p, a) => { const sv = a.direction === 'Upcharge' ? a.value : -a.value; return a.method === 'Absolute' ? p + sv : p * (1 + sv / 100); }, Number(cur));
                  const [pred, cls] = cur == null ? ['Line no longer exists', 'pill pill_error'] : Number(cur) === 0 ? ['Not applicable — no charge to adjust', 'pill pill_warning']
                    : after !== null && after < 0 ? [`Will fail again — price would be ${money(after)}`, 'pill pill_warning']
                    : i.Error_Category__c === 'Transient' ? ['Likely to succeed', 'pill pill_success'] : i.Error_Category__c === 'Business Rule' ? ['Likely to succeed with this adjustment', 'pill pill_success'] : ['May succeed — engine error', 'pill pill_info'];
                  return (
                    <tr key={i.Id}>
                      <td><div className="slds-checkbox"><input type="checkbox" id={`r-${i.Id}`} checked={selected.includes(i.Id)} onChange={e => setSelected(s => e.target.checked ? [...s, i.Id] : s.filter(x => x !== i.Id))} /><label className="slds-checkbox__label" htmlFor={`r-${i.Id}`}><span className="slds-checkbox_faux" /><span className="slds-assistive-text">Select line</span></label></div></td>
                      <td><b>{i.Line_Number__c}</b><div className="slds-text-body_small slds-text-color_weak">{i.Product_Name__c}</div></td>
                      <td className="slds-cell-wrap">{i.Error_Message__c}</td>
                      <td><span className={CAT_PILL[i.Error_Category__c || ''] || 'pill'}>{i.Error_Category__c}</span></td>
                      <td className="r">{cur == null ? '—' : money(Number(cur))}</td>
                      <td className={changed ? 'stale' : ''}>{changed ? 'Price changed since failure' : 'Unchanged'}</td>
                      <td><span className={cls}>{pred}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="slds-modal__footer">
            <button className="slds-button slds-button_neutral" onClick={onClose}>Cancel</button>
            <button className="slds-button slds-button_brand" disabled={busy || selected.length === 0} onClick={confirm}>Retry {selected.length} line{selected.length === 1 ? '' : 's'}</button>
          </div>
        </div>
      </section>
      <div className="slds-backdrop slds-backdrop_open" role="presentation" />
    </>
  );
}
