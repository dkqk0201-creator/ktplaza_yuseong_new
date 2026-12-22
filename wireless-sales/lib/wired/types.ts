/*
 * 유선관리 — 공통 자료형.
 *
 * 저장소: 무선장표와 완전히 분리된 별도 구글 스프레드시트 + 별도 Apps Script 프로젝트 (apps-script-wired/wired.gs).
 *   - 유선판매원장 1행 = 고객 1명의 유선 접수 1건 (인터넷+TV 처럼 상품이 여러 개여도 1행)
 *     → 접수 건수·예산(확보·그외·충청·고객혜택)은 접수 단위로 한 번만 계산 (상품 수만큼 곱하지 않음).
 *   - 2차(2026-11-29): 유선상품판매 1행 = 상품 1개(추가TV 2대는 2행) — 판매구분(순신규/약정갱신)·월별로 따로 번호를 매기고
 *     상품마다 요금제·개통 완료를 따로 관리. 상품 행은 판매ID 로 접수와 연결된다.
 *     1차에 등록된 접수(상품 행 없음)는 "이전 등록"으로 그대로 읽는다 (번호 없음, 개통 완료는 접수 단위).
 *   - 충청정책은 직원 보고가 아니라 점장이 유선충청내역에 따로 등록 (1차에 보고로 들어온 충청 금액은 그대로 유지·합산).
 *   - 무선 판매·무선 예산 코드와 데이터는 이 파일들을 쓰지 않는다 (유선예산을 무선예산에 더하는 곳 없음).
 */

export const WIRED_PRODUCTS = ["인터넷", "TV", "추가TV", "GTT"] as const;
export type WiredProduct = (typeof WIRED_PRODUCTS)[number];

export const WIRED_DONGPAN = ["순동", "신동", "약동"] as const;
export type WiredDongpan = (typeof WIRED_DONGPAN)[number];

/** 기존 동판 열을 유지. 종류만 있던 과거 기록은 수량을 추정하지 않는다. */
export function decodeDongpan(raw: string): { type: WiredDongpan | null; count: number | null } {
  const m = raw.trim().match(/^(순동|신동|약동)\s*(?:(\d+)\s*(?:건|회선)?)?$/);
  if (!m) return { type: null, count: null };
  const n = m[2] ? Number(m[2]) : null;
  return { type: m[1] as WiredDongpan, count: n !== null && Number.isSafeInteger(n) && n > 0 && n <= 9999 ? n : null };
}

export function dongpanInput(raw: string, quantity: string): { value: string; error: string | null } {
  const v = raw.trim(), q = quantity.trim();
  const d = decodeDongpan(v);
  const m = q.match(/^(\d+)\s*(?:건|회선)?$/);
  const n = m ? Number(m[1]) : 0;
  if (q && (!m || !Number.isSafeInteger(n) || n < 1 || n > 9999)) return { value: v, error: "동판 건수는 1~9999 사이의 정수로 입력해 주세요." };
  if (q && !d.type) return { value: v, error: "동판 건수를 입력하려면 순동·신동·약동 중 종류를 선택해 주세요." };
  if (d.type && d.count === null && v !== d.type) return { value: v, error: "동판 건수를 확인해 주세요." };
  if (q && d.count !== null && d.count !== n) return { value: v, error: "동판에 적힌 건수와 동판 건수가 다릅니다." };
  if (!d.type) return { value: v, error: null };
  const count = q ? n : d.count;
  return { value: count === null ? d.type : `${d.type} ${count}건`, error: null };
}

export function dongpanDisplay(raw: string): string {
  const d = decodeDongpan(raw);
  return d.type ? `${d.type} ${d.count === null ? "(건수 미입력)" : d.count + "건"}` : raw.trim();
}

export const MEMO_STATUSES = ["미확인", "확인", "처리완료"] as const;
export type MemoStatus = (typeof MEMO_STATUSES)[number];

/** 판매구분 — 번호를 따로 매긴다 */
export const SALE_TYPES = ["순신규", "약정갱신"] as const;
export type SaleType = (typeof SALE_TYPES)[number];
export const isSaleType = (v: unknown): v is SaleType => v === "순신규" || v === "약정갱신";

