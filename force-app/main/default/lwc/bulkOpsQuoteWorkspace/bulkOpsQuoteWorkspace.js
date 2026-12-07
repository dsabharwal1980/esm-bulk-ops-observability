import { LightningElement, api, wire, track } from 'lwc';
import { CurrentPageReference, NavigationMixin } from 'lightning/navigation';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import { subscribe, unsubscribe, onError } from 'lightning/empApi';
import getQuoteContext from '@salesforce/apex/BulkPriceAdjustmentService.getQuoteContext';
import getRecentQuotes from '@salesforce/apex/BulkPriceAdjustmentService.getRecentQuotes';
import { MessageContext, publish, subscribe as lmsSubscribe, unsubscribe as lmsUnsubscribe, APPLICATION_SCOPE } from 'lightning/messageService';
import BULK_OPS_CHANNEL from '@salesforce/messageChannel/BulkOpsChannel__c';

const CHANNEL = '/event/Bulk_Operation_Event__e';
const ACTIVE = ['Queued', 'Running', 'Paused', 'Cancelling'];

export default class BulkOpsQuoteWorkspace extends NavigationMixin(LightningElement) {
    @api recordId;
    quoteId;
    @track ctx;
    error;
    loading = false;
    showPanel = true;
    showWizard = false;
    @track selectedIds = [];
    selectedOperationId;
    viewBy = 'root'; // as in the out-of-the-box summary: root products, child status rolled up
    search = '';
    recentQuotes = [];
    subscription;
    lmsSub;
    @wire(MessageContext) messageContext;

    @wire(CurrentPageReference)
    pageRef(ref) {
        const fromState = ref && ref.state && ref.state.c__quoteId;
        const id = this.recordId || fromState;
        if (id && id !== this.quoteId) { this.quoteId = id; this.load(); }
    }

    connectedCallback() {
        if (this.recordId && !this.quoteId) { this.quoteId = this.recordId; this.load(); }
        if (!this.quoteId) getRecentQuotes().then((r) => { this.recentQuotes = r; }).catch(() => {});
        // Lightning Message Service: react to runs started/changed in the React (Multi-Framework) UI and other LWCs
        this.lmsSub = lmsSubscribe(this.messageContext, BULK_OPS_CHANNEL, (m) => {
            if (!m || m.origin === 'lwc') return;
            if (!m.quoteId || (this.quoteId && m.quoteId.substring(0, 15) === String(this.quoteId).substring(0, 15))) this.load(true);
        }, { scope: APPLICATION_SCOPE });
        onError(() => {});
        subscribe(CHANNEL, -1, (msg) => {
            const p = msg && msg.data && msg.data.payload;
            if (!p || !this.quoteId || !p.Quote_Id__c) return;
            if (p.Quote_Id__c.substring(0, 15) !== String(this.quoteId).substring(0, 15)) return;
            this.throttledLoad(); // per-line status + prices update live, throttled
        }).then((s) => { this.subscription = s; }).catch(() => {});
    }
    throttledLoad() {
        if (this._pending) return;
        this._pending = true;
        // eslint-disable-next-line @lwc/lwc/no-async-operation
        setTimeout(() => { this._pending = false; this.load(true); }, 3000);
    }
    disconnectedCallback() { if (this.subscription) unsubscribe(this.subscription, () => {}); if (this.lmsSub) lmsUnsubscribe(this.lmsSub); }
    notify(type, operationId, status) { publish(this.messageContext, BULK_OPS_CHANNEL, { type, quoteId: this.quoteId, operationId, status, origin: 'lwc' }); }

    async load(silent) {
        if (!this.quoteId) return;
        if (!silent) this.loading = true;
        try {
            const res = await getQuoteContext({ quoteId: this.quoteId });
            this.ctx = res;
            this.error = undefined;
            const ops = res.operations || [];
            if (res.activeOperationId) this.selectedOperationId = res.activeOperationId;
            else if (!this.selectedOperationId && ops.length) this.selectedOperationId = ops[0].Id;
            const lockedIds = new Set(this.lockedLineIds);
            this.selectedIds = this.selectedIds.filter((id) => !lockedIds.has(id));
        } catch (e) { this.error = (e && e.body && e.body.message) || e.message; }
        this.loading = false;
    }

