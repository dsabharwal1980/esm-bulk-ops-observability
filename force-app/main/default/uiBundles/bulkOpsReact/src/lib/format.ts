const cur = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' });
export const money = (v?: number | null) => (v === null || v === undefined ? '—' : cur.format(v));
export const time = (v?: string | number, seconds = false) =>
  v === undefined || v === null || v === '' ? '—' : new Date(v).toLocaleTimeString([], seconds ? { hour: '2-digit', minute: '2-digit', second: '2-digit' } : { hour: '2-digit', minute: '2-digit' });
export const dateTime = (v?: string) => (v ? new Date(v).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : '');
export function duration(s: number) {
  s = Math.max(0, Math.round(s));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
export const describeSpec = (s: { chargeType: string; adjustments: { method: string; direction: string; value: number }[] }) =>
  `${s.chargeType === 'OneTime' ? 'One Time' : 'Monthly'} · ${s.adjustments.map(a => `${a.direction === 'Upcharge' ? '+' : '−'}${a.method === 'Absolute' ? '€' + a.value : a.value + '%'}`).join(', ')}`;
