import { LightningElement, api, track } from 'lwc';
import startAdjustment from '@salesforce/apex/BulkPriceAdjustmentService.startAdjustment';

const pretty = (code) => (code || '').replace(/^(VEPC_|VPL_)?ATTR_/, '').split('_').map((w) => w.charAt(0) + w.slice(1).toLowerCase()).join(' ');

export default class BulkOpsAdjustWizard extends LightningElement {
    @api quoteId;
    @api lines = [];           // all quote lines (view models incl. attrs, rootId, isChild)
    @api selectedIds = [];     // root lines selected in the summary grid
    @api attributeLabels = {};
    @api maxItems = 5000;
    step = 1;
    mode = 'Standard';
    includeChildren = false;
    @track advancedIds = [];
    activeProduct = '__all';
    @track filters = {};
    showSelectedOnly = false;
    chargeType = 'OneTime';
    method = 'Percent';
    direction = 'Discount';
    value;
    @track adjustments = [];
    injectDemo = false;
    busy = false;
    error;

    connectedCallback() { this.advancedIds = this.candidates.map((l) => l.Id); }

    // ---------- selection
    get roots() { return this.lines.filter((l) => this.selectedIds.includes(l.Id)); }
    /** every line in the bundles of the selected root lines (root + child items) */
    get candidates() {
        const roots = new Set(this.selectedIds);
        return this.lines.filter((l) => roots.has(l.Id) || (l.rootId && roots.has(l.rootId)));
    }
    get childCount() { return this.candidates.length - this.roots.length; }
    get standardIds() { return this.includeChildren ? this.candidates.map((l) => l.Id) : this.selectedIds; }
    get finalIds() { return this.mode === 'Standard' ? this.standardIds : this.advancedIds; }
    get finalLines() { const ids = new Set(this.finalIds); return this.lines.filter((l) => ids.has(l.Id)); }
    get bannerText() {
        if (this.mode === 'Standard') return this.includeChildren ? `${this.roots.length} Selected Quote Line Items + ${this.childCount} child items` : `${this.roots.length} Selected Quote Line Items`;
        return `${this.advancedIds.length} of ${this.candidates.length} line items selected (root and child)`;
    }

    // ---------- advanced grid
    get products() {
        const m = new Map();
        this.candidates.forEach((l) => {
            const r = m.get(l.product) || { name: l.product, count: 0, selected: 0 };
            r.count += 1; if (this.advancedIds.includes(l.Id)) r.selected += 1; m.set(l.product, r);
        });
        const all = { name: 'All products', key: '__all', count: this.candidates.length, selected: this.advancedIds.length };
        return [all, ...Array.from(m.values()).map((r) => ({ ...r, key: r.name }))]
            .map((r) => ({ ...r, cls: r.key === this.activeProduct ? 'prod on' : 'prod', label: `${r.selected}/${r.count}` }));
    }
    get productLines() { return this.activeProduct === '__all' ? this.candidates : this.candidates.filter((l) => l.product === this.activeProduct); }
    get attrKeys() {
        if (this.activeProduct === '__all') return [];
        const keys = new Set();
        this.productLines.forEach((l) => Object.keys(l.attrs || {}).forEach((k) => keys.add(k)));
        return Array.from(keys);
    }
    get attrColumns() { return this.attrKeys.map((k) => ({ key: k, label: (this.attributeLabels && this.attributeLabels[k]) || pretty(k), filter: this.filters[k] || '' })); }
    get baseFilters() { return { loc: this.filters.loc || '', line: this.filters.line || '', product: this.filters.product || '' }; }
    get gridRows() {
        const f = this.filters;
        const has = (v, q) => !q || String(v === undefined || v === null ? '' : v).toLowerCase().includes(q.toLowerCase());
        return this.productLines.filter((l) => (!this.showSelectedOnly || this.advancedIds.includes(l.Id))
            && has(l.location, f.loc) && has(l.lineNumber, f.line) && has(l.product, f.product)
            && this.attrKeys.every((k) => has((l.attrs || {})[k], f[k])))
            .map((l) => ({ ...l, checked: this.advancedIds.includes(l.Id), indentClass: l.isChild ? 'child' : '',
                cells: this.attrKeys.map((k) => ({ key: k, value: (l.attrs || {})[k] === undefined ? '' : String((l.attrs || {})[k]) })) }));
    }
    get allVisibleChecked() { const rows = this.gridRows; return rows.length > 0 && rows.every((r) => r.checked); }
    get viewSelectedLabel() { return this.showSelectedOnly ? `Show all (${this.candidates.length})` : `View Selected (${this.advancedIds.length})`; }
    get isAllProducts() { return this.activeProduct === '__all'; }
    pickProduct(e) { this.activeProduct = e.currentTarget.dataset.key; this.filters = {}; }
    handleFilter(e) { this.filters = { ...this.filters, [e.target.dataset.key]: e.target.value }; }
    toggleSelectedOnly() { this.showSelectedOnly = !this.showSelectedOnly; }
    toggleAdvanced(e) { const id = e.target.dataset.id; this.advancedIds = e.target.checked ? [...this.advancedIds, id] : this.advancedIds.filter((x) => x !== id); }
    toggleAllAdvanced(e) {
        const ids = this.gridRows.map((r) => r.Id);
        this.advancedIds = e.target.checked ? Array.from(new Set([...this.advancedIds, ...ids])) : this.advancedIds.filter((x) => !ids.includes(x));
    }