/**
 * 개통관리 대상 (3차, 2026-11-30): 순신규는 모든 상품, 약정갱신은 GTT 만.
 * 약정갱신 인터넷·TV(·추가TV)는 기존 회선 재약정이라 새로 개통할 대상이 아니다 —
 * 판매번호·상품별 실적·예산은 그대로이고 개통관리 목록과 "개통 완료" 판단에서만 빠진다.
 */
export function isOpenTarget(saleType: SaleType, product: WiredProduct): boolean {
  return saleType === "순신규" || product === "GTT";
}

/**
 * 상품별 판매구분 (4차, 2026-11-30): GTT 는 재약정 상품이 아니므로 보고 전체가 약정갱신이어도 순신규로 분리한다.
 * 인터넷·TV·추가TV 는 보고(접수)의 판매구분을 그대로 따른다. 번호도 이 판매구분으로 따로 매긴다.
 * (접수 1건·예산 1번은 그대로 — 접수의 판매구분은 보고에 적힌 값으로 남는다)
 */
export function lineSaleType(reportType: SaleType, product: WiredProduct): SaleType {
  return product === "GTT" ? "순신규" : reportType;
}

/** 4차 이전에 약정갱신 번호로 저장된 GTT (순신규 번호로 바꿔야 함) */
export function needsGttRetype(l: { saleType: SaleType; product: WiredProduct }): boolean {
  return l.product === "GTT" && l.saleType === "약정갱신";
}

/** 상품 1개 (유선상품판매 1행) */
export interface WiredLine {
  id: string;
  saleType: SaleType;
  /** 번호를 매긴 달 YYYY-MM (접수일의 달) */
  month: string;
  /** 그 달·그 판매구분 안의 번호 (1부터) */
  no: number;
  product: WiredProduct;
  plan: string;
  opened: boolean;
  openedAt: string;
  openedBy: string;
  version: number;
}

/** 점장이 등록한 충청정책 1건 (유선충청내역 1행, 취소된 것은 오지 않음) */
export interface WiredSpotEntry {
  id: string;
  spotNo: string;
  amount: number;
  batchId: string;
  createdAt: string;
}

