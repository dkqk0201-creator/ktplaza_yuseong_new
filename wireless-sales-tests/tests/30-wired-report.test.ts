/*
 * 유선관리 1차 — 카톡 유선 판매보고 분석·예산·개통 상태·실적 계산 (저장 없음, 가짜 고객만).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { STAFF_NAMES } from "../harness/staff.ts";
import { WIRED_REPORT_TEMPLATE, editedWiredReport, assignPlans, parseNameAmount, parseWiredAmount, parseWiredDate, parseWiredItems, parseWiredProducts, parseWiredReports, splitPlans } from "@/lib/wired/report";
import { inScope, isOverdue, openState, saleBudget, sumBudget, wiredStats, dongpanGroup, dongpanTotals, applyFilter, monthRange, findLikelyDuplicate } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";

const TODAY = "2026-11-29";
const S = STAFF_NAMES[0];

function report(o: Record<string, string> = {}) {
  const v = {
    판매구분: "순신규",
    고객명: "가짜유선고객",
    접속번호: "0420001234",
    판매자: S,
    상품명: "인터넷+TV",
    접수일: "11.20",
    개통일: "11.25",
    요금제: "인터넷: 기가 500M / TV: 베이직",
    고객혜택: "100,000원",
    고객혜택번호: "0012-AB",
    "확보금액(KOS제외)": "30만",
    "그외(스팟제외)": "유선 특별정책 / 100,000원",
    "충청정책(스팟)": "충청3 / 5만",
    동판: "신동",
    점장관리: "기존 인터넷 해지 위약금 확인 필요. 설치 후 고객 연락 요청.",
    ...o,
  };
  return ["[KT플라자 유성점 유선 판매보고]", "", ...Object.entries(v).map(([k, x]) => `${k}: ${x}`)].join("\n");
}

test("1) 1차 양식(+판매구분) → 항목별 값 (접속번호 앞자리 0·고객혜택번호 그대로, 금액·정책명·충청번호 분리)", () => {
  const [r] = parseWiredReports(report(), TODAY, STAFF_NAMES);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.fields, {
    saleType: "순신규",
    customer: "가짜유선고객",
    line: "0420001234",
    seller: S,
    products: ["인터넷", "TV"],
    plans: ["기가 500M", "베이직"],
    receivedAt: "2026-11-20",
    scheduledAt: "2026-11-25",
    plan: "인터넷: 기가 500M / TV: 베이직",
    benefit: 100000,
    benefitNo: "0012-AB",
    kos: 300000,
    otherName: "유선 특별정책",
    other: 100000,
    spotNo: "충청3",
    spot: 50000,
    dongpan: "신동",
    memo: "기존 인터넷 해지 위약금 확인 필요. 설치 후 고객 연락 요청.",
  });
  assert.ok(WIRED_REPORT_TEMPLATE.includes("확보금액(KOS제외):") && WIRED_REPORT_TEMPLATE.includes("점장관리:"));
  assert.ok(r.warnings.some((w) => w.includes("이전 양식의 충청정책")), "1차 양식 충청 줄은 읽되 안내");
});

test("2) 점장관리 여러 줄 원문 보존, 여러 보고 한 번에, 고객혜택번호 vs 고객혜택 구분", () => {
  const two = report({ 점장관리: "첫 줄\n  둘째 줄 (들여쓰기)\n\n셋째 줄" }) + "\n\n" + report({ 고객명: "두번째고객", 상품명: "GTT", 점장관리: "" });
  const rs = parseWiredReports(two, TODAY, STAFF_NAMES);
  assert.equal(rs.length, 2);
  assert.equal(rs[0].fields.memo, "첫 줄\n  둘째 줄 (들여쓰기)\n\n셋째 줄");
  assert.equal(rs[1].fields.customer, "두번째고객");
  assert.deepEqual(rs[1].fields.products, ["GTT"]);
  assert.equal(rs[1].fields.memo, "");
  assert.equal(rs[0].fields.benefitNo, "0012-AB");
  assert.equal(rs[0].fields.benefit, 100000);
  // 머리줄 없이 "고객명:" 이 다시 나와도 새 보고
  const noHeader = report().replace("[KT플라자 유성점 유선 판매보고]", "") + "\n" + report({ 고객명: "세번째" }).replace("[KT플라자 유성점 유선 판매보고]", "");
  assert.equal(parseWiredReports(noHeader, TODAY, STAFF_NAMES).length, 2);
});

test("3) 상품명: 복수 상품·추가TV 수량·띄어쓰기, 모르는 상품은 오류", () => {
  assert.deepEqual(parseWiredProducts("인터넷, TV").products, ["인터넷", "TV"]);
  assert.deepEqual(parseWiredProducts("TV+인터넷+GTT").products, ["TV", "인터넷", "GTT"], "적은 순서 그대로 (요금제 순서와 맞추려고)");
  assert.deepEqual(parseWiredItems("인터넷, 추가TV 2대").items, [{ product: "인터넷", qty: 1 }, { product: "추가TV", qty: 2 }]);
  assert.deepEqual(parseWiredProducts("인터넷 추가 TV 2대").products, ["인터넷", "추가TV", "추가TV"]);
  assert.deepEqual(parseWiredProducts("tv 추가티비x2").products, ["TV", "추가TV", "추가TV"]);
  assert.deepEqual(parseWiredProducts("인터넷 및 티비").products, ["인터넷", "TV"]);
  const bad = parseWiredReports(report({ 상품명: "인터넷, 와이파이" }), TODAY, STAFF_NAMES)[0];
  assert.ok(bad.errors.some((e) => e.includes("와이파이")));
});

test("4) 금액·날짜·정책 읽기 (못 읽으면 0이 아니라 오류)", () => {
  for (const [t, v] of [["100,000원", 100000], ["10만", 100000], ["10만원", 100000], ["1.5만", 15000], ["3만5천", 35000], ["5천원", 5000], ["0", 0], ["", 0], ["-", 0], ["없음", 0]] as const) {
    assert.equal(parseWiredAmount(t), v, t);
  }
  assert.equal(parseWiredAmount("십만원"), null);
  assert.equal(parseWiredAmount("10만?"), null);
  assert.deepEqual(parseNameAmount("유선 특별정책 / 100,000원"), { name: "유선 특별정책", amount: 100000 });
  assert.deepEqual(parseNameAmount("유선특별 10만"), { name: "유선특별", amount: 100000 });
  assert.deepEqual(parseNameAmount("없음"), { name: "", amount: 0 });
  assert.equal(parseNameAmount("정책 / 많이").amount, null);
  assert.equal(parseWiredDate("11.29", TODAY), "2026-11-29");
  assert.equal(parseWiredDate("11/30(일)", TODAY), "2026-11-30");
  assert.equal(parseWiredDate("12월 3일", TODAY), "2026-12-03");
  assert.equal(parseWiredDate("1.5", TODAY), "2027-01-05", "연말에 1월 = 다음 해");
  assert.equal(parseWiredDate("2026-02-30", TODAY), "", "없는 날짜");
  assert.equal(parseWiredDate("내일", TODAY), "");
  const r = parseWiredReports(report({ 고객혜택: "많이", 접수일: "어제" }), TODAY, STAFF_NAMES)[0];
  assert.ok(r.errors.some((e) => e.includes("고객혜택")));
  assert.ok(r.errors.some((e) => e.includes("접수일")));
});

test("5) 필수값 누락·판매자 미등록·개통일이 접수일보다 앞섬 → 등록 불가, 그외 정책명 없음 → 경고만", () => {
  const miss = parseWiredReports(report({ 접속번호: "", 개통일: "" }), TODAY, STAFF_NAMES)[0];
  assert.ok(miss.errors.some((e) => e.startsWith("접속번호")));
  assert.ok(miss.errors.some((e) => e.startsWith("개통일")));
  const who = parseWiredReports(report({ 판매자: "없는직원" }), TODAY, STAFF_NAMES)[0];
  assert.equal(who.sellerUnknown, true);
  assert.ok(who.errors.some((e) => e.includes("직원 목록")));
  const nim = parseWiredReports(report({ 판매자: `${S}님` }), TODAY, STAFF_NAMES)[0];
  assert.equal(nim.fields.seller, S);
  assert.deepEqual(nim.errors, []);
  const back = parseWiredReports(report({ 접수일: "11.25", 개통일: "11.20" }), TODAY, STAFF_NAMES)[0];
  assert.ok(back.errors.some((e) => e.includes("앞섭니다")));
  const noName = parseWiredReports(report({ "그외(스팟제외)": "5만" }), TODAY, STAFF_NAMES)[0];
  assert.deepEqual(noName.errors, [], "정책명이 없다는 이유로 막지 않음");
  assert.equal(noName.otherNameMissing, true);
  assert.ok(noName.warnings.some((w) => w.includes("정책명 확인 필요")));
  assert.equal(noName.fields.other, 50000);
  const dong = parseWiredReports(report({ 동판: "중동" }), TODAY, STAFF_NAMES)[0];
  assert.equal(dong.fields.dongpan, "중동", "동판 원문 그대로");
  assert.ok(dong.warnings.some((w) => w.includes("기타")));
});

test("6) 요금제: 상품별로 나눠 보기", () => {
  assert.deepEqual(splitPlans("인터넷: 기가 500M / TV: 베이직", ["인터넷", "TV"]), [{ product: "인터넷", plan: "기가 500M" }, { product: "TV", plan: "베이직" }]);
  assert.deepEqual(splitPlans("기가 슬림", ["인터넷"]), [{ product: "인터넷", plan: "기가 슬림" }]);
  assert.deepEqual(splitPlans("", ["인터넷"]), []);
});

/* ── 계산 ── */
let n = 0;
function sale(o: Partial<WiredSale> = {}): WiredSale {
  n++;
  return {
    id: `w-00000000-0000-0000-0000-${String(n).padStart(12, "0")}`, createdAt: "2026-11-01 10:00:00", customer: `고객${n}`, line: `04200000${n}`, seller: S,
    products: ["인터넷"], receivedAt: "2026-11-10", scheduledAt: "2026-11-20", plan: "", benefit: 0, benefitNo: "", kos: 0, otherName: "", other: 0, spotNo: "", spot: 0,
    dongpan: "", memo: "", opened: false, openedAt: "", openedBy: "", memoStatus: "미확인", memoUpdatedAt: "", updatedAt: "", version: 1,
    saleType: "", lines: [], spotEntries: [], ...o,
  };
}

