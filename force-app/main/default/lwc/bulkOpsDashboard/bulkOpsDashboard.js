import { LightningElement, track, wire } from 'lwc';
import { NavigationMixin, CurrentPageReference } from 'lightning/navigation';
import { subscribe, unsubscribe, onError } from 'lightning/empApi';
import listOperations from '@salesforce/apex/BulkPriceAdjustmentService.listOperations';
import { MessageContext, subscribe as lmsSubscribe, unsubscribe as lmsUnsubscribe, APPLICATION_SCOPE } from 'lightning/messageService';
import BULK_OPS_CHANNEL from '@salesforce/messageChannel/BulkOpsChannel__c';

const ACTIVE = ['Queued', 'Running', 'Paused', 'Cancelling'];

export default class BulkOpsDashboard extends NavigationMixin(LightningElement) {
    @track data;
    status = 'All';
    selectedId;
    error;
    subscription;
    _pending;
    lmsSub;
    @wire(MessageContext) messageContext;
    quoteFilter; // set when opened from a quote's summary workspace

    @wire(CurrentPageReference)
    setRef(ref) {
        const st = (ref && ref.state) || {};
        if (st.c__quoteId) this.quoteFilter = st.c__quoteId;
        if (st.c__operationId) this.selectedId = st.c__operationId;
    }

    connectedCallback() {
        this.load();
        this.lmsSub = lmsSubscribe(this.messageContext, BULK_OPS_CHANNEL, () => this.load(), { scope: APPLICATION_SCOPE });
        onError(() => {});
        subscribe('/event/Bulk_Operation_Event__e', -1, () => {
            if (this._pending) return;
            this._pending = true;
            // eslint-disable-next-line @lwc/lwc/no-async-operation
            setTimeout(() => { this._pending = false; this.load(); }, 3000);
        }).then((s) => { this.subscription = s; }).catch(() => {});
    }
    disconnectedCallback() { if (this.subscription) unsubscribe(this.subscription, () => {}); if (this.lmsSub) lmsUnsubscribe(this.lmsSub); }

    async load() {
        try { this.data = await listOperations({ statusFilter: this.status, limitSize: 200 }); this.error = undefined; }
        catch (e) { this.error = (e && e.body && e.body.message) || e.message; }
    }

    get byStatus() { return (this.data && this.data.byStatus) || {}; }
    count(...keys) { return keys.reduce((s, k) => s + (this.byStatus[k] || 0), 0); }
    get kRunning() { return this.count('Queued', 'Running', 'Cancelling'); }
    get kPaused() { return this.count('Paused'); }
    get kNeedsRetry() { return this.rows.filter((r) => r.needsRetry).length; }
    get kSuccessRate() {
        const ok = Number(this.data ? this.data.itemsSucceeded30d : 0), f = Number(this.data ? this.data.itemsFailed30d : 0);
        return ok + f ? `${Math.round((ok / (ok + f)) * 1000) / 10}%` : '—';
    }
    get kLines() { const ok = Number(this.data ? this.data.itemsSucceeded30d : 0), f = Number(this.data ? this.data.itemsFailed30d : 0); return `${ok + f} lines · ${f} failed`; }
    get statusOptions() {
        return ['All', 'Queued', 'Running', 'Paused', 'Cancelling', 'Completed', 'Partially Completed', 'Failed', 'Cancelled'].map((v) => ({ label: v === 'All' ? 'All statuses' : v, value: v }));
    }
    get allOps() { return (this.data && this.data.operations) || []; }
    get rows() {
        const all = this.allOps;
        const q15 = this.quoteFilter ? String(this.quoteFilter).substring(0, 15) : null;
        const ops = q15 ? all.filter((o) => String(o.Quote__c).substring(0, 15) === q15) : all;
        // lines already taken by retries, per parent (a parent still needs a decision while failures exceed retried lines)
        const retriedCount = {};
        all.filter((o) => o.Parent_Operation__r).forEach((o) => { retriedCount[o.Parent_Operation__r.Name] = (retriedCount[o.Parent_Operation__r.Name] || 0) + (o.Total_Items__c || 0); });
        return ops.map((o) => {
            const ok = o.Succeeded_Items__c || 0, f = o.Failed_Items__c || 0, na = o.Not_Applicable_Items__c || 0;
            const total = Math.max(0, (o.Total_Items__c || 0) - na); // applicable lines only
            const active = ACTIVE.includes(o.Status__c);
            return {
                ...o, quoteName: o.Quote__r ? o.Quote__r.Name : '', account: o.Quote__r && o.Quote__r.Account ? o.Quote__r.Account.Name : '',
                who: o.Initiated_By__r ? o.Initiated_By__r.Name : '', parent: o.Parent_Operation__r ? o.Parent_Operation__r.Name : '',
                progress: `${ok + f}/${total} applicable · ${f} failed${na ? ' · ' + na + ' n/a' : ''}`, okStyle: `width:${total ? (ok / total) * 100 : 0}%`, failStyle: `width:${total ? (f / total) * 100 : 0}%`,
                when: active ? (o.Estimated_Completion__c ? 'ETA ' + new Date(o.Estimated_Completion__c).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'ETA calculating')
                    : (o.Completed_At__c ? new Date(o.Completed_At__c).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : ''),
                needsRetry: (o.Status__c === 'Partially Completed' || o.Status__c === 'Failed') && f > (retriedCount[o.Name] || 0),
                rowClass: o.Id === this.selectedId ? 'row on' : 'row',
                pillClass: o.Status__c === 'Completed' ? 'pill ok' : o.Status__c === 'Failed' ? 'pill err' : active ? 'pill info' : o.Status__c === 'Cancelled' ? 'pill' : 'pill warn'
            };
        });
    }
    get hasRows() { return this.rows.length > 0; }
    get reasons() { return ((this.data && this.data.topReasons) || []).map((r, i) => ({ ...r, key: i })); }
    get hasReasons() { return this.reasons.length > 0; }
    get filteredQuoteName() {
        if (!this.quoteFilter) return null;
        const q15 = String(this.quoteFilter).substring(0, 15);
        const o = this.allOps.find((x) => String(x.Quote__c).substring(0, 15) === q15);
        return o && o.Quote__r ? o.Quote__r.Name : 'this quote';
    }
    clearQuoteFilter() { this.quoteFilter = undefined; }
    backToQuote() {
        this[NavigationMixin.Navigate]({ type: 'standard__navItemPage', attributes: { apiName: 'Bulk_Ops_Quote_Workspace' }, state: { c__quoteId: this.quoteFilter } });
    }
    handleStatus(e) { this.status = e.detail.value; this.load(); }
    select(e) { this.selectedId = e.currentTarget.dataset.id; }
    closeDetail() { this.selectedId = undefined; }
    get selected() { return this.rows.find((r) => r.Id === this.selectedId); }
    openQuote() {
        if (!this.selected) return;
        this[NavigationMixin.Navigate]({ type: 'standard__navItemPage', attributes: { apiName: 'Bulk_Ops_Quote_Workspace' }, state: { c__quoteId: this.selected.Quote__c } });
    }
    handleSelectOp(e) { this.selectedId = e.detail.operationId; }
    handleChanged() { this.load(); }
}