    // ---------- applicability (adjustment applies only to lines carrying the targeted charge)
    get chargeName() { return this.chargeType === 'OneTime' ? 'one-time' : 'monthly'; }
    get applicable() { const f = this.chargeType === 'OneTime' ? 'oneTimeCharge' : 'recurringCharge'; return this.finalLines.filter((l) => Number(l[f]) > 0); }
    get skipped() { return this.finalLines.length - this.applicable.length; }
    get applicabilityText() {
        return `${this.applicable.length} of ${this.finalLines.length} selected line(s) carry a ${this.chargeName} charge and will be adjusted.`
            + (this.skipped ? ` ${this.skipped} line(s) without a ${this.chargeName} charge will be skipped as not applicable.` : '');
    }
    get noneApplicable() { return this.finalLines.length > 0 && this.applicable.length === 0; }

    // ---------- steps
    get isStep1() { return this.step === 1; }
    get isAdvancedGrid() { return this.step === 2 && this.mode === 'Advanced'; }
    get isAdjust() { return (this.step === 2 && this.mode === 'Standard') || this.step === 3; }
    get steps() { return this.mode === 'Advanced' ? 3 : 2; }
    get current() { return this.mode === 'Advanced' ? this.step : (this.step === 1 ? 1 : 2); }
    get stepDots() { return Array.from({ length: this.steps }, (_, i) => ({ key: i, cls: i < this.current ? 'stepdot on' : 'stepdot' })); }
    get showPrevious() { return this.step > 1; }
    get isLast() { return this.current === this.steps; }
    get nextDisabled() { return this.finalIds.length === 0; }
    get saveDisabled() { return this.busy || this.adjustments.length === 0 || this.finalIds.length === 0 || this.overLimit || this.noneApplicable; }
    get overLimit() { return this.finalIds.length > this.maxItems; }
    get standardClass() { return this.mode === 'Standard' ? 'mode on' : 'mode'; }
    get advancedClass() { return this.mode === 'Advanced' ? 'mode on' : 'mode'; }
    get isStandard() { return this.mode === 'Standard'; }
    get oneTimeVariant() { return this.chargeType === 'OneTime' ? 'brand' : 'neutral'; }
    get monthlyVariant() { return this.chargeType === 'Monthly' ? 'brand' : 'neutral'; }
    get discountVariant() { return this.direction === 'Discount' ? 'brand' : 'neutral'; }
    get upchargeVariant() { return this.direction === 'Upcharge' ? 'brand' : 'neutral'; }
    get methodOptions() { return [{ label: 'Percentage', value: 'Percent' }, { label: 'Absolute Amount', value: 'Absolute' }]; }
    get valueLabel() { return this.method === 'Percent' ? 'Value (%)' : 'Value (€)'; }
    get hasAdjustments() { return this.adjustments.length > 0; }
    get adjustmentRows() {
        return this.adjustments.map((a, i) => ({ key: i, idx: i, label: `${a.direction === 'Upcharge' ? '+' : '−'}${a.method === 'Absolute' ? '€' + a.value : a.value + '%'}`, type: `${a.method === 'Absolute' ? 'Absolute Amount' : 'Percentage'} · ${a.direction}` }));
    }

    pickStandard() { this.mode = 'Standard'; }
    pickAdvanced() { this.mode = 'Advanced'; }
    toggleChildren(e) { this.includeChildren = e.target.checked; }
    next() { this.step += 1; }
    previous() { this.step -= 1; }
    setOneTime() { this.chargeType = 'OneTime'; }
    setMonthly() { this.chargeType = 'Monthly'; }
    setDiscount() { this.direction = 'Discount'; }
    setUpcharge() { this.direction = 'Upcharge'; }
    handleMethod(e) { this.method = e.detail.value; }
    handleValue(e) { this.value = e.target.value; }
    toggleDemo(e) { this.injectDemo = e.target.checked; }
    add() {
        const v = Number(this.value);
        if (!this.value || isNaN(v) || v <= 0) { this.error = 'Enter a value greater than 0.'; return; }
        this.error = undefined;
        this.adjustments = [...this.adjustments, { method: this.method, direction: this.direction, value: v }];
        this.value = undefined;
    }
    remove(e) { const i = Number(e.currentTarget.dataset.idx); this.adjustments = this.adjustments.filter((_, j) => j !== i); }
    close() { this.dispatchEvent(new CustomEvent('close')); }

    async save() {
        this.busy = true; this.error = undefined;
        try {
            // explicit line list: Standard = roots (+ children when ticked); Advanced = exactly the chosen root/child lines
            const spec = { chargeType: this.chargeType, selectionMode: this.mode, includeChildItems: false, adjustments: this.adjustments };
            const operationId = await startAdjustment({ quoteId: this.quoteId, lineItemIds: this.finalIds, specJson: JSON.stringify(spec), injectDemoFailures: this.injectDemo });
            this.dispatchEvent(new CustomEvent('started', { detail: { operationId } }));
        } catch (e) {
            this.error = (e && e.body && e.body.message) || e.message;
        }
        this.busy = false;
    }
}