test("7) 예산: 확보 3가지 +, 고객혜택 −, 번호·동판은 계산 제외, 판매 1건당 한 번 (인터넷+TV 도 1번)", () => {
  const a = sale({ products: ["인터넷", "TV"], kos: 300000, other: 100000, otherName: "특별", spot: 50000, benefit: 120000, benefitNo: "999999", dongpan: "신동" });
  assert.deepEqual(saleBudget(a), { count: 1, kos: 300000, other: 100000, spot: 50000, secured: 450000, benefit: 120000, remaining: 330000 });
  const b = sale({ kos: 100000, benefit: 200000, opened: true });
  const t = sumBudget([a, b]);
  assert.deepEqual([t.count, t.secured, t.benefit, t.remaining], [2, 550000, 320000, 230000]);
  // 예정 / 확정 분리 (겹치지 않음, 합 = 전체)
  const planned = sumBudget([a, b].filter((s) => inScope(s, "planned")));
  const confirmed = sumBudget([a, b].filter((s) => inScope(s, "confirmed")));
  assert.deepEqual([planned.remaining, confirmed.remaining], [330000, -100000]);
  assert.equal(planned.remaining + confirmed.remaining, t.remaining);
  assert.equal(planned.count + confirmed.count, t.count);
});

test("8) 개통 상태: 예정 / 확인 필요(오늘·지남) / 완료, 날짜가 지나도 자동 완료 아님", () => {
  assert.equal(openState(sale({ scheduledAt: "2026-11-30" }), TODAY), "scheduled");
  assert.equal(openState(sale({ scheduledAt: TODAY }), TODAY), "check");
  const late = sale({ scheduledAt: "2026-11-20" });
  assert.equal(openState(late, TODAY), "check");
  assert.equal(isOverdue(late, TODAY), true);
  assert.equal(isOverdue(sale({ scheduledAt: TODAY }), TODAY), false, "오늘은 확인 필요지만 '지남' 강조는 아님");
  assert.equal(openState(sale({ scheduledAt: "2026-11-20", opened: true }), TODAY), "done");
});

