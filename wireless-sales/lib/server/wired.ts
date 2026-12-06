import "server-only";
import { AppsScriptError, shortText } from "@/lib/server/apps-script";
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

/*
 * 유선관리 — 유선 전용 Apps Script(apps-script-wired/wired.gs)와 통신.
 * 무선 Apps Script(APPS_SCRIPT_URL)와 다른 주소·다른 비밀값을 쓴다:
 *   WIRED_APPS_SCRIPT_URL         유선 Apps Script 웹앱 주소
 *   WIRED_APPS_SCRIPT_API_SECRET  유선 Apps Script 스크립트 속성 API_SECRET 과 같은 값
 * → 유선 요청은 무선장표에 닿지 않고, 무선 요청은 유선 시트에 닿지 않는다.
 * 로그인 확인만 무선 쪽 공통 로그인(requireAuth)을 그대로 쓴다.
 * 고객명·접속번호는 로그에 남기지 않는다.
 */

export const WIRED_HANDLER = "ktp-wired";
const TIMEOUT_MS = 30_000;

function readConfig(): { url: string; secret: string } {
  const url = process.env.WIRED_APPS_SCRIPT_URL?.trim();
  const secret = process.env.WIRED_APPS_SCRIPT_API_SECRET?.trim();
  if (!url || !secret) {
    throw new AppsScriptError("not_configured", "유선 저장소 연결 설정(WIRED_APPS_SCRIPT_URL·WIRED_APPS_SCRIPT_API_SECRET)이 아직 없습니다.");
  }
  try {
    new URL(url);
  } catch {
    throw new AppsScriptError("not_configured", "WIRED_APPS_SCRIPT_URL 이 올바른 주소가 아닙니다.");
  }
  if (url === process.env.APPS_SCRIPT_URL?.trim()) {
    // 무선 Apps Script 주소를 잘못 넣은 경우 — 유선 요청을 무선장표 쪽으로 보내지 않는다
    throw new AppsScriptError("not_configured", "WIRED_APPS_SCRIPT_URL 이 무선 Apps Script 주소와 같습니다. 유선 전용 주소를 넣어 주세요.");
  }
  return { url, secret };
}

export function wiredConfigured(): boolean {
  try {
    readConfig();
    return true;
  } catch {
    return false;
  }
}

async function postWired(payload: Record<string, unknown>, rejectedMessage: string): Promise<Record<string, unknown>> {
  const { url, secret } = readConfig();
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, action: "wired", ...payload }),
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new AppsScriptError(timedOut ? "timeout" : "network", timedOut ? "유선 저장소 응답 시간이 초과되었습니다." : "유선 저장소에 연결하지 못했습니다.");
  }
  const text = await response.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text);
  } catch {
    throw new AppsScriptError("bad_response", `유선 저장소 응답을 읽을 수 없습니다. (HTTP ${response.status})`);
  }
  if (data.handler !== WIRED_HANDLER) {
    throw new AppsScriptError("bad_response", "유선 저장소가 아닌 곳에서 응답했습니다. WIRED_APPS_SCRIPT_URL 을 확인해 주세요.");
  }
  if (data.ok !== true) throw new AppsScriptError("rejected", shortText(data.message) || rejectedMessage, data);
  return data;
}

function saleOf(raw: unknown): WiredSale {
  const s = parseWiredSale(raw);
  if (!s) throw new AppsScriptError("bad_response", "유선 판매 응답 형식이 올바르지 않습니다.");
  return s;
}

export async function listWiredSales(): Promise<{ sales: WiredSale[]; invalidRows: number; deleted: WiredDeletedSale[]; incomplete: WiredIncompleteOp[] }> {
  const data = await postWired({ op: "list" }, "유선 판매 조회를 거부했습니다.");
  if (!Array.isArray(data.sales)) throw new AppsScriptError("bad_response", "유선 판매 조회 응답 형식이 올바르지 않습니다.");
  // 5차 이전 Apps Script 응답에는 deleted·incomplete 가 없음 → 빈 목록
  const deleted = Array.isArray(data.deleted) ? data.deleted.map(parseWiredDeleted) : [];
  const incomplete = Array.isArray(data.incomplete) ? data.incomplete.map(parseWiredIncomplete) : [];
  if (deleted.some((x) => !x) || incomplete.some((x) => !x)) throw new AppsScriptError("bad_response", "유선 판매 조회 응답 형식이 올바르지 않습니다.");
  return { sales: data.sales.map(saleOf), invalidRows: typeof data.invalidRows === "number" ? data.invalidRows : 0, deleted: deleted as WiredDeletedSale[], incomplete: incomplete as WiredIncompleteOp[] };
}

/** 5차: 판매 수정·삭제·복구·작업 되돌리기 */
export type WiredEditRequest =
  | { op: "edit"; requestId: string; id: string; version: number; sale: WiredSaleInput | (Omit<WiredSaleInput, "saleType"> & { saleType: "" }); lines: { id: string | null; version: number }[]; sellerUnchanged: boolean; dryRun: boolean }
  | { op: "delete"; requestId: string; id: string; version: number; reason: string; dryRun: boolean }
  | { op: "restore"; requestId: string; id: string; version: number; dryRun: boolean }
  | { op: "journalRevert"; opId: string };

