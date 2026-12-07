import { LightningElement, api, track } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { subscribe, unsubscribe, onError } from 'lightning/empApi';
import getOperation from '@salesforce/apex/BulkPriceAdjustmentService.getOperation';
import pauseOperation from '@salesforce/apex/BulkPriceAdjustmentService.pauseOperation';
import resumeOperation from '@salesforce/apex/BulkPriceAdjustmentService.resumeOperation';
import cancelOperation from '@salesforce/apex/BulkPriceAdjustmentService.cancelOperation';
import retryFailed from '@salesforce/apex/BulkPriceAdjustmentService.retryFailedWithOverrides';
import forceRelease from '@salesforce/apex/BulkPriceAdjustmentService.forceRelease';

const ACTIVE = ['Queued', 'Running', 'Paused', 'Cancelling'];
const CHANNEL = '/event/Bulk_Operation_Event__e';
const STATUS_CLASS = {
    Queued: 'pill pill_neutral', Running: 'pill pill_info', Paused: 'pill pill_warning', Cancelling: 'pill pill_warning',
    Completed: 'pill pill_success', 'Partially Completed': 'pill pill_warning', Failed: 'pill pill_error', Cancelled: 'pill pill_neutral'
};
const CAT_CLASS = { 'Business Rule': 'pill pill_warning', Transient: 'pill pill_info', 'Engine Error': 'pill pill_error' };

export default class BulkOpsProgress extends LightningElement {
    @api compact = false;
    _operationId;
    @track data;
    error;
    now = Date.now();
    busy = false;
    activeTab = 'failed';
    showRetry = false;
    showCancel = false;
    @track lineEdits = {}; // failed item id -> { method, direction, value } edited for that line only
    editingLine;
    @track retrySelection = [];
    editAdjustment = false;
    @track retrySpec;
    showTechnical = {};
    lastStatus;
    pollTimer; clockTimer; subscription;

    @api get operationId() { return this._operationId; }
    set operationId(v) {
        if (v === this._operationId) return;
        this._operationId = v;
        this.data = undefined;
        this.lastStatus = undefined;
        if (v) this.load();
    }
    @api recordId; // when placed on the Bulk Operation record page
    @api refresh() { return this.load(); }

    connectedCallback() {
        if (!this._operationId && this.recordId) this.operationId = this.recordId;
        this.clockTimer = setInterval(() => { this.now = Date.now(); }, 1000);
        onError(() => {});
        subscribe(CHANNEL, -1, (msg) => {
            const p = msg && msg.data && msg.data.payload;
            if (p && p.Operation_Id__c && this._operationId && p.Operation_Id__c.substring(0, 15) === String(this._operationId).substring(0, 15)) this.load();
        }).then((s) => { this.subscription = s; }).catch(() => {});
    }
    disconnectedCallback() {
        clearInterval(this.clockTimer); clearTimeout(this.pollTimer);
        if (this.subscription) unsubscribe(this.subscription, () => {});
    }

    async load() {
        if (!this._operationId) return;
        clearTimeout(this.pollTimer);
        try {
            const res = await getOperation({ operationId: this._operationId });
            this.data = res;
            this.error = undefined;
            const st = res.operation.Status__c;
            if (this.lastStatus && this.lastStatus !== st) {
                this.dispatchEvent(new CustomEvent('statuschange', { detail: { operationId: this._operationId, status: st, active: ACTIVE.includes(st) } }));
            }
            if (!this.lastStatus) this.activeTab = (res.operation.Failed_Items__c > 0 || !ACTIVE.includes(st)) ? 'failed' : 'all';
            this.lastStatus = st;
            if (ACTIVE.includes(st)) this.pollTimer = setTimeout(() => this.load(), 2500); // fallback if events are delayed
        } catch (e) {
            this.error = this.msg(e);
        }
    }