test("9) 실적: 접수는 고객 단위 1번, 상품별은 각각, 개통 완료 따로, 판매자·동판별", () => {
  const S2 = STAFF_NAMES[1];
  const list = [
    sale({ products: ["인터넷", "TV"], dongpan: "신동", opened: true }),
    sale({ products: ["인터넷", "TV", "추가TV", "추가TV"], dongpan: "순동" }),
    sale({ products: ["GTT"], seller: S2, dongpan: "약동", opened: true }),
    sale({ products: ["인터넷"], seller: S2, dongpan: "" }),
    sale({ products: ["TV"], seller: S2, dongpan: "기타값" }),
  ];
  const st = wiredStats(list);
  assert.equal(st.total.received, 5);
  assert.equal(st.total.opened, 2);
  assert.deepEqual(st.total.products, { 인터넷: 3, TV: 3, 추가TV: 2, GTT: 1 });
  assert.deepEqual(st.total.openedProducts, { 인터넷: 1, TV: 1, 추가TV: 0, GTT: 1 });
  const bySeller = Object.fromEntries(st.bySeller.map((x) => [x.seller, [x.row.received, x.row.opened]]));
  assert.deepEqual(bySeller, { [S]: [2, 1], [S2]: [3, 1] });
  const byDong = Object.fromEntries(st.byDongpan.map((x) => [x.group, x.row.received]));
  assert.deepEqual(byDong, { 순동: 1, 신동: 1, 약동: 1, 기타: 1, 미입력: 1 });
  assert.equal(dongpanGroup(" 순동 "), "순동");
});