/** 그외 정책명 여러 개 ↔ 저장 글자 ("정책A, 정책B") */
export function splitPolicyNames(text: string): string[] {
  const out: string[] = [];
  for (const p of text.split(/[,，、\n]+/)) {
    const t = p.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}
export const joinPolicyNames = (names: readonly string[]) => names.map((n) => n.trim()).filter(Boolean).join(", ");

/** 장표에서 읽은 유선 판매 1건 */
export interface WiredSale {
  id: string;
  createdAt: string;
  customer: string;
  /** 접속번호 — 항상 글자 그대로 (앞자리 0 보존, 숫자로 바꾸지 않음) */
  line: string;
  seller: string;
  products: WiredProduct[];
  /** 접수일 YYYY-MM-DD */
  receivedAt: string;
  /** 개통 예정일 YYYY-MM-DD (직원 보고 값, 점장이 고칠 수 있음) */
  scheduledAt: string;
  /** 요금제 원문 (상품별로 "인터넷: … / TV: …" 처럼 적을 수 있음) */
  plan: string;
  /** 고객혜택 금액 (예산에서 −) */
  benefit: number;
  /** 고객혜택번호 — 식별용 글자 그대로, 계산에 쓰지 않음 */
  benefitNo: string;
  /** 확보금액(KOS제외) (+) */
  kos: number;
  /** 그외(스팟제외) 정책명·금액 (+) */
  otherName: string;
  other: number;
  /** 충청정책(스팟) 번호·금액 (+) — 그외와 별도 */
  spotNo: string;
  spot: number;
  /** 동판 원문 (순동·신동·약동, 그 밖의 값도 그대로) */
  dongpan: string;
  /** 점장관리 원문 (자르거나 바꾸지 않음) */
  memo: string;
  /** 개통 완료 — 상품 행이 있으면 "개통 대상 상품(순신규 전부·약정갱신 GTT)이 모두 완료"일 때만 true (예산 확정 기준),
   *  개통 대상이 없는 약정갱신은 점장 직접 확정(renewConfirmed)일 때만 true, 이전 등록은 접수 단위 체크 */
  opened: boolean;
  openedAt: string;
  openedBy: string;
  memoStatus: MemoStatus;
  memoUpdatedAt: string;
  updatedAt: string;
  /** 동시 수정 충돌 방지용 — 바뀔 때마다 1씩 증가 */
  version: number;
  /** 판매구분 ("" = 1차 이전 등록, 구분 없음) */
  saleType: SaleType | "";
  /** 상품별 판매 (이전 등록은 빈 목록) */
  lines: WiredLine[];
  /** 점장이 등록한 충청정책 (유선충청내역) — 예산의 충청 = spot(보고 금액) + 이 합계 */
  spotEntries: WiredSpotEntry[];
  /** GTT 없는 약정갱신의 점장 직접 예산 확정 (3차 C안). 신규 개통 완료로 세지 않음 */
  renewConfirmed: boolean;
  renewConfirmedAt: string;
  renewConfirmedBy: string;
}

/** 등록 요청 (화면 → API → Apps Script) */
export interface WiredSaleInput {
  saleType: SaleType;
  customer: string;
  line: string;
  seller: string;
  /** 상품 1개씩 (추가TV 2대 = 추가TV 두 번), 보고에 적은 순서 */
  products: WiredProduct[];
  /** products 와 같은 길이·같은 순서의 상품별 요금제 (빈 칸 가능) */
  plans: string[];
  receivedAt: string;
  scheduledAt: string;
  /** 요금제 원문 */
  plan: string;
  benefit: number;
  benefitNo: string;
  kos: number;
  /** 그외 정책명 (여러 개면 "정책A, 정책B") */
  otherName: string;
  /** 그외 정책 확보 총금액 (정책명이 여러 개여도 한 번) */
  other: number;
  /** 1차 양식 호환용 (새 양식에는 없음 → "" / 0) */
  spotNo: string;
  spot: number;
  dongpan: string;
  memo: string;
}

export interface WiredHistoryEntry {
  at: string;
  id: string;
  kind: "개통" | "개통예정일" | "점장관리" | "예산" | "충청" | "예산확정" | "판매번호" | "판매";
  action: string;
  before: string;
  after: string;
  by: string;
}

export const WIRED_ID_RE = /^w-[0-9a-f-]{8,40}$/;
export const WIRED_LINE_ID_RE = /^wl-[0-9a-f-]{8,40}$/;
export const WIRED_SPOT_ID_RE = /^ws-[0-9a-f-]{8,40}$/;
export const WIRED_BATCH_ID_RE = /^wb-[0-9a-z-]{6,60}$/;
export const WIRED_REQUEST_ID_RE = /^req-[0-9a-z-]{6,60}$/;
export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const AMOUNT_MAX = 100_000_000;

const isStr = (v: unknown, max = 500): v is string => typeof v === "string" && v.length <= max;
const isAmount = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= AMOUNT_MAX;

export function isWiredProduct(v: unknown): v is WiredProduct {
  return typeof v === "string" && (WIRED_PRODUCTS as readonly string[]).includes(v);
}

export function isValidDate(d: string): boolean {
  if (!DATE_RE.test(d)) return false;
  const [y, m, day] = d.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, day));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === day;
}

function parseLine(raw: unknown): WiredLine | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (
    !isStr(o.id, 60) || !WIRED_LINE_ID_RE.test(o.id) || !isSaleType(o.saleType) || !isStr(o.month, 7) || !/^\d{4}-\d{2}$/.test(o.month) ||
    typeof o.no !== "number" || !Number.isInteger(o.no) || o.no < 1 || !isWiredProduct(o.product) || !isStr(o.plan, 100) ||
    typeof o.opened !== "boolean" || !isStr(o.openedAt, 40) || !isStr(o.openedBy, 40) ||
    typeof o.version !== "number" || !Number.isInteger(o.version) || o.version < 1
  ) return null;
  return { id: o.id, saleType: o.saleType, month: o.month, no: o.no, product: o.product, plan: o.plan, opened: o.opened, openedAt: o.openedAt, openedBy: o.openedBy, version: o.version };
}

