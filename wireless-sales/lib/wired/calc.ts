import { SALE_TYPES, WIRED_DONGPAN, WIRED_PRODUCTS, decodeDongpan, isOpenTarget, needsGttRetype, type SaleType, type WiredLine, type WiredProduct, type WiredSale } from "@/lib/wired/types";

/*
 * 유선 예산·개통 상태·실적 계산 (화면 공통, 저장하지 않음).
 *
 * 유선 잔여예산 = 확보금액(KOS제외) + 그외(스팟제외) + 충청정책(스팟) − 고객혜택
 *   - 고객 접수 1건당 한 번만 계산 (인터넷·TV·GTT 3개여도 1번 — 상품 수로 곱하거나 나누지 않음)
 *   - 그외 = 총금액 1개 (정책명이 여러 개여도 한 번)
 *   - 충청 = 1차 보고 금액(spot) + 점장이 등록한 충청정책(spotEntries) 합계
 *   - 상품별 금액 배분 정보가 없으므로 예산을 상품에 나누지 않는다:
 *     확정예산 = 접수의 개통 대상 상품(순신규 전부·약정갱신 GTT)이 모두 개통 완료 / 하나라도 미완료면 예정예산
 *     (일부만 개통된 접수는 "일부 개통"으로 표시). 약정갱신 인터넷·TV 는 개통 대상이 아니라 확정 판단에 넣지 않음.
 *     GTT 없는 약정갱신(개통 대상 0개)은 점장이 [약정갱신 확정]으로 직접 확정해야 확정예산 (그 전엔 예정).
 *     이 확정은 예산 확정용이라 실적의 "개통 완료"에는 세지 않는다.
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

/** 충청정책 합계 = 1차 보고 금액 + 점장 등록분 */
export function spotTotal(s: WiredSale): number {
  return s.spot + s.spotEntries.reduce((a, e) => a + e.amount, 0);
}