    // ---------- derived view model
    get op() { return this.data ? this.data.operation : null; }
    get hasOp() { return !!this.op; }
    get isActive() { return this.op && ACTIVE.includes(this.op.Status__c); }
    get statusClass() { return this.op ? STATUS_CLASS[this.op.Status__c] || 'pill' : 'pill'; }
    get total() { return this.op ? this.op.Total_Items__c || 0 : 0; }
    get succeeded() { return this.op ? this.op.Succeeded_Items__c || 0 : 0; }
    get failed() { return this.op ? this.op.Failed_Items__c || 0 : 0; }
    get notProcessed() { return this.op ? this.op.Not_Processed_Items__c || 0 : 0; }
    get notApplicable() { return this.op ? this.op.Not_Applicable_Items__c || 0 : 0; }
    get hasNotApplicable() { return this.notApplicable > 0; }
    // progress is measured over the lines the adjustment applies to; not-applicable lines are reported separately
    get applicable() { return Math.max(0, this.total - this.notApplicable); }
    get pending() { return Math.max(0, this.applicable - this.succeeded - this.failed - this.notProcessed); }
    get processed() { return this.succeeded + this.failed; }
    get percent() { return this.applicable ? Math.round(((this.processed + this.notProcessed) / this.applicable) * 100) : 100; }
    get okWidth() { return `width:${this.applicable ? (this.succeeded / this.applicable) * 100 : 0}%`; }
    get failWidth() { return `width:${this.applicable ? (this.failed / this.applicable) * 100 : 0}%`; }
    get npWidth() { return `width:${this.applicable ? (this.notProcessed / this.applicable) * 100 : 0}%`; }
    get naLabel() {
        const c = this.spec.chargeType === 'OneTime' ? 'one-time' : 'monthly';
        return `${this.notApplicable} line${this.notApplicable === 1 ? '' : 's'} skipped – no ${c} charge to adjust (not applicable)`;
    }
    // root vs child lines (child lines have a dotted line number, e.g. 0001.0002)
    get breakdown() {
        const mk = (label, list) => {
            const c = (st) => list.filter((i) => i.Status__c === st).length;
            const parts = [];
            if (c('Succeeded')) parts.push(`${c('Succeeded')} adjusted`);
            if (c('Failed')) parts.push(`${c('Failed')} failed`);
            if (c('Pending')) parts.push(`${c('Pending')} pending`);
            if (c('Not Processed')) parts.push(`${c('Not Processed')} not processed`);
            if (c('Not Applicable')) parts.push(`${c('Not Applicable')} not applicable`);
            return { label, total: list.length, text: parts.join(' · ') || '—' };
        };
        const isChild = (i) => String(i.Line_Number__c || '').includes('.');
        const roots = this.items.filter((i) => !isChild(i)), kids = this.items.filter(isChild);
        const out = [];
        if (roots.length) out.push({ key: 'r', ...mk('Root lines', roots) });
        if (kids.length) out.push({ key: 'c', ...mk('Child lines', kids) });
        return out;
    }
    get hasBreakdown() { return this.breakdown.length > 1; }
    get autoPauseReason() { return this.op && this.op.Status__c === 'Paused' && this.op.Last_Error__c ? this.op.Last_Error__c : null; }
    get hasNotProcessed() { return this.notProcessed > 0; }
    get startedLabel() { return this.op && this.op.Started_At__c ? this.time(this.op.Started_At__c) : '—'; }
    get elapsedLabel() {
        if (!this.op) return '—';
        const start = new Date(this.op.Started_At__c || this.op.CreatedDate).getTime();
        const end = this.op.Completed_At__c ? new Date(this.op.Completed_At__c).getTime() : this.now;
        return this.duration(Math.max(0, (end - start) / 1000));
    }
    get avgLabel() { return this.op && this.op.Avg_Seconds_Per_Item__c ? `${this.op.Avg_Seconds_Per_Item__c}s / line` : 'measuring…'; }
    get etaLabel() {
        if (!this.op) return '—';
        if (this.op.Completed_At__c) return `Finished ${this.time(this.op.Completed_At__c)}`;
        if (this.op.Status__c === 'Paused') return 'Paused — resumes on request';
        if (!this.op.Estimated_Completion__c) return 'Calculating…';
        const left = (new Date(this.op.Estimated_Completion__c).getTime() - this.now) / 1000;
        return `${this.time(this.op.Estimated_Completion__c)} · ${left > 5 ? 'about ' + this.duration(left) + ' left' : 'finishing'}`;
    }
    get etaHint() {
        if (!this.op || this.op.Completed_At__c) return '';
        return this.op.Avg_Seconds_Per_Item__c ? `Based on ${this.avgLabel} × ${this.pending} pending` : 'Initial estimate from a 3s/line baseline; refines after the first lines';
    }
    get summary() { return this.op ? this.op.Adjustment_Summary__c : ''; }
    get parentName() { return this.op && this.op.Parent_Operation__r ? this.op.Parent_Operation__r.Name : null; }
    get children() { return this.data ? this.data.children || [] : []; }
    get hasChildren() { return this.children.length > 0; }
    get stalled() { return this.data && this.data.stalled; }

