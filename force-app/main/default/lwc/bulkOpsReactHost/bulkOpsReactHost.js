import { LightningElement, api, wire } from 'lwc';
import { CurrentPageReference } from 'lightning/navigation';
import { MessageContext, publish, subscribe, unsubscribe, APPLICATION_SCOPE } from 'lightning/messageService';
import BULK_OPS_CHANNEL from '@salesforce/messageChannel/BulkOpsChannel__c';

/**
 * Hosts the React (Salesforce Multi-Framework) Bulk Price Adjustment UI inside Lightning and relays events both ways:
 * React --postMessage--> host --LMS BulkOpsChannel__c--> LWCs   and   LWCs --LMS--> host --postMessage--> React.
 */
export default class BulkOpsReactHost extends LightningElement {
    @api recordId;
    @api view = 'workspace';
    @api appBaseUrl;
    @api minHeight = 900;
    stateQuoteId;
    frameHeight;
    subscription;
    @wire(MessageContext) messageContext;

    @wire(CurrentPageReference)
    pageRef(ref) { this.stateQuoteId = ref && ref.state ? ref.state.c__quoteId : undefined; }

    get baseUrl() {
        if (this.appBaseUrl) return this.appBaseUrl.replace(/\/$/, '');
        const sub = window.location.hostname.split('.')[0].replace(/--c$/, '');
        return `https://${sub}--c.my.salesforce.app/app/c__bulkOpsReact`;
    }
    get appOrigin() { try { return new URL(this.baseUrl).origin; } catch (e) { return ''; } }
    get quoteId() { return this.recordId || this.stateQuoteId; }
    get src() {
        const path = this.view === 'operations' ? '/operations' : '';
        const q = new URLSearchParams({ embedded: '1', hostOrigin: window.location.origin });
        if (this.quoteId && this.view !== 'operations') q.set('quoteId', this.quoteId);
        return `${this.baseUrl}${path}?${q.toString()}`;
    }
    get frameStyle() { return `height:${Math.max(this.frameHeight || 0, this.minHeight || 600)}px`; }

    connectedCallback() {
        this.onMessage = (e) => {
            if (e.origin !== this.appOrigin || !e.data || e.data.source !== 'bulkOpsReact') return;
            const p = e.data.payload || {};
            if (p.type === 'resize') { this.frameHeight = p.height; return; }
            publish(this.messageContext, BULK_OPS_CHANNEL, { ...p, origin: 'react' });
        };
        window.addEventListener('message', this.onMessage);
        this.subscription = subscribe(this.messageContext, BULK_OPS_CHANNEL, (m) => {
            if (!m || m.origin === 'react') return;
            const frame = this.template.querySelector('iframe');
            if (frame && frame.contentWindow) frame.contentWindow.postMessage({ source: 'bulkOpsHost', payload: m }, this.appOrigin);
        }, { scope: APPLICATION_SCOPE });
    }
    disconnectedCallback() {
        window.removeEventListener('message', this.onMessage);
        if (this.subscription) unsubscribe(this.subscription);
    }
}