test("10) 기간(접수일)·판매자 필터, 월 범위, 중복 의심 찾기", () => {
  const list = [sale({ receivedAt: "2026-10-31" }), sale({ receivedAt: "2026-11-01" }), sale({ receivedAt: "2026-11-30", seller: STAFF_NAMES[1] })];
  assert.deepEqual(monthRange("2026-11"), { from: "2026-11-01", to: "2026-11-30" });
  assert.equal(applyFilter(list, { ...monthRange("2026-11"), seller: "" }).length, 2);
  assert.equal(applyFilter(list, { from: "", to: "", seller: STAFF_NAMES[1] }).length, 1);
  const d = sale({ line: "042-000-1234", receivedAt: "2026-11-05", products: ["TV", "인터넷"] });
  assert.equal(findLikelyDuplicate([d], "0420001234", "2026-11-05", ["인터넷", "TV"])?.id, d.id);
  assert.equal(findLikelyDuplicate([d], "0420001234", "2026-11-06", ["인터넷", "TV"]), undefined);
});

test("11) 요금제는 상품명 순서대로 짝지음 — 개수가 다르면 다른 상품 요금제를 쓰지 않고 오류", () => {
  const items = parseWiredItems("인터넷, TV, GTT").items;
  assert.deepEqual(assignPlans("기가 500M, 베이직, GTT 기본", items), { plans: ["기가 500M", "베이직", "GTT 기본"], error: null });
  assert.deepEqual(assignPlans("TV: 베이직, 인터넷: 기가, GTT: 기본", items).plans, ["기가", "베이직", "기본"], "상품 이름을 붙이면 이름대로");
  const two = assignPlans("기가 500M, 베이직", items);
  assert.ok(two.error && two.error.includes("상품 3개") && two.error.includes("요금제가 2개"));
  assert.deepEqual(two.plans, ["", "", ""], "임의로 채우지 않음");
  assert.deepEqual(assignPlans("", items).plans, ["", "", ""], "요금제 비어 있으면 빈 칸 (경고만)");
  assert.deepEqual(assignPlans("기가 슬림 / 결합", parseWiredItems("인터넷").items).plans, ["기가 슬림 / 결합"], "상품 1개면 원문 전체");
  // 추가TV 2대 = 요금제 1개를 두 대에
  const r = parseWiredReports(report({ 상품명: "TV, 추가TV 2대", 요금제: "베이직, 추가TV 요금" }), TODAY, STAFF_NAMES)[0];
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.fields.products, ["TV", "추가TV", "추가TV"]);
  assert.deepEqual(r.fields.plans, ["베이직", "추가TV 요금", "추가TV 요금"]);
  const bad = parseWiredReports(report({ 상품명: "인터넷+TV", 요금제: "기가 결합" }), TODAY, STAFF_NAMES)[0];
  assert.ok(bad.errors.some((e) => e.startsWith("요금제 확인 필요")), "인터넷+TV 에 요금제 1개 → 등록 전 확인");
  assert.ok(!bad.errors.some((e) => e.startsWith("상품명")), "상품이 여러 개인 것 자체는 오류 아님");
});