    get canPause() { return this.op && (this.op.Status__c === 'Running' || this.op.Status__c === 'Queued'); }
    get canResume() { return this.op && this.op.Status__c === 'Paused'; }
    get canCancel() { return this.op && ACTIVE.includes(this.op.Status__c) && this.op.Status__c !== 'Cancelling'; }
    get retriedLines() { return (this.data && this.data.retriedLines) || {}; }
    get openFailedItems() { return this.failedItems.filter((i) => !i.retriedIn); }
    get canRetry() { return this.op && !ACTIVE.includes(this.op.Status__c) && this.openFailedItems.length > 0; }
    get canExport() { return this.failed > 0; }
    get retryLabel() { return `Retry failed (${this.openFailedItems.length})`; }
    get notActionable() { return !this.canPause && !this.canResume && !this.canCancel && !this.canRetry && !this.canExport && !this.stalled; }

    get items() { return this.data ? this.data.items : []; }
    get failedItems() {
        return this.items.filter((i) => i.Status__c === 'Failed').map((i) => ({
            ...i, catClass: CAT_CLASS[i.Error_Category__c] || 'pill', retries: i.Retry_Count__c || 0,
            showTech: !!this.showTechnical[i.Id], hasTech: !!i.Technical_Error__c, before: this.money(i.Before_Value__c),
            retriedIn: this.retriedLines[i.Quote_Line_Item_Id__c] || null
        }));
    }
    get hasFailed() { return this.failedItems.length > 0; }
    get failedTabLabel() { return `Failed lines (${this.failed})`; }
    get allTabLabel() { return `All lines (${this.total})`; }
    get allRows() {
        return this.items.map((i) => ({
            ...i, statusClass: i.Status__c === 'Succeeded' ? 'pill pill_success' : i.Status__c === 'Failed' ? 'pill pill_error' : i.Status__c === 'Pending' ? 'pill pill_neutral' : i.Status__c === 'Not Applicable' ? 'pill pill_neutral' : 'pill',
            beforeLabel: this.money(i.Before_Value__c), afterLabel: i.After_Value__c != null ? this.money(i.After_Value__c) : '—',
            reason: i.Error_Message__c || (i.Status__c === 'Pending' && this.isActive ? 'Waiting…' : '')
        }));
    }
    get logRows() {
        const log = (this.data && this.data.log) || [];
        const pick = (ev) => {
            const e = (ev || '').toLowerCase();
            if (e.startsWith('created')) return ['utility:add', 'tl tl-neutral'];
            if (e.startsWith('paused automatically')) return ['utility:lock', 'tl tl-warn'];
            if (e.startsWith('paused')) return ['utility:pause', 'tl tl-warn'];
            if (e.startsWith('started') || e.startsWith('resumed')) return ['utility:play', 'tl tl-info'];
            if (e.startsWith('cancel') || e.startsWith('lock force')) return ['utility:close', 'tl tl-neutral'];
            if (e.startsWith('completed')) return ['utility:success', 'tl tl-ok'];
            if (e.startsWith('partially')) return ['utility:warning', 'tl tl-warn'];
            if (e.startsWith('failed')) return ['utility:error', 'tl tl-err'];
            if (e.includes('retry') || e.startsWith('per-line')) return ['utility:refresh', 'tl tl-info'];
            return ['utility:info', 'tl tl-neutral'];
        };
        return log.slice().reverse().map((e, idx) => {
            const [icon, cls] = pick(e.event);
            return { key: idx, time: this.time(e.ts, true), date: new Date(e.ts).toLocaleDateString([], { day: '2-digit', month: 'short' }), event: e.event, actor: e.actor, detail: e.detail, icon, cls };
        });
    }
    get logTabLabel() { return `Lifecycle (${(this.data && this.data.log && this.data.log.length) || 0})`; }

