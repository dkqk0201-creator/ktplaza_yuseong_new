import { isCardName } from "@/lib/sale-edit";
import { STAFF, staffIdForName } from "@/lib/data/staff-list";
import { saleMetrics } from "@/lib/product-metrics";
import type { SheetSale } from "@/lib/sheet-record";
import { unitActivationDate, unitsOf, unitSaleType } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";

export const INCENTIVE_METRICS = [
  ["postpaid", "후불"], ["portIn", "번이 (UMNP 포함)"], ["doubleScho", "더블스초"],
  ["second", "2ND"], ["newWired", "순신규"], ["dongpan", "동판"],
  ["shindong", "신동"], ["card", "제카"],
] as const;
export const INCENTIVE_BUDGETS = [
  ["wireless", "무선예산"], ["cash", "현금예산"], ["wired", "유선예산"],
] as const;

type Metric = typeof INCENTIVE_METRICS[number][0];
type Budget = typeof INCENTIVE_BUDGETS[number][0];
export type IncentivePoints = Record<Metric, number | null>;
export type IncentiveBudgets = Record<Budget, number | null>;
type IncentiveAddition = { amount: number; policy: string };
export type IncentiveSettings = {
  points: IncentivePoints;
  budgets: IncentiveBudgets;
  wirelessExcluded: number;
  additions: Record<string, IncentiveAddition>;
};
export type IncentiveRow = { id: string; name: string; manager: boolean; counts: Record<Metric, number> };

export const DEFAULT_POINTS: IncentivePoints = {
  postpaid: 100, portIn: 50, doubleScho: 50, second: 50, newWired: 100, dongpan: 100, shindong: 100, card: 100,
};
export const EMPTY_BUDGETS: IncentiveBudgets = { wireless: null, cash: null, wired: null };

export function incentiveManagerRate(budgets: IncentiveBudgets): number {
  const total = INCENTIVE_BUDGETS.reduce((sum, [key]) => sum + (budgets[key] ?? 0), 0);
  return total >= 10000000 ? 30 : total >= 5000000 ? 25 : 20;
}

export function wirelessExclusionLimit(budgets: IncentiveBudgets): number {
  const wireless = budgets.wireless ?? 0;
  return wireless - Math.floor(wireless * incentiveManagerRate(budgets) / 100);
}

export function incentiveExclusionError(settings: IncentiveSettings): string | null {
  if (settings.wirelessExcluded > wirelessExclusionLimit(settings.budgets)) {
    return "무선 제외금액은 점장 몫을 뺀 무선예산 이하여야 합니다.";
  }
  const total = Object.values(settings.additions).reduce((sum, entry) => sum + entry.amount, 0);
  return total > settings.wirelessExcluded ? "추가금액 합계는 무선 제외금액 이하여야 합니다." : null;
}

export function parseIncentiveSettings(value: unknown): IncentiveSettings | null {
  if (!value || typeof value !== "object") return null;
  const { points, budgets, wirelessExcluded = 0, additions = {} } = value as Partial<IncentiveSettings>;
  if (!points || !budgets ||
    !INCENTIVE_METRICS.every(([key]) => validAmount(points[key], 100000)) ||
    !INCENTIVE_BUDGETS.every(([key]) => validAmount(budgets[key], 1000000000))) return null;
  if (wirelessExcluded === null || !validAmount(wirelessExcluded, 1000000000) ||
      !additions || typeof additions !== "object" || Array.isArray(additions)) return null;
  const entries = Object.entries(additions);
  if (entries.some(([id, entry]) => !STAFF.some((staff) => staff.id === id) ||
      !entry || typeof entry.amount !== "number" || !validAmount(entry.amount, 1000000000) ||
      typeof entry.policy !== "string" || entry.policy.length > 100)) return null;
  const settings = {
    wirelessExcluded,
    additions: Object.fromEntries(entries.map(([id, { amount, policy }]) => [id, { amount, policy: policy.trim() }])),
    points: Object.fromEntries(INCENTIVE_METRICS.map(([key]) => [key, points[key]])) as IncentivePoints,
    budgets: Object.fromEntries(INCENTIVE_BUDGETS.map(([key]) => [key, budgets[key]])) as IncentiveBudgets,
  };
  return incentiveExclusionError(settings) ? null : settings;
}

function validAmount(value: unknown, max: number): boolean {
  return value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= max);
}