function parseSpotEntry(raw: unknown): WiredSpotEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!isStr(o.id, 60) || !WIRED_SPOT_ID_RE.test(o.id) || !isStr(o.spotNo, 30) || !o.spotNo.trim() || !isAmount(o.amount) || !isStr(o.batchId, 70) || !isStr(o.createdAt, 40)) return null;
  return { id: o.id, spotNo: o.spotNo, amount: o.amount, batchId: o.batchId, createdAt: o.createdAt };
}

/** Apps Script 응답 1건 → WiredSale (형식이 틀리면 null) */
export function parseWiredSale(raw: unknown): WiredSale | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const products = Array.isArray(o.products) ? o.products : null;
  const lines = Array.isArray(o.lines) ? o.lines.map(parseLine) : null;
  const spotEntries = Array.isArray(o.spotEntries) ? o.spotEntries.map(parseSpotEntry) : null;
  if (!lines || lines.some((l) => !l) || !spotEntries || spotEntries.some((x) => !x)) return null;
  if (o.saleType !== "" && !isSaleType(o.saleType)) return null;
  if (
    !isStr(o.id, 60) || !WIRED_ID_RE.test(o.id) ||
    !isStr(o.createdAt, 40) || !isStr(o.customer, 60) || !isStr(o.line, 40) || !isStr(o.seller, 40) ||
    !products || !products.every(isWiredProduct) ||
    !isStr(o.receivedAt, 20) || !isStr(o.scheduledAt, 20) || !isStr(o.plan, 300) ||
    !isAmount(o.benefit) || !isStr(o.benefitNo, 60) || !isAmount(o.kos) ||
    !isStr(o.otherName, 300) || !isAmount(o.other) || !isStr(o.spotNo, 60) || !isAmount(o.spot) ||
    !isStr(o.dongpan, 30) || !isStr(o.memo, 2000) ||
    typeof o.opened !== "boolean" || !isStr(o.openedAt, 40) || !isStr(o.openedBy, 40) ||
    !(MEMO_STATUSES as readonly unknown[]).includes(o.memoStatus) || !isStr(o.memoUpdatedAt, 40) ||
    !isStr(o.updatedAt, 40) || typeof o.version !== "number" || !Number.isInteger(o.version) || o.version < 1
  ) {
    return null;
  }
  const ls = lines as WiredLine[];
  // 개통 완료(= 예산 확정) 판단은 화면 규칙으로 다시 계산: 개통 대상 상품(순신규 전부·약정갱신 GTT)이 모두 완료일 때.
  // 개통 대상이 하나도 없는 접수(GTT 없는 약정갱신)는 점장이 [약정갱신 확정]으로 직접 확정한 때만 확정 (자동 확정 안 함).
  let opened = o.opened;
  let openedAt = o.openedAt;
  let openedBy = o.openedBy;
  // 점장 직접 확정 (GTT 없는 약정갱신). 이 값이 없는 이전 Apps Script 응답이면 "확정 안 됨"
  let renewConfirmed = o.renewConfirmed === true;
  let renewConfirmedAt = isStr(o.renewConfirmedAt, 40) ? o.renewConfirmedAt : "";
  let renewConfirmedBy = isStr(o.renewConfirmedBy, 40) ? o.renewConfirmedBy : "";
  if (ls.length > 0) {
    const targets = ls.filter((l) => isOpenTarget(l.saleType, l.product));
    if (targets.length === 0) {
      opened = renewConfirmed;
      openedAt = renewConfirmed ? renewConfirmedAt : "";
      openedBy = renewConfirmed ? renewConfirmedBy : "";
    } else {
      renewConfirmed = false;
      renewConfirmedAt = "";
      renewConfirmedBy = "";
      opened = targets.every((l) => l.opened);
      const last = opened ? [...targets].sort((a, b) => b.openedAt.localeCompare(a.openedAt))[0] : null;
      openedAt = last ? last.openedAt : "";
      openedBy = last ? last.openedBy : "";
    }
  } else {
    renewConfirmed = false;
    renewConfirmedAt = "";
    renewConfirmedBy = "";
  }
  return {
    id: o.id, createdAt: o.createdAt, customer: o.customer, line: o.line, seller: o.seller,
    products: products as WiredProduct[], receivedAt: o.receivedAt, scheduledAt: o.scheduledAt, plan: o.plan,
    benefit: o.benefit, benefitNo: o.benefitNo, kos: o.kos, otherName: o.otherName, other: o.other,
    spotNo: o.spotNo, spot: o.spot, dongpan: o.dongpan, memo: o.memo, opened, openedAt,
    openedBy, memoStatus: o.memoStatus as MemoStatus, memoUpdatedAt: o.memoUpdatedAt,
    updatedAt: o.updatedAt, version: o.version,
    saleType: o.saleType as SaleType | "", lines: ls, spotEntries: spotEntries as WiredSpotEntry[],
    renewConfirmed, renewConfirmedAt, renewConfirmedBy,
  };
}