    // ---------- retry
    get spec() { try { return JSON.parse(this.op.Request_Spec__c); } catch (e) { return { chargeType: 'Monthly', adjustments: [] }; } }
    get retryRows() {
        const prices = (this.data && this.data.currentPrices) || {};
        const base = this.editAdjustment && this.retrySpec ? this.retrySpec : this.spec;
        const key = base.chargeType === 'OneTime' ? 'oneTime' : 'monthly';
        return this.openFailedItems.map((i) => {
            const own = this.lineEdits[i.Id];
            const spec = own ? { ...base, adjustments: [own] } : base;
            const cur = prices[i.Quote_Line_Item_Id__c] ? prices[i.Quote_Line_Item_Id__c][key] : null;
            const changed = i.Before_Value__c != null && cur != null && Number(cur) !== Number(i.Before_Value__c);
            let prediction, predClass;
            if (cur === null || cur === undefined) { prediction = 'Line no longer exists'; predClass = 'pill pill_error'; }
            else if (Number(cur) === 0) { prediction = 'Not applicable — no charge to adjust'; predClass = 'pill pill_warning'; }
            else if (this.predictAfter(cur, spec) < 0) { prediction = `Will fail again — price would be ${this.money(this.predictAfter(cur, spec))}`; predClass = 'pill pill_warning'; }
            else if (i.Error_Category__c === 'Business Rule') { prediction = 'Likely to succeed with this adjustment'; predClass = 'pill pill_success'; }
            else if (i.Error_Category__c === 'Transient') { prediction = 'Likely to succeed'; predClass = 'pill pill_success'; }
            else { prediction = 'May succeed — engine error'; predClass = 'pill pill_info'; }
            const after = cur == null ? null : this.predictAfter(cur, spec);
            return { ...i, current: cur == null ? '—' : this.money(cur), staleness: changed ? 'Price changed since failure' : 'Unchanged', staleClass: changed ? 'stale' : '',
                prediction, predClass, checked: this.retrySelection.includes(i.Id), editKey: i.Id + '-edit',
                adjLabel: this.describeAdj(spec.adjustments), edited: !!own, isEditing: this.editingLine === i.Id,
                afterLabel: after == null ? '—' : this.money(after), edit: own || (spec.adjustments && spec.adjustments[0]) || {} };
        });
    }
    get retryCount() { return this.retrySelection.length; }
    get retryButtonLabel() { return `Retry ${this.retryCount} line${this.retryCount === 1 ? '' : 's'}`; }
    get retryDisabled() { return this.retryCount === 0 || this.busy; }
    get retrySummary() { return this.editAdjustment && this.retrySpec ? this.describe(this.retrySpec) : this.summary; }
    get retryChargeOptions() { return [{ label: 'Monthly', value: 'Monthly' }, { label: 'One Time', value: 'OneTime' }]; }
    get methodOptions() { return [{ label: 'Percentage', value: 'Percent' }, { label: 'Amount', value: 'Absolute' }]; }
    get directionOptions() { return [{ label: 'Discount', value: 'Discount' }, { label: 'Upcharge', value: 'Upcharge' }]; }
    get retryAdj() { return this.retrySpec && this.retrySpec.adjustments[0] ? this.retrySpec.adjustments[0] : {}; }