export function incentiveCounts(month: string, wireless: SheetSale[], wired: WiredSale[], additionalStaff: readonly string[] = []) {
  const staff = new Map(STAFF.map((member) => [member.id, {
    id: member.id, name: member.name, manager: !!member.manager,
    counts: Object.fromEntries(INCENTIVE_METRICS.map(([key]) => [key, 0])) as Record<Metric, number>,
  }]));
  const seen = new Set<string>();
  let unmatched = 0;

  function countsFor(name: string) {
    const id = staffIdForName(name);
    const row = id ? staff.get(id) : undefined;
    if (row) seen.add(row.id);
    else unmatched += 1;
    return row?.counts;
  }

  for (const sale of wireless) {
    if (sale.activatedAt.slice(0, 7) !== month) continue;
    const metrics = saleMetrics(sale);
    const counts = countsFor(sale.staff);
    if (!counts) continue;
    counts.postpaid += Number(metrics.postpaid);
    counts.portIn += Number(metrics.portIn || metrics.umnp);
    counts.doubleScho += Number(metrics.postpaid && sale.plan.includes("더블") && sale.plan.includes("스초"));
    counts.second += Number(metrics.second);
    counts.dongpan += Number(!!metrics.dongpan);
    counts.shindong += Number(metrics.dongpan === "신동");
    // 예전 판매 수정에서는 카드사명을 제카 칸에 저장하고 카드 종류를 X로 남겼다.
    const legacyCard = isCardName(sale.jeca) && !isCardName(sale.cardType);
    counts.card += Number(metrics.card || legacyCard);
  }

  for (const sale of wired) {
    for (const unit of unitsOf(sale)) {
      if (!unit.opened || unitActivationDate(unit).slice(0, 7) !== month || unitSaleType(unit) !== "순신규") continue;
      const counts = countsFor(sale.seller);
      if (counts) counts.newWired += 1;
    }
  }

  return {
    rows: STAFF.filter((member) => seen.has(member.id) || additionalStaff.includes(member.id) || !member.lastMonth || month <= member.lastMonth)
      .map((member) => staff.get(member.id)!),
    unmatched,
  };
}

export function incentivePayouts(rows: IncentiveRow[], input: IncentiveSettings) {
  const settings = parseIncentiveSettings(input);
  if (!settings) {
    return { scores: rows.map(() => 0), staffScore: 0, payouts: INCENTIVE_BUDGETS.map(() => null) };
  }
  const scores = rows.map((row) => INCENTIVE_METRICS.reduce(
    (sum, [key]) => sum + row.counts[key] * (settings.points[key] ?? 0), 0));
  const staffScore = scores.reduce((sum, score, index) => rows[index].manager ? sum : sum + score, 0);
  const ready = INCENTIVE_METRICS.every(([key]) => settings.points[key] !== null);
  const managerRate = incentiveManagerRate(settings.budgets);
  let cumulativeBudget = 0;
  const payouts = INCENTIVE_BUDGETS.map(([key]) => {
    const budget = settings.budgets[key];
    if (!ready || budget === null) return null;
    // 누적 금액 차이로 배분해 예산별 점장 몫의 합계가 총예산에 적용한 비율과 맞도록 한다.
    const previousManagerAmount = Math.floor(cumulativeBudget * managerRate / 100);
    cumulativeBudget += budget;
    const managerAmount = Math.floor(cumulativeBudget * managerRate / 100) - previousManagerAmount;
    const excluded = key === "wireless" ? settings.wirelessExcluded : 0;
    const staffBudget = budget - managerAmount - excluded;
    const amounts = rows.map((row) => row.manager ? managerAmount : 0);
    if (staffScore === 0) return { amounts, unallocated: staffBudget };

    // 원 단위 절사 후 나머지가 큰 직원부터 1원씩 배분한다. 동률이면 직원 ID 순서.
    const divisor = BigInt(staffScore);
    const shares = rows.flatMap((row, index) => {
      if (row.manager || !scores[index]) return [];
      const numerator = BigInt(staffBudget) * BigInt(scores[index]);
      amounts[index] = Number(numerator / divisor);
      return [{ index, remainder: numerator % divisor, id: row.id }];
    });
    shares.sort((a, b) => a.remainder === b.remainder ? a.id.localeCompare(b.id) : a.remainder > b.remainder ? -1 : 1);
    const remaining = budget - excluded - amounts.reduce((sum, amount) => sum + amount, 0);
    for (const { index } of shares.slice(0, remaining)) amounts[index] += 1;
    return { amounts, unallocated: 0 };
  });
  return { scores, staffScore, payouts };
}
