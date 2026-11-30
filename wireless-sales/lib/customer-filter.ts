import { isCardTarget } from "@/lib/card-message";
import type { SheetSale } from "@/lib/sheet-record";

/*
 * 실력지표 판정 규칙 (읽기 전용).
 * 기본 모수: 선택한 월 시트의 판매 중 F열 실력지표제외 = X 인 고객만.
 *   그 외(O·빈칸·기타)는 실력지표의 모든 숫자와 결과에서 뺀다.
 * 실력지표 No.: 화면 표시 전용 순번 (장표 B열 No. 와 무관, 저장하지 않음) — numberCustomers 참고.
 * 스초: K열 요금제에 "스초" 포함 여부
 *   스초 모수(스초만 따로): 기본 모수 중 J열 모델명이 S·F·AIP 로 시작하는 고객
 *   (앞뒤 공백 제거, 대소문자 무시. 단 "SM-" 로 시작하는 삼성 정식 모델코드(예: SM-A366)는 제외)
 *   스초 O/X 집계·필터는 스초 모수 안에서만. 필L·보험·기본 모수는 이 조건과 무관.
 * 필L : AI열 부가에 "필L" 포함 여부 (대소문자 무시)
 * 보험: AJ열 보험이 빈칸·X·"-" 이면 없음(X), 그 외 값이 있으면 있음(O)
 *   (간편등록은 보험을 O/X 로 저장하고 빈칸이면 X 로 저장, 양식 빈 행은 빈칸)
 * 제휴카드 (2026-11-30): AE열 제카 = O 인 판매 = 제휴카드를 "신청"한 판매 (판매보고 '제카 : 카드사')
 *   - 카드실적 메뉴의 대상과 같은 기준(lib/card-message.ts isCardTarget).
 *   - AG열 카드실적 검수(등록)는 신청 이후 점장 확인 상태라 신청 집계에는 쓰지 않는다 (화면에 상태만 표시).
 *   - 집계는 기본 모수(실력지표제외 X) 안에서만, 장표 한 행 = 판매 1건 (같은 고객이라도 판매가 다르면 각각),
 *     인원은 고객명+CTN 숫자로 한 번씩 센다.
 */

export type Tri = "all" | "O" | "X";

export interface CustomerFilter {
  /** 제휴카드 신청 (AE열 제카 O). 없으면 전체 */
  card?: Tri;
  scho: Tri;
  pilL: Tri;
  insurance: Tri;
}

export function isExcludeX(sale: SheetSale): boolean {
  return sale.excludeIndicator.trim().toUpperCase() === "X";
}

/** 스초 모수 대상 모델: S·F·AIP 로 시작 (SM- 정식 모델코드 제외) */
export function isSchoTargetModel(model: string): boolean {
  const m = model.trim().toUpperCase();
  if (m.startsWith("SM-")) return false;
  return m.startsWith("S") || m.startsWith("F") || m.startsWith("AIP");
}

/** 스초 모수: 실력지표제외 = X 이면서 모델명이 S·F·AIP 로 시작 */
export function isSchoBase(sale: SheetSale): boolean {
  return isExcludeX(sale) && isSchoTargetModel(sale.model);
}

/** 스초 조건: 전체면 제한 없음, O/X 면 스초 모수 안에서만 */
function matchScho(tri: Tri, sale: SheetSale): boolean {
  return tri === "all" || (isSchoBase(sale) && match(tri, hasScho(sale)));
}

export function hasScho(sale: SheetSale): boolean {
  return sale.plan.includes("스초");
}

export function hasPilL(sale: SheetSale): boolean {
  return sale.addon.toUpperCase().includes("필L");
}

export function hasInsurance(sale: SheetSale): boolean {
  const value = sale.insurance.trim().toUpperCase();
  return value !== "" && value !== "X" && value !== "-";
}

/** 기본 모수: 실력지표제외 = X */
/** 제휴카드 신청 판매 (AE열 제카 = O) */
export function hasAllianceCard(sale: SheetSale): boolean {
  return isCardTarget(sale);
}

/** 인원 셀 때 같은 고객으로 보는 키: 고객명 + CTN 숫자 (판매 건수와 별개) */
export function customerKey(sale: SheetSale): string {
  return `${sale.customer.trim()}|${sale.ctn.replace(/\D/g, "")}`;
}

/** 서로 다른 고객 수 */
export function countPeople(sales: readonly SheetSale[]): number {
  return new Set(sales.map(customerKey)).size;
}

export function customerBase(sales: readonly SheetSale[]): SheetSale[] {
  return sales.filter(isExcludeX);
}

function match(tri: Tri, value: boolean): boolean {
  return tri === "all" || (tri === "O") === value;
}

/** 기본 모수 안에서 스초·필L·보험 조건을 모두 만족하는 고객 */
export function filterCustomers(
  base: readonly SheetSale[],
  filter: CustomerFilter,
): SheetSale[] {
  return base.filter(
    (s) =>
      matchScho(filter.scho, s) &&
      match(filter.pilL, hasPilL(s)) &&
      match(filter.insurance, hasInsurance(s)) &&
      match(filter.card ?? "all", hasAllianceCard(s)),
  );
}

