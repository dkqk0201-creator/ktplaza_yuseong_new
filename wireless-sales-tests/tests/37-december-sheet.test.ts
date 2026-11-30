/*
 * (2026-11-30) 2026년 12월 무선장표 준비 검증 — 가짜 시트·가짜 고객만.
 *   운영 12월 시트와 같은 모양: "무선장표 양식" 복사본, 판매 자리 103행(9~111행), No. 1~103.
 *   1) 12월 1일 판매 → 12월 시트 저장 (10월·11월 시트는 그대로)
 *   2) 12월 No. 는 1부터 (11월 판매 수와 무관)
 *   3) 103건 초과 → 빈 판매 자리 자동 확장 (같은 모양·서식, 아래에 다른 내용이 있으면 멈춤)
 *   4) 연도 인식: 2026-12 ↔ 2025-12 ↔ 2027-12 를 섞지 않음
 *   5) 12월 예산·검수·실력지표·직원 실적관리 연동
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list, authed, signIn } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import { colNum as L } from "../harness/formula.ts";
import { calculateBudget } from "@/lib/budget";
import { aggregateStaffPerformance, staffOrderOf } from "@/lib/staff-performance";
import { customerBase } from "@/lib/customer-filter";
import { monthForSheet, sheetForMonth } from "@/lib/month-sheet";
import { todayInKorea } from "@/lib/format";
import { POST as markDonePOST } from "@/app/api/sales/mark-done/route";

const setNow = (globalThis as unknown as { __setTestNow: (iso?: string) => void }).__setTestNow;
after(() => setNow());

const DEC1 = "2026-12-01T10:00:00+09:00";
const PROD_SLOTS = 103; // 운영 12월 시트 판매 자리 수 (2026-11-30 생성)

/** 가짜 고객 n명 (010-0000-xxxx 대역) */
function fakeCustomer(i: number) {
  return { name: `가짜고객${i}`, ctn: `010-0000-${String(9000 + i).padStart(4, "0")}` };
}
async function registerMany(from: number, count: number, date = "12.01") {
  const out: { ok: boolean; row?: number; no?: string; message?: string }[] = [];
  for (let start = 0; start < count; start += 30) {
    const n = Math.min(30, count - start);
    const texts = Array.from({ length: n }, (_, k) => {
      const c = fakeCustomer(from + start + k);
      return report(c.name, c.ctn, { date });
    });
    const r = await register(...texts);
    out.push(...r.results);
  }
  return out;
}

test("1·2) 12월 1일 판매는 12월 시트에, No.1부터 (11월 판매·10월 시트는 그대로)", async () => {
  // 11월 28일: 11월 시트에 판매 2건
  setNow("2026-11-28T12:00:00+09:00");
  const { ss, gas } = setup({ months: ["10월", "11월", "12월"], slots: PROD_SLOTS });
  const nov = await register(report(PEOPLE[0].name, PEOPLE[0].ctn, { date: "11.28" }), report(PEOPLE[1].name, PEOPLE[1].ctn, { date: "11.28" }));
  assert.deepEqual(nov.results?.map((x: { ok: boolean }) => x.ok), [true, true], JSON.stringify(nov));
  const novRows = JSON.stringify(ss.month("11월").rows);
  const octRows = JSON.stringify(ss.month("10월").rows);
  assert.equal(ss.month("12월").writes.length, 0, "11월 저장은 12월 시트를 건드리지 않음");

  // 12월 1일 (시계를 넘겼으므로 다시 로그인한 상태로)
  setNow(DEC1);
  signIn(gas);
  const r = await register(report(PEOPLE[2].name, PEOPLE[2].ctn, { date: "12.01" }), report(PEOPLE[3].name, PEOPLE[3].ctn, { date: "12.01" }));
  assert.deepEqual(r.results.map((x: { ok: boolean }) => x.ok), [true, true], JSON.stringify(r.results));
  const dec = await list("12월");
  assert.deepEqual(dec.map((s) => [s.row, s.activatedAt, s.customer, s.no]), [
    [9, "2026-12-01", PEOPLE[2].name, "1"],
    [10, "2026-12-01", PEOPLE[3].name, "2"],
  ]);
  assert.equal(JSON.stringify(ss.month("11월").rows), novRows, "11월 시트 그대로");
  assert.equal(JSON.stringify(ss.month("10월").rows), octRows, "10월 시트 그대로");
  // 11월 날짜로 보낸 보고는 12월에 저장되지 않음 (다른 달 개통일 거부)
  const wrong = await register(report(PEOPLE[4].name, PEOPLE[4].ctn, { date: "11.30" }));
  assert.equal(wrong.results[0].ok, false);
  assert.equal((await list("12월")).length, 2);
  // 12월 행 수식·8행 합계
  const m = ss.month("12월");
  assert.equal(m.peek(9, L("AC"))!.formula, "=N(N9)-N(U9)+N(AB9)");
  assert.equal(m.value(8, L("T")), 100000);
});