test("고객혜택 KOS제외 별칭 및 카드 수정은 보고 1건의 원래 상품·금액을 보존하고 다시 검증한다", () => {
  const original = report({ 고객혜택: "14만원", "확보금액(KOS제외)": "15만원", "그외(스팟제외)": "", "충청정책(스팟)": "" }).replace("고객혜택:", "고객혜택(KOS제외):");
  const r = parseWiredReports(original, TODAY, STAFF_NAMES)[0];
  assert.equal(r.fields.benefit, 140000);
  assert.equal(r.fields.kos, 150000);
  assert.equal(r.fields.kos + r.fields.other + r.fields.spot - r.fields.benefit, 10000);
  const edited = editedWiredReport({ ...r.editValues, benefit: "13만원", memo: "첫 줄\n고객명: 메모 안의 문구" }, r.index, TODAY, STAFF_NAMES);
  assert.deepEqual(edited.errors, []);
  assert.equal(edited.fields.benefit, 130000);
  assert.equal(edited.fields.kos + edited.fields.other + edited.fields.spot - edited.fields.benefit, 20000);
  assert.deepEqual(edited.fields.products, r.fields.products);
  assert.deepEqual(edited.fields.plans, r.fields.plans);
  assert.equal(edited.fields.memo, "첫 줄\n고객명: 메모 안의 문구");
  assert.equal(r.fields.benefit, 140000);
  assert.ok(editedWiredReport({ ...r.editValues, benefit: "잘못된 금액" }, 1, TODAY, STAFF_NAMES).errors.length);
});

test("동판 건수: 별도 칸·붙여 쓴 값·편집·기존 수량 미입력·오류", () => {
  for (const o of [{ 동판: "신동", 동판건수: "2" }, { 동판: "신동2건" }, { 동판: "신동", "동판 갯수": "2회선" }]) {
    const [r] = parseWiredReports(report(o as Record<string, string>), TODAY, STAFF_NAMES);
    assert.deepEqual(r.errors, []);
    assert.equal(r.fields.dongpan, "신동 2건");
    assert.equal(r.editValues.dongpan, "신동");
    assert.equal(r.editValues.dongpanCount, "2");
    const edited = editedWiredReport({ ...r.editValues, dongpan: "약동", dongpanCount: "3" }, 1, TODAY, STAFF_NAMES);
    assert.deepEqual(edited.errors, []);
    assert.equal(edited.fields.dongpan, "약동 3건");
  }
  const [legacy] = parseWiredReports(report(), TODAY, STAFF_NAMES);
  assert.equal(legacy.fields.dongpan, "신동");
  assert.ok(legacy.warnings.some(w => w.includes("건수 미입력")));
  for (const o of [{ 동판건수: "0" }, { 동판건수: "-2" }, { 동판건수: "1.5" }, { 동판: "", 동판건수: "2" }, { 동판: "신동 2건", 동판건수: "3" }]) {
    assert.ok(parseWiredReports(report(o as Record<string, string>), TODAY, STAFF_NAMES)[0].errors.length, JSON.stringify(o));
  }
});
test("동판 합계: 상품 수와 무관하게 접수별 한 번·과거 수량 미입력 별도", () => {
  const rows = [
    sale({ dongpan: "순동 2건", products: ["인터넷", "TV", "GTT"] }),
    sale({ dongpan: "순동 3건" }), sale({ dongpan: "순동" }),
    sale({ dongpan: "약동 4건" }), sale({ dongpan: "신동 1건" }),
    sale({ dongpan: "" }), sale({ dongpan: "기타" })
  ];
  assert.deepEqual(dongpanTotals(rows), { 순동: { count: 5, missing: 1 }, 약동: { count: 4, missing: 0 }, 신동: { count: 1, missing: 0 } });
  assert.equal(dongpanGroup("순동 2건"), "순동");
  assert.equal(wiredStats(rows).byDongpan.find(x => x.group === "순동")?.row.received, 3);
});
