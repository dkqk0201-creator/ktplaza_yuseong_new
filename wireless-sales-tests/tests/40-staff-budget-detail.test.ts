/*
 * (2026-11-30) 무선 직원 실적관리 — 직원 이름 클릭 → 고객별 예산 상세 (가짜 고객만, 조회 전용).
 *   직원별 상세 합계(확보·사용·현금잔여·잔액) = 직원 실적표 금액 (월 전체·특정 날짜 모두), 음수 그대로,
 *   같은 고객의 두 판매는 따로, No. 없는 판매(UMNP)도 조회, 그외 정책명 표시, 장표 불변.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import { aggregateStaffPerformance, filterByDay, staffOrderOf } from "@/lib/staff-performance";
import { calculateBudget } from "@/lib/budget";
import { saleBudgetDetail, staffBudgetDetail } from "@/lib/staff-budget-detail";

const [A, B, C, D] = PEOPLE;

async function sample() {
  const { ss } = setup();
  await register(
    // 윤기석: 고객혜택 30만 + 그외 5만 + 2ND연계 2만, 고혜(요금) 10만·추가지원금 5만
    report(A.name, A.ctn, { date: "10.03", staff: "윤기석", benefit: "30만\nㄴ그외(스팟제외) : 5만\nㄴ2ND연계정책 : 2만", use: "ㄴ추가지원금 : 5만\nㄴ고혜(요금) : 10만\n" }),
    // 윤기석: 같은 고객 A 두 번째 판매 + 중고폰 잔여 음수 (판매 1만, 사용 3만 → -2만)
    report(A.name, A.ctn, { date: "10.05", staff: "윤기석", benefit: "0", extra: "중고폰&현물 판매 : S23\nㄴ판매금액 : 1만\nㄴ사용금액 : 3만\n" }),
    // 윤기석: UMNP (No. 없음)
    report(B.name, B.ctn, { date: "10.05", staff: "윤기석", category: "UMNP", benefit: "7만" }),
    // 이병훈
    report(C.name, C.ctn, { date: "10.06", staff: "이병훈", benefit: "4만", use: "ㄴ고혜(기존할부금) : 1만\n" }),
    report(D.name, D.ctn, { date: "10.06", staff: "이병훈", benefit: "-" }),
  );
  return { ss, sales: await list() };
}

test("1) 직원별 상세 합계 = 직원 실적표 (월 전체·날짜 선택 모두), 직원 합계 = 예산관리", async () => {
  const { sales } = await sample();
  for (const day of ["", "2026-10-05", "2026-10-06", "2026-10-20"]) {
    const subset = filterByDay(sales, day);
    const { rows } = aggregateStaffPerformance(subset, staffOrderOf(sales));
    for (const r of rows) {
      const d = staffBudgetDetail(sales, "10월", r.staff, day);
      assert.deepEqual(
        [d.securedTotal, d.usedTotal, d.cash, d.balance],
        [r.benefitSecured, r.benefitUsed, r.cash, r.totalAmount],
        `${r.staff} ${day || "월 전체"}`,
      );
    }
  }
  const all = ["윤기석", "이병훈"].map((st) => staffBudgetDetail(sales, "10월", st, ""));
  const b = calculateBudget(sales);
  assert.equal(all.reduce((t, d) => t + d.securedTotal, 0), b.benefitSecured);
  assert.equal(all.reduce((t, d) => t + d.usedTotal, 0), b.benefitUsed);
  assert.equal(all.reduce((t, d) => t + d.cash, 0), b.cash);
});

test("2) 고객별: 정책별 확보 금액·사용 항목·현금잔여(음수)·잔액, 같은 고객 두 판매는 따로, No. 없는 판매 포함", async () => {
  const { sales } = await sample();
  const d = staffBudgetDetail(sales, "10월", "윤기석", "");
  assert.equal(d.sales.length, 3);
  assert.equal(new Set(d.sales.map((x) => x.key)).size, 3, "판매마다 다른 키");
  assert.equal(d.sales.filter((x) => x.sale.customer === A.name).length, 2, "같은 고객 두 판매를 합치지 않음");
  const a1 = d.sales[0];
  const item = (list: { label: string; amount: number }[], label: string) => list.find((x) => x.label === label)!.amount;
  assert.equal(item(a1.secured, "고객혜택"), 300000);
  assert.equal(item(a1.secured, "그외(스팟제외)"), 50000);
  assert.equal(item(a1.secured, "2ND연계정책"), 20000);
  assert.equal(a1.securedTotal, 370000);
  assert.equal(item(a1.used, "추가지원금"), 50000);
  assert.equal(item(a1.used, "고객혜택 사용 (요금·기존할부금)"), 100000);
  assert.equal(a1.usedTotal, 150000);
  assert.equal(a1.balance, 220000);
  const a2 = d.sales[1];
  assert.equal(a2.cash, -20000, "현금잔여 음수 그대로");
  assert.equal(a2.balance, -20000);
  const umnp = d.sales.find((x) => x.sale.customer === B.name)!;
  assert.equal(umnp.sale.no, "", "UMNP 는 No. 없음");
  assert.equal(umnp.securedTotal, 70000);
  // 0원 판매 (고객혜택 "-")
  const z = staffBudgetDetail(sales, "10월", "이병훈", "").sales.find((x) => x.sale.customer === D.name)!;
  assert.deepEqual([z.securedTotal, z.usedTotal, z.cash, z.balance], [0, 0, 0, 0]);
});

test("3) 그외(스팟제외) 정책명 표시 (금액은 S열 한 번), 정책명 없으면 금액만", async () => {
  const { sales } = await sample();
  const a1 = sales.find((s) => s.customer === A.name && s.activatedAt === "2026-10-03")!;
  const withName = saleBudgetDetail(a1, "10월", "가정책, 나정책");
  const other = withName.secured.find((x) => x.letter === "S")!;
  assert.deepEqual([other.amount, other.names], [50000, ["가정책", "나정책"]]);
  assert.equal(withName.securedTotal, 370000, "정책명이 여러 개여도 금액은 한 번");
  const d = staffBudgetDetail(sales, "10월", "윤기석", "", new Map([[`10월:${a1.row}`, "다정책"]]));
  assert.deepEqual(d.sales[0].secured.find((x) => x.letter === "S")!.names, ["다정책"]);
  assert.equal(saleBudgetDetail(a1, "10월", "").secured.find((x) => x.letter === "S")!.names, undefined);
});

test("4) 조회만으로 장표가 바뀌지 않음", async () => {
  const { ss, sales } = await sample();
  const before = JSON.stringify(ss.month().rows);
  staffBudgetDetail(sales, "10월", "윤기석", "");
  staffBudgetDetail(sales, "10월", "이병훈", "2026-10-06");
  assert.equal(JSON.stringify(ss.month().rows), before);
});