/** 5차: 삭제된 판매 (소프트 삭제 — 장표에서 지우지 않음) */
export interface WiredDeletedSale {
  sale: WiredSale;
  deletedAt: string;
  deletedBy: string;
  reason: string;
}

/** 5차: 끝나지 않은 작업 (시트 쓰기 중 실패 — 되돌리기 필요) */
export interface WiredIncompleteOp {
  opId: string;
  saleId: string;
  action: string;
  at: string;
}

export function parseWiredDeleted(raw: unknown): WiredDeletedSale | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const sale = parseWiredSale(o.sale);
  if (!sale || !isStr(o.deletedAt, 40) || !isStr(o.deletedBy, 40) || !isStr(o.reason, 200)) return null;
  return { sale, deletedAt: o.deletedAt, deletedBy: o.deletedBy, reason: o.reason };
}

export function parseWiredIncomplete(raw: unknown): WiredIncompleteOp | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!isStr(o.opId, 60) || !/^wj-[0-9a-f-]{8,40}$/.test(o.opId) || !isStr(o.saleId, 60) || !isStr(o.action, 40) || !isStr(o.at, 40)) return null;
  return { opId: o.opId, saleId: o.saleId, action: o.action, at: o.at };
}

/** 5차 수정 미리보기·결과 */
export interface WiredEditPlanLine {
  action: "keep" | "plan" | "renumber" | "add";
  lineId: string;
  product: WiredProduct;
  plan: string;
  beforePlan: string;
  from: string;
  to: string;
}
export interface WiredEditPlan {
  changes: { field: string; label: string; before: string | number; after: string | number }[];
  lines: WiredEditPlanLine[];
  removed: { lineId: string; product: WiredProduct; label: string }[];
  notes: string[];
}

export function parseWiredEditPlan(o: Record<string, unknown>): WiredEditPlan | null {
  const ok = (v: unknown) => typeof v === "string" || typeof v === "number";
  if (!Array.isArray(o.changes) || !Array.isArray(o.lines) || !Array.isArray(o.removed) || !Array.isArray(o.notes)) return null;
  const changes = (o.changes as Record<string, unknown>[]).map((c) => (c && isStr(c.field, 30) && isStr(c.label, 30) && ok(c.before) && ok(c.after) ? { field: c.field, label: c.label, before: c.before as string | number, after: c.after as string | number } : null));
  const lines = (o.lines as Record<string, unknown>[]).map((l) =>
    l && ["keep", "plan", "renumber", "add"].includes(l.action as string) && isStr(l.lineId, 60) && isWiredProduct(l.product) && isStr(l.plan, 100) && isStr(l.beforePlan, 100) && isStr(l.from, 60) && isStr(l.to, 60)
      ? { action: l.action as WiredEditPlanLine["action"], lineId: l.lineId, product: l.product, plan: l.plan, beforePlan: l.beforePlan, from: l.from, to: l.to }
      : null,
  );
  const removed = (o.removed as Record<string, unknown>[]).map((r) => (r && isStr(r.lineId, 60) && isWiredProduct(r.product) && isStr(r.label, 60) ? { lineId: r.lineId, product: r.product, label: r.label } : null));
  const notes = (o.notes as unknown[]).filter((n): n is string => isStr(n, 300));
  if (changes.some((x) => !x) || lines.some((x) => !x) || removed.some((x) => !x)) return null;
  return { changes: changes as WiredEditPlan["changes"], lines: lines as WiredEditPlanLine[], removed: removed as WiredEditPlan["removed"], notes };
}