export interface WiredEditResult {
  message: string;
  duplicate: boolean;
  sale: WiredSale | null;
  plan: WiredEditPlan | null;
  impact: Record<string, unknown> | null;
}

export async function wiredEditOp(req: WiredEditRequest): Promise<WiredEditResult> {
  const data = await postWired({ ...req, by: "관리자" }, "유선 판매 수정·삭제를 거부했습니다.");
  const sale = data.sale ? saleOf(data.sale) : null;
  if (sale && "id" in req && sale.id !== req.id) throw new AppsScriptError("bad_response", "다른 판매의 응답이 왔습니다. 새로고침해 확인해 주세요.");
  let plan: WiredEditPlan | null = null;
  if (req.op === "edit" && !data.duplicate) {
    plan = parseWiredEditPlan(data);
    if (!plan) throw new AppsScriptError("bad_response", "수정 응답 형식이 올바르지 않습니다.");
  }
  const impact = data.impact && typeof data.impact === "object" ? (data.impact as Record<string, unknown>) : null;
  return { message: shortText(data.message), duplicate: data.duplicate === true, sale, plan, impact };
}

export async function createWiredSale(requestId: string, sale: WiredSaleInput): Promise<{ sale: WiredSale; duplicate: boolean }> {
  const data = await postWired({ op: "create", requestId, sale, by: "관리자" }, "유선 판매 등록을 거부했습니다.");
  return { sale: saleOf(data.sale), duplicate: data.duplicate === true };
}

export type WiredChange =
  | { op: "open"; id: string; version: number; done: boolean }
  | { op: "renewConfirm"; id: string; version: number; done: boolean }
  | { op: "lineRetype"; id: string; version: number; lines: { id: string; version: number }[] }
  | { op: "groupOpen"; id: string; version: number; requestId: string; group: "standard" | "gtt"; lines: { id: string; version: number }[]; done: boolean }
  | { op: "lineOpen"; id: string; lineId: string; version: number; done: boolean }
  | { op: "schedule"; id: string; version: number; date: string }
  | { op: "memo"; id: string; version: number; status: MemoStatus }
  | { op: "budget"; id: string; version: number; kos: number; otherName: string; other: number; benefit: number; reason: "edit" | "other" | "revert" };

export async function changeWiredSale(change: WiredChange): Promise<WiredSale> {
  // lineOpen 은 상품 행 ID·버전으로 보낸다 (id = 화면이 기대하는 접수 ID, 응답 확인용)
  const payload = change.op === "lineOpen" ? { op: "lineOpen", lineId: change.lineId, version: change.version, done: change.done } : change;
  const data = await postWired({ ...payload, by: "관리자" }, "유선 판매 변경을 거부했습니다.");
  const sale = saleOf(data.sale);
  if (sale.id !== change.id) throw new AppsScriptError("bad_response", "다른 판매의 응답이 왔습니다. 새로고침해 확인해 주세요.");
  return sale;
}

export type WiredSpotRequest =
  | { op: "spotAdd"; batchId: string; spotNo: string; amount: number; targets: string[] }
  | { op: "spotCancel"; entryIds: string[] }
  | { op: "spotCancel"; batchId: string };

export async function changeWiredSpot(req: WiredSpotRequest): Promise<{ sales: WiredSale[]; message: string; added: number; cancelled: number; skipped: { id: string; reason: string }[]; duplicate: boolean }> {
  const data = await postWired({ ...req, by: "관리자" }, "충청정책 처리를 거부했습니다.");
  if (!Array.isArray(data.sales)) throw new AppsScriptError("bad_response", "충청정책 응답 형식이 올바르지 않습니다.");
  const skipped = Array.isArray(data.skipped)
    ? (data.skipped as Record<string, unknown>[]).map((x) => ({ id: String(x.id ?? ""), reason: String(x.reason ?? "").slice(0, 80) }))
    : [];
  return {
    sales: data.sales.map(saleOf),
    message: shortText(data.message),
    added: typeof data.added === "number" ? data.added : 0,
    cancelled: typeof data.cancelled === "number" ? data.cancelled : 0,
    skipped,
    duplicate: data.duplicate === true,
  };
}

export async function wiredHistory(id: string): Promise<WiredHistoryEntry[]> {
  const data = await postWired({ op: "history", id }, "유선 이력 조회를 거부했습니다.");
  if (!Array.isArray(data.history)) throw new AppsScriptError("bad_response", "유선 이력 응답 형식이 올바르지 않습니다.");
  return data.history.map((h) => {
    const e = parseWiredHistory(h);
    if (!e || e.id !== id) throw new AppsScriptError("bad_response", "유선 이력 형식이 올바르지 않습니다.");
    return e;
  });
}
