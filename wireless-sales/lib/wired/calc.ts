import { WIRED_DONGPAN, WIRED_PRODUCTS, type WiredProduct, type WiredSale } from "@/lib/wired/types";

/*
 * 유선 예산·개통 상태·실적 계산 (화면 공통, 저장하지 않음).
 *
 * 유선 잔여예산 = 확보금액(KOS제외) + 그외(스팟제외) + 충청정책(스팟) − 고객혜택
 *   - 판매(행) 1건당 한 번만 계산 (인터넷+TV 도 1건)
 *   - 고객혜택번호·동판은 금액이 아니므로 계산에 넣지 않음
 *   - 예정예산 = 개통 완료 체크 안 된 판매 / 확정예산 = 개통 완료 체크된 판매 (겹치지 않음)
 *   - 무선 예산(lib/budget.ts 등)과 섞지 않는다 — 이 파일은 무선 판매를 받지 않는다.
 */

export interface WiredBudget {
  count: number;
  kos: number;
  other: number;
  spot: number;
  /** 확보 합계 = kos + other + spot */
  secured: number;
  benefit: number;
  /** 잔여 = secured − benefit */
  remaining: number;
}

export function saleBudget(s: WiredSale): WiredBudget {
  const secured = s.kos + s.other + s.spot;
  return { count: 1, kos: s.kos, other: s.other, spot: s.spot, secured, benefit: s.benefit, remaining: secured - s.benefit };
}

export function sumBudget(sales: readonly WiredSale[]): WiredBudget {
  const t: WiredBudget = { count: 0, kos: 0, other: 0, spot: 0, secured: 0, benefit: 0, remaining: 0 };
  for (const s of sales) {
    const b = saleBudget(s);
    t.count += 1;
    t.kos += b.kos;
    t.other += b.other;
    t.spot += b.spot;
    t.secured += b.secured;
    t.benefit += b.benefit;
    t.remaining += b.remaining;
  }
  return t;
}

export type BudgetScope = "all" | "planned" | "confirmed";
export const BUDGET_SCOPE_LABEL: Record<BudgetScope, string> = { all: "전체", planned: "예정예산 (개통 미완료)", confirmed: "확정예산 (개통 완료)" };

export function inScope(s: WiredSale, scope: BudgetScope): boolean {
  return scope === "all" ? true : scope === "confirmed" ? s.opened : !s.opened;
}

/* ── 개통 진행 상태 ── */
export type OpenState = "scheduled" | "check" | "done";
export const OPEN_STATE_LABEL: Record<OpenState, string> = { scheduled: "개통 예정", check: "개통 확인 필요", done: "개통 완료" };

/** 완료 체크 = 완료. 아니면 예정일이 오늘이거나 지났으면 확인 필요 (날짜만으로 완료 처리하지 않음) */
export function openState(s: WiredSale, today: string): OpenState {
  if (s.opened) return "done";
  return s.scheduledAt <= today ? "check" : "scheduled";
}

/** 예정일이 지났는데(오늘 제외) 완료 체크 안 됨 → 강조 */
export function isOverdue(s: WiredSale, today: string): boolean {
  return !s.opened && s.scheduledAt < today;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/* ── 기간·직원 필터 ── */
export interface WiredFilter {
  /** 접수일 기준 (양쪽 포함). 빈 값이면 제한 없음 */
  from: string;
  to: string;
  seller: string;
}

/** 실적·예산 집계의 날짜 기준 — 1차: 접수일 (나중에 바꿀 수 있게 한 곳에) */
export const WIRED_PERIOD_BASIS = "receivedAt" as const;
export const WIRED_PERIOD_BASIS_LABEL = "접수일";

export function applyFilter(sales: readonly WiredSale[], f: WiredFilter): WiredSale[] {
  return sales.filter((s) => {
    const d = s[WIRED_PERIOD_BASIS];
    if (f.from && d < f.from) return false;
    if (f.to && d > f.to) return false;
    if (f.seller && s.seller !== f.seller) return false;
    return true;
  });
}

export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}

/* ── 실적 ── */
export type ProductCounts = Record<WiredProduct, number>;
const zeroProducts = (): ProductCounts => ({ 인터넷: 0, TV: 0, 추가TV: 0, GTT: 0 });

export interface WiredStatsRow {
  /** 고객 접수 건수 (판매 1건 = 1, 상품이 여러 개여도 1) */
  received: number;
  /** 그중 개통 완료 체크된 건수 */
  opened: number;
  /** 상품별 (접수 기준) — 인터넷+TV 판매는 인터넷 1, TV 1 */
  products: ProductCounts;
  /** 상품별 (개통 완료 기준) */
  openedProducts: ProductCounts;
}

const emptyRow = (): WiredStatsRow => ({ received: 0, opened: 0, products: zeroProducts(), openedProducts: zeroProducts() });

function add(row: WiredStatsRow, s: WiredSale) {
  row.received += 1;
  if (s.opened) row.opened += 1;
  for (const p of s.products) {
    row.products[p] += 1;
    if (s.opened) row.openedProducts[p] += 1;
  }
}

export const DONGPAN_GROUPS = [...WIRED_DONGPAN, "기타", "미입력"] as const;
export type DongpanGroup = (typeof DONGPAN_GROUPS)[number];
export function dongpanGroup(v: string): DongpanGroup {
  const t = v.trim();
  if (!t) return "미입력";
  return (WIRED_DONGPAN as readonly string[]).includes(t) ? (t as DongpanGroup) : "기타";
}

export interface WiredStats {
  total: WiredStatsRow;
  bySeller: { seller: string; row: WiredStatsRow }[];
  byDongpan: { group: DongpanGroup; row: WiredStatsRow }[];
}

export function wiredStats(sales: readonly WiredSale[]): WiredStats {
  const total = emptyRow();
  const sellers = new Map<string, WiredStatsRow>();
  const dong = new Map<DongpanGroup, WiredStatsRow>(DONGPAN_GROUPS.map((g) => [g, emptyRow()]));
  for (const s of sales) {
    add(total, s);
    const key = s.seller || "(판매자 없음)";
    if (!sellers.has(key)) sellers.set(key, emptyRow());
    add(sellers.get(key)!, s);
    add(dong.get(dongpanGroup(s.dongpan))!, s);
  }
  return {
    total,
    bySeller: [...sellers.entries()].map(([seller, row]) => ({ seller, row })).sort((a, b) => b.row.received - a.row.received || a.seller.localeCompare(b.seller)),
    byDongpan: DONGPAN_GROUPS.map((group) => ({ group, row: dong.get(group)! })).filter((x) => x.row.received > 0 || (WIRED_DONGPAN as readonly string[]).includes(x.group)),
  };
}

export const PRODUCT_ORDER = WIRED_PRODUCTS;

/** 같은 접속번호·접수일·상품 판매가 이미 있는지 (등록 전 중복 경고용) */
export function findLikelyDuplicate(sales: readonly WiredSale[], line: string, receivedAt: string, products: readonly WiredProduct[]): WiredSale | undefined {
  const digits = line.replace(/\D/g, "");
  const key = [...products].sort().join(",");
  return sales.find((s) => s.line.replace(/\D/g, "") === digits && s.receivedAt === receivedAt && [...s.products].sort().join(",") === key);
}