export function saleBudget(s: WiredSale): WiredBudget {
  const spot = spotTotal(s);
  const secured = s.kos + s.other + spot;
  return { count: 1, kos: s.kos, other: s.other, spot, secured, benefit: s.benefit, remaining: secured - s.benefit };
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

/* ── 상품별 판매 (상품 행) ── */
/** 화면용 상품 단위: 2차 등록은 상품 행, 1차 등록은 상품 목록에서 만든 번호 없는 단위 (개통은 접수 단위) */
export interface WiredUnit {
  key: string;
  sale: WiredSale;
  /** 상품 행 (1차 등록이면 null) */
  line: WiredLine | null;
  product: WiredProduct;
  plan: string;
  opened: boolean;
  /** 개통관리 대상 (약정갱신 인터넷·TV 등은 false — 실적·예산은 그대로) */
  target: boolean;
}

export function unitsOf(s: WiredSale): WiredUnit[] {
  if (s.lines.length > 0) return s.lines.map((l) => ({ key: l.id, sale: s, line: l, product: l.product, plan: l.plan, opened: l.opened, target: isOpenTarget(l.saleType, l.product) }));
  return s.products.map((p, i) => ({ key: `${s.id}#${i}`, sale: s, line: null, product: p, plan: "", opened: s.opened, target: true }));
}

/** 기존 완료 시각은 확인 버튼을 누른 시각이었다. 예정일이 실제 개통일의 기본값이다. */
export function unitActivationDate(unit: WiredUnit): string {
  const recorded = unit.line ? unit.line.openedAt : unit.sale.openedAt;
  return /^\d{4}-\d{2}-\d{2}$/.test(recorded) ? recorded : unit.sale.scheduledAt;
}

/** 상품 1개의 판매구분 (상품 행의 판매구분 — 4차부터 GTT 는 약정갱신 보고여도 순신규). 이전 등록은 접수의 판매구분 */
export function unitSaleType(u: WiredUnit): SaleType | "" {
  return u.line ? u.line.saleType : u.sale.saleType;
}

/** 판매구분 필터에 맞는 상품만 ("" = 전체, "미지정" = 이전 등록) */
export function unitMatchesType(u: WiredUnit, t: WiredFilter["saleType"]): boolean {
  if (!t) return true;
  return t === "미지정" ? unitSaleType(u) === "" : unitSaleType(u) === t;
}

/** 필터에 맞는 상품 단위 (판매구분은 상품별 기준) */
export function unitsIn(s: WiredSale, f: Pick<WiredFilter, "saleType">): WiredUnit[] {
  return unitsOf(s).filter((u) => unitMatchesType(u, f.saleType));
}

/** 복합 접수: 한 접수 안에 순신규·약정갱신 상품이 함께 있음 (예: 약정갱신 인터넷·TV + 순신규 GTT) — 예산은 접수 1번 */
export function isMixedSale(s: WiredSale): boolean {
  return new Set(s.lines.map((l) => l.saleType)).size > 1;
}

/** 4차 이전 등록이라 약정갱신 번호로 남아 있는 GTT 상품 행 */
export function retypeLines(s: WiredSale): WiredLine[] {
  return s.lines.filter(needsGttRetype);
}

/** 개통 대상 상품이 하나도 없는 접수 (GTT 없는 약정갱신) — 예산은 점장 직접 확정 (renewConfirmed) */
export function noOpenTarget(s: WiredSale): boolean {
  return s.lines.length > 0 && !s.lines.some((l) => isOpenTarget(l.saleType, l.product));
}

/** 판매내역에 표시할 상품 순번 (조회된 사용 중 상품만, 번호월·판매구분별). */
export function activeLineNumbers(sales: readonly WiredSale[]): ReadonlyMap<string, number> {
  const lines = sales.flatMap((sale) => sale.lines).sort((a, b) => a.no - b.no);
  const counts = new Map<string, number>();
  const numbers = new Map<string, number>();
  for (const line of lines) {
    const key = `${line.month}|${line.saleType}`;
    const next = (counts.get(key) ?? 0) + 1;
    counts.set(key, next);
    numbers.set(line.id, next);
  }
  return numbers;
}

/** "순신규 No.3" (번호 없는 1차 등록은 "번호 없음") */
export function lineLabel(l: WiredLine | null, numbers?: ReadonlyMap<string, number>): string {
  return l ? `${l.saleType} No.${numbers?.get(l.id) ?? l.no}` : "번호 없음 (이전 등록)";
}

/** 일부 상품만 개통 완료 (예산은 아직 예정) */
export function isPartlyOpened(s: WiredSale): boolean {
  return s.lines.length > 0 && !s.opened && s.lines.some((l) => l.opened && isOpenTarget(l.saleType, l.product));
}

/* ── 개통 진행 상태 ── */
export type OpenState = "scheduled" | "check" | "done";
export const OPEN_STATE_LABEL: Record<OpenState, string> = { scheduled: "개통 예정", check: "개통 확인 필요", done: "개통 완료" };

/** 상품 1개의 개통 상태 (예정일은 접수의 개통 예정일) */
export function unitOpenState(u: WiredUnit, today: string): OpenState {
  if (u.opened) return "done";
  return u.sale.scheduledAt <= today ? "check" : "scheduled";
}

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
  /** 판매구분 ("" = 전체, "미지정" = 1차 이전 등록).
   *  상품별 기준: 그 판매구분 상품이 하나라도 있는 접수 (복합 접수는 양쪽에 보이지만 상품은 그 구분 것만 센다).
   *  예산 화면은 applyFilter(…, "receipt") 로 접수 판매구분 기준 → 예산이 두 구분에 중복 합산되지 않음 */
  saleType?: SaleType | "미지정" | "";
  /** 이 상품이 들어 있는 접수만 ("" = 전체) */
  product?: WiredProduct | "";
}

/** 실적·예산 집계의 날짜 기준 — 1차: 접수일 (나중에 바꿀 수 있게 한 곳에) */
export const WIRED_PERIOD_BASIS = "receivedAt" as const;
export const WIRED_PERIOD_BASIS_LABEL = "접수일";

/** 판매구분 기준: "line" = 상품별 판매구분 (실적·판매내역·개통관리), "receipt" = 접수(보고) 판매구분 (예산·정책 — 접수 1번만) */
export type SaleTypeBasis = "line" | "receipt";

export function matchesSaleType(s: WiredSale, t: WiredFilter["saleType"], basis: SaleTypeBasis = "line"): boolean {
  if (!t) return true;
  if (basis === "receipt" || s.lines.length === 0) return t === "미지정" ? s.saleType === "" : s.saleType === t;
  return s.lines.some((l) => l.saleType === t);
}

