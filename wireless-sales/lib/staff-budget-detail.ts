import { BENEFIT_SECURED_KEYS, BENEFIT_USED_KEYS } from "@/lib/budget";
import { NO_STAFF, filterByDay } from "@/lib/staff-performance";
import type { SheetSale } from "@/lib/sheet-record";

/*
 * 무선 직원 실적관리 — 직원별 고객 예산 상세 (조회 전용, 2026-11-30).
 * 직원 실적표(lib/staff-performance.ts)와 같은 판매·같은 열·같은 계산을 판매 1건씩 나눠 보여 준다:
 *   확보예산(고혜확보) = P+Q+R+S+T  (디초/삼초 확보·애플매니아·2ND연계정책·그외(스팟제외)·고객혜택)
 *   사용예산(고혜사용) = V+W+X+Y    (고객혜택 사용(모델/요금·기존할부금)·추가지원금·디초/삼초 사용·2nd 사용)
 *   현금잔여           = AB         (중고판매 잔여, 음수 그대로)
 *   최종 잔액          = 확보 − 사용 + 현금잔여 (직원 실적표 "합계금액"과 같은 식, 0 보정 없음)
 *   충청/스팟(O열)은 직원 실적표처럼 합계에 넣지 않는다 (참고로만 표시).
 * 판매 기준: 같은 월 시트 + 같은 날짜 선택(C열 개통일) + 같은 직원명(M열, 없으면 "(직원명 없음)").
 * 판매 구분: 월 시트 행 단위 1건 (같은 고객이라도 판매가 다르면 따로, 판매번호가 없어도 그대로 조회).
 * 그외(스팟제외) 정책명: 보조 시트 "그외정책명"(정책 확보 관리)에서 읽은 값 — 금액은 S열 한 번만.
 * 장표를 바꾸지 않는다 (계산만).
 */

export const SECURED_ITEMS = [
  { key: "customerBenefit", letter: "T", label: "고객혜택" },
  { key: "modelPolicy", letter: "S", label: "그외(스팟제외)" },
  { key: "securedSecond", letter: "R", label: "2ND연계정책" },
  { key: "securedDicho", letter: "P", label: "디초/삼초" },
  { key: "appleMania", letter: "Q", label: "애플매니아" },
] as const;

export const USED_ITEMS = [
  { key: "usedModelPlan", letter: "V", label: "고객혜택 사용 (요금·기존할부금)" },
  { key: "usedExtraSupport", letter: "W", label: "추가지원금" },
  { key: "usedDicho", letter: "X", label: "디초/삼초 사용" },
  { key: "usedSecond", letter: "Y", label: "2ND 사용" },
] as const;

// 직원 실적표와 같은 열인지 (모듈 로드 시 한 번 확인 — 어긋나면 합계가 달라지므로 바로 알 수 있게)
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k) => b.includes(k));
if (!same(SECURED_ITEMS.map((x) => x.key), BENEFIT_SECURED_KEYS) || !same(USED_ITEMS.map((x) => x.key), BENEFIT_USED_KEYS)) {
  throw new Error("직원 예산 상세 항목이 직원 실적표 계산 열과 다릅니다.");
}

export interface BudgetItem {
  letter: string;
  label: string;
  amount: number;
  /** 그외(스팟제외) 정책명 (있을 때만) */
  names?: string[];
}

export interface SaleBudgetDetail {
  sale: SheetSale;
  /** 판매 구분 키: 월 시트:행 (+ 판매 ID) — 같은 고객명이라도 합치지 않음 */
  key: string;
  secured: BudgetItem[];
  used: BudgetItem[];
  securedTotal: number;
  usedTotal: number;
  cash: number;
  /** 확보 − 사용 + 현금잔여 */
  balance: number;
  /** 충청/스팟(O열) — 참고용, 합계 제외 */
  spot: number;
  /** 금액으로 읽지 못한 칸 (0 으로 계산됨 — 장표 확인 필요) */
  unread: string[];
}

const amt = (v: number | null | undefined) => v ?? 0;

/** 판매 1건 예산 상세. otherNames = 그외 정책명 ("A, B"), 없으면 "" */
export function saleBudgetDetail(sale: SheetSale, sheet: string, otherNames = ""): SaleBudgetDetail {
  const names = otherNames ? otherNames.split(",").map((x) => x.trim()).filter(Boolean) : [];
  const secured: BudgetItem[] = SECURED_ITEMS.map((it) => ({
    letter: it.letter,
    label: it.label,
    amount: amt(sale[it.key]),
    ...(it.key === "modelPolicy" && names.length ? { names } : {}),
  }));
  const used: BudgetItem[] = USED_ITEMS.map((it) => ({ letter: it.letter, label: it.label, amount: amt(sale[it.key]) }));
  const securedTotal = secured.reduce((t, x) => t + x.amount, 0);
  const usedTotal = used.reduce((t, x) => t + x.amount, 0);
  const cash = amt(sale.usedPhoneRemaining);
  const unread = Object.keys(sale.policyUnread ?? {}).map((k) => SECURED_ITEMS.find((x) => x.key === k)?.label ?? k);
  return {
    sale,
    key: `${sheet}:${sale.row}${sale.saleId ? `:${sale.saleId}` : ""}`,
    secured,
    used,
    securedTotal,
    usedTotal,
    cash,
    balance: securedTotal - usedTotal + cash,
    spot: amt(sale.spot),
    unread,
  };
}

export interface StaffBudgetDetail {
  staff: string;
  sales: SaleBudgetDetail[];
  securedTotal: number;
  usedTotal: number;
  cash: number;
  balance: number;
}

/**
 * 직원 1명의 고객별 예산 상세 — 직원 실적표와 같은 조건(월 시트 판매 + 날짜 선택 day + 직원명).
 * names: "월시트:행" → 그외 정책명 (못 불러오면 빈 Map — 금액은 그대로).
 */
export function staffBudgetDetail(
  sales: readonly SheetSale[],
  sheet: string,
  staff: string,
  day: string,
  names: ReadonlyMap<string, string> = new Map(),
): StaffBudgetDetail {
  const mine = filterByDay([...sales], day)
    .filter((s) => (s.staff || NO_STAFF) === staff)
    .sort((a, b) => a.activatedAt.localeCompare(b.activatedAt) || a.row - b.row)
    .map((s) => saleBudgetDetail(s, sheet, names.get(`${sheet}:${s.row}`) ?? ""));
  const sum = (f: (d: SaleBudgetDetail) => number) => mine.reduce((t, d) => t + f(d), 0);
  return {
    staff,
    sales: mine,
    securedTotal: sum((d) => d.securedTotal),
    usedTotal: sum((d) => d.usedTotal),
    cash: sum((d) => d.cash),
    balance: sum((d) => d.balance),
  };
}
