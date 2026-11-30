/*
 * (2026-11-30) 무선 검수관리 — 모델명·요금제·정책 확보금액 표시와 필터 (가짜 고객만, 조회 전용).
 *   정책 확보금액 = P+Q+R+S+T (예산관리 확보금액·직원 실적표 고혜확보와 같음), O열(충청/스팟)·사용금액·현금잔여 섞지 않음,
 *   모델명·요금제·확보 유무·금액 범위·정책 종류 필터와 검수·수납 상태를 함께 적용 (AND), 0원·No. 없는 판매도 조회, 장표 불변.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import { calculateBudget } from "@/lib/budget";
import { aggregateStaffPerformance, staffOrderOf } from "@/lib/staff-performance";
import { inspectionStatus, matchFilter } from "@/lib/inspection-status";
import {
  BLANK,
  EMPTY_EXTRA_FILTER,
  addonKind,
  addonOptions,
  matchExtraFilter,
  modelKey,
  spotAmount,
  parseWonInput,
  policySecured,
  textOptions,
  type InspectionExtraFilter,
} from "@/lib/inspection-extra";
import type { SheetSale } from "@/lib/sheet-record";

const [A, B, C, D, E] = PEOPLE;
const COL = { G: 7, H: 8, J: 10, K: 11, O: 15, P: 16, Q: 17 } as const;

async function sample() {
  const { ss } = setup();
  await register(
    // A 윤기석: 고객혜택 30만 + 그외 5만 + 2ND 2만, 사용 15만 (확보와 섞이면 안 됨)
    report(A.name, A.ctn, { date: "10.03", staff: "윤기석", benefit: "30만\nㄴ그외(스팟제외) : 5만\nㄴ2ND연계정책 : 2만", use: "ㄴ추가지원금 : 5만\nㄴ고혜(요금) : 10만\n" }),
    // B 윤기석: 확보 0원 ("-") + 중고폰 잔여 음수
    report(B.name, B.ctn, { date: "10.05", staff: "윤기석", benefit: "-", extra: "중고폰&현물 판매 : S23\nㄴ판매금액 : 1만\nㄴ사용금액 : 3만\n" }),
    // C 윤기석: UMNP (No. 없음), 고객혜택 7만
    report(C.name, C.ctn, { date: "10.05", staff: "윤기석", category: "UMNP", benefit: "7만" }),
    // D 이병훈: 고객혜택 12만
    report(D.name, D.ctn, { date: "10.06", staff: "이병훈", benefit: "12만" }),
    // E 이병훈: 고객혜택 4만
    report(E.name, E.ctn, { date: "10.06", staff: "이병훈", benefit: "4만" }),
  );
  // 장표에서 점장이 직접 고친 것처럼: 모델명·요금제 다양화, 충청/스팟(O)·디초(P)·애플매니아(Q), 검수·수납
  const sh = ss.month();
  const rows = (await list()).map((s) => s.row);
  const set = (i: number, col: number, v: unknown) => sh.getRange(rows[i], col).setValue(v);
  set(0, COL.J, "A17"); set(0, COL.K, "베이직"); set(0, COL.O, 80000); set(0, COL.H, "O");
  set(1, COL.J, "A17"); set(1, COL.K, "베이직");
  set(2, COL.J, "아이폰16"); set(2, COL.K, "스페셜"); set(2, COL.P, 30000);
  set(3, COL.J, "A17"); set(3, COL.K, "베이직"); set(3, COL.Q, 50000); set(3, COL.G, "O"); set(3, COL.H, "O");
  set(4, COL.J, ""); set(4, COL.K, "");
  return { ss, sales: await list() };
}

const by = (sales: SheetSale[], name: string) => sales.find((s) => s.customer === name)!;
const f = (o: Partial<InspectionExtraFilter>): InspectionExtraFilter => ({ ...EMPTY_EXTRA_FILTER, ...o });
const names = (sales: SheetSale[], o: Partial<InspectionExtraFilter>) =>
  sales.filter((s) => matchExtraFilter(s, f(o))).map((s) => s.customer).sort();

test("1) 모델명·요금제 = 장표 J·K열 그대로, No. 없는 판매(UMNP)도 포함", async () => {
  const { sales } = await sample();
  assert.equal(sales.length, 5);
  assert.deepEqual([by(sales, A.name).model, by(sales, A.name).plan], ["A17", "베이직"]);
  assert.deepEqual([by(sales, C.name).model, by(sales, C.name).plan], ["아이폰16", "스페셜"]);
  assert.equal(by(sales, C.name).no, "", "UMNP 는 No. 없음");
  assert.ok(matchExtraFilter(by(sales, C.name), EMPTY_EXTRA_FILTER), "No. 없는 판매도 목록에 나옴");
});

test("2) 정책 확보금액 = P+Q+R+S+T, O열·사용·현금잔여·최종잔액 미포함 · 0원 판매 정상", async () => {
  const { sales } = await sample();
  const a = policySecured(by(sales, A.name));
  assert.equal(a.total, 370000, "고객혜택 30만 + 그외 5만 + 2ND 2만");
  assert.equal(a.spot, 80000, "O열은 참고로만");
  assert.deepEqual(a.items.map((x) => x.letter), ["P", "Q", "R", "S", "T"]);
  assert.deepEqual(Object.fromEntries(a.items.map((x) => [x.letter, x.amount])), { P: 0, Q: 0, R: 20000, S: 50000, T: 300000 });
  assert.notEqual(a.total, by(sales, A.name).securedTotal, "N열(총 확보, O 포함)과 다름 — O 중복 없음");
  assert.equal(policySecured(by(sales, B.name)).total, 0, "확보 '-' → 0원");
  assert.equal(policySecured(by(sales, C.name)).total, 100000, "P 3만 + T 7만");
  assert.equal(policySecured(by(sales, D.name)).total, 170000, "Q 5만 + T 12만");
});

test("3) 합계 = 예산관리 확보금액 = 직원 실적표 고혜확보 (직원별)", async () => {
  const { sales } = await sample();
  const sum = (list: SheetSale[]) => list.reduce((t, s) => t + policySecured(s).total, 0);
  assert.equal(sum(sales), calculateBudget(sales).benefitSecured);
  const { rows } = aggregateStaffPerformance(sales, staffOrderOf(sales));
  for (const r of rows) assert.equal(sum(sales.filter((s) => s.staff === r.staff)), r.benefitSecured, r.staff);
});

test("4) 모델명·요금제 필터 (선택지는 그 달 실제 데이터, 빈칸은 '(없음)')", async () => {
  const { sales } = await sample();
  assert.deepEqual(textOptions(sales, "model"), [
    { value: "A17", label: "A17", count: 3 },
    { value: "아이폰16", label: "아이폰16", count: 1 },
    { value: BLANK, label: "(모델명 없음)", count: 1 },
  ]);
  assert.deepEqual(textOptions(sales, "plan").map((o) => o.value), ["베이직", "스페셜", BLANK]);
  assert.deepEqual(names(sales, { model: "A17" }), [A.name, B.name, D.name].sort());
  assert.deepEqual(names(sales, { plan: "스페셜" }), [C.name]);
  assert.deepEqual(names(sales, { model: BLANK }), [E.name]);
  assert.deepEqual(names(sales, { model: "A17", plan: "스페셜" }), []);
});

test("5) 확보금액 있음/없음 · 금액 범위(양 끝 포함) · 정책 종류별", async () => {
  const { sales } = await sample();
  assert.deepEqual(names(sales, { secured: "none" }), [B.name], "0원 판매만");
  assert.equal(names(sales, { secured: "has" }).length, 4);
  assert.deepEqual(names(sales, { min: 100000 }), [A.name, C.name, D.name].sort(), "10만 이상 (10만 포함)");
  assert.deepEqual(names(sales, { min: 100000, max: 170000 }), [C.name, D.name].sort());
  assert.deepEqual(names(sales, { max: 40000 }), [B.name, E.name].sort());
  assert.deepEqual(names(sales, { kind: "securedDicho" }), [C.name]);
  assert.deepEqual(names(sales, { kind: "appleMania" }), [D.name]);
  assert.deepEqual(names(sales, { kind: "modelPolicy" }), [A.name]);
  assert.deepEqual(names(sales, { kind: "spot" }), [A.name], "O열은 종류 필터로만 (합계 제외)");
});

test("6) 여러 조건 동시 (직원·모델·요금제·10만 이상·수납 미완료) = 모두 만족하는 판매만", async () => {
  const { sales } = await sample();
  const pick = (staff: string, status: "paid" | "inspect" | "all") =>
    sales
      .filter((s) => s.staff === staff)
      .filter((s) => matchExtraFilter(s, f({ model: "A17", plan: "베이직", min: 100000 })))
      .filter((s) => matchFilter(inspectionStatus(s), status))
      .map((s) => s.customer);
  assert.deepEqual(pick("윤기석", "all"), [A.name]);
  assert.deepEqual(pick("윤기석", "paid"), [], "A 는 수납 O");
  assert.deepEqual(pick("윤기석", "inspect"), [A.name], "A 는 검수 미완료");
  assert.deepEqual(pick("이병훈", "paid"), [], "D 는 검수·수납 모두 O");
});

test("7) 금액 입력 해석", () => {
  assert.equal(parseWonInput(""), null);
  assert.equal(parseWonInput("100,000"), 100000);
  assert.equal(parseWonInput("10만"), 100000);
  assert.equal(parseWonInput("1.5만원"), 15000);
  assert.equal(parseWonInput("abc"), undefined);
});

test("8) 조회·필터 계산만으로 장표가 바뀌지 않음", async () => {
  const { ss, sales } = await sample();
  const before = JSON.stringify(ss.month().rows);
  for (const s of sales) {
    policySecured(s);
    matchExtraFilter(s, f({ model: "A17", secured: "has", min: 1, max: 9e9, kind: "customerBenefit" }));
  }
  textOptions(sales, "model");
  await list();
  assert.equal(JSON.stringify(ss.month().rows), before);
});

test("9) (대소문자 통합) A17·a17·' A17 ' 은 한 항목, 다른 모델은 합치지 않음, 다른 필터와 동시 적용, 장표 원본 그대로", async () => {
  const { ss } = setup();
  const P = PEOPLE;
  // 모델명 표기만 다른 가짜 판매 12건 (장표 J열에 점장이 직접 적은 것처럼)
  const models = ["A17", "A17", "A17", "a17", " A17 ", "A175", "a175", "AIP18p", "AIP18P", "A17S", "S26-256G", "s26"];
  await register(...models.map((_, i) => report(P[i % P.length].name + i, P[i % P.length].ctn.slice(0, -2) + String(10 + i), { date: "10.07", staff: i % 2 ? "이병훈" : "윤기석", benefit: i === 3 ? "12만" : "1만" })));
  const sh = ss.month();
  const rows0 = (await list()).map((s) => s.row);
  models.forEach((m, i) => sh.getRange(rows0[i], COL.J).setValue(m));
  sh.getRange(rows0[3], COL.K).setValue("베이직");
  const sales = await list();
  const before = JSON.stringify(ss.month().rows);

  const opts = textOptions(sales, "model");
  assert.deepEqual(
    opts.map((o) => `${o.label}:${o.count}`),
    ["A17:5", "A175:2", "AIP18P:2", "A17S:1", "s26:1", "S26-256G:1"],
    "같은 모델은 한 항목·건수 합산, 이름은 많이 쓴 표기 (같으면 대문자)",
  );
  assert.equal(new Set(opts.map((o) => o.value)).size, opts.length, "선택지 중복 없음");
  assert.equal(modelKey(" a17 "), "A17");
  assert.notEqual(modelKey("A17"), modelKey("A175"));
  assert.notEqual(modelKey("A17"), modelKey("A17S"));

  const pick = (o: Partial<InspectionExtraFilter>) => sales.filter((s) => matchExtraFilter(s, f(o))).map((s) => s.model).sort();
  assert.deepEqual(new Set(pick({ model: modelKey("A17") }).map(modelKey)), new Set(["A17"]));
  assert.equal(pick({ model: modelKey("A17") }).length, 5, "A17 선택 → A17·a17·공백 표기 모두");
  assert.deepEqual(pick({ model: modelKey("a175") }).sort(), ["A175", "a175"].sort());
  assert.deepEqual(pick({ model: modelKey("AIP18p") }).sort(), ["AIP18P", "AIP18p"].sort());
  assert.deepEqual(pick({ model: modelKey("s26") }), ["s26"], "S26-256G 와 합치지 않음");
  // 다른 필터와 동시 적용: 이병훈 + A17 + 요금제 베이직 + 10만 이상 → a17 판매 1건
  const combo = sales.filter((s) => s.staff === "이병훈" && matchExtraFilter(s, f({ model: modelKey("A17"), plan: "베이직", min: 100000 })));
  assert.deepEqual(combo.map((s) => s.model), ["a17"]);
  // 초기화(빈 조건) = 전체
  assert.equal(sales.filter((s) => matchExtraFilter(s, EMPTY_EXTRA_FILTER)).length, 12);
  assert.equal(JSON.stringify(ss.month().rows), before, "장표 원본 모델명 그대로");
  assert.ok(sales.some((s) => s.model === "a17"), "화면 데이터에도 원본 표기 유지");
});

test("10) 충청/스팟 있음 = O열 0원 초과만 (빈칸·'-'·0·음수 제외), 정책 확보금액과 따로·합산 안 함", async () => {
  const { ss, sales: s0 } = await sample();
  const sh = ss.month();
  const row = (n: string) => s0.find((s) => s.customer === n)!.row;
  sh.getRange(row(B.name), COL.O).setValue("-");
  sh.getRange(row(C.name), COL.O).setValue(0);
  sh.getRange(row(D.name), COL.O).setValue(-10000);
  sh.getRange(row(E.name), COL.O).setValue("20,000");
  const sales = await list();
  assert.deepEqual(names(sales, { kind: "spot" }), [A.name, E.name].sort(), "80,000·20,000 만");
  assert.deepEqual(sales.map((s) => [s.customer, spotAmount(s)]).sort(), [
    [A.name, 80000], [B.name, 0], [C.name, 0], [D.name, -10000], [E.name, 20000],
  ].sort());
  const a = by(sales, A.name);
  assert.equal(policySecured(a).total, 370000, "O열은 정책 확보금액에 안 들어감");
  const sumSecured = sales.reduce((t, s) => t + policySecured(s).total, 0);
  const sumSpot = sales.reduce((t, s) => t + spotAmount(s), 0);
  assert.equal(sumSecured, calculateBudget(sales).benefitSecured, "확보금액 합계 = 예산관리 확보금액 (변화 없음)");
  assert.equal(sumSpot, 90000);
  // 다른 필터와 함께: 윤기석 + 충청 있음 + 확보 10만 이상 → A
  assert.deepEqual(sales.filter((s) => s.staff === "윤기석" && matchExtraFilter(s, f({ kind: "spot", min: 100000 }))).map((s) => s.customer), [A.name]);
});

test("11) 부가(AI열) 필L / 필S / X 구분과 필터 (다른 필터와 AND)", async () => {
  const { ss, sales: s0 } = await sample();
  const sh = ss.month();
  const AI = 35;
  const row = (n: string) => s0.find((s) => s.customer === n)!.row;
  sh.getRange(row(A.name), AI).setValue("필L");
  sh.getRange(row(B.name), AI).setValue(" 필s ");
  sh.getRange(row(C.name), AI).setValue("");
  sh.getRange(row(D.name), AI).setValue("-");
  sh.getRange(row(E.name), AI).setValue("필S");
  const before = JSON.stringify(ss.month().rows);
  const sales = await list();
  assert.deepEqual(sales.map((s) => [s.customer, addonKind(s)]).sort(), [
    [A.name, "필L"], [B.name, "필S"], [C.name, "X"], [D.name, "X"], [E.name, "필S"],
  ].sort());
  assert.deepEqual(addonOptions(sales).map((o) => `${o.label}:${o.count}`), ["필L:1", "필S:2", "X:2"]);
  assert.deepEqual(names(sales, { addon: "필S" }), [B.name, E.name].sort());
  assert.deepEqual(names(sales, { addon: "X" }), [C.name, D.name].sort());
  assert.deepEqual(names(sales, { addon: "필S", model: modelKey("A17") }), [B.name], "모델명과 함께");
  assert.deepEqual(sales.filter((s) => s.staff === "이병훈" && matchExtraFilter(s, f({ addon: "필S" }))).map((s) => s.customer), [E.name], "직원과 함께");
  assert.equal(JSON.stringify(ss.month().rows), before, "조회만 — 장표 그대로");
});