/**
 * 필터 선택 (스초·필L·보험·제휴카드 중 한 종류만 활성):
 *   - 한 항목에서 O 또는 X 를 고르면 나머지 두 항목은 "전체"로.
 *   - 한 항목의 "전체"는 그 항목만 해제 (나머지는 이미 "전체").
 * 직원 선택·모수·No. 와는 무관한 화면 상태만 바꾼다.
 */
export function selectFilter(
  prev: CustomerFilter,
  key: keyof CustomerFilter,
  value: Tri,
): CustomerFilter {
  if (value === "all") return { ...prev, [key]: "all" };
  return { scho: "all", pilL: "all", insurance: "all", card: "all", [key]: value };
}

/** 실력지표 화면 한 줄: 판매 + 화면 전용 순번 */
export interface NumberedCustomer {
  /** 실력지표 No. (1부터, 화면 표시 전용) */
  seq: number;
  sale: SheetSale;
}

/**
 * 실력지표 No. 부여 (장표 B열 No. 는 쓰지 않음):
 *   ① F열 = X 고객 추출 → ② 직원 선택(빈 값 = 직원 전체) 적용
 *   → ③ 기본 정렬(장표 행 순서)대로 1, 2, 3… 확정.
 * 스초·필L·보험 필터는 번호를 매긴 "뒤에" filterNumbered 로 적용하므로 번호가 바뀌지 않는다.
 */
export function numberCustomers(
  sales: readonly SheetSale[],
  staff: string,
): NumberedCustomer[] {
  return customerBase(sales)
    .filter((s) => !staff || s.staff === staff)
    .sort((a, b) => a.row - b.row)
    .map((sale, i) => ({ seq: i + 1, sale }));
}

/** ④ 번호가 확정된 고객에 스초·필L·보험 필터 적용 (번호 유지) */
export function filterNumbered(
  numbered: readonly NumberedCustomer[],
  filter: CustomerFilter,
): NumberedCustomer[] {
  return numbered.filter(
    ({ sale: s }) =>
      matchScho(filter.scho, s) &&
      match(filter.pilL, hasPilL(s)) &&
      match(filter.insurance, hasInsurance(s)) &&
      match(filter.card ?? "all", hasAllianceCard(s)),
  );
}

export interface CustomerSummary {
  base: number;
  /** 스초 모수 (스초O + 스초X) */
  schoBase: number;
  schoO: number;
  schoX: number;
  pilLO: number;
  pilLX: number;
  insuranceO: number;
  insuranceX: number;
  /** 제휴카드 신청 판매 건수 / 미신청 건수 / 신청 고객 수(인원) / 모수 고객 수 */
  cardO: number;
  cardX: number;
  cardPeople: number;
  basePeople: number;
}

export function summarizeCustomers(
  base: readonly SheetSale[],
): CustomerSummary {
  const count = (fn: (s: SheetSale) => boolean) => base.filter(fn).length;
  // 스초만 별도 모수 (필L·보험은 기본 모수 그대로)
  const schoBase = count(isSchoBase);
  const schoO = count((s) => isSchoBase(s) && hasScho(s));
  const pilLO = count(hasPilL);
  const insuranceO = count(hasInsurance);
  const cardSales = base.filter(hasAllianceCard);
  return {
    base: base.length,
    schoBase,
    schoO,
    schoX: schoBase - schoO,
    pilLO,
    pilLX: base.length - pilLO,
    insuranceO,
    insuranceX: base.length - insuranceO,
    cardO: cardSales.length,
    cardX: base.length - cardSales.length,
    cardPeople: countPeople(cardSales),
    basePeople: countPeople(base),
  };
}

/** 직원별 제휴카드 신청 실적 (기본 모수 안에서) */
export interface StaffCardRow {
  staff: string;
  /** 실력지표 모수 (실력지표제외 X) 판매 건수 */
  base: number;
  /** 제휴카드 신청 판매 건수 */
  card: number;
  /** 제휴카드 신청 고객 수 */
  people: number;
}

/** 직원별 제휴카드 집계 (직원명 가나다순, 직원명 없는 판매는 맨 뒤 "(직원명 없음)") + 합계 */
export function staffCardRows(base: readonly SheetSale[]): { rows: StaffCardRow[]; total: StaffCardRow } {
  const NONE = "(직원명 없음)";
  const groups = new Map<string, SheetSale[]>();
  for (const s of base) {
    const name = s.staff || NONE;
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(s);
  }
  const names = [...groups.keys()].sort((a, b) =>
    a === NONE ? 1 : b === NONE ? -1 : a.localeCompare(b, "ko"),
  );
  const rows = names.map((staff) => {
    const list = groups.get(staff)!;
    const cards = list.filter(hasAllianceCard);
    return { staff, base: list.length, card: cards.length, people: countPeople(cards) };
  });
  const allCards = base.filter(hasAllianceCard);
  return {
    rows,
    total: { staff: "전체", base: base.length, card: allCards.length, people: countPeople(allCards) },
  };
}