    // ---------- quote picker
    get needsQuote() { return !this.quoteId; }
    get quoteOptions() { return this.recentQuotes.map((q) => ({ label: `${q.Name} · ${q.LineItemCount} lines${q.Active_Bulk_Operation__c ? ' · locked' : ''}`, value: q.Id })); }
    pickQuote(e) {
        this[NavigationMixin.Navigate]({ type: 'standard__navItemPage', attributes: { apiName: 'Bulk_Ops_Quote_Workspace' }, state: { c__quoteId: e.detail.value } });
        this.quoteId = e.detail.value; this.load();
    }
    changeQuote() { this.quoteId = undefined; this.ctx = undefined; getRecentQuotes().then((r) => { this.recentQuotes = r; }); }

    // ---------- header
    get quote() { return this.ctx ? this.ctx.quote : null; }
    get quoteName() { return this.quote ? this.quote.Name : ''; }
    get accountName() { return this.quote && this.quote.Account ? this.quote.Account.Name : ''; }
    get oneTimeTotal() { return this.money(this.quote && this.quote.vlocity_cmt__EffectiveOneTimeTotal__c); }
    get monthlyTotal() { return this.money(this.quote && this.quote.vlocity_cmt__EffectiveRecurringTotal__c); }
    get quoteTotal() { return this.money(this.quote && this.quote.vlocity_cmt__EffectiveQuoteTotal__c); }
    get panelVariant() { return this.showPanel ? 'brand' : 'neutral'; }
    togglePanel() { this.showPanel = !this.showPanel; }
    refresh() { this.load(); }
    openDashboard() {
        this[NavigationMixin.Navigate]({ type: 'standard__navItemPage', attributes: { apiName: 'Bulk_Operations' },
            state: { c__quoteId: this.quoteId, ...(this.ctx && this.ctx.activeOperationId ? { c__operationId: this.ctx.activeOperationId } : {}) } });
    }
    openRecord() { this[NavigationMixin.Navigate]({ type: 'standard__recordPage', attributes: { recordId: this.quoteId, actionName: 'view' } }); }

    // ---------- lock
    get activeOp() { return this.ctx && this.ctx.activeOperationId ? (this.ctx.operations || []).find((o) => o.Id === this.ctx.activeOperationId) : null; }
    get isLocked() { return !!(this.ctx && this.ctx.activeOperationId); }
    get lockText() {
        const o = this.activeOp;
        if (!o) return 'A bulk operation is running on this quote.';
        const who = o.Initiated_By__r ? o.Initiated_By__r.Name : 'a user';
        return `${o.Name} (${o.Adjustment_Summary__c}) started by ${who} is ${o.Status__c.toLowerCase()}. The quote and its lines are read-only for all users until it finishes — this is enforced on the server, not just on this screen. You can keep browsing; progress is shown in Pricing Controls.`;
    }
    get lockedLineIds() {
        if (!this.isLocked || !this.ctx.lineStatus) return [];
        return Object.keys(this.ctx.lineStatus).filter((k) => this.ctx.lineStatus[k].operationId === this.ctx.activeOperationId);
    }