test("3-1) 판매 103건까지는 기존 자리, 104·105번째는 자동으로 자리 확장 (No. 104·105, 같은 서식·수식)", async () => {
  setNow(DEC1);
  const { ss } = setup({ months: ["11월", "12월"], slots: PROD_SLOTS });
  const m = ss.month("12월");
  // 마지막 판매 자리(111행)에 날짜 서식 표시 (서식 복사 확인용)
  m.cell(111, 3).format = "mm.dd";
  const first = await registerMany(1, PROD_SLOTS);
  assert.ok(first.every((x) => x.ok), "103건 모두 저장");
  assert.equal(m.getLastRow(), 111);
  const more = await registerMany(200, 2);
  assert.deepEqual(more.map((x) => x.ok), [true, true], JSON.stringify(more));
  const sales = await list("12월");
  assert.equal(sales.length, 105);
  assert.deepEqual(sales.slice(-2).map((s) => [s.row, s.no]), [[112, "104"], [113, "105"]]);
  assert.equal(m.peek(113, L("N"))!.formula, "=SUM(O113:T113)");
  assert.equal(m.peek(112, 3)!.format, "mm.dd", "새 자리는 마지막 판매 자리 서식");
  assert.equal(m.value(8, L("T")), 105 * 50000, "8행 합계(열 전체 SUM)에 새 자리 포함");
  // 11월 시트는 그대로
  assert.equal(ss.month("11월").writes.length, 0);
});

test("3-2) 한 번에 30건이 모자랄 때도 필요한 만큼만 확장, 남는 자리는 다음 저장에 사용", async () => {
  setNow(DEC1);
  const { ss } = setup({ months: ["12월"], slots: 5 });
  const r = await registerMany(1, 30);
  assert.ok(r.every((x) => x.ok));
  const sales = await list("12월");
  assert.deepEqual(sales.map((s) => s.no), Array.from({ length: 30 }, (_, i) => String(i + 1)));
  assert.equal(ss.month("12월").getLastRow(), 9 + 30 - 1, "빈 자리를 필요한 만큼만 (30행)");
});

test("3-3) 마지막 판매 자리 아래에 다른 내용이 있으면 확장하지 않고 저장 거부 (덮어쓰지 않음)", async () => {
  setNow(DEC1);
  const { ss } = setup({ months: ["12월"], slots: 3 });
  const m = ss.month("12월");
  await registerMany(1, 3);
  m.cell(12, 1).value = "점장 메모"; // 마지막 판매 자리(11행) 바로 아래 12행 A열에 메모
  const before = JSON.stringify(m.rows);
  const r = await register(report(fakeCustomer(10).name, fakeCustomer(10).ctn, { date: "12.01" }));
  assert.equal(r.results[0].ok, false, JSON.stringify(r));
  assert.match(String(r.results[0].message ?? r.message ?? ""), /12행에 다른 내용/);
  assert.equal(JSON.stringify(m.rows), before, "장표 그대로");
  assert.equal((await list("12월")).length, 3);
});

test("3-4) 확장 대상 행이 비어 있으면 1건 확장, 그 아래 메모는 보존", async () => {
  setNow(DEC1);
  const { ss } = setup({ months: ["12월"], slots: 2 });
  const m = ss.month("12월");
  await registerMany(1, 2);
  m.cell(20, 1).value = "아래 메모";
  const r = await registerMany(10, 1);
  assert.equal(r[0].ok, true, JSON.stringify(r));
  assert.equal(r[0].row, 11);
  assert.equal(m.value(20, 1), "아래 메모");
});