export function parseWiredHistory(raw: unknown): WiredHistoryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!isStr(o.at, 40) || !isStr(o.id, 60) || !isStr(o.action, 40) || !isStr(o.before, 1000) || !isStr(o.after, 1000) || !isStr(o.by, 40)) return null;
  if (o.kind !== "개통" && o.kind !== "개통예정일" && o.kind !== "점장관리" && o.kind !== "예산" && o.kind !== "충청" && o.kind !== "예산확정" && o.kind !== "판매번호" && o.kind !== "판매") return null;
  return { at: o.at, id: o.id, kind: o.kind, action: o.action, before: o.before, after: o.after, by: o.by };
}

/** 등록 입력 검증 (서버·화면 공통). 문제 없으면 null */
export function wiredInputError(s: WiredSaleInput): string | null {
  if (!isSaleType(s.saleType)) return "판매구분(순신규·약정갱신)을 확인해 주세요.";
  if (!s.customer.trim()) return "고객명이 없습니다.";
  if (s.customer.length > 40) return "고객명이 너무 깁니다.";
  if (!/\d/.test(s.line) || !/^[0-9\-\s()]{4,30}$/.test(s.line)) return "접속번호를 확인해 주세요 (숫자·하이픈).";
  if (!s.seller.trim()) return "판매자가 없습니다.";
  if (s.products.length === 0) return "상품명을 확인해 주세요 (인터넷·TV·추가TV·GTT).";
  if (s.products.length > 8 || !s.products.every(isWiredProduct)) return "상품명을 확인해 주세요.";
  if (!Array.isArray(s.plans) || s.plans.length !== s.products.length || !s.plans.every((p) => typeof p === "string" && p.length <= 100)) return "상품별 요금제를 확인해 주세요 (상품 수와 같아야 합니다).";
  if (!isValidDate(s.receivedAt)) return "접수일을 확인해 주세요.";
  if (!isValidDate(s.scheduledAt)) return "개통일(개통 예정일)을 확인해 주세요.";
  if (s.scheduledAt < s.receivedAt) return "개통 예정일이 접수일보다 앞섭니다.";
  for (const [label, v] of [["고객혜택", s.benefit], ["확보금액(KOS제외)", s.kos], ["그외(스팟제외)", s.other], ["충청정책(스팟)", s.spot]] as const) {
    if (!isAmount(v)) return `${label} 금액을 확인해 주세요.`;
  }
  if (s.plan.length > 300 || s.benefitNo.length > 60 || s.otherName.length > 300 || s.spotNo.length > 60 || s.dongpan.length > 30) return "입력값이 너무 깁니다.";
  if (s.memo.length > 2000) return "점장관리 내용이 너무 깁니다 (2000자까지).";
  return null;
}

/** 요청 본문 → WiredSaleInput (형식이 틀리면 null) */
export function parseWiredInput(raw: unknown): WiredSaleInput | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const strs = ["customer", "line", "seller", "receivedAt", "scheduledAt", "plan", "benefitNo", "otherName", "spotNo", "dongpan", "memo"] as const;
  for (const k of strs) if (typeof o[k] !== "string" || (o[k] as string).length > 2000) return null;
  for (const k of ["benefit", "kos", "other", "spot"] as const) if (typeof o[k] !== "number") return null;
  if (!Array.isArray(o.products) || !o.products.every(isWiredProduct)) return null;
  if (!isSaleType(o.saleType)) return null;
  if (!Array.isArray(o.plans) || !o.plans.every((p) => typeof p === "string" && p.length <= 100)) return null;
  return {
    saleType: o.saleType,
    plans: (o.plans as string[]).map((p) => p.trim()),
    customer: (o.customer as string).trim(),
    line: (o.line as string).trim(),
    seller: (o.seller as string).trim(),
    products: o.products as WiredProduct[],
    receivedAt: o.receivedAt as string,
    scheduledAt: o.scheduledAt as string,
    plan: (o.plan as string).trim(),
    benefit: o.benefit as number,
    benefitNo: (o.benefitNo as string).trim(),
    kos: o.kos as number,
    otherName: joinPolicyNames(splitPolicyNames(o.otherName as string)),
    other: o.other as number,
    spotNo: (o.spotNo as string).trim(),
    spot: o.spot as number,
    dongpan: (o.dongpan as string).trim(),
    memo: o.memo as string,
  };
}
