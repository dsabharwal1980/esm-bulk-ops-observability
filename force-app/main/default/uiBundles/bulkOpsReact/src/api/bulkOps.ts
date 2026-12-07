/**
 * Client for the Bulk Price Adjustment framework (Apex REST: /services/apexrest/bulkops/*).
 * Same service, records and server-side quote lock as the Lightning (LWC) experience.
 * Inside Salesforce the platform SDK supplies the authenticated fetch; in local preview the
 * same path is forwarded to the org by the preview proxy.
 */
import { createDataSDK } from '@salesforce/platform-sdk';

export type OpStatus = 'Queued' | 'Running' | 'Paused' | 'Cancelling' | 'Completed' | 'Partially Completed' | 'Failed' | 'Cancelled';
export const ACTIVE: OpStatus[] = ['Queued', 'Running', 'Paused', 'Cancelling'];

export type Operation = {
  Id: string; Name: string; Status__c: OpStatus; Quote__c?: string; Quote__r?: { Name: string; Account?: { Name: string } };
  Total_Items__c?: number; Succeeded_Items__c?: number; Failed_Items__c?: number; Not_Processed_Items__c?: number; Not_Applicable_Items__c?: number;
  Started_At__c?: string; Completed_At__c?: string; Estimated_Completion__c?: string; Avg_Seconds_Per_Item__c?: number;
  Adjustment_Summary__c?: string; Request_Spec__c?: string; Parent_Operation__c?: string; Parent_Operation__r?: { Name: string };
  Initiated_By__r?: { Name: string }; CreatedDate?: string; Last_Error__c?: string; Correlation_Id__c?: string; Percent_Complete__c?: number;
};
export type Item = {
  Id: string; Quote_Line_Item_Id__c: string; Line_Number__c?: string; Product_Name__c?: string; Location__c?: string;
  Status__c: 'Pending' | 'Succeeded' | 'Failed' | 'Not Processed' | 'Not Applicable'; Error_Category__c?: 'Business Rule' | 'Transient' | 'Engine Error';
  Error_Message__c?: string; Technical_Error__c?: string; Before_Value__c?: number; After_Value__c?: number; Retry_Count__c?: number;
  Processed_At__c?: string; Sequence__c?: number;
};
export type LogEntry = { ts: number; event: string; actor: string; detail?: string };
export type OperationDetail = {
  operation: Operation; items: Item[]; children: { Id: string; Name: string; Status__c: OpStatus }[]; stalled: boolean;
  log: LogEntry[]; currentPrices: Record<string, { oneTime?: number; monthly?: number }>; retriedLines?: Record<string, string>; serverNow: number;
};
export type QuoteLine = {
  Id: string; vlocity_cmt__LineNumber__c?: string; Product2?: { Name: string }; Quantity?: number; vlocity_cmt__Action__c?: string;
  vlocity_cmt__ServiceAccountId__r?: { Name: string; ShippingStreet?: string; ShippingCity?: string };
  vlocity_cmt__OneTimeCharge__c?: number; vlocity_cmt__OneTimeTotal__c?: number; vlocity_cmt__RecurringCharge__c?: number; vlocity_cmt__RecurringTotal__c?: number;
  vlocity_cmt__ParentItemId__c?: string; vlocity_cmt__RootItemId__c?: string; vlocity_cmt__AttributeSelectedValues__c?: string;
};
export type LineStatus = { status: Item['Status__c']; message?: string; category?: string; operationId: string; operationName: string };
export type QuoteContext = {
  quote: { Id: string; Name: string; QuoteNumber?: string; Status?: string; Account?: { Name: string }; Active_Bulk_Operation__c?: string;
    vlocity_cmt__EffectiveOneTimeTotal__c?: number; vlocity_cmt__EffectiveRecurringTotal__c?: number; vlocity_cmt__EffectiveQuoteTotal__c?: number };
  lines: QuoteLine[]; operations: Operation[]; lineStatus: Record<string, LineStatus>; attributeLabels?: Record<string, string>; activeOperationId?: string; currentUserId: string; maxItems: number;
};
export type QuoteSummary = { Id: string; Name: string; QuoteNumber?: string; Account?: { Name: string }; LineItemCount?: number; Active_Bulk_Operation__c?: string };
export type Adjustment = { method: 'Percent' | 'Absolute'; direction: 'Discount' | 'Upcharge'; value: number };
export type Spec = { chargeType: 'Monthly' | 'OneTime'; selectionMode?: 'Standard' | 'Advanced'; includeChildItems?: boolean; adjustments: Adjustment[] };
export type Dashboard = { operations: Operation[]; byStatus: Record<string, number>; itemsSucceeded30d: number; itemsFailed30d: number;
  topReasons: { message: string; category: string; count: number }[] };

const BASE = '/services/apexrest/bulkops';
let fetcher: Promise<typeof fetch> | null = null;
function getFetch(): Promise<typeof fetch> {
  if (!fetcher) {
    const inSalesforce = typeof (globalThis as any).SFDC_ENV !== 'undefined';
    fetcher = inSalesforce
      ? createDataSDK().then((s: any) => (s.fetch ? s.fetch.bind(s) : fetch.bind(window))).catch(() => fetch.bind(window))
      : Promise.resolve(fetch.bind(window));
  }
  return fetcher;
}
async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const f = await getFetch();
  const res = await f(BASE + path, { method, headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { throw new Error(`Unexpected response from ${path}`); }
  if (!res.ok) throw new Error(json?.message || (Array.isArray(json) && json[0]?.message) || `Request failed (HTTP ${res.status})`);
  return json as T;
}

export const api = {
  quotes: () => request<QuoteSummary[]>('GET', '/quotes'),
  quote: (id: string) => request<QuoteContext>('GET', `/quote/${id}`),
  operation: (id: string) => request<OperationDetail>('GET', `/operation/${id}`),
  operations: (status = 'All') => request<Dashboard>('GET', `/operations?status=${encodeURIComponent(status)}`),
  start: (quoteId: string, lineItemIds: string[], spec: Spec, injectDemoFailures: boolean) =>
    request<{ operationId: string }>('POST', '/start', { quoteId, lineItemIds, spec, injectDemoFailures }),
  retry: (operationId: string, itemIds: string[], spec?: Spec) => request<{ operationId: string }>('POST', '/retry', { operationId, itemIds, spec }),
  pause: (operationId: string) => request('POST', '/pause', { operationId }),
  resume: (operationId: string) => request('POST', '/resume', { operationId }),
  cancel: (operationId: string) => request('POST', '/cancel', { operationId }),
  forceRelease: (operationId: string) => request('POST', '/forceRelease', { operationId }),
};