test("4) 연도 인식: 12월 시트 = 2026-12 (12월 1일~2027년 11월), 2025·2027년 12월과 섞지 않음", () => {
  assert.equal(monthForSheet("12월", "2026-12-01"), "2026-12");
  assert.equal(monthForSheet("12월", "2026-12-31"), "2026-12");
  assert.equal(monthForSheet("12월", "2027-01-15"), "2026-12");
  assert.equal(monthForSheet("12월", "2027-11-30"), "2026-12");
  assert.equal(monthForSheet("11월", "2026-12-01"), "2026-11", "12월에 보는 11월 시트 = 2026-11");
  assert.equal(sheetForMonth("2026-12", "2026-12-01"), "12월");
  assert.equal(sheetForMonth("2025-12", "2026-12-01"), null, "2025년 12월은 12월 시트로 찾지 않음");
  assert.equal(sheetForMonth("2027-12", "2026-12-01"), null, "2027년 12월도 아직 12월 시트로 찾지 않음");
  // 2027년 12월이 되면 "12월" 은 2027-12 로 해석 → 그 전에 2026년 12월 시트 보관 방법을 정해야 함 (month-sheet.ts 주석)
  assert.equal(monthForSheet("12월", "2027-12-01"), "2027-12");
  // 화면 표시 (12월 1일 기준)
  setNow(DEC1);
  // 화면(sales-data-status sheetToYearMonth)은 monthForSheet(sheet, todayInKorea()) 를 그대로 씀
  assert.equal(todayInKorea(), "2026-12-01");
  assert.equal(monthForSheet("12월", todayInKorea()), "2026-12");
  assert.equal(monthForSheet("11월", todayInKorea()), "2026-11");
  assert.equal(monthForSheet("10월", todayInKorea()), "2026-10");
});

test("5) 12월 예산·검수·실력지표·직원 실적관리 연동 (12월 시트 판매만)", async () => {
  setNow("2026-11-28T12:00:00+09:00");
  const { ss, gas } = setup({ months: ["11월", "12월"], slots: PROD_SLOTS });
  await register(report(PEOPLE[0].name, PEOPLE[0].ctn, { date: "11.28", benefit: "9만" }));
  setNow(DEC1);
  signIn(gas);
  await register(
    report(PEOPLE[1].name, PEOPLE[1].ctn, { date: "12.01", use: "ㄴ추가지원금 : 2만\n" }),
    report(PEOPLE[2].name, PEOPLE[2].ctn, { date: "12.01", staff: "윤기석" }),
  );
  // 2026년 10월까지 근무한 직원(김승원)은 12월 신규 등록 불가
  const gone = await register(report(PEOPLE[3].name, PEOPLE[3].ctn, { date: "12.01", staff: "김승원" }));
  assert.equal(gone.results[0].ok, false);
  const dec = await list("12월");
  assert.equal(dec.length, 2);
  // 예산관리 = 12월 장표 8행 합계 (11월 금액 섞이지 않음)
  const b = calculateBudget(dec);
  const m = ss.month("12월");
  const row8 = (c: string) => Number(m.value(8, L(c)));
  assert.equal(b.benefitSecured, ["P", "Q", "R", "S", "T"].reduce((t, c) => t + row8(c), 0));
  assert.equal(b.benefitSecured, 100000);
  assert.equal(b.benefitUsed, row8("U"));
  assert.equal(b.benefitUsed, 20000);
  // 직원 실적관리: 12월 판매만, 합계 = 예산관리
  const { rows, total } = aggregateStaffPerformance(dec, staffOrderOf(dec));
  assert.equal(rows.length, 2);
  assert.equal(total.postpaid, 2);
  assert.equal(total.benefitSecured, b.benefitSecured);
  assert.equal(total.benefitUsed, b.benefitUsed);
  // 실력지표 모수 (실력지표제외 X) — 간편등록 기본값 X
  assert.equal(customerBase(dec).length, 2);
  // 검수 완료: 12월 판매 G열만 바뀜
  const s = dec[0];
  const novBefore = JSON.stringify(ss.month("11월").rows);
  const res = await markDonePOST(authed("/api", { method: "POST", body: JSON.stringify({ target: { sheet: "12월", row: s.row, no: s.no, activatedAt: s.activatedAt, customer: s.customer, ctn: s.ctn }, field: "inspected", before: s.inspected ?? "" }) })).then((x) => x.json());
  assert.equal(res.ok, true, res.message);
  assert.equal(m.value(s.row, L("G")), "O");
  assert.equal(JSON.stringify(ss.month("11월").rows), novBefore, "11월 시트 그대로");
  const after2 = await list("12월");
  assert.equal(after2.find((x) => x.row === s.row)!.inspected, "O");
});
