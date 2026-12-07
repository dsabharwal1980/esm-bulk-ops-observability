import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Badge, Button, Card, CardContent, CardHeader, CardTitle, CardDescription, Checkbox, Input, Label,
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch, Separator,
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Tabs, TabsContent, TabsList, TabsTrigger,
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody, DialogFooter,
  Hero, HeroEyebrow, HeroTitle, HeroDescription, Timeline, TimelineItem, Spinner,
} from "@meshmesh/ui";
import {
  Lock, Bell, RotateCcw, Pause, Play, X, Download, TriangleAlert, CircleCheck, CircleX, Clock,
  ChevronRight, ChevronDown, ListChecks, Activity, Tag, LayoutGrid, ArrowLeft, History, GitBranch,
  FileDown, Info, Settings2, Gauge, Copy, LoaderCircle,
} from "@meshmesh/ui/icons";

/* ------------------------------------------------------------------ constants & helpers */
const QUOTE = "SalesQuote_B2B_3467";
const USER = "Priya Nair (Sales)";
const TICK_MS = 900;
const fmt = (n) => "$" + (n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const clock = () => new Date().toLocaleTimeString("en-GB");
const corr = () => "c-" + Math.random().toString(16).slice(2, 10) + "-" + Math.random().toString(16).slice(2, 6);
const CODES = { "ENT-VOL-10": { pct: 10, dir: "Discount", label: "ENT-VOL-10 (10% volume discount)" }, "LOYAL-5": { pct: 5, dir: "Discount", label: "LOYAL-5 (5% loyalty)" }, "SURCH-3": { pct: 3, dir: "Upcharge", label: "SURCH-3 (3% surcharge)" } };
const TERMINAL = ["Completed", "Partially Completed", "Failed", "Cancelled"];
const STATUS_VARIANT = { Queued: "secondary", Running: "info", Paused: "warning", Completed: "success", "Partially Completed": "warning", Failed: "destructive", Cancelled: "outline" };
const CLASS_VARIANT = { Transient: "info", "Business rule": "warning", "Non-retryable": "destructive" };

const LOCS = ["060 Anderson Junction, Riverside", "98 Pennsylvania Park, West Palm", "015 Ridgeway Park, Austin, TX", "7 Dakota Park, Boca Raton, FL", "88 Armistice Place, Flint, MI", "48822 Farwell Point, Trenton, NJ", "0 Melody Trail, Nevada City, CA", "08 Warner Lane, Nevada City, CA", "84 Mallory Center, Nevada City, CA"];
function seedLines() {
  const L = [];
  let n = 101;
  LOCS.forEach((loc, i) => {
    L.push({ id: "QLI-0" + n++, loc, product: "iPhone 11 Pro (V1)", family: "iPhone 11 Pro", attrs: { make: "Apple", storage: "64", model: "iPhone 11 Pro", color: "Red" }, baseOne: 700, baseRec: 0, one: 700, rec: 0, ver: 1,
      locked: i === 3, lockReason: i === 3 ? "Price locked by approved Frame Agreement FA-2207" : null, floor: i === 5 ? 650 : null, flaky: i === 6, opId: null, last: null });
  });
  LOCS.slice(0, 2).forEach((loc) => {
    L.push({ id: "QLI-0" + n++, loc, product: "iPhone XR (V1)", family: "iPhone XR", attrs: { make: "Apple", storage: "128", model: "iPhone XR", color: "Black" }, baseOne: 650, baseRec: 0, one: 650, rec: 0, ver: 1, opId: null, last: null });
    L.push({ id: "QLI-0" + n++, loc, product: "2 GB 30 Days Plan", family: "2 GB 30 Days", attrs: { make: "-", storage: "-", model: "Data plan", color: "-" }, baseOne: 0, baseRec: 10, one: 0, rec: 10, ver: 1, opId: null, last: null });
    L.push({ id: "QLI-0" + n++, loc, product: "Meraki MX SD-WAN", family: "Meraki MX", attrs: { make: "Cisco", storage: "-", model: "MX68", color: "-" }, baseOne: 0, baseRec: 50, one: 0, rec: 50, ver: 1, opId: null, last: null });
  });
  return L;
}

function applyAdj(price, adjustments) {
  return adjustments.reduce((p, a) => {
    if (a.by === "Adjustment Code") { const c = CODES[a.value]; return c.dir === "Discount" ? p * (1 - c.pct / 100) : p * (1 + c.pct / 100); }
    const v = parseFloat(a.value) || 0;
    if (a.by === "Percentage") return a.dir === "Discount" ? p * (1 - v / 100) : p * (1 + v / 100);
    return a.dir === "Discount" ? p - v : p + v;
  }, price);
}
function adjLabel(a) {
  if (a.by === "Adjustment Code") return CODES[a.value].label;
  const s = a.dir === "Discount" ? "−" : "+";
  return a.by === "Percentage" ? `${s}${a.value}% ${a.dir.toLowerCase()}` : `${s}${fmt(parseFloat(a.value))} ${a.dir.toLowerCase()}`;
}
const specLabel = (s) => `${s.charge === "one" ? "One time" : "Monthly"} · ${s.adjustments.map(adjLabel).join(", ")}`;

/* outcome rules for the Bulk Adjust Price handler on this quote */
function evaluate(line, op, scenario, spec) {
  const target = spec.charge === "one" ? line.one : line.rec;
  const next = Math.round(applyAdj(target, spec.adjustments) * 100) / 100;
  if (line.locked) return { ok: false, code: "LINE_PRICE_LOCKED", cls: "Non-retryable", msg: `${line.lockReason}. Line cannot be re-priced.`, next };
  if (scenario === "engine" && !op.parentId) return { ok: false, code: "PRICING_ENGINE_TIMEOUT", cls: "Transient", msg: "Pricing procedure ESM_Enterprise_v3 timed out after 120s.", next };
  if (next < 0) return { ok: false, code: "NEGATIVE_NET_PRICE", cls: "Business rule", msg: `Adjustment would produce a negative net price (${fmt(next)}).`, next };
  if (scenario === "partial") {
    if (line.floor && spec.charge === "one" && next < line.floor) return { ok: false, code: "PRICE_FLOOR_VIOLATION", cls: "Business rule", msg: `Net price ${fmt(next)} is below the contract floor ${fmt(line.floor)}. Deal Desk approval required.`, next };
    if (line.flaky && !op.parentId) return { ok: false, code: "UNABLE_TO_LOCK_ROW", cls: "Transient", msg: "UNABLE_TO_LOCK_ROW: unable to obtain exclusive access to this record (concurrent quote edit).", next };
  }
  return { ok: true, next };
}

function payload(line, spec, before, next) {
  return JSON.stringify({ quoteId: "0Q0•••••••3467", quoteLineItemId: line.id, product: line.product, chargeType: spec.charge === "one" ? "OneTime" : "Recurring",
    adjustments: spec.adjustments, adjustmentDuration: spec.duration || null, adjustmentPolicy: spec.policy || null, listPrice: before, proposedNetPrice: next,
    pricingProcedure: "ESM_Enterprise_v3", accountId: "001••••••• (redacted per FLS)", contractFloor: line.floor ? "•••• (redacted per FLS)" : null }, null, 2);
}

/* seeded fleet operations (other quotes / orders / tenants) */
function genItems(prefix, total, done, fails, ctx) {
  const items = [];
  for (let i = 0; i < total; i++) {
    const f = fails.find((x) => x.idx === i);
    const id = `${prefix}-${String(10000 + i)}`;
    const processed = i < done;
    items.push({ lineId: id, label: id, product: ctx(i), status: processed ? (f ? "Failed" : "Succeeded") : "Pending", planned: f ? f : null,
      code: processed && f ? f.code : null, cls: processed && f ? f.cls : null, error: processed && f ? f.msg : null, retryCount: processed && f && f.cls === "Transient" ? 1 : 0,
      failedAt: processed && f ? "08:1" + (i % 10) + ":2" + (i % 6) : null, payload: processed && f ? JSON.stringify({ itemId: id, context: ctx(i), operation: prefix, error: f.code }, null, 2) : null });
  }
  return items;
}
function seedOps() {
  const ev = (list) => list.map(([ts, event, actor, detail]) => ({ ts, event, actor, detail }));
  const macdFails = [12, 57, 88, 140, 201, 260, 299, 340, 420].map((idx, k) => ({ idx, code: k % 3 === 0 ? "ASSET_NOT_ACTIVE" : "UNABLE_TO_LOCK_ROW", cls: k % 3 === 0 ? "Non-retryable" : "Transient", msg: k % 3 === 0 ? "Asset is in status Suspended; Change action not allowed." : "UNABLE_TO_LOCK_ROW: unable to obtain exclusive access to this record." }));
  const cloneFails = [3, 44, 90, 151, 188].map((idx, k) => ({ idx, code: k < 3 ? "PRODUCT_RETIRED" : "UNABLE_TO_LOCK_ROW", cls: k < 3 ? "Business rule" : "Transient", msg: k < 3 ? "Product 'BT Cloud Voice v1' is retired in the active catalog." : "UNABLE_TO_LOCK_ROW: unable to obtain exclusive access to this record." }));
  const adjFails = [7, 21, 50].map((idx) => ({ idx, code: "PRICE_FLOOR_VIOLATION", cls: "Business rule", msg: "Net price is below the contract floor. Deal Desk approval required." }));
  const transferFails = Array.from({ length: 40 }, (_, idx) => ({ idx, code: "INSUFFICIENT_ACCESS", cls: "Non-retryable", msg: "User lacks Transfer Asset permission on target account Acme EU." }));
  const submitFails = [33, 120, 250].map((idx) => ({ idx, code: "SUB_ORDER_VALIDATION", cls: "Business rule", msg: "Sub-order missing Service Address for fulfilment." }));
  const mk = (o) => ({ childIds: [], parentId: null, spec: null, createdAt: o.startedAt, correlationId: corr(), ...o });
  return [
    mk({ id: "BOP-1031", type: "Bulk MACD", tenant: "KPN", context: "Order 00012877 · KPN Zakelijk", initiatedBy: "Joris de Vries (Sales)", status: "Running", startedAt: "08:02:11", rate: 3,
      items: genItems("AST", 500, 312, macdFails, (i) => `Fiber 1G · Site ${100 + (i % 40)}`), events: ev([["08:02:09", "Created (Queued)", "Joris de Vries", "500 assets"], ["08:02:11", "Started", "System", "4 shards"]]) }),
    mk({ id: "BOP-1030", type: "Bulk Submit", tenant: "BT", context: "Master Order MO-55102", initiatedBy: "Amelia Clarke (Deal Desk)", status: "Completed", startedAt: "07:40:02", completedAt: "07:46:40",
      items: genItems("ORD", 120, 120, [], (i) => `Sub-order ${i + 1} · SD-WAN`), events: ev([["07:40:01", "Created (Queued)", "Amelia Clarke", "120 sub-orders"], ["07:40:02", "Started", "System", ""], ["07:46:40", "Completed", "System", "120/120 succeeded"]]) }),
    mk({ id: "BOP-1028", type: "Bulk Clone", tenant: "BT", context: "Quote Q-88231 · BT Retail", initiatedBy: "Tom Hughes (Sales)", status: "Partially Completed", startedAt: "06:55:10", completedAt: "07:01:52",
      items: genItems("QLI", 200, 200, cloneFails, (i) => `BT Cloud Voice · Seat ${i + 1}`), events: ev([["06:55:09", "Created (Queued)", "Tom Hughes", "200 lines"], ["06:55:10", "Started", "System", ""], ["07:01:52", "Partially Completed", "System", "195 succeeded · 5 failed"]]) }),
    mk({ id: "BOP-1026", type: "Bulk Asset Transfer", tenant: "Acme", context: "Account Acme → Acme EU", initiatedBy: "Lena Fischer (Ops)", status: "Failed", startedAt: "06:10:00", completedAt: "06:10:48",
      items: genItems("AST", 40, 40, transferFails, (i) => `Router ${i + 1} · Berlin`), events: ev([["06:09:58", "Created (Queued)", "Lena Fischer", "40 assets"], ["06:10:00", "Started", "System", ""], ["06:10:48", "Failed", "System", "40/40 failed"]]) }),
    mk({ id: "BOP-1024", type: "Bulk MACD", tenant: "BT", context: "Order 00012790 · BT Wholesale", initiatedBy: "Sam Patel (Sales)", status: "Cancelled", startedAt: "05:30:00", completedAt: "05:33:12",
      items: genItems("AST", 800, 140, [], (i) => `Ethernet · Site ${i % 60}`).map((it) => (it.status === "Pending" ? { ...it, status: "Not processed" } : it)),
      events: ev([["05:29:58", "Created (Queued)", "Sam Patel", "800 assets"], ["05:30:00", "Started", "System", ""], ["05:33:12", "Cancelled", "Sam Patel", "Wrong order selected · 140 committed, 660 not processed"]]) }),
    mk({ id: "BOP-1023", type: "Bulk Adjust Price", tenant: "KPN", context: "Quote Q-77410 · KPN Zakelijk", initiatedBy: "Joris de Vries (Sales)", status: "Partially Completed", startedAt: "04:12:00", completedAt: "04:12:31",
      items: genItems("QLI", 64, 64, adjFails, (i) => `Samsung S23 · Site ${i + 1}`), events: ev([["04:11:59", "Created (Queued)", "Joris de Vries", "64 lines · One time −12%"], ["04:12:00", "Started", "System", ""], ["04:12:31", "Partially Completed", "System", "61 succeeded · 3 failed"]]) }),
    mk({ id: "BOP-1021", type: "Bulk Submit", tenant: "KPN", context: "Master Order MO-55090", initiatedBy: "Eva Bakker (Deal Desk)", status: "Paused", startedAt: "03:00:00", rate: 2,
      items: genItems("ORD", 300, 180, submitFails, (i) => `Sub-order ${i + 1} · Mobile`), events: ev([["02:59:58", "Created (Queued)", "Eva Bakker", "300 sub-orders"], ["03:00:00", "Started", "System", ""], ["03:04:10", "Paused", "Eva Bakker", "Waiting on address data fix"]]) }),
  ];
}

const counts = (op) => {
  const c = { total: op.items.length, ok: 0, fail: 0, pending: 0, np: 0 };
  op.items.forEach((i) => { if (i.status === "Succeeded") c.ok++; else if (i.status === "Failed") c.fail++; else if (i.status === "Pending") c.pending++; else c.np++; });
  return c;
};

/* ------------------------------------------------------------------ simulation tick */
function tick(w) {
  let { ops, lines, notifs, toasts } = w;
  let changed = false;
  const newToasts = [];
  ops = ops.map((op) => {
    if (op.status === "Queued") { changed = true; return { ...op, status: "Running", startedAt: clock(), events: [...op.events, { ts: clock(), event: "Started", actor: "System", detail: "1 shard · batch size 1" }] }; }
    if (op.status !== "Running") return op;
    changed = true;
    let items = [...op.items];
    let events = op.events;
    const isQuoteAdj = op.quote === QUOTE;
    const rate = op.rate || 1;
    for (let r = 0; r < rate; r++) {
      const idx = items.findIndex((i) => i.status === "Pending");
      if (idx < 0) break;
      const it = items[idx];
      let res;
      if (isQuoteAdj) {
        const line = lines.find((l) => l.id === it.lineId);
        const ispec = it.spec || op.spec; // per-line edited adjustment from the retry dialog
        res = evaluate(line, op, w.scenario, ispec);
        const before = op.spec.charge === "one" ? line.one : line.rec;
        if (!res.ok && res.cls === "Transient" && it.retryCount < w.settings.autoRetry) {
          items[idx] = { ...it, retryCount: it.retryCount + 1 };
          events = [...events, { ts: clock(), event: `Auto-retry ${it.retryCount + 1}/${w.settings.autoRetry}`, actor: "System", detail: `${it.lineId} · ${res.code}` }];
          continue;
        }
        if (res.ok) {
          lines = lines.map((l) => (l.id === line.id ? { ...l, [op.spec.charge === "one" ? "one" : "rec"]: res.next, ver: l.ver + 1, opId: null, last: { ok: true, opId: op.id, label: ispec.adjustments.map(adjLabel).join(", ") } } : l));
          items[idx] = { ...it, status: "Succeeded", before, after: res.next, payload: payload(line, ispec, before, res.next) };
        } else {
          lines = lines.map((l) => (l.id === line.id ? { ...l, opId: null, last: { ok: false, opId: op.id, code: res.code, msg: res.msg } } : l));
          items[idx] = { ...it, status: "Failed", before, after: null, code: res.code, cls: res.cls, error: res.msg, failedAt: clock(), snapVer: line.ver, payload: payload(line, ispec, before, res.next) };
        }
      } else {
        const f = it.planned && !(op.parentId && it.planned.cls !== "Non-retryable") ? it.planned : null;
        items[idx] = f ? { ...it, status: "Failed", code: f.code, cls: f.cls, error: f.msg, failedAt: clock(), retryCount: f.cls === "Transient" ? 1 : 0, payload: JSON.stringify({ itemId: it.lineId, context: it.product, error: f.code }, null, 2) } : { ...it, status: "Succeeded" };
      }
    }
    const next = { ...op, items, events };
    const c = counts(next);
    if (c.pending === 0) {
      const status = c.fail === 0 ? "Completed" : c.ok === 0 ? "Failed" : "Partially Completed";
      next.status = status; next.completedAt = clock();
      next.events = [...next.events, { ts: clock(), event: status, actor: "System", detail: `${c.ok} succeeded · ${c.fail} failed` }];
      const msg = `${op.id} ${op.type}: ${status}. ${c.ok} of ${c.total} succeeded${c.fail ? `, ${c.fail} failed` : ""}.`;
      notifs = [{ id: op.id + "-" + Date.now(), opId: op.id, msg, ts: clock(), read: false, status }, ...notifs];
      if (isQuoteAdj) { newToasts.push({ id: Date.now() + Math.random(), opId: op.id, status, ok: c.ok, fail: c.fail, total: c.total }); lines = lines.map((l) => (l.opId === op.id ? { ...l, opId: null } : l)); }
    }
    return next;
  });
  if (!changed) return w;
  return { ...w, ops, lines, notifs, toasts: [...toasts, ...newToasts] };
}

/* ------------------------------------------------------------------ small UI pieces */
function StatusPill({ status }) {
  const icon = status === "Running" ? <LoaderCircle className="size-3.5 animate-spin" /> : status === "Completed" ? <CircleCheck className="size-3.5" /> : status === "Failed" ? <CircleX className="size-3.5" /> : status === "Paused" ? <Pause className="size-3.5" /> : status === "Partially Completed" ? <TriangleAlert className="size-3.5" /> : <Clock className="size-3.5" />;
  return <Badge variant={STATUS_VARIANT[status]}>{icon}{status}</Badge>;
}

function SegBar({ op, tall }) {
  const c = counts(op);
  const pct = (n) => (c.total ? (n / c.total) * 100 : 0);
  return (
    <div className="grid gap-2">
      <div className={`flex w-full overflow-hidden rounded-full bg-muted ${tall ? "h-3" : "h-2"}`} role="progressbar" aria-valuenow={c.ok + c.fail} aria-valuemax={c.total} aria-label={`${c.ok + c.fail} of ${c.total} processed`}>
        <div className="bg-success transition-all duration-500" style={{ width: pct(c.ok) + "%" }} />
        <div className="bg-warning transition-all duration-500" style={{ width: pct(c.fail) + "%" }} />
        {op.status === "Running" && c.pending > 0 && <div className="bg-primary opacity-40 animate-pulse" style={{ width: Math.max(pct(1), 2) + "%" }} />}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground tabular-nums">
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-success" />{c.ok.toLocaleString()} succeeded</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-warning" />{c.fail.toLocaleString()} failed</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-muted-foreground opacity-40" />{c.pending.toLocaleString()} pending</span>
        {c.np > 0 && <span>{c.np.toLocaleString()} not processed</span>}
        <span className="ml-auto">{(c.ok + c.fail).toLocaleString()} of {c.total.toLocaleString()}</span>
      </div>
    </div>
  );
}

const eta = (op) => {
  const c = counts(op);
  if (TERMINAL.includes(op.status)) return null;
  if (op.status === "Paused") return "Paused";
  const s = Math.ceil((c.pending * TICK_MS) / 1000 / (op.rate || 1));
  return s > 90 ? `~${Math.ceil(s / 60)} min left` : `~${s}s left`;
};

function ActionsRow({ op, act, compact }) {
  const c = counts(op);
  const size = compact ? "sm" : "default";
  return (
    <div className="flex flex-wrap gap-2">
      {["Running"].includes(op.status) && <Button size={size} variant="secondary" onClick={() => act("pause", op.id)}><Pause />Pause</Button>}
      {op.status === "Paused" && <Button size={size} variant="secondary" onClick={() => act("resume", op.id)}><Play />Resume</Button>}
      {["Queued", "Running", "Paused"].includes(op.status) && <Button size={size} variant="outline" onClick={() => act("cancel", op.id)}><X />Cancel</Button>}
      {["Partially Completed", "Failed"].includes(op.status) && c.fail - (op.retriedIds || []).length > 0 && <Button size={size} onClick={() => act("retry", op.id)}><RotateCcw />Retry failed ({c.fail - (op.retriedIds || []).length})</Button>}
      {c.fail > 0 && <Button size={size} variant="outline" onClick={() => act("export", op.id)}><FileDown />Export failures</Button>}
    </div>
  );
}

/* ------------------------------------------------------------------ adjustment editor (wizard step 3, reused by retry) */
function AdjustmentEditor({ spec, setSpec }) {
  const [by, setBy] = useState("Percentage");
  const [dir, setDir] = useState("Discount");
  const [value, setValue] = useState("");
  const [code, setCode] = useState("ENT-VOL-10");
  const add = () => {
    const v = by === "Adjustment Code" ? code : value;
    if (!v) return;
    setSpec({ ...spec, adjustments: [...spec.adjustments, { by, dir, value: v }] });
    setValue("");
  };
  return (
    <div className="grid gap-4">
      <div className="flex gap-2">
        <Button size="sm" variant={spec.charge === "one" ? "default" : "outline"} onClick={() => setSpec({ ...spec, charge: "one" })}>One Time</Button>
        <Button size="sm" variant={spec.charge === "monthly" ? "default" : "outline"} onClick={() => setSpec({ ...spec, charge: "monthly" })}>Monthly</Button>
      </div>
      {spec.adjustments.length > 0 && (
        <div className="rounded-lg border border-border">
          <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-sm font-medium"><Tag className="size-4" />Applied adjustments</div>
          {spec.adjustments.map((a, i) => (
            <div key={i} className="flex items-center justify-between px-4 py-2 text-sm">
              <span>Price adjustment <span className="text-muted-foreground">· {a.by}</span></span>
              <span className="flex items-center gap-2 tabular-nums font-medium">{adjLabel(a)}
                <Button size="icon-xs" variant="ghost" aria-label="Remove adjustment" onClick={() => setSpec({ ...spec, adjustments: spec.adjustments.filter((_, j) => j !== i) })}><X /></Button></span>
            </div>
          ))}
        </div>
      )}
      <div className="grid items-end gap-3 rounded-lg border border-border p-4 sm:grid-cols-[1fr_auto_1fr_auto]">
        <div className="grid gap-1.5"><Label>Adjust by</Label>
          <Select value={by} onValueChange={setBy}><SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="Percentage">Percentage</SelectItem><SelectItem value="Amount">Amount</SelectItem><SelectItem value="Adjustment Code">Adjustment code</SelectItem></SelectContent></Select></div>
        {by !== "Adjustment Code" ? (
          <div className="flex gap-1">
            <Button size="sm" variant={dir === "Discount" ? "default" : "outline"} onClick={() => setDir("Discount")}>Discount</Button>
            <Button size="sm" variant={dir === "Upcharge" ? "default" : "outline"} onClick={() => setDir("Upcharge")}>Upcharge</Button>
          </div>
        ) : <span />}
        {by !== "Adjustment Code" ? (
          <div className="grid gap-1.5"><Label>Value {by === "Percentage" ? "(%)" : "($)"}</Label><Input type="number" min="0" value={value} onChange={(e) => setValue(e.target.value)} placeholder={by === "Percentage" ? "10" : "25.00"} /></div>
        ) : (
          <div className="grid gap-1.5"><Label>Code</Label>
            <Select value={code} onValueChange={setCode}><SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(CODES).map(([k, c]) => <SelectItem key={k} value={k}>{c.label}</SelectItem>)}</SelectContent></Select></div>
        )}
        <Button variant="outline" onClick={add}>+ Add</Button>
      </div>
      {spec.charge === "monthly" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5"><Label>Adjustment duration</Label>
            <Select value={spec.duration || ""} onValueChange={(v) => setSpec({ ...spec, duration: v })}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent><SelectItem value="12 months">12 months</SelectItem><SelectItem value="24 months">24 months</SelectItem><SelectItem value="Contract term">Contract term</SelectItem></SelectContent></Select></div>
          <div className="grid gap-1.5"><Label>Adjustment policy</Label>
            <Select value={spec.policy || ""} onValueChange={(v) => setSpec({ ...spec, policy: v })}><SelectTrigger><SelectValue placeholder="Select" /></SelectTrigger>
              <SelectContent><SelectItem value="Override">Override existing</SelectItem><SelectItem value="Stack">Stack on existing</SelectItem></SelectContent></Select></div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ Bulk Adjust Price wizard (mirrors existing 3-step modal) */
function BulkAdjustWizard({ open, onClose, lines, selectedIds, onSave, maxItems }) {
  const [step, setStep] = useState(1);
  const [mode, setMode] = useState("standard");
  const [children, setChildren] = useState(false);
  const [gridSel, setGridSel] = useState([]);
  const [spec, setSpec] = useState({ charge: "one", adjustments: [], duration: "", policy: "" });
  useEffect(() => { if (open) { setStep(1); setMode("standard"); setChildren(false); setSpec({ charge: "one", adjustments: [], duration: "", policy: "" }); setGridSel(selectedIds.filter((id) => !lines.find((l) => l.id === id).locked)); } }, [open]);
  const sel = lines.filter((l) => selectedIds.includes(l.id));
  const finalIds = mode === "standard" ? selectedIds : gridSel;
  const steps = mode === "advanced" ? 3 : 2;
  const cur = mode === "advanced" ? step : step === 1 ? 1 : 2;
  const over = finalIds.length > maxItems;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>Bulk Adjust Price</DialogTitle>
          <DialogDescription>{step === 2 && mode === "advanced" ? "Choose specific child line items using the attribute grid and filter as needed." : "Configure how the price adjustment applies to your selected line items."}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="mb-4 flex items-center gap-2 rounded-lg bg-muted px-4 py-2 text-sm font-medium"><Info className="size-4" />{finalIds.length} selected quote line items</div>
          {step === 1 && (
            <div className="grid gap-4">
              <div className="grid gap-3 sm:grid-cols-2">
                {[["standard", "Standard selection", "Apply adjustment to all selected root products.", ListChecks], ["advanced", "Advanced selection", "Choose specific child line items using attribute grid and filter as needed.", LayoutGrid]].map(([k, t, d, Ico]) => (
                  <button key={k} onClick={() => setMode(k)} className={`flex gap-3 rounded-lg border p-4 text-left transition ${mode === k ? "border-primary ring-2 ring-primary" : "border-border hover:bg-muted"}`}>
                    <Ico className="mt-0.5 size-5 shrink-0" /><span className="grid gap-1"><span className="font-medium">{t}</span><span className="text-sm text-muted-foreground">{d}</span></span>
                  </button>
                ))}
              </div>
              {mode === "standard" && <label className="flex items-center gap-2 text-sm"><Checkbox checked={children} onCheckedChange={(v) => setChildren(!!v)} />Add adjustments to the child items of the parent-child product line items</label>}
              {mode === "standard" && sel.some((l) => l.locked) && <p className="flex items-start gap-2 text-sm text-warning-text"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{sel.filter((l) => l.locked).length} selected line is price-locked. Standard selection will still submit it and the framework will report it as a failure.</p>}
            </div>
          )}
          {step === 2 && mode === "advanced" && (
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader><TableRow>
                  <TableHead className="w-10"><Checkbox checked={gridSel.length === sel.filter((l) => !l.locked).length && gridSel.length > 0} onCheckedChange={(v) => setGridSel(v ? sel.filter((l) => !l.locked).map((l) => l.id) : [])} aria-label="Select all" /></TableHead>
                  <TableHead>Member/Group</TableHead><TableHead>Handset make</TableHead><TableHead>Storage</TableHead><TableHead>Model</TableHead><TableHead>Color</TableHead>
                </TableRow></TableHeader>
                <TableBody>{sel.map((l) => (
                  <TableRow key={l.id} className={l.locked ? "opacity-60" : ""}>
                    <TableCell><Checkbox disabled={l.locked} checked={gridSel.includes(l.id)} onCheckedChange={(v) => setGridSel(v ? [...gridSel, l.id] : gridSel.filter((x) => x !== l.id))} aria-label={`Select ${l.loc}`} /></TableCell>
                    <TableCell className="text-sm"><span className="flex items-center gap-2">{l.loc}{l.locked && <Lock className="size-3.5" aria-label={l.lockReason} />}</span></TableCell>
                    <TableCell className="text-sm">{l.attrs.make}</TableCell><TableCell className="text-sm">{l.attrs.storage}</TableCell><TableCell className="text-sm">{l.attrs.model}</TableCell><TableCell className="text-sm">{l.attrs.color}</TableCell>
                  </TableRow>))}</TableBody>
              </Table>
            </div>
          )}
          {((step === 2 && mode === "standard") || step === 3) && <AdjustmentEditor spec={spec} setSpec={setSpec} />}
          {over && <p className="mt-3 flex items-center gap-2 text-sm text-danger-text"><TriangleAlert className="size-4" />{finalIds.length} items exceeds the tenant limit of {maxItems} items per bulk operation (Admin setting).</p>}
        </DialogBody>
        <DialogFooter className="items-center sm:justify-between">
          {step > 1 ? <Button variant="outline" onClick={() => setStep(step - 1)}>Previous</Button> : <span />}
          <div className="flex items-center gap-2" aria-label={`Step ${cur} of ${steps}`}>{Array.from({ length: steps }, (_, i) => <span key={i} className={`h-1.5 w-10 rounded-full ${i < cur ? "bg-primary" : "bg-muted"}`} />)}</div>
          {cur < steps ? <Button disabled={finalIds.length === 0} onClick={() => setStep(step + 1)}>Next</Button>
            : <Button disabled={!spec.adjustments.length || over || !finalIds.length} onClick={() => onSave({ ...spec, mode, includeChildren: children }, finalIds)}>Save</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Retry failed dialog */
function RetryDialog({ op, lines, scenario, onClose, onConfirm }) {
  const failed = op ? op.items.filter((i) => i.status === "Failed" && !(op.retriedIds || []).includes(i.lineId)) : [];
  const [sel, setSel] = useState([]);
  const [edit, setEdit] = useState(false);
  const [spec, setSpec] = useState(op ? op.spec : null);
  const [lineSpecs, setLineSpecs] = useState({}); // "Edit for this line": own adjustment per failed line
  const [editing, setEditing] = useState(null);
  useEffect(() => { if (op) { setSel(failed.filter((i) => i.cls !== "Non-retryable").map((i) => i.lineId)); setEdit(false); setSpec(op.spec); setLineSpecs({}); setEditing(null); } }, [op && op.id]);
  if (!op) return null;
  const isQuote = op.quote === QUOTE;
  const predict = (it) => {
    if (!isQuote) return it.cls === "Non-retryable" ? false : true;
    const line = lines.find((l) => l.id === it.lineId);
    return evaluate(line, { parentId: op.id }, scenario, lineSpecs[it.lineId] || spec).ok;
  };
  const willFail = failed.filter((i) => sel.includes(i.lineId) && !predict(i)).length;
  return (
    <Dialog open={!!op} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>Retry failed items · {op.id}</DialogTitle>
          <DialogDescription>Creates a child bulk operation with only the selected failed items and re-runs them through the same {op.type} handler. Items that already succeeded are not touched.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="grid gap-5">
            {isQuote && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted px-4 py-3 text-sm">
                <span><span className="text-muted-foreground">Adjustment:</span> <span className="font-medium">{specLabel(spec)}</span></span>
                <label className="flex items-center gap-2"><Switch checked={edit} onCheckedChange={setEdit} />Edit adjustment for retry</label>
              </div>
            )}
            {edit && <AdjustmentEditor spec={spec} setSpec={setSpec} />}
            <div className="overflow-x-auto rounded-lg border border-border">
              <Table>
                <TableHeader><TableRow><TableHead className="w-10" /><TableHead>Item</TableHead><TableHead>Failure</TableHead><TableHead>Class</TableHead><TableHead>Adjustment for this line</TableHead><TableHead>Unchanged since failure</TableHead><TableHead>Expected on retry</TableHead></TableRow></TableHeader>
                <TableBody>{failed.slice(0, 40).map((it) => {
                  const ok = predict(it);
                  const line = isQuote ? lines.find((l) => l.id === it.lineId) : null;
                  const fresh = !line || line.ver === it.snapVer;
                  const own = lineSpecs[it.lineId];
                  return (
                    <Fragment key={it.lineId}>
                    <TableRow>
                      <TableCell><Checkbox disabled={it.cls === "Non-retryable"} checked={sel.includes(it.lineId)} onCheckedChange={(v) => setSel(v ? [...sel, it.lineId] : sel.filter((x) => x !== it.lineId))} aria-label={`Retry ${it.lineId}`} /></TableCell>
                      <TableCell className="text-sm"><div className="font-medium">{it.label}</div><div className="text-muted-foreground">{it.product}</div></TableCell>
                      <TableCell className="max-w-xs text-sm">{it.error}</TableCell>
                      <TableCell><Badge variant={CLASS_VARIANT[it.cls]}>{it.cls}</Badge></TableCell>
                      <TableCell className="text-sm">{isQuote ? <div className="grid gap-1"><span className="font-medium">{(own || spec).adjustments.map(adjLabel).join(", ")}{own && <Badge variant="secondary" className="ml-1">edited</Badge>}</span>
                        <span className="flex gap-2"><Button size="xs" variant="ghost" onClick={() => { if (!own) setLineSpecs({ ...lineSpecs, [it.lineId]: JSON.parse(JSON.stringify(spec)) }); setEditing(editing === it.lineId ? null : it.lineId); if (!sel.includes(it.lineId)) setSel([...sel, it.lineId]); }}>Edit for this line</Button>
                        {own && <Button size="xs" variant="ghost" onClick={() => { const n = { ...lineSpecs }; delete n[it.lineId]; setLineSpecs(n); setEditing(null); }}>Reset</Button>}</span></div> : <span className="text-muted-foreground">–</span>}</TableCell>
                      <TableCell className="text-sm">{fresh ? <span className="flex items-center gap-1"><CircleCheck className="size-4" />Yes</span> : <Badge variant="warning">Needs review</Badge>}</TableCell>
                      <TableCell className="text-sm">{it.cls === "Non-retryable" ? <span className="text-muted-foreground">Excluded · fix at source</span> : ok ? <Badge variant="success">Likely to succeed</Badge> : <Badge variant="warning">Will fail again</Badge>}</TableCell>
                    </TableRow>
                    {editing === it.lineId && <TableRow><TableCell /><TableCell colSpan={6}><AdjustmentEditor spec={lineSpecs[it.lineId]} setSpec={(s) => setLineSpecs((p) => ({ ...p, [it.lineId]: typeof s === "function" ? s(p[it.lineId]) : s }))} /></TableCell></TableRow>}
                    </Fragment>);
                })}</TableBody>
              </Table>
            </div>
            {failed.length > 40 && <p className="text-sm text-muted-foreground">Showing 40 of {failed.length} failed items. All selected items are included in the retry.</p>}
            {willFail > 0 && <p className="flex items-start gap-2 text-sm text-warning-text"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{willFail} selected item{willFail > 1 ? "s" : ""} will likely fail again with the current adjustment. {isQuote ? "Edit the adjustment (e.g. a smaller discount) or route to Deal Desk for approval." : ""}</p>}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          {Object.keys(lineSpecs).filter((k) => sel.includes(k)).length > 0 && <span className="mr-auto text-sm text-muted-foreground">{Object.keys(lineSpecs).filter((k) => sel.includes(k)).length} line(s) use their own edited adjustment</span>}
          <Button disabled={!sel.length || (isQuote && !spec.adjustments.length)} onClick={() => onConfirm(op.id, sel, spec, lineSpecs)}><RotateCcw />Retry {sel.length} item{sel.length === 1 ? "" : "s"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Export dialog */
function ExportDialog({ op, onClose }) {
  if (!op) return null;
  const rows = op.items.filter((i) => i.status === "Failed");
  const esc = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const csv = ["Bulk Op,Item Id,Item context,Error code,Error message,Failure class,Retry count,Failed at,Payload snapshot"].concat(rows.map((r) => [op.id, r.lineId, r.product, r.code, r.error, r.cls, r.retryCount, r.failedAt, (r.payload || "").replace(/\s+/g, " ")].map(esc).join(","))).join("\n");
  const download = () => {
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a"); a.href = url; a.download = `${op.id}-failure-report.csv`; a.click(); URL.revokeObjectURL(url);
  };
  return (
    <Dialog open={!!op} onOpenChange={(o) => !o && onClose()}>
      <DialogContent size="xl">
        <DialogHeader><DialogTitle>Failure report · {op.id}</DialogTitle><DialogDescription>{rows.length} failed items with error, class, retry count and redacted payload snapshot.</DialogDescription></DialogHeader>
        <DialogBody><pre className="max-h-80 overflow-auto rounded-lg bg-muted p-4 text-xs leading-relaxed">{csv}</pre></DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={() => navigator.clipboard && navigator.clipboard.writeText(csv)}><Copy />Copy</Button>
          <Button onClick={download}><Download />Download CSV</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ Quote view (existing UI + inline observability) */
function QuoteView({ w, setW, act, openDetail, legacy, setLegacy }) {
  const [sel, setSel] = useState([]);
  const [panel, setPanel] = useState(true);
  const [wizard, setWizard] = useState(false);
  const [family, setFamily] = useState("All");
  const [showHistory, setShowHistory] = useState(true);
  const lines = w.lines;
  const quoteOps = w.ops.filter((o) => o.quote === QUOTE);
  const activeOp = quoteOps.find((o) => !TERMINAL.includes(o.status));
  const latest = quoteOps[0];
  const families = ["All", ...Array.from(new Set(lines.map((l) => l.family)))];
  const visible = lines.filter((l) => family === "All" || l.family === family);
  const selectable = visible.filter((l) => !l.opId);
  const one = lines.reduce((s, l) => s + l.one, 0), rec = lines.reduce((s, l) => s + l.rec, 0);
  const base = lines.reduce((s, l) => s + l.baseOne + l.baseRec, 0);
  const diff = one + rec - base;
  const blocking = legacy && activeOp;

  const save = (spec, ids) => {
    setWizard(false);
    const id = "BOP-" + (1040 + quoteOps.length);
    const op = { id, type: "Bulk Adjust Price", tenant: "Acme", quote: QUOTE, context: `Quote ${QUOTE} · Acme`, initiatedBy: USER, status: "Queued", createdAt: clock(), correlationId: corr(), spec, parentId: null, childIds: [],
      items: ids.map((lid) => { const l = lines.find((x) => x.id === lid); return { lineId: lid, label: `${lid} · ${l.loc.split(",")[0]}`, product: l.product, status: "Pending", retryCount: 0 }; }),
      events: [{ ts: clock(), event: "Created (Queued)", actor: USER, detail: `${ids.length} lines · ${specLabel(spec)}` }] };
    setW((p) => ({ ...p, ops: [op, ...p.ops], lines: p.lines.map((l) => (ids.includes(l.id) ? { ...l, opId: id } : l)) }));
    setSel([]);
  };

  return (
    <div className="grid gap-4">
      {/* record header */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border bg-card p-5">
        <div className="flex items-center gap-3">
          <div className="grid size-10 place-items-center rounded-lg bg-primary text-primary-foreground"><Tag className="size-5" /></div>
          <div><div className="text-sm text-muted-foreground">Enterprise Quote</div><div className="text-xl font-heading">{QUOTE}</div></div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted-foreground"><Switch checked={legacy} onCheckedChange={setLegacy} />Show current (blocking) behaviour</label>
          <Button variant={panel ? "default" : "outline"} onClick={() => setPanel(!panel)}>Pricing Controls</Button>
        </div>
        <div className="flex w-full flex-wrap gap-10 border-t border-border-subtle pt-4 text-sm">
          <div><div className="text-muted-foreground">One time total</div><div className="text-lg font-semibold tabular-nums">{fmt(one)}</div></div>
          <div><div className="text-muted-foreground">Monthly total</div><div className="text-lg font-semibold tabular-nums">{fmt(rec)}</div></div>
          <div><div className="text-muted-foreground">Price difference</div><div className="text-lg font-semibold tabular-nums">{fmt(diff)} <span className="text-sm text-muted-foreground">({base ? ((diff / base) * 100).toFixed(1) : 0}%)</span></div></div>
          <div><div className="text-muted-foreground">Quote total</div><div className="text-lg font-semibold tabular-nums">{fmt(one + rec)}</div></div>
        </div>
      </div>

      <div className={`relative grid gap-4 ${panel ? "xl:grid-cols-[1fr_400px]" : ""}`}>
        {/* summary grid */}
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium">Summary ({lines.length})</span>
            <span className="mx-2 h-4 w-px bg-border" />
            {families.map((f) => <Button key={f} size="xs" variant={family === f ? "secondary" : "ghost"} onClick={() => setFamily(f)}>{f}</Button>)}
            <span className="ml-auto text-sm text-muted-foreground">{sel.length} selected</span>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader><TableRow>
                <TableHead className="w-10"><Checkbox checked={selectable.length > 0 && selectable.every((l) => sel.includes(l.id))} onCheckedChange={(v) => setSel(v ? Array.from(new Set([...sel, ...selectable.map((l) => l.id)])) : sel.filter((id) => !selectable.find((l) => l.id === id)))} aria-label="Select all visible" /></TableHead>
                <TableHead>Member/Group</TableHead><TableHead>Product</TableHead><TableHead className="text-right">Recurring</TableHead><TableHead className="text-right">One time</TableHead><TableHead>Pricing status</TableHead>
              </TableRow></TableHeader>
              <TableBody>{visible.map((l) => {
                const op = l.opId && w.ops.find((o) => o.id === l.opId);
                const showLast = l.last && !legacy;
                return (
                  <TableRow key={l.id} className={l.opId ? "mesh-working" : ""}>
                    <TableCell><Checkbox disabled={!!l.opId} checked={sel.includes(l.id)} onCheckedChange={(v) => setSel(v ? [...sel, l.id] : sel.filter((x) => x !== l.id))} aria-label={`Select ${l.id}`} /></TableCell>
                    <TableCell className="text-sm"><span className="flex items-center gap-1.5">{l.loc.split(",")[0]}{l.locked && <Lock className="size-3.5 text-muted-foreground" aria-label={l.lockReason} />}</span></TableCell>
                    <TableCell className="text-sm">{l.product}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{fmt(l.rec)}{l.rec !== l.baseRec && <div className="text-xs text-muted-foreground line-through">{fmt(l.baseRec)}</div>}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{fmt(l.one)}{l.one !== l.baseOne && <div className="text-xs text-muted-foreground line-through">{fmt(l.baseOne)}</div>}</TableCell>
                    <TableCell className="text-sm">
                      {op && !legacy ? <Badge variant="info"><LoaderCircle className="size-3 animate-spin" />{op.status === "Paused" ? "Paused" : "Adjusting"} · {op.id}</Badge>
                        : showLast && l.last.ok ? <Badge variant="success"><CircleCheck className="size-3" />Adjusted {l.last.label}</Badge>
                        : showLast && !l.last.ok ? (
                          <button className="grid text-left" onClick={() => openDetail(l.last.opId, "failures")}>
                            <Badge variant="destructive"><CircleX className="size-3" />Failed · {l.last.opId}</Badge>
                            <span className="mt-1 max-w-56 text-xs text-danger-text">{l.last.code}</span>
                          </button>)
                        : <span className="text-muted-foreground">—</span>}
                    </TableCell>
                  </TableRow>);
              })}</TableBody>
            </Table>
          </div>
        </div>

        {/* pricing controls panel */}
        {panel && (
          <div className="grid content-start gap-4 rounded-xl border border-border bg-card p-4">
            <div className="flex items-center justify-between"><h3 className="text-lg font-heading">Pricing Controls</h3><Button size="icon-sm" variant="ghost" aria-label="Close pricing controls" onClick={() => setPanel(false)}><X /></Button></div>
            <Tabs defaultValue="discounts">
              <TabsList variant="line"><TabsTrigger value="discounts">Discounts</TabsTrigger><TabsTrigger value="promotions">Promotions</TabsTrigger></TabsList>
              <TabsContent value="discounts"><p className="py-3 text-sm text-muted-foreground">Discounts apply only at the Account or Order level. No discounts are applied.</p></TabsContent>
              <TabsContent value="promotions"><p className="py-3 text-sm text-muted-foreground">No promotions are applied to this quote.</p></TabsContent>
            </Tabs>
            <div className="grid gap-3 border-t border-border-subtle pt-4">
              <div className="flex items-center justify-between gap-2">
                <h4 className="font-semibold">Bulk Adjust Price</h4>
                <Button size="sm" disabled={!sel.length} onClick={() => setWizard(true)}>Apply Bulk Adjust Price</Button>
              </div>
              <p className="flex items-center gap-2 text-sm text-muted-foreground"><Info className="size-4" />Applies only to selected line items. {activeOp && !legacy ? "Lines in a running adjustment are locked; the rest of the quote stays editable." : ""}</p>

              {!legacy && latest && (
                <Card size="sm" className={!TERMINAL.includes(latest.status) ? "mesh-working" : ""}>
                  <CardContent className="grid gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button className="flex items-center gap-2 text-sm font-medium hover:underline" onClick={() => openDetail(latest.id)}>{latest.id}<ChevronRight className="size-4" /></button>
                      <StatusPill status={latest.status} />
                    </div>
                    <div className="text-sm text-muted-foreground">{specLabel(latest.spec)}{latest.parentId ? ` · retry of ${latest.parentId}` : ""}</div>
                    <SegBar op={latest} />
                    {eta(latest) && <div className="flex items-center gap-1.5 text-sm text-muted-foreground"><Clock className="size-4" />{eta(latest)}</div>}
                    {latest.status === "Partially Completed" && !latest.childIds.length && <p className="text-sm">{counts(latest).fail} line{counts(latest).fail > 1 ? "s" : ""} could not be adjusted. They are flagged in the summary table.</p>}
                    <ActionsRow op={latest} act={act} compact />
                    {latest.childIds.length > 0 && <button className="flex items-center gap-1.5 text-sm text-muted-foreground hover:underline" onClick={() => openDetail(latest.childIds[0])}><GitBranch className="size-4" />Retried in {latest.childIds[0]}</button>}
                  </CardContent>
                </Card>
              )}

              {!legacy && quoteOps.length > 1 && (
                <div className="grid gap-1">
                  <button className="flex items-center gap-1.5 text-sm font-medium" onClick={() => setShowHistory(!showHistory)}>{showHistory ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}<History className="size-4" />Bulk op history on this quote ({quoteOps.length})</button>
                  {showHistory && quoteOps.slice(1).map((o) => {
                    const c = counts(o);
                    return (
                      <button key={o.id} onClick={() => openDetail(o.id)} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
                        <span className="flex items-center gap-2">{o.parentId && <GitBranch className="size-3.5 text-muted-foreground" />}{o.id}<span className="text-muted-foreground tabular-nums">{c.ok}/{c.total}</span></span>
                        <StatusPill status={o.status} />
                      </button>);
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {blocking && (
          <div className="absolute inset-0 z-10 grid place-items-center rounded-xl bg-background/85 backdrop-blur-sm">
            <div className="grid justify-items-center gap-3 text-center"><Spinner className="size-8" /><p className="text-base">Bulk price adjustment is in progress…</p><p className="text-base">We'll notify you when it's complete.</p>
              <p className="mt-4 max-w-sm text-sm text-muted-foreground">Current experience: the whole quote is locked, with no counts, failures or retry. Turn off "Show current behaviour" to see the framework version.</p></div>
          </div>
        )}
      </div>

      <BulkAdjustWizard open={wizard} onClose={() => setWizard(false)} lines={lines} selectedIds={sel} onSave={save} maxItems={w.settings.maxItems} />
    </div>
  );
}

/* ------------------------------------------------------------------ Bulk Op detail view */
function DetailView({ w, opId, setOpId, act, tab, setTab, back }) {
  const op = w.ops.find((o) => o.id === opId) || w.ops[0];
  const [filter, setFilter] = useState("All");
  const [limit, setLimit] = useState(25);
  const [open, setOpen] = useState(null);
  if (!op) return null;
  const c = counts(op);
  const items = op.items.filter((i) => filter === "All" || i.status === filter);
  const fails = op.items.filter((i) => i.status === "Failed");
  const parent = op.parentId && w.ops.find((o) => o.id === op.parentId);
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="ghost" onClick={back}><ArrowLeft />Back</Button>
        <Select value={op.id} onValueChange={setOpId}><SelectTrigger className="w-80"><SelectValue /></SelectTrigger>
          <SelectContent>{w.ops.map((o) => <SelectItem key={o.id} value={o.id}>{o.id} · {o.type} · {o.status}</SelectItem>)}</SelectContent></Select>
      </div>

      <div className="grid gap-5 rounded-xl border border-border bg-card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="grid gap-1">
            <div className="text-sm text-muted-foreground">{op.type} · {op.tenant}</div>
            <h2 className="flex items-center gap-3 text-2xl font-heading">{op.id}<StatusPill status={op.status} /></h2>
            <div className="text-sm text-muted-foreground">{op.context}{op.spec ? ` · ${specLabel(op.spec)}` : ""}</div>
          </div>
          <ActionsRow op={op} act={act} />
        </div>
        <SegBar op={op} tall />
        <div className="grid grid-cols-2 gap-4 border-t border-border-subtle pt-4 text-sm sm:grid-cols-3 lg:grid-cols-6">
          {[["Initiated by", op.initiatedBy], ["Started", op.startedAt || "—"], ["Completed", op.completedAt || "—"], ["ETA", eta(op) || "—"], ["Correlation id", op.correlationId], ["Parent context", op.context.split(" · ")[0]]].map(([k, v]) => (
            <div key={k}><div className="text-muted-foreground">{k}</div><div className="truncate font-medium tabular-nums" title={v}>{v}</div></div>))}
        </div>
        {(parent || op.childIds.length > 0) && (
          <div className="flex flex-wrap items-center gap-2 text-sm"><GitBranch className="size-4 text-muted-foreground" />Lineage:
            {parent && <Button size="xs" variant="outline" onClick={() => setOpId(parent.id)}>{parent.id} (parent)</Button>}
            <Badge variant="secondary">{op.id}</Badge>
            {op.childIds.map((id) => <Button key={id} size="xs" variant="outline" onClick={() => setOpId(id)}>{id} (retry)</Button>)}
          </div>
        )}
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList><TabsTrigger value="items">Items ({c.total})</TabsTrigger><TabsTrigger value="failures">Failures ({c.fail})</TabsTrigger><TabsTrigger value="lifecycle">Lifecycle ({op.events.length})</TabsTrigger></TabsList>
        <TabsContent value="items" className="grid gap-3 pt-4">
          <div className="flex flex-wrap gap-2">{["All", "Succeeded", "Failed", "Pending", "Not processed"].map((f) => <Button key={f} size="xs" variant={filter === f ? "secondary" : "ghost"} onClick={() => { setFilter(f); setLimit(25); }}>{f}</Button>)}</div>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <Table>
              <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Context</TableHead><TableHead>Status</TableHead><TableHead className="text-right">Before → after</TableHead><TableHead className="text-right">Retries</TableHead></TableRow></TableHeader>
              <TableBody>{items.slice(0, limit).map((i) => (
                <TableRow key={i.lineId}>
                  <TableCell className="text-sm font-medium">{i.label}</TableCell><TableCell className="text-sm text-muted-foreground">{i.product}</TableCell>
                  <TableCell><Badge variant={i.status === "Succeeded" ? "success" : i.status === "Failed" ? "destructive" : i.status === "Pending" ? "secondary" : "outline"}>{i.status}</Badge></TableCell>
                  <TableCell className="text-right text-sm tabular-nums">{i.before != null ? `${fmt(i.before)} → ${i.after != null ? fmt(i.after) : "—"}` : "—"}</TableCell>
                  <TableCell className="text-right text-sm tabular-nums">{i.retryCount || 0}</TableCell>
                </TableRow>))}</TableBody>
            </Table>
          </div>
          {items.length > limit && <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setLimit(limit + 100)}>Show more ({items.length - limit} remaining)</Button>}
        </TabsContent>
        <TabsContent value="failures" className="grid gap-3 pt-4">
          {fails.length === 0 ? <p className="text-sm text-muted-foreground">No failed items.</p> : fails.slice(0, 50).map((f) => (
            <div key={f.lineId} className="rounded-xl border border-border bg-card">
              <button className="flex w-full flex-wrap items-start justify-between gap-3 p-4 text-left" onClick={() => setOpen(open === f.lineId ? null : f.lineId)} aria-expanded={open === f.lineId}>
                <div className="grid gap-1"><div className="flex items-center gap-2 font-medium">{open === f.lineId ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}{f.label}<span className="text-sm font-normal text-muted-foreground">{f.product}</span></div>
                  <div className="text-sm"><span className="font-mono text-danger-text">{f.code}</span> · {f.error}</div></div>
                <div className="flex items-center gap-2 text-sm text-muted-foreground"><Badge variant={CLASS_VARIANT[f.cls]}>{f.cls}</Badge>Retries {f.retryCount} · {f.failedAt}</div>
              </button>
              {open === f.lineId && <div className="border-t border-border-subtle p-4"><div className="mb-2 text-sm text-muted-foreground">Request payload snapshot (redacted per FLS)</div><pre className="overflow-auto rounded-lg bg-muted p-3 text-xs leading-relaxed">{f.payload}</pre></div>}
            </div>))}
          {fails.length > 50 && <p className="text-sm text-muted-foreground">Showing 50 of {fails.length}. Export the failure report for the full list.</p>}
        </TabsContent>
        <TabsContent value="lifecycle" className="pt-4">
          <Timeline>{[...op.events].reverse().map((e, i) => (
            <TimelineItem key={i} tone={e.event === "Completed" ? "success" : /Fail|Partially|Cancel|Paused/.test(e.event) ? "warning" : "default"} title={e.event} time={e.ts} description={`${e.actor}${e.detail ? " · " + e.detail : ""}`} />))}</Timeline>
        </TabsContent>
      </Tabs>
    </div>
  );
}

/* ------------------------------------------------------------------ Fleet dashboard */
function FleetView({ w, setW, openDetail }) {
  const [type, setType] = useState("All");
  const [status, setStatus] = useState("All");
  const ops = w.ops.filter((o) => (type === "All" || o.type === type) && (status === "All" || o.status === status));
  const all = w.ops.map((o) => ({ o, c: counts(o) }));
  const processed = all.reduce((s, x) => s + x.c.ok + x.c.fail, 0), failed = all.reduce((s, x) => s + x.c.fail, 0);
  const sigs = {};
  w.ops.forEach((o) => o.items.forEach((i) => { if (i.status === "Failed") { sigs[i.code] = sigs[i.code] || { code: i.code, cls: i.cls, msg: i.error, n: 0, ops: new Set() }; sigs[i.code].n++; sigs[i.code].ops.add(o.id); } }));
  const top = Object.values(sigs).sort((a, b) => b.n - a.n).slice(0, 6);
  const s = w.settings;
  const setS = (k, v) => setW((p) => ({ ...p, settings: { ...p.settings, [k]: v } }));
  return (
    <div className="grid gap-8">
      <Hero>
        <HeroEyebrow>Product Support · Deal Desk · all tenants</HeroEyebrow>
        <HeroTitle>Bulk ops health</HeroTitle>
        <HeroDescription>{all.filter((x) => x.o.status === "Running").length} operations running, {all.filter((x) => x.o.status === "Partially Completed").length} partially completed and waiting on a retry decision. Item failure rate {processed ? ((failed / processed) * 100).toFixed(1) : 0}% across {processed.toLocaleString()} processed items.</HeroDescription>
      </Hero>
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[["Running", all.filter((x) => ["Running", "Queued"].includes(x.o.status)).length, Activity], ["Paused", all.filter((x) => x.o.status === "Paused").length, Pause], ["Need retry decision", all.filter((x) => ["Partially Completed", "Failed"].includes(x.o.status) && !x.o.childIds.length).length, RotateCcw], ["Item failure rate", (processed ? ((failed / processed) * 100).toFixed(1) : 0) + "%", Gauge]].map(([k, v, Ico]) => (
          <Card key={k} variant="glass" size="sm"><CardContent className="grid gap-1"><div className="flex items-center gap-2 text-sm text-muted-foreground"><Ico className="size-4" />{k}</div><div className="text-3xl font-heading tabular-nums">{v}</div></CardContent></Card>))}
      </section>

      <section className="grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-xl font-heading">All bulk operations</h2>
          <div className="flex flex-wrap gap-2">
            <Select value={type} onValueChange={setType}><SelectTrigger className="w-52"><SelectValue /></SelectTrigger><SelectContent>{["All", "Bulk MACD", "Bulk Adjust Price", "Bulk Submit", "Bulk Clone", "Bulk Asset Transfer"].map((t) => <SelectItem key={t} value={t}>{t === "All" ? "All types" : t}</SelectItem>)}</SelectContent></Select>
            <Select value={status} onValueChange={setStatus}><SelectTrigger className="w-52"><SelectValue /></SelectTrigger><SelectContent>{["All", "Queued", "Running", "Paused", "Completed", "Partially Completed", "Failed", "Cancelled"].map((t) => <SelectItem key={t} value={t}>{t === "All" ? "All statuses" : t}</SelectItem>)}</SelectContent></Select>
          </div>
        </div>
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Bulk op</TableHead><TableHead>Type</TableHead><TableHead>Tenant · context</TableHead><TableHead>Status</TableHead><TableHead className="min-w-64">Progress</TableHead><TableHead>Initiated by</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>{ops.map((o) => {
              const c = counts(o);
              return (
                <TableRow key={o.id} className="cursor-pointer" onClick={() => openDetail(o.id)}>
                  <TableCell className="font-medium"><span className="flex items-center gap-1.5">{o.parentId && <GitBranch className="size-3.5 text-muted-foreground" />}{o.id}</span></TableCell>
                  <TableCell className="text-sm">{o.type}</TableCell>
                  <TableCell className="text-sm"><div>{o.tenant}</div><div className="text-muted-foreground">{o.context.split(" · ")[0]}</div></TableCell>
                  <TableCell><StatusPill status={o.status} /></TableCell>
                  <TableCell><div className="flex h-2 overflow-hidden rounded-full bg-muted"><div className="bg-success" style={{ width: (c.ok / c.total) * 100 + "%" }} /><div className="bg-warning" style={{ width: (c.fail / c.total) * 100 + "%" }} /></div>
                    <div className="mt-1 text-xs text-muted-foreground tabular-nums">{c.ok + c.fail}/{c.total} · {c.fail} failed{eta(o) ? " · " + eta(o) : ""}</div></TableCell>
                  <TableCell className="text-sm">{o.initiatedBy}</TableCell>
                  <TableCell><ChevronRight className="size-4 text-muted-foreground" /></TableCell>
                </TableRow>);
            })}</TableBody>
          </Table>
        </div>
      </section>

      <section className="grid gap-6 border-t border-border-subtle pt-6 lg:grid-cols-[3fr_2fr]">
        <div className="grid content-start gap-3">
          <h2 className="text-xl font-heading">Top error signatures</h2>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <Table>
              <TableHeader><TableRow><TableHead>Error code</TableHead><TableHead>Class</TableHead><TableHead className="text-right">Items</TableHead><TableHead className="text-right">Ops</TableHead></TableRow></TableHeader>
              <TableBody>{top.map((t) => (
                <TableRow key={t.code}><TableCell className="text-sm"><div className="font-mono">{t.code}</div><div className="max-w-md text-muted-foreground">{t.msg}</div></TableCell>
                  <TableCell><Badge variant={CLASS_VARIANT[t.cls]}>{t.cls}</Badge></TableCell><TableCell className="text-right tabular-nums">{t.n}</TableCell><TableCell className="text-right tabular-nums">{t.ops.size}</TableCell></TableRow>))}</TableBody>
            </Table>
          </div>
        </div>
        <Card>
          <CardHeader><CardTitle className="flex items-center gap-2"><Settings2 className="size-5" />Tenant thresholds</CardTitle><CardDescription>Operator Admin settings, no code required. These apply to new bulk operations in this prototype.</CardDescription></CardHeader>
          <CardContent className="grid gap-4">
            <div className="grid gap-1.5"><Label>Max items per bulk op</Label><Input type="number" min="1" value={s.maxItems} onChange={(e) => setS("maxItems", Math.max(1, parseInt(e.target.value) || 1))} /></div>
            <div className="grid gap-1.5"><Label>Automatic retries for transient errors</Label>
              <Select value={String(s.autoRetry)} onValueChange={(v) => setS("autoRetry", parseInt(v))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="0">None</SelectItem><SelectItem value="1">1 retry</SelectItem><SelectItem value="2">2 retries</SelectItem></SelectContent></Select></div>
            <div className="grid gap-1.5"><Label>Retention window for Bulk Op records (days)</Label><Input type="number" min="1" value={s.retention} onChange={(e) => setS("retention", parseInt(e.target.value) || 90)} /></div>
            <p className="text-sm text-muted-foreground">Progress refresh: under 5s via progress events, no per-poll queries.</p>
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ App */
export default function App() {
  const [w, setW] = useState(() => ({ ops: seedOps(), lines: seedLines(), notifs: [], toasts: [], scenario: "partial", settings: { maxItems: 5000, autoRetry: 1, retention: 90 } }));
  const [view, setView] = useState("quote");
  const [opId, setOpId] = useState("BOP-1031");
  const [tab, setTab] = useState("items");
  const [retryOp, setRetryOp] = useState(null);
  const [cancelOp, setCancelOp] = useState(null);
  const [exportOp, setExportOp] = useState(null);
  const [bell, setBell] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const prevView = useRef("quote");

  useEffect(() => { const t = setInterval(() => setW((p) => tick(p)), TICK_MS); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (!w.toasts.length) return;
    const t = setTimeout(() => setW((p) => ({ ...p, toasts: p.toasts.slice(1) })), 9000);
    return () => clearTimeout(t);
  }, [w.toasts]);

  const openDetail = (id, t = "items") => { prevView.current = view === "detail" ? prevView.current : view; setOpId(id); setTab(t); setView("detail"); setBell(false); };
  const ev = (op, event, detail, actor = USER) => [...op.events, { ts: clock(), event, actor, detail }];
  const act = (kind, id) => {
    const op = w.ops.find((o) => o.id === id);
    if (kind === "retry") return setRetryOp(op);
    if (kind === "cancel") return setCancelOp(op); // confirm first (revision 2)
    if (kind === "cancelConfirmed") { setCancelOp(null); kind = "cancel"; }
    if (kind === "export") return setExportOp(op);
    setW((p) => {
      let lines = p.lines;
      const ops = p.ops.map((o) => {
        if (o.id !== id) return o;
        if (kind === "pause") return { ...o, status: "Paused", events: ev(o, "Paused", "In-flight batch finished; no further items pulled") };
        if (kind === "resume") return { ...o, status: "Running", events: ev(o, "Resumed", "") };
        if (kind === "cancel") {
          const c = counts(o);
          lines = lines.map((l) => (l.opId === id ? { ...l, opId: null } : l));
          return { ...o, status: "Cancelled", completedAt: clock(), items: o.items.map((i) => (i.status === "Pending" ? { ...i, status: "Not processed" } : i)), events: ev(o, "Cancelled", `${c.ok + c.fail} committed (not rolled back), ${c.pending} not processed`) };
        }
        return o;
      });
      return { ...p, ops, lines };
    });
  };
  const confirmRetry = (parentId, lineIds, spec, lineSpecs = {}) => {
    setRetryOp(null);
    setW((p) => {
      const parent = p.ops.find((o) => o.id === parentId);
      const isQuote = parent.quote === QUOTE;
      const id = isQuote ? "BOP-" + (1040 + p.ops.filter((o) => o.quote === QUOTE).length) : "BOP-" + (1100 + p.ops.length);
      const child = { ...parent, id, status: "Queued", parentId, childIds: [], createdAt: clock(), startedAt: null, completedAt: null, correlationId: corr(), initiatedBy: isQuote ? USER : "Support Engineer", spec: isQuote ? spec : parent.spec, rate: 1,
        items: parent.items.filter((i) => lineIds.includes(i.lineId)).map((i) => ({ lineId: i.lineId, label: i.label, product: i.product, status: "Pending", retryCount: 0, planned: i.planned || null, spec: lineSpecs[i.lineId] || null })),
        events: [{ ts: clock(), event: "Created (Queued)", actor: isQuote ? USER : "Support Engineer", detail: `Retry of ${parentId} · ${lineIds.length} failed items${isQuote && specLabel(spec) !== specLabel(parent.spec) ? " · adjustment edited to " + specLabel(spec) : ""}` }] };
      const edited = Object.keys(lineSpecs).filter((k) => lineIds.includes(k)).length;
      const ops = p.ops.map((o) => (o.id === parentId ? { ...o, childIds: [...o.childIds, id], retriedIds: [...(o.retriedIds || []), ...lineIds], events: ev(o, "Retry Failed", `Child ${id} created with ${lineIds.length} items${edited ? ` · ${edited} with their own edited adjustment` : ""}`) } : o));
      const lines = isQuote ? p.lines.map((l) => (lineIds.includes(l.id) ? { ...l, opId: id } : l)) : p.lines;
      return { ...p, ops: [child, ...ops], lines };
    });
  };
  const unread = w.notifs.filter((n) => !n.read).length;

  return (
    <div className="min-h-full w-full bg-background">
      {/* app bar */}
      <header className="sticky top-0 z-20 flex flex-wrap items-center gap-3 border-b border-border bg-card px-6 py-3">
        <span className="font-heading text-lg">Enterprise Sales App</span>
        <Tabs value={view === "detail" ? "detail" : view} onValueChange={(v) => (v === "detail" ? openDetail(opId) : setView(v))}>
          <TabsList><TabsTrigger value="quote">Quote · sales user</TabsTrigger><TabsTrigger value="detail">Bulk op detail</TabsTrigger><TabsTrigger value="fleet">Fleet dashboard</TabsTrigger></TabsList>
        </Tabs>
        <div className="ml-auto flex items-center gap-3">
          <span className="text-sm text-muted-foreground">Demo outcome</span>
          <Select value={w.scenario} onValueChange={(v) => setW((p) => ({ ...p, scenario: v }))}><SelectTrigger className="w-56"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="partial">Partial failure (realistic)</SelectItem><SelectItem value="allok">All eligible lines succeed</SelectItem><SelectItem value="engine">Pricing engine outage</SelectItem></SelectContent></Select>
          <div className="relative">
            <Button size="icon" variant="ghost" aria-label={`Notifications, ${unread} unread`} onClick={() => { setBell(!bell); setW((p) => ({ ...p, notifs: p.notifs.map((n) => ({ ...n, read: true })) })); }}><Bell /></Button>
            {unread > 0 && <span className="pointer-events-none absolute -right-0.5 -top-0.5 grid size-5 place-items-center rounded-full bg-primary text-xs text-primary-foreground">{unread}</span>}
            {bell && (
              <div className="absolute right-0 top-11 z-30 w-96 rounded-xl border border-border bg-card p-2 shadow-lg">
                <div className="px-2 py-1.5 text-sm font-medium">Notifications</div>
                {w.notifs.length === 0 ? <p className="px-2 py-3 text-sm text-muted-foreground">No notifications yet. Run a bulk adjustment on the quote.</p> : w.notifs.slice(0, 8).map((n) => (
                  <button key={n.id} onClick={() => openDetail(n.opId, n.status === "Completed" ? "items" : "failures")} className="grid w-full gap-0.5 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted">
                    <span>{legacy ? "Bulk price adjustment completed." : n.msg}</span><span className="text-xs text-muted-foreground">{n.ts}{legacy ? "" : " · open bulk op"}</span>
                  </button>))}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="border-b border-border-subtle bg-muted px-6 py-2 text-sm text-muted-foreground">
        Prototype. The working build (revision 2, 7 Dec: cancel confirmation, progress over applicable lines, root/child roll-up, per-line retry edit, auto-pause on lock, timeline, dashboard from the quote) runs in the ESM 264 org:{" "}
        <a className="underline" href="https://esm264.my.salesforce.com/lightning/n/Bulk_Operations" target="_blank" rel="noopener noreferrer">Bulk Operations dashboard</a> ·{" "}
        <a className="underline" href="https://esm264.my.salesforce.com/lightning/n/Bulk_Ops_Quote_Workspace?c__quoteId=0Q0Ws000009lPR4KAM" target="_blank" rel="noopener noreferrer">Summary workspace</a>
      </div>
      <main className="p-6">
        {view === "quote" && <QuoteView w={w} setW={setW} act={act} openDetail={openDetail} legacy={legacy} setLegacy={setLegacy} />}
        {view === "detail" && <DetailView w={w} opId={opId} setOpId={setOpId} act={act} tab={tab} setTab={setTab} back={() => setView(prevView.current || "quote")} />}
        {view === "fleet" && <FleetView w={w} setW={setW} openDetail={openDetail} />}
      </main>

      {/* toasts */}
      <div className="fixed bottom-4 right-4 z-40 grid w-96 gap-2" aria-live="polite">
        {w.toasts.map((t) => (
          <div key={t.id} className="grid gap-2 rounded-xl border border-border bg-card p-4 shadow-lg">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">{t.status === "Completed" ? <CircleCheck className="mt-0.5 size-5" /> : <TriangleAlert className="mt-0.5 size-5" />}
                <div><div className="font-medium">{legacy ? "Bulk price adjustment completed" : `${t.opId} ${t.status.toLowerCase()}`}</div>
                  {!legacy && <div className="text-sm text-muted-foreground tabular-nums">{t.ok} of {t.total} lines adjusted{t.fail ? ` · ${t.fail} failed` : ""}</div>}</div></div>
              <Button size="icon-xs" variant="ghost" aria-label="Dismiss" onClick={() => setW((p) => ({ ...p, toasts: p.toasts.filter((x) => x.id !== t.id) }))}><X /></Button>
            </div>
            {!legacy && t.fail > 0 && <div className="flex gap-2"><Button size="sm" onClick={() => { setW((p) => ({ ...p, toasts: p.toasts.filter((x) => x.id !== t.id) })); act("retry", t.opId); }}><RotateCcw />Retry failed</Button><Button size="sm" variant="outline" onClick={() => openDetail(t.opId, "failures")}>View failures</Button></div>}
          </div>))}
      </div>

      <Dialog open={!!cancelOp} onOpenChange={(o) => !o && setCancelOp(null)}>
        {cancelOp && (() => { const c = counts(cancelOp); return (
          <DialogContent>
            <DialogHeader><DialogTitle>Cancel {cancelOp.id}?</DialogTitle>
              <DialogDescription>Cancel stops the run after the items in progress. Nothing is rolled back.</DialogDescription></DialogHeader>
            <DialogBody><div className="grid gap-2 text-sm">
              <p className="flex items-start gap-2"><CircleCheck className="mt-0.5 size-4 shrink-0" />{c.ok} item{c.ok === 1 ? " is" : "s are"} already done and stay changed.</p>
              <p className="flex items-start gap-2"><X className="mt-0.5 size-4 shrink-0" />{c.pending} pending item{c.pending === 1 ? "" : "s"} will not be processed (marked Not processed) and can be retried later.</p>
              {c.fail > 0 && <p className="flex items-start gap-2"><TriangleAlert className="mt-0.5 size-4 shrink-0" />{c.fail} failed item{c.fail === 1 ? "" : "s"} stay failed and can be retried.</p>}
            </div></DialogBody>
            <DialogFooter><Button variant="outline" onClick={() => setCancelOp(null)}>Keep running</Button><Button variant="destructive" onClick={() => act("cancelConfirmed", cancelOp.id)}>Cancel remaining items</Button></DialogFooter>
          </DialogContent>); })()}
      </Dialog>
      <RetryDialog op={retryOp} lines={w.lines} scenario={w.scenario} onClose={() => setRetryOp(null)} onConfirm={confirmRetry} />
      <ExportDialog op={exportOp} onClose={() => setExportOp(null)} />
    </div>
  );
}