    // ---------- grid
    get allLines() {
        if (!this.ctx) return [];
        const st = this.ctx.lineStatus || {};
        return this.ctx.lines.map((l) => {
            const s = st[l.Id];
            const loc = l.vlocity_cmt__ServiceAccountId__r ? l.vlocity_cmt__ServiceAccountId__r.Name + (l.vlocity_cmt__ServiceAccountId__r.ShippingStreet ? ' · ' + l.vlocity_cmt__ServiceAccountId__r.ShippingStreet : '') : '—';
            let statusLabel = '', statusIcon = '', statusClass = '';
            if (s) {
                const inActive = this.isLocked && s.operationId === this.ctx.activeOperationId;
                const paused = this.activeOp && this.activeOp.Status__c === 'Paused';
                if (inActive && s.status === 'Pending') {
                    statusLabel = paused ? `Paused · ${s.operationName}` : `Adjusting · ${s.operationName}`;
                    statusIcon = paused ? 'utility:pause' : 'utility:spinner'; statusClass = 'st-run';
                }
                else if (s.status === 'Succeeded') { statusLabel = `Adjusted · ${s.operationName}`; statusIcon = 'utility:success'; statusClass = 'st-ok'; }
                else if (s.status === 'Failed') { statusLabel = `Failed: ${s.message}`; statusIcon = 'utility:warning'; statusClass = 'st-fail'; }
                else if (s.status === 'Not Processed') { statusLabel = `Not processed (${s.operationName} cancelled)`; statusIcon = 'utility:ban'; statusClass = 'st-np'; }
                else if (s.status === 'Not Applicable') { statusLabel = `Not applicable · ${s.operationName}`; statusIcon = 'utility:dash'; statusClass = 'st-np'; }
            }
            let attrs = {};
            try { attrs = l.vlocity_cmt__AttributeSelectedValues__c ? JSON.parse(l.vlocity_cmt__AttributeSelectedValues__c) : {}; } catch (e) { attrs = {}; }
            return {
                attrs, Id: l.Id, lineNumber: l.vlocity_cmt__LineNumber__c, product: l.Product2 ? l.Product2.Name : '', quantity: l.Quantity,
                action: l.vlocity_cmt__Action__c, location: loc, isChild: !!l.vlocity_cmt__ParentItemId__c, rootId: l.vlocity_cmt__RootItemId__c,
                assetRef: l.vlocity_cmt__AssetReferenceId__c, status: s ? s.status : null,
                recurringCharge: l.vlocity_cmt__RecurringCharge__c, oneTimeCharge: l.vlocity_cmt__OneTimeCharge__c,
                recurringTotal: l.vlocity_cmt__RecurringTotal__c, oneTimeTotal: l.vlocity_cmt__OneTimeTotal__c,
                recurringLabel: this.money(l.vlocity_cmt__RecurringCharge__c), oneTimeLabel: this.money(l.vlocity_cmt__OneTimeCharge__c),
                statusLabel, statusIcon, statusClass, failedOpId: s && s.status === 'Failed' ? s.operationId : null
            };
        });
    }
    // roll-up of child line outcomes onto each root line (the summary only shows roots)
    get linesWithRollup() {
        const all = this.allLines;
        const kidsByRoot = new Map();
        all.filter((l) => l.isChild).forEach((c) => { const k = c.rootId; if (!kidsByRoot.has(k)) kidsByRoot.set(k, []); kidsByRoot.get(k).push(c); });
        return all.map((l) => {
            if (l.isChild) return { ...l, childLabel: '' };
            const kids = kidsByRoot.get(l.assetRef) || kidsByRoot.get(l.Id) || [];
            if (!kids.length) return { ...l, childLabel: '—' };
            const n = (st) => kids.filter((k) => k.status === st).length;
            const parts = [];
            if (n('Succeeded')) parts.push(`${n('Succeeded')} adjusted`);
            if (n('Failed')) parts.push(`${n('Failed')} failed`);
            if (n('Pending')) parts.push(`${n('Pending')} adjusting`);
            if (n('Not Applicable')) parts.push(`${n('Not Applicable')} not applicable`);
            if (n('Not Processed')) parts.push(`${n('Not Processed')} not processed`);
            const untouched = kids.length - parts.reduce((s, p) => s + Number(p.split(' ')[0]), 0);
            if (untouched > 0 && parts.length) parts.push(`${untouched} not selected`);
            return { ...l, childLabel: `${kids.length} child line${kids.length === 1 ? '' : 's'}${parts.length ? ': ' + parts.join(' · ') : ''}` };
        });
    }
    get gridLines() {
        const q = this.search.toLowerCase();
        return this.linesWithRollup.filter((l) => (this.viewBy === 'all' || !l.isChild)
            && (!q || (l.product || '').toLowerCase().includes(q) || (l.location || '').toLowerCase().includes(q) || (l.lineNumber || '').includes(q)));
    }
    get columns() {
        return [
            { label: 'Line', fieldName: 'lineNumber', initialWidth: 80 },
            { label: 'Member/Group', fieldName: 'location', initialWidth: 130, wrapText: true },
            { label: 'Product Name', fieldName: 'product', initialWidth: 170, wrapText: true },
            { label: 'Action', fieldName: 'action', initialWidth: 80 },
            { label: 'Recurring Total', fieldName: 'recurringTotal', type: 'currency', typeAttributes: { currencyCode: 'EUR' }, initialWidth: 105 },
            { label: 'One Time Total', fieldName: 'oneTimeTotal', type: 'currency', typeAttributes: { currencyCode: 'EUR' }, initialWidth: 100 },
            { label: 'Pricing Status', fieldName: 'statusLabel', initialWidth: 210, wrapText: true, cellAttributes: { iconName: { fieldName: 'statusIcon' } } },
            { label: 'Child Lines Status', fieldName: 'childLabel', initialWidth: 190, wrapText: true }
        ];
    }
    get lineCount() { return this.ctx ? this.ctx.lines.length : 0; }
    get summaryLabel() { return `Summary (${this.lineCount})`; }
    get locations() {
        const m = new Map();
        this.allLines.forEach((l) => {
            const r = m.get(l.location) || { location: l.location, lines: 0, monthly: 0, oneTime: 0, failed: 0 };
            r.lines += 1; r.monthly += Number(l.recurringTotal || 0); r.oneTime += Number(l.oneTimeTotal || 0); if (l.statusClass === 'st-fail') r.failed += 1;
            m.set(l.location, r);
        });
        return Array.from(m.values()).map((r) => ({ ...r, monthlyLabel: this.money(r.monthly), oneTimeLabel: this.money(r.oneTime) }));
    }
    get locationLabel() { return `Location (${this.locations.length})`; }
    get viewOptions() { return [{ label: 'Root products (as in summary)', value: 'root' }, { label: 'All lines incl. child items', value: 'all' }]; }
    get attributeLabels() { return (this.ctx && this.ctx.attributeLabels) || {}; }
    get selectedCount() { return this.selectedIds.length; }
    get hideCheckbox() { return this.isLocked; }
    handleView(e) { this.viewBy = e.detail.value; }
    handleSearch(e) { this.search = e.target.value || ''; }
    handleRowSelection(e) {
        const visible = new Set(this.gridLines.map((l) => l.Id));
        const keep = this.selectedIds.filter((id) => !visible.has(id));
        this.selectedIds = [...keep, ...e.detail.selectedRows.map((r) => r.Id)];
    }
    clearSelection() { this.selectedIds = []; }