export function applyFilter(sales: readonly WiredSale[], f: WiredFilter, basis: SaleTypeBasis = "line"): WiredSale[] {
  return sales.filter((s) => {
    const d = s[WIRED_PERIOD_BASIS];
    if (f.from && d < f.from) return false;
    if (f.to && d > f.to) return false;
    if (f.seller && s.seller !== f.seller) return false;
    if (!matchesSaleType(s, f.saleType, basis)) return false;
    if (f.product && !s.products.includes(f.product)) return false;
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
  /** 그중 복합 접수 (약정갱신 인터넷·TV + 순신규 GTT 등) */
  mixed: number;
  /** 고객 접수는 다른 판매구분 칸에서 센 복합 접수의 상품 수 (예: 약정갱신 접수의 GTT → 순신규 칸 상품 1, 고객 0) */
  fromMixed: number;
  /** 그중 모든 상품이 개통 완료된 접수 */
  opened: number;
  /** 상품별 판매실적 합계 (상품 1개 = 1건, 추가TV 2대 = 2건) */
  units: number;
  /** 그중 개통관리 대상 상품 (약정갱신 인터넷·TV 제외) */
  targets: number;
  /** 개통 대상 중 개통 완료된 상품 */
  openedUnits: number;
  /** 상품별 (판매 기준) — 인터넷+TV 판매는 인터넷 1, TV 1 */
  products: ProductCounts;
  /** 상품별 (개통 완료 기준, 상품마다 따로) */
  openedProducts: ProductCounts;
}

const emptyRow = (): WiredStatsRow => ({ received: 0, mixed: 0, fromMixed: 0, opened: 0, units: 0, targets: 0, openedUnits: 0, products: zeroProducts(), openedProducts: zeroProducts() });

/** countReceipt=false 면 상품만 더함 (판매구분별 표에서 복합 접수의 다른 구분 상품 — 고객 접수는 접수 판매구분 쪽에서 한 번만) */
function add(row: WiredStatsRow, s: WiredSale, units: readonly WiredUnit[], countReceipt = true) {
  if (countReceipt) {
    row.received += 1;
    if (isMixedSale(s)) row.mixed += 1;
    // 약정갱신 직접 확정은 예산 확정일 뿐 신규 개통 완료가 아님 → 개통 완료 집계에서 제외
    if (s.opened && !noOpenTarget(s)) row.opened += 1;
  }
  if (!countReceipt) row.fromMixed += units.length;
  for (const u of units) {
    row.units += 1;
    row.products[u.product] += 1;
    if (u.target) row.targets += 1;
    if (u.target && u.opened) {
      row.openedUnits += 1;
      row.openedProducts[u.product] += 1;
    }
  }
}

export const DONGPAN_GROUPS = [...WIRED_DONGPAN, "기타", "미입력"] as const;
export type DongpanGroup = (typeof DONGPAN_GROUPS)[number];
export function dongpanGroup(v: string): DongpanGroup {
  const t = v.trim();
  if (!t) return "미입력";
  return decodeDongpan(t).type ?? "기타";
}

/** 동판 수량은 접수별 1회만 합산. 종류만 있는 접수는 별도 미입력 수로 표시. */
export function dongpanTotals(sales: readonly Pick<WiredSale, "dongpan">[]) {
  const out = { 순동: { count: 0, missing: 0 }, 신동: { count: 0, missing: 0 }, 약동: { count: 0, missing: 0 } };
  for (const sale of sales) {
    const d = decodeDongpan(sale.dongpan);
    if (!d.type) continue;
    if (d.count === null) out[d.type].missing++;
    else out[d.type].count += d.count;
  }
  return out;
}

export const SALE_TYPE_GROUPS = [...SALE_TYPES, "미지정"] as const;
export type SaleTypeGroup = (typeof SALE_TYPE_GROUPS)[number];

export interface WiredStats {
  total: WiredStatsRow;
  bySeller: { seller: string; row: WiredStatsRow }[];
  byDongpan: { group: DongpanGroup; row: WiredStatsRow }[];
  /** 순신규 / 약정갱신 (/ 1차 이전 등록 = 미지정, 있을 때만) */
  bySaleType: { group: SaleTypeGroup; row: WiredStatsRow }[];
}

/**
 * 실적 집계. 상품별 판매실적은 상품 행의 판매구분 기준 (복합 접수의 GTT 는 순신규 상품 1건).
 * 고객 접수는 접수 1건 = 1 (판매구분별 표에서는 접수(보고) 판매구분 쪽에만 1 — 순신규·약정갱신 양쪽에 중복으로 세지 않음).
 * saleType 필터를 주면 그 판매구분 상품만 센다 (고객 접수 = 그 구분 상품이 있는 접수).
 */
export function wiredStats(sales: readonly WiredSale[], saleType: WiredFilter["saleType"] = ""): WiredStats {
  const total = emptyRow();
  const sellers = new Map<string, WiredStatsRow>();
  const dong = new Map<DongpanGroup, WiredStatsRow>(DONGPAN_GROUPS.map((g) => [g, emptyRow()]));
  const types = new Map<SaleTypeGroup, WiredStatsRow>(SALE_TYPE_GROUPS.map((g) => [g, emptyRow()]));
  for (const s of sales) {
    const units = unitsIn(s, { saleType });
    add(total, s, units);
    // 고객 접수를 셀 칸: 필터가 있으면 그 판매구분, 없으면 접수(보고)의 판매구분
    const own = (saleType || s.saleType || "미지정") as SaleTypeGroup;
    for (const g of SALE_TYPE_GROUPS) {
      const gu = units.filter((u) => (unitSaleType(u) || "미지정") === g);
      if (g === own) add(types.get(g)!, s, gu, true);
      else if (gu.length > 0) add(types.get(g)!, s, gu, false);
    }
    const key = s.seller || "(판매자 없음)";
    if (!sellers.has(key)) sellers.set(key, emptyRow());
    add(sellers.get(key)!, s, units);
    add(dong.get(dongpanGroup(s.dongpan))!, s, units);
  }
  return {
    total,
    bySeller: [...sellers.entries()].map(([seller, row]) => ({ seller, row })).sort((a, b) => b.row.received - a.row.received || a.seller.localeCompare(b.seller)),
    byDongpan: DONGPAN_GROUPS.map((group) => ({ group, row: dong.get(group)! })).filter((x) => x.row.received > 0 || (WIRED_DONGPAN as readonly string[]).includes(x.group)),
    bySaleType: SALE_TYPE_GROUPS.map((group) => ({ group, row: types.get(group)! })).filter((x) => x.row.received > 0 || x.row.units > 0 || x.group !== "미지정"),
  };
}

export const PRODUCT_ORDER = WIRED_PRODUCTS;

/** 같은 접속번호·접수일·상품 판매가 이미 있는지 (등록 전 중복 경고용) */
export function findLikelyDuplicate<T extends Pick<WiredSale, "line" | "receivedAt" | "products">>(sales: readonly T[], line: string, receivedAt: string, products: readonly WiredProduct[]): T | undefined {
  const digits = line.replace(/\D/g, "");
  const key = [...products].sort().join(",");
  return sales.find((s) => s.line.replace(/\D/g, "") === digits && s.receivedAt === receivedAt && [...s.products].sort().join(",") === key);
}

/* ── 그외·충청 정책 관리 ── */
/** 충청번호별 집계 (점장 등록분 + 1차 보고분). 같은 판매가 한 번호에 두 번 들어가지 않음 (등록 때 막음) */
export interface SpotGroup {
  spotNo: string;
  amount: number;
  sales: { sale: WiredSale; amount: number; entryIds: string[] }[];
}

export function spotGroups(sales: readonly WiredSale[]): SpotGroup[] {
  const map = new Map<string, SpotGroup>();
  const put = (no: string, s: WiredSale, amount: number, entryId: string | null) => {
    const key = no.trim() || "(번호 없음)";
    if (!map.has(key)) map.set(key, { spotNo: key, amount: 0, sales: [] });
    const g = map.get(key)!;
    g.amount += amount;
    let row = g.sales.find((x) => x.sale.id === s.id);
    if (!row) {
      row = { sale: s, amount: 0, entryIds: [] };
      g.sales.push(row);
    }
    row.amount += amount;
    if (entryId) row.entryIds.push(entryId);
  };
  for (const s of sales) {
    if (s.spot > 0 || s.spotNo) put(s.spotNo, s, s.spot, null);
    for (const e of s.spotEntries) put(e.spotNo, s, e.amount, e.id);
  }
  return [...map.values()].sort((a, b) => a.spotNo.localeCompare(b.spotNo, "ko", { numeric: true }));
}

/** 같은 충청번호가 이미 등록된 판매인지 (점장 등록분·1차 보고분 모두) */
export function hasSpotNo(s: WiredSale, spotNo: string): boolean {
  const k = spotNo.trim();
  return !!k && (s.spotNo.trim() === k || s.spotEntries.some((e) => e.spotNo.trim() === k));
}

/** "2026-12" → "2026년 12월" */
export const monthLabel = (m: string) => `${m.slice(0, 4)}년 ${Number(m.slice(5, 7))}월`;

/* ── 월별 판매내역 (2026-11-30) ── */
/** "2026-12" 에서 delta 달 이동 ("2026-12", +1 → "2027-01") */
export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const t = y * 12 + (m - 1) + delta;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** 월 선택 목록: 자료가 있는 달 + 이번 달 + 지금 고른 달 (최근 달이 위) */
export function monthOptions(sales: readonly WiredSale[], today: string, selected: string): string[] {
  const set = new Set(sales.map((s) => s.receivedAt.slice(0, 7)));
  set.add(today.slice(0, 7));
  set.add(selected);
  return [...set].filter((m) => /^\d{4}-\d{2}$/.test(m)).sort().reverse();
}

/** 자료가 있는 달과 그 달 고객 접수 건수 (최근 달이 앞) */
export function dataMonths(sales: readonly WiredSale[]): [string, number][] {
  const m = new Map<string, number>();
  for (const s of sales) m.set(s.receivedAt.slice(0, 7), (m.get(s.receivedAt.slice(0, 7)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
}

export interface MonthSummary {
  /** 고객 접수 건수 (접수 1건 = 1) */
  received: number;
  /** 상품별 판매 합계 (상품 1개 = 1건, 추가TV 2대 = 2건) */
  units: number;
  /** 상품별 판매구분 기준 (GTT 는 약정갱신 보고여도 순신규) */
  newUnits: number;
  renewUnits: number;
  /** 상품별 판매 건수 */
  products: ProductCounts;
}

/** 판매내역 요약 — 유선 실적현황(wiredStats)과 같은 계산 (rows = 이미 월·판매자·상품·검색으로 거른 접수) */
export function monthSummary(rows: readonly WiredSale[], saleType: WiredFilter["saleType"] = ""): MonthSummary {
  const st = wiredStats(rows, saleType);
  const by = (g: SaleTypeGroup) => st.bySaleType.find((x) => x.group === g)?.row.units ?? 0;
  return { received: st.total.received, units: st.total.units, newUnits: by("순신규"), renewUnits: by("약정갱신"), products: { ...st.total.products } };
}

/* ── 유선 직원 실적관리 (2026-11-30) ── */
export interface WiredStaffRow {
  seller: string;
  /** 고객 접수 건수 (접수 1건 = 1) */
  received: number;
  /** 전체 상품 판매 건수 (상품 1개 = 1건, 추가TV 2대 = 2건) */
  units: number;
  /** 상품별 판매구분 기준 순신규 / 약정갱신 / 이전 등록(구분 없음) 상품 건수 */
  newUnits: number;
  renewUnits: number;
  legacyUnits: number;
  /** 상품별 건수 (전체) */
  products: ProductCounts;
  /** 상품별 × 판매구분 */
  newProducts: ProductCounts;
  renewProducts: ProductCounts;
}

const emptyStaffRow = (seller: string): WiredStaffRow => ({
  seller, received: 0, units: 0, newUnits: 0, renewUnits: 0, legacyUnits: 0,
  products: zeroProducts(), newProducts: zeroProducts(), renewProducts: zeroProducts(),
});

function addStaff(row: WiredStaffRow, s: WiredSale) {
  row.received += 1;
  for (const u of unitsOf(s)) {
    row.units += 1;
    row.products[u.product] += 1;
    const t = unitSaleType(u);
    if (t === "순신규") { row.newUnits += 1; row.newProducts[u.product] += 1; }
    else if (t === "약정갱신") { row.renewUnits += 1; row.renewProducts[u.product] += 1; }
    else row.legacyUnits += 1;
  }
}

/**
 * 직원(판매자)별 유선 실적 — 유선 실적현황(wiredStats)과 같은 규칙:
 *   고객 접수 = 접수 1건 1번, 상품 판매 = 상품 행마다 1건 (상품 행의 판매구분 — 약정갱신 보고의 GTT 는 순신규),
 *   추가TV 는 대수만큼, 삭제된 판매는 목록(sales)에 오지 않으므로 제외. 무선 판매·목표·달성률은 다루지 않는다.
 * sales = 이미 기간(월)으로 거른 유선 판매. 직원 순서 = 가나다 (판매자 없는 접수는 맨 뒤).
 */
export function wiredStaffPerformance(sales: readonly WiredSale[]): { rows: WiredStaffRow[]; total: WiredStaffRow } {
  const NONE = "(판매자 없음)";
  const map = new Map<string, WiredStaffRow>();
  const total = emptyStaffRow("매장 전체");
  for (const s of sales) {
    const key = s.seller || NONE;
    if (!map.has(key)) map.set(key, emptyStaffRow(key));
    addStaff(map.get(key)!, s);
    addStaff(total, s);
  }
  const rows = [...map.values()].sort((a, b) => (a.seller === NONE ? 1 : b.seller === NONE ? -1 : a.seller.localeCompare(b.seller, "ko")));
  return { rows, total };
}
