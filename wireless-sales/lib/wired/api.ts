import {
  parseWiredDeleted,
  parseWiredEditPlan,
  parseWiredHistory,
  parseWiredIncomplete,
  parseWiredSale,
  type MemoStatus,
  type WiredDeletedSale,
  type WiredEditPlan,
  type WiredHistoryEntry,
  type WiredIncompleteOp,
  type WiredSale,
  type WiredSaleInput,
} from "@/lib/wired/types";

/* 화면 ↔ 우리 서버(/api/wired/*). 유선 Apps Script 주소·비밀값은 화면에 두지 않는다. */

const NETWORK_FAIL = "서버와 통신하지 못했습니다. 새로고침해 저장되었는지 확인한 뒤 다시 시도해 주세요.";

async function call(url: string, init: RequestInit = {}): Promise<Record<string, unknown> & { ok: boolean; message: string }> {
  try {
    const res = await fetch(url, { cache: "no-store", ...init });
    const data = (await res.json()) as Record<string, unknown>;
    if (typeof data?.ok !== "boolean") throw new Error("invalid");
    return { ...data, ok: data.ok as boolean, message: typeof data.message === "string" ? data.message : "" };
  } catch {
    return { ok: false, message: NETWORK_FAIL };
  }
}

const post = (url: string, body: unknown) => call(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export async function fetchWiredSales(): Promise<
  { ok: true; sales: WiredSale[]; invalidRows: number; deleted: WiredDeletedSale[]; incomplete: WiredIncompleteOp[] } | { ok: false; message: string }
> {
  const r = await call("/api/wired/sales");
  if (!r.ok) return { ok: false, message: r.message };
  const raw = Array.isArray(r.sales) ? r.sales : null;
  const sales = raw?.map(parseWiredSale) ?? null;
  const deleted = Array.isArray(r.deleted) ? r.deleted.map(parseWiredDeleted) : [];
  const incomplete = Array.isArray(r.incomplete) ? r.incomplete.map(parseWiredIncomplete) : [];
  if (!sales || sales.some((s) => !s) || deleted.some((x) => !x) || incomplete.some((x) => !x)) return { ok: false, message: "유선 판매 응답 형식이 올바르지 않습니다." };
  return { ok: true, sales: sales as WiredSale[], invalidRows: typeof r.invalidRows === "number" ? r.invalidRows : 0, deleted: deleted as WiredDeletedSale[], incomplete: incomplete as WiredIncompleteOp[] };
}

/* ── 5차: 판매 수정·삭제·복구 ── */
export type EditRequest =
  | { op: "edit"; requestId: string; id: string; version: number; sale: Omit<WiredSaleInput, "saleType"> & { saleType: WiredSaleInput["saleType"] | "" }; lines: { id: string | null; version: number }[]; sellerUnchanged: boolean; dryRun: boolean }
  | { op: "delete"; requestId: string; id: string; version: number; reason?: string; dryRun: boolean }
  | { op: "restore"; requestId: string; id: string; version: number; dryRun: boolean }
  | { op: "journalRevert"; opId: string };

export async function editWired(req: EditRequest): Promise<
  | { ok: true; message: string; duplicate: boolean; sale: WiredSale | null; plan: WiredEditPlan | null; impact: Record<string, unknown> | null }
  | { ok: false; message: string; conflict: boolean }
> {
  const r = await post("/api/wired/edit", req);
  if (!r.ok) return { ok: false, message: r.message, conflict: r.conflict === true };
  const sale = r.sale ? parseWiredSale(r.sale) : null;
  if (r.sale && (!sale || ("id" in req && sale.id !== req.id))) return { ok: false, message: "응답을 확인하지 못했습니다. 새로고침해 확인해 주세요.", conflict: false };
  const plan = r.plan && typeof r.plan === "object" ? parseWiredEditPlan(r.plan as Record<string, unknown>) : null;
  if (req.op === "edit" && !r.duplicate && !plan) return { ok: false, message: "수정 응답을 확인하지 못했습니다. 새로고침해 확인해 주세요.", conflict: false };
  const impact = r.impact && typeof r.impact === "object" ? (r.impact as Record<string, unknown>) : null;
  return { ok: true, message: r.message, duplicate: r.duplicate === true, sale, plan, impact };
}

export interface RegisterResult {
  notSaved?: boolean;
  requestId: string;
  ok: boolean;
  message: string;
  duplicate?: boolean;
  sale?: WiredSale;
}

export async function registerWiredSales(items: { requestId: string; sale: WiredSaleInput }[]): Promise<{ ok: boolean; message: string; results: RegisterResult[]; notSaved: boolean }> {
  const r = await post("/api/wired/sales", { items });
  const results = Array.isArray(r.results)
    ? (r.results as Record<string, unknown>[]).map((x) => ({
        requestId: String(x.requestId ?? ""),
        ok: x.ok === true,
        message: String(x.message ?? ""),
        notSaved: x.notSaved === true,
        duplicate: x.duplicate === true,
        sale: parseWiredSale(x.sale) ?? undefined,
      }))
    : [];
  return { ok: r.ok, message: r.message, results, notSaved: r.notSaved === true };
}

export type ChangeRequest =
  | { op: "open"; id: string; version: number; done: boolean }
  | { op: "renewConfirm"; id: string; version: number; done: boolean }
  | { op: "lineRetype"; id: string; version: number; lines: { id: string; version: number }[] }
  | { op: "groupOpen"; id: string; version: number; requestId: string; group: "standard" | "gtt"; lines: { id: string; version: number }[]; done: boolean }
  | { op: "lineOpen"; id: string; lineId: string; version: number; done: boolean }
  | { op: "schedule"; id: string; version: number; date: string }
  | { op: "memo"; id: string; version: number; status: MemoStatus }
  | { op: "budget"; id: string; version: number; kos: number; otherName: string; other: number; benefit: number; reason?: "edit" | "other" | "revert" };

export async function changeWired(req: ChangeRequest): Promise<{ ok: true; sale: WiredSale; message: string } | { ok: false; message: string; conflict?: boolean }> {
  const r = await post("/api/wired/change", req);
  if (!r.ok) return { ok: false, message: r.message, conflict: r.conflict === true };
  const sale = parseWiredSale(r.sale);
  if (!sale || sale.id !== req.id) return { ok: false, message: "저장 응답을 확인하지 못했습니다. 새로고침해 확인해 주세요." };
  return { ok: true, sale, message: r.message };
}

export async function fetchWiredHistory(id: string): Promise<{ ok: true; history: WiredHistoryEntry[] } | { ok: false; message: string }> {
  const r = await call(`/api/wired/history?id=${encodeURIComponent(id)}`);
  if (!r.ok) return { ok: false, message: r.message };
  const list = Array.isArray(r.history) ? r.history.map(parseWiredHistory) : null;
  if (!list || list.some((h) => !h)) return { ok: false, message: "이력 응답 형식이 올바르지 않습니다." };
  return { ok: true, history: list as WiredHistoryEntry[] };
}

export type SpotRequest =
  | { op: "spotAdd"; batchId: string; spotNo: string; amount: number; targets: string[] }
  | { op: "spotCancel"; entryIds: string[] }
  | { op: "spotCancel"; batchId: string };

export async function changeWiredSpot(req: SpotRequest): Promise<
  | { ok: true; sales: WiredSale[]; message: string; added: number; cancelled: number; skipped: { id: string; reason: string }[]; duplicate: boolean }
  | { ok: false; message: string }
> {
  const r = await post("/api/wired/spot", req);
  if (!r.ok) return { ok: false, message: r.message };
  const sales = Array.isArray(r.sales) ? r.sales.map(parseWiredSale) : null;
  if (!sales || sales.some((s) => !s)) return { ok: false, message: "충청정책 응답을 확인하지 못했습니다. 새로고침해 확인해 주세요." };
  const skipped = Array.isArray(r.skipped) ? (r.skipped as { id: string; reason: string }[]) : [];
  return {
    ok: true, sales: sales as WiredSale[], message: r.message,
    added: typeof r.added === "number" ? r.added : 0, cancelled: typeof r.cancelled === "number" ? r.cancelled : 0, skipped, duplicate: r.duplicate === true,
  };
}

export function newBatchId(): string {
  return `wb-${newRequestId().slice(4)}`;
}

export function newRequestId(): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `req-${rand.toLowerCase()}`;
}
