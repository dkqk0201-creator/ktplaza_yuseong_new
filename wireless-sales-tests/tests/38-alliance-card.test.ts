/*
 * (2026-11-30) 무선 실력지표 — 제휴카드 신청 실적 (가짜 고객만, 장표는 읽기만).
 *   집계 = 실력지표제외(F) X  AND  제카(AE) O.  카드실적 검수(AG)는 신청 집계와 무관.
 *   판매 1건 = 1건 (같은 고객 두 번 판매 → 2건, 인원 1명). 기존 스초·필L·보험 계산은 그대로.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list, cardCheck, edit } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import {
  customerBase,
  filterNumbered,
  hasAllianceCard,
  numberCustomers,
  selectFilter,
  staffCardRows,
  summarizeCustomers,
} from "@/lib/customer-filter";
import { diffSale } from "@/lib/sale-edit";
import { incentiveCounts } from "@/lib/incentive";
import { isCardTarget } from "@/lib/card-message";

const [A, B, C, D, E] = PEOPLE;
const with_ = (lines: string) => ({ extra: lines });

async function sample() {
  const { ss } = setup();
  await register(
    // A: 실력지표 X + 제카 우리 → 집계
    report(A.name, A.ctn, { date: "10.03", staff: "윤기석", ...with_("실력지표제외 : X\n제카 : 우리\n") }),
    // B: 실력지표 O + 제카 신한 → 제외 (실력지표제외 O)
    report(B.name, B.ctn, { date: "10.04", staff: "윤기석", ...with_("실력지표제외 : O\n제카 : 신한\n") }),
    // C: 실력지표 X + 제카 X → 미신청
    report(C.name, C.ctn, { date: "10.05", staff: "이병훈", ...with_("실력지표제외 : X\n제카 : X\n") }),
    // D: 실력지표 X + 제카 롯데 (이병훈)
    report(D.name, D.ctn, { date: "10.06", staff: "이병훈", ...with_("실력지표제외 : X\n제카 : 롯데\n") }),
    // A 같은 고객 두 번째 판매 (다른 개통일): 건수 2, 인원 1
    report(A.name, A.ctn, { date: "10.07", staff: "윤기석", ...with_("실력지표제외 : X\n제카 : 우리\n") }),
    // E: 실력지표제외 빈칸 → 간편등록 규칙대로 X 로 저장 → 집계
    report(E.name, E.ctn, { date: "10.08", staff: "윤기석", ...with_("제카 : 하나\n") }),
  );
  return { ss, sales: await list() };
}

test("1) 집계 조건: 실력지표제외 X AND 제카 O (실력지표제외 O·미신청 제외), 카드실적 대상과 같은 기준", async () => {
  const { sales } = await sample();
  const base = customerBase(sales);
  const card = base.filter(hasAllianceCard);
  assert.deepEqual(card.map((s) => [s.customer, s.activatedAt]), [[A.name, "2026-10-03"], [D.name, "2026-10-06"], [A.name, "2026-10-07"], [E.name, "2026-10-08"]]);
  assert.ok(!base.some((s) => s.customer === B.name), "실력지표제외 O 는 모수 밖");
  for (const s of sales) assert.equal(hasAllianceCard(s), isCardTarget(s));
  const sum = summarizeCustomers(base);
  assert.equal(sum.cardO, 4, "판매 4건");
  assert.equal(sum.cardPeople, 3, "고객 3명 (A 두 번 판매)");
  assert.equal(sum.cardX, base.length - 4);
  // 기존 스초·필L·보험 숫자는 그대로 (모수 같음)
  assert.equal(sum.pilLO + sum.pilLX, base.length);
  assert.equal(sum.insuranceO + sum.insuranceX, base.length);
});

test("2) 카드실적 검수(AG) 완료 여부와 무관 — 검수 전에도 신청으로 집계", async () => {
  const { sales } = await sample();
  const before = summarizeCustomers(customerBase(sales)).cardO;
  const a = sales.find((s) => s.customer === A.name)!;
  const r = await cardCheck(a);
  assert.equal(r.ok, true, r.message);
  const after = await list();
  assert.equal(summarizeCustomers(customerBase(after)).cardO, before);
});

test("3) 필터: 제휴카드 신청만 / 미신청만, 한 종류만 활성, No. 는 그대로", async () => {
  const { sales } = await sample();
  const numbered = numberCustomers(sales, "");
  const f = selectFilter({ scho: "all", pilL: "O", insurance: "all" }, "card", "O");
  assert.deepEqual(f, { scho: "all", pilL: "all", insurance: "all", card: "O" });
  const onlyCard = filterNumbered(numbered, f);
  assert.deepEqual(onlyCard.map((x) => [x.seq, x.sale.customer]), [[1, A.name], [3, D.name], [4, A.name], [5, E.name]]);
  const noCard = filterNumbered(numbered, { scho: "all", pilL: "all", insurance: "all", card: "X" });
  assert.deepEqual(noCard.map((x) => x.sale.customer), [C.name]);
  // card 를 모르는 예전 필터 값(3개 항목)도 그대로 동작
  assert.equal(filterNumbered(numbered, { scho: "all", pilL: "all", insurance: "all" }).length, numbered.length);
});

test("4) 직원별 제휴카드 실적 (전체·개별 직원), 합계 = 요약", async () => {
  const { sales } = await sample();
  const base = customerBase(sales);
  const { rows, total } = staffCardRows(base);
  assert.deepEqual(rows.map((r) => [r.staff, r.card, r.people, r.base]), [["윤기석", 3, 2, 3], ["이병훈", 1, 1, 2]]);
  assert.deepEqual([total.card, total.people, total.base], [4, 3, 5]);
  const one = staffCardRows(base.filter((s) => s.staff === "이병훈"));
  assert.deepEqual([one.total.card, one.total.people], [1, 1]);
});

test("5) 장표는 읽기만 (실력지표 계산으로 시트가 바뀌지 않음)", async () => {
  const { ss, sales } = await sample();
  const before = JSON.stringify(ss.month().rows);
  const base = customerBase(sales);
  summarizeCustomers(base);
  staffCardRows(base);
  filterNumbered(numberCustomers(sales, ""), { scho: "all", pilL: "all", insurance: "all", card: "O" });
  assert.equal(JSON.stringify(ss.month().rows), before);
});

test("제카 칸에 입력한 카드사명을 저장하면 카드실적과 인센에 반영된다", async () => {
  const { sales } = await sample();
  const sale = sales.find((row) => row.customer === C.name)!;
  assert.equal(isCardTarget(sale), false);
  const legacy = { ...sale, jeca: "현대" };
  const repair = diffSale(legacy, { jeca: legacy.jeca });
  assert.deepEqual(repair.filter(({ key }) => ["jeca", "cardType", "cardChecked"].includes(key))
    .map(({ key, after }) => [key, after]), [["jeca", "O"], ["cardType", "현대"], ["cardChecked", ""]]);
  const before = incentiveCounts("2026-10", sales, []).rows.find((row) => row.name === sale.staff)!;
  const legacyRows = sales.map((item) => item.row === sale.row ? legacy : item);
  const legacyCount = incentiveCounts("2026-10", legacyRows, []).rows.find((item) => item.name === sale.staff)!;
  assert.equal(legacyCount.counts.card, before.counts.card + 1);
  const saved = await edit(sale, { jeca: "현대" });
  assert.equal(saved.ok, true, saved.message);
  const updated = await list();
  const row = updated.find((item) => item.row === sale.row)!;
  assert.deepEqual([row.jeca, row.cardType, row.cardChecked], ["O", "현대", ""]);
  assert.equal(isCardTarget(row), true);
  const after = incentiveCounts("2026-10", updated, []).rows.find((item) => item.name === sale.staff)!;
  assert.equal(after.counts.card, before.counts.card + 1);
});