    // ---------- pricing controls
    get applyDisabled() { return this.isLocked || this.selectedIds.length === 0; }
    get applyHint() {
        if (this.isLocked) return 'Locked while the current bulk operation runs.';
        if (!this.selectedIds.length) return 'Select line items in the Summary to enable Bulk Adjust Price.';
        return `${this.selectedIds.length} line item(s) selected.`;
    }
    get operations() {
        return (this.ctx ? this.ctx.operations || [] : []).map((o) => ({
            ...o, label: `${o.Name}`, counts: `${o.Succeeded_Items__c || 0}/${o.Total_Items__c || 0} adjusted${o.Failed_Items__c ? ' · ' + o.Failed_Items__c + ' failed' : ''}`,
            isRetry: !!o.Parent_Operation__c, rowClass: o.Id === this.selectedOperationId ? 'hist on' : 'hist',
            pillClass: o.Status__c === 'Completed' ? 'pill ok' : o.Status__c === 'Failed' ? 'pill err' : ACTIVE.includes(o.Status__c) ? 'pill info' : o.Status__c === 'Cancelled' ? 'pill' : 'pill warn'
        }));
    }
    get hasOperations() { return this.operations.length > 0; }
    get historyLabel() { return `Bulk operation history (${this.operations.length})`; }
    openWizard() { this.showWizard = true; }
    closeWizard() { this.showWizard = false; }
    handleStarted(e) {
        this.showWizard = false;
        this.selectedOperationId = e.detail.operationId;
        this.selectedIds = [];
        this.dispatchEvent(new ShowToastEvent({ title: 'Bulk price adjustment started', message: 'Progress, estimated completion and any failed lines are shown in Pricing Controls. The quote is locked for all users until it finishes.', variant: 'success' }));
        this.notify('operationStarted', e.detail.operationId);
        this.load(true);
    }
    handleOpStarted(e) { this.selectedOperationId = e.detail.operationId; this.notify('operationStarted', e.detail.operationId); this.load(true); }
    handleStatusChange(e) { this.notify('operationChanged', e.detail && e.detail.operationId, e.detail && e.detail.status); this.load(true); }
    handleSelectOp(e) { this.selectedOperationId = e.detail.operationId; }
    selectHistory(e) { this.selectedOperationId = e.currentTarget.dataset.id; }

    money(v) { return v === null || v === undefined ? '—' : new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }).format(v); }
}
