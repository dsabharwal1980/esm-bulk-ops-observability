/**
 * Integration with the Lightning (LWC) experience.
 * - Embedded in Lightning via the `bulkOpsReactHost` LWC: messages go to the host over postMessage and the host
 *   relays them on the Lightning Message Service channel BulkOpsChannel__c (and back), so LWCs on the same page react.
 * - When the Salesforce platform SDK exposes Lightning Message Service to UI bundles (createLightningSDK →
 *   publishLmsMessage / subscribeToLmsChannel), it is used directly as well.
 */
import { createLightningSDK } from '@salesforce/platform-sdk';

export type BulkOpsMessage = { type: 'operationStarted' | 'operationChanged' | 'quoteChanged' | 'refresh' | 'openQuote'; quoteId?: string; operationId?: string; status?: string; origin?: 'react' | 'lwc' };

const params = new URLSearchParams(window.location.search);
export const isEmbedded = params.get('embedded') === '1' || window.self !== window.top;
const hostOrigin = params.get('hostOrigin') || '*';
const CHANNEL = { channelName: 'BulkOpsChannel__c' };
let lms: any = null;
createLightningSDK().then((s: any) => { if (s && typeof s.publishLmsMessage === 'function') lms = s; }).catch(() => {});

export function notifyLightning(msg: BulkOpsMessage) {
  const payload = { ...msg, origin: 'react' as const };
  if (window.parent && window.parent !== window) window.parent.postMessage({ source: 'bulkOpsReact', payload }, hostOrigin);
  try { lms?.publishLmsMessage(CHANNEL, payload); } catch { /* not available on this surface */ }
}

export function onLightningMessage(cb: (m: BulkOpsMessage) => void): () => void {
  const handler = (e: MessageEvent) => {
    if (e.data && e.data.source === 'bulkOpsHost' && e.data.payload) cb(e.data.payload as BulkOpsMessage);
  };
  window.addEventListener('message', handler);
  let sub: { unsubscribe: () => void } | null = null;
  try { sub = lms?.subscribeToLmsChannel(CHANNEL, (m: BulkOpsMessage) => { if (m?.origin !== 'react') cb(m); }) ?? null; } catch { sub = null; }
  return () => { window.removeEventListener('message', handler); sub?.unsubscribe(); };
}

/** Lets the host size the iframe to the content. */
export function reportHeight() {
  if (!isEmbedded || window.parent === window) return;
  const h = document.documentElement.scrollHeight;
  window.parent.postMessage({ source: 'bulkOpsReact', payload: { type: 'resize', height: h } }, hostOrigin);
}
