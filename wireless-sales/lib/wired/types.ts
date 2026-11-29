/*
 * 유선관리 (2026-11-29 1차) — 공통 자료형.
 *
 * 저장소: 무선장표와 완전히 분리된 별도 구글 스프레드시트 + 별도 Apps Script 프로젝트 (apps-script-wired/wired.gs).
 *   - 유선판매원장 1행 = 고객 1명의 유선 접수 1건 (인터넷+TV 처럼 상품이 여러 개여도 1행)
 *     → 접수 건수·예산은 판매(행) 단위로 한 번만, 상품별 실적은 상품 목록으로 따로 센다.
 *   - 무선 판매·무선 예산 코드와 데이터는 이 파일들을 쓰지 않는다 (유선예산을 무선예산에 더하는 곳 없음).
 */

export const WIRED_PRODUCTS = ["인터넷", "TV", "추가TV", "GTT"] as const;
export type WiredProduct = (typeof WIRED_PRODUCTS)[number];

export const WIRED_DONGPAN = ["순동", "신동", "약동"] as const;

export const MEMO_STATUSES = ["미확인", "확인", "처리완료"] as const;
export type MemoStatus = (typeof MEMO_STATUSES)[number];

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
  /** 개통 완료 체크 */
  opened: boolean;
  openedAt: string;
  openedBy: string;
  memoStatus: MemoStatus;
  memoUpdatedAt: string;
  updatedAt: string;
  /** 동시 수정 충돌 방지용 — 바뀔 때마다 1씩 증가 */
  version: number;
}

/** 등록 요청 (화면 → API → Apps Script) */
export interface WiredSaleInput {
  customer: string;
  line: string;
  seller: string;
  products: WiredProduct[];
  receivedAt: string;
  scheduledAt: string;
  plan: string;
  benefit: number;
  benefitNo: string;
  kos: number;
  otherName: string;
  other: number;
  spotNo: string;
  spot: number;
  dongpan: string;
  memo: string;
}

export interface WiredHistoryEntry {
  at: string;
  id: string;
  kind: "개통" | "개통예정일" | "점장관리" | "예산";
  action: string;
  before: string;
  after: string;
  by: string;
}

export const WIRED_ID_RE = /^w-[0-9a-f-]{8,40}$/;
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

/** Apps Script 응답 1건 → WiredSale (형식이 틀리면 null) */
export function parseWiredSale(raw: unknown): WiredSale | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const products = Array.isArray(o.products) ? o.products : null;
  if (
    !isStr(o.id, 60) || !WIRED_ID_RE.test(o.id) ||
    !isStr(o.createdAt, 40) || !isStr(o.customer, 60) || !isStr(o.line, 40) || !isStr(o.seller, 40) ||
    !products || !products.every(isWiredProduct) ||
    !isStr(o.receivedAt, 20) || !isStr(o.scheduledAt, 20) || !isStr(o.plan, 300) ||
    !isAmount(o.benefit) || !isStr(o.benefitNo, 60) || !isAmount(o.kos) ||
    !isStr(o.otherName, 100) || !isAmount(o.other) || !isStr(o.spotNo, 60) || !isAmount(o.spot) ||
    !isStr(o.dongpan, 30) || !isStr(o.memo, 2000) ||
    typeof o.opened !== "boolean" || !isStr(o.openedAt, 40) || !isStr(o.openedBy, 40) ||
    !(MEMO_STATUSES as readonly unknown[]).includes(o.memoStatus) || !isStr(o.memoUpdatedAt, 40) ||
    !isStr(o.updatedAt, 40) || typeof o.version !== "number" || !Number.isInteger(o.version) || o.version < 1
  ) {
    return null;
  }
  return {
    id: o.id, createdAt: o.createdAt, customer: o.customer, line: o.line, seller: o.seller,
    products: products as WiredProduct[], receivedAt: o.receivedAt, scheduledAt: o.scheduledAt, plan: o.plan,
    benefit: o.benefit, benefitNo: o.benefitNo, kos: o.kos, otherName: o.otherName, other: o.other,
    spotNo: o.spotNo, spot: o.spot, dongpan: o.dongpan, memo: o.memo, opened: o.opened, openedAt: o.openedAt,
    openedBy: o.openedBy, memoStatus: o.memoStatus as MemoStatus, memoUpdatedAt: o.memoUpdatedAt,
    updatedAt: o.updatedAt, version: o.version,
  };
}

export function parseWiredHistory(raw: unknown): WiredHistoryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (!isStr(o.at, 40) || !isStr(o.id, 60) || !isStr(o.action, 40) || !isStr(o.before, 400) || !isStr(o.after, 400) || !isStr(o.by, 40)) return null;
  if (o.kind !== "개통" && o.kind !== "개통예정일" && o.kind !== "점장관리" && o.kind !== "예산") return null;
  return { at: o.at, id: o.id, kind: o.kind, action: o.action, before: o.before, after: o.after, by: o.by };
}

/** 등록 입력 검증 (서버·화면 공통). 문제 없으면 null */
export function wiredInputError(s: WiredSaleInput): string | null {
  if (!s.customer.trim()) return "고객명이 없습니다.";
  if (s.customer.length > 40) return "고객명이 너무 깁니다.";
  if (!/\d/.test(s.line) || !/^[0-9\-\s()]{4,30}$/.test(s.line)) return "접속번호를 확인해 주세요 (숫자·하이픈).";
  if (!s.seller.trim()) return "판매자가 없습니다.";
  if (s.products.length === 0) return "상품명을 확인해 주세요 (인터넷·TV·추가TV·GTT).";
  if (s.products.length > 8 || !s.products.every(isWiredProduct)) return "상품명을 확인해 주세요.";
  if (!isValidDate(s.receivedAt)) return "접수일을 확인해 주세요.";
  if (!isValidDate(s.scheduledAt)) return "개통일(개통 예정일)을 확인해 주세요.";
  if (s.scheduledAt < s.receivedAt) return "개통 예정일이 접수일보다 앞섭니다.";
  for (const [label, v] of [["고객혜택", s.benefit], ["확보금액(KOS제외)", s.kos], ["그외(스팟제외)", s.other], ["충청정책(스팟)", s.spot]] as const) {
    if (!isAmount(v)) return `${label} 금액을 확인해 주세요.`;
  }
  if (s.other > 0 && !s.otherName.trim()) return "그외(스팟제외) 정책명이 없습니다.";
  if (s.plan.length > 300 || s.benefitNo.length > 60 || s.otherName.length > 100 || s.spotNo.length > 60 || s.dongpan.length > 30) return "입력값이 너무 깁니다.";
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
  return {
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
    otherName: (o.otherName as string).trim(),
    other: o.other as number,
    spotNo: (o.spotNo as string).trim(),
    spot: o.spot as number,
    dongpan: (o.dongpan as string).trim(),
    memo: o.memo as string,
  };
}