    openRetry() {
        const prices = (this.data && this.data.currentPrices) || {};
        const key = this.spec.chargeType === 'OneTime' ? 'oneTime' : 'monthly';
        this.retrySelection = this.openFailedItems.filter((i) => {
            const cur = prices[i.Quote_Line_Item_Id__c] ? prices[i.Quote_Line_Item_Id__c][key] : null;
            return cur != null && Number(cur) !== 0 && this.predictAfter(cur, this.spec) >= 0; // pre-select lines that can succeed
        }).map((i) => i.Id);
        this.retrySpec = JSON.parse(JSON.stringify(this.spec));
        this.editAdjustment = false;
        this.lineEdits = {};
        this.editingLine = undefined;
        this.showRetry = true;
    }
    closeRetry() { this.showRetry = false; }
    toggleRetryRow(e) {
        const id = e.target.dataset.id;
        this.retrySelection = e.target.checked ? [...this.retrySelection, id] : this.retrySelection.filter((x) => x !== id);
    }
    toggleEdit(e) { this.editAdjustment = e.target.checked; }
    handleRetrySpec(e) {
        const f = e.target.dataset.field;
        const spec = JSON.parse(JSON.stringify(this.retrySpec));
        if (f === 'chargeType') spec.chargeType = e.detail.value;
        else { spec.adjustments = [{ ...(spec.adjustments[0] || { method: 'Percent', direction: 'Discount', value: 0 }), [f]: f === 'value' ? Number(e.target.value) : e.detail.value }]; }
        this.retrySpec = spec;
    }
    // per-line edit: "go back to the adjustment of that specific line" inside the retry dialog
    editLine(e) {
        const id = e.currentTarget.dataset.id;
        if (!this.lineEdits[id]) {
            const base = this.editAdjustment && this.retrySpec ? this.retrySpec : this.spec;
            this.lineEdits = { ...this.lineEdits, [id]: { ...((base.adjustments && base.adjustments[0]) || { method: 'Percent', direction: 'Discount', value: 0 }) } };
        }
        this.editingLine = this.editingLine === id ? undefined : id;
        if (!this.retrySelection.includes(id)) this.retrySelection = [...this.retrySelection, id];
    }
    handleLineEdit(e) {
        const id = e.target.dataset.id, f = e.target.dataset.field;
        const v = f === 'value' ? Number(e.target.value) : e.detail.value;
        this.lineEdits = { ...this.lineEdits, [id]: { ...this.lineEdits[id], [f]: v } };
    }
    resetLineEdit(e) {
        const id = e.currentTarget.dataset.id;
        const next = { ...this.lineEdits }; delete next[id];
        this.lineEdits = next; this.editingLine = undefined;
    }
    doneLineEdit() { this.editingLine = undefined; }
    get editedCount() { return Object.keys(this.lineEdits).filter((id) => this.retrySelection.includes(id)).length; }
    get hasLineEdits() { return this.editedCount > 0; }

    async confirmRetry() {
        this.busy = true;
        try {
            const overrides = {};
            Object.keys(this.lineEdits).filter((id) => this.retrySelection.includes(id)).forEach((id) => { overrides[id] = [this.lineEdits[id]]; });
            const childId = await retryFailed({ operationId: this._operationId, itemIds: this.retrySelection,
                specJsonOverride: this.editAdjustment ? JSON.stringify(this.retrySpec) : null,
                lineOverridesJson: Object.keys(overrides).length ? JSON.stringify(overrides) : null });
            this.showRetry = false;
            this.toast('Retry started', `Only the ${this.retryCount} selected failed line(s) are being re-processed in a new operation.`, 'success');
            this.dispatchEvent(new CustomEvent('operationstarted', { detail: { operationId: childId } }));
            this.operationId = childId;
        } catch (e) { this.toast('Retry failed to start', this.msg(e), 'error'); }
        this.busy = false;
    }

    // ---------- commands
    async doPause() { await this.run(pauseOperation, 'Pausing — the line in progress will finish first.'); }
    async doResume() { await this.run(resumeOperation, 'Resumed.'); }
    doCancel() { this.showCancel = true; }
    closeCancel() { this.showCancel = false; }
    async confirmCancel() { this.showCancel = false; await this.run(cancelOperation, 'Cancelling — lines already adjusted are kept.'); }
    get cancelAppliedText() { return `${this.succeeded} line${this.succeeded === 1 ? ' is' : 's are'} already adjusted and will stay changed (nothing is rolled back).`; }
    get cancelPendingText() { return `${this.pending} pending line${this.pending === 1 ? '' : 's'} will not be processed and will be marked "Not processed". You can retry them later as a new operation.`; }
    get cancelFailedText() { return this.failed ? `${this.failed} failed line${this.failed === 1 ? '' : 's'} stay failed and can be retried.` : ''; }
    async doForceRelease() { await this.run(forceRelease, 'Stalled operation stopped and quote unlocked.'); }
    async run(fn, okMsg) {
        this.busy = true;
        try { await fn({ operationId: this._operationId }); this.toast(okMsg, '', 'info'); await this.load(); }
        catch (e) { this.toast('Action failed', this.msg(e), 'error'); }
        this.busy = false;
    }
    toggleTech(e) { const id = e.currentTarget.dataset.id; this.showTechnical = { ...this.showTechnical, [id]: !this.showTechnical[id] }; }
    handleTab(e) { this.activeTab = e.target.value; }
    openParent() { if (this.op.Parent_Operation__c) this.navigateOp(this.op.Parent_Operation__c); }
    openChild(e) { this.navigateOp(e.currentTarget.dataset.id); }
    navigateOp(id) {
        this.dispatchEvent(new CustomEvent('selectoperation', { detail: { operationId: id } }));
        this.operationId = id;
    }
    exportCsv() {
        const esc = (v) => `"${String(v === undefined || v === null ? '' : v).replace(/"/g, '""')}"`;
        const rows = [['Bulk Operation', 'Line', 'Product', 'Location', 'Category', 'Failure reason', 'Retries', 'Before', 'Processed at', 'Technical error', 'Quote Line Item Id']]
            .concat(this.items.filter((i) => i.Status__c === 'Failed').map((i) => [this.op.Name, i.Line_Number__c, i.Product_Name__c, i.Location__c, i.Error_Category__c,
                i.Error_Message__c, i.Retry_Count__c, i.Before_Value__c, i.Processed_At__c, (i.Technical_Error__c || '').replace(/\s+/g, ' '), i.Quote_Line_Item_Id__c]));
        const csv = rows.map((r) => r.map(esc).join(',')).join('\n');
        const a = document.createElement('a');
        a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
        a.download = `${this.op.Name}-failure-report.csv`;
        a.click();
    }

    predictAfter(cur, spec) {
        return (spec.adjustments || []).reduce((p, a) => { const sv = a.direction === 'Upcharge' ? Number(a.value) : -Number(a.value); return a.method === 'Absolute' ? p + sv : p * (1 + sv / 100); }, Number(cur));
    }
    // ---------- helpers
    describeAdj(adjs) {
        return (adjs || []).map((x) => `${x.direction === 'Upcharge' ? '+' : '−'}${x.method === 'Absolute' ? '€' + x.value : x.value + '%'}`).join(', ') || '—';
    }
    describe(spec) {
        const a = (spec.adjustments || []).map((x) => `${x.direction === 'Upcharge' ? '+' : '-'}${x.method === 'Absolute' ? '€' + x.value : x.value + '%'}`).join(', ');
        return `${spec.chargeType === 'OneTime' ? 'One Time' : 'Monthly'} · ${a}`;
    }
    money(v) { return v === null || v === undefined ? '—' : new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }).format(v); }
    time(v, withSeconds) { return new Date(v).toLocaleTimeString([], withSeconds ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { hour: '2-digit', minute: '2-digit' }); }
    duration(s) { s = Math.round(s); if (s < 60) return `${s}s`; const m = Math.floor(s / 60); return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`; }
    msg(e) { return (e && e.body && e.body.message) || (e && e.message) || 'Unexpected error'; }
    toast(title, message, variant) { this.dispatchEvent(new ShowToastEvent({ title, message, variant })); }
}
