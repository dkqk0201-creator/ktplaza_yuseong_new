/*
 * 유선관리 2차 — 판매구분(순신규/약정갱신)·상품별 판매번호·복수상품 실적·요금제 순서·그외 정책명 여러 개·충청정책 점장 등록,
 * 1차 장표(27칸) 호환. 가짜 "유선 전용" 스프레드시트 + 가짜 고객만 (무선 가짜 장표는 그대로인지 함께 확인).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list, authed } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import { STAFF_NAMES } from "../harness/staff.ts";
import { FakeWiredSpreadsheet, connectWired, makeWiredGas } from "../harness/wired.ts";
import { GET as salesGET, POST as salesPOST } from "@/app/api/wired/sales/route";
import { POST as changePOST } from "@/app/api/wired/change/route";
import { POST as spotPOST } from "@/app/api/wired/spot/route";
import { GET as historyGET } from "@/app/api/wired/history/route";
import { calculateBudget } from "@/lib/budget";
import { WIRED_REPORT_TEMPLATE, parseWiredReports } from "@/lib/wired/report";
import { applyFilter, saleBudget, spotGroups, sumBudget, unitsOf, wiredStats } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";

const S = STAFF_NAMES[0];
const json = async (r: Response) => ({ status: r.status, ...((await r.json()) as Record<string, unknown>) });
const getSales = async () => ((await json(await salesGET(authed("/api/wired/sales")))).sales ?? []) as WiredSale[];
const postSales = async (body: unknown) => json(await salesPOST(authed("/api/wired/sales", { method: "POST", body: JSON.stringify(body) })));
const change = async (body: unknown) => json(await changePOST(authed("/api/wired/change", { method: "POST", body: JSON.stringify(body) })));
const spot = async (body: unknown) => json(await spotPOST(authed("/api/wired/spot", { method: "POST", body: JSON.stringify(body) })));
let rq = 0;
const rid = () => `req-v2-${String(++rq).padStart(6, "0")}`;
let bq = 0;
const bid = () => `wb-v2-${String(++bq).padStart(6, "0")}`;

/** 2차 직원 양식 (시험 시계 2026-10-13) — 충청정책 줄 없음 */
function v2Report(o: Record<string, string> = {}) {
  const v = {
    판매구분: "순신규",
    고객명: "유선가짜2차",
    접속번호: "0420005555",
    판매자: S,
    상품명: "인터넷, TV, GTT",
    접수일: "10.10",
    개통일: "10.15",
    요금제: "기가 500M, 베이직, GTT 기본",
    고객혜택: "200,000원",
    고객혜택번호: "00123",
    "확보금액(KOS제외)": "300,000",
    "그외(스팟제외)": "100,000원",
    "그외 정책명": "정책A, 정책B, 정책C",
    동판: "신동",
    점장관리: "",
    ...o,
  };
  return ["[KT플라자 유성점 유선 판매보고]", ...Object.entries(v).map(([k, x]) => `${k}: ${x}`)].join("\n");
}
const fieldsOf = (o: Record<string, string> = {}) => {
  const [r] = parseWiredReports(v2Report(o), "2026-10-13", STAFF_NAMES);
  assert.deepEqual(r.errors, [], JSON.stringify(r.errors));
  return r.fields;
};

async function env(wiredSS = new FakeWiredSpreadsheet()) {
  const { ss, gas } = setup();
  await register(report(PEOPLE[0].name, PEOPLE[0].ctn));
  const wired = makeWiredGas(wiredSS);
  const link = connectWired(wired, gas);
  const wirelessBefore = JSON.stringify(ss.month().rows);
  const wirelessBudget = JSON.stringify(calculateBudget(await list()));
  return { ss, gas, wiredSS, wired, link, wirelessBefore, wirelessBudget };
}

async function add(o: Record<string, string> = {}) {
  const r = await postSales({ items: [{ requestId: rid(), sale: fieldsOf(o) }] });
  assert.equal(r.status, 200, JSON.stringify(r));
  return (r.results as { sale: WiredSale }[])[0].sale;
}

test("1·2·3·5) 인터넷·TV·GTT 1건 보고 → 접수 1행 + 상품 3행, 상품마다 번호·요금제(순서대로), 접수와 연결", async () => {
  const e = await env();
  const s = await add();
  assert.equal(s.saleType, "순신규");
  assert.deepEqual(s.lines.map((l) => [l.saleType, l.month, l.no, l.product, l.plan]), [
    ["순신규", "2026-10", 1, "인터넷", "기가 500M"],
    ["순신규", "2026-10", 2, "TV", "베이직"],
    ["순신규", "2026-10", 3, "GTT", "GTT 기본"],
  ]);
  assert.equal(e.wiredSS.ledger().length, 1, "고객 접수는 1행");
  const lines = e.wiredSS.ledger("유선상품판매");
  assert.equal(lines.length, 3, "상품별 판매 3행");
  const c = (h: string) => e.wiredSS.col("유선상품판매", h);
  assert.ok(lines.every((r) => r[c("판매ID")] === s.id), "모두 같은 접수(판매ID)에 연결");
  assert.ok(lines.every((r) => r[c("번호")] === String(r[c("번호")])), "번호는 글자 서식");
  assert.equal(e.wiredSS.ledger()[0][e.wiredSS.col("유선판매원장", "판매구분")], "순신규");
});

test("1) 순신규·약정갱신 번호는 따로, 같은 달 안에서 이어지고 다음 달은 1부터, 같은 요청 재전송·실패는 번호를 쓰지 않음", async () => {
  const e = await env();
  const a = await add();
  const b = await add({ 판매구분: "약정갱신", 고객명: "갱신고객", 접속번호: "0420006666", 상품명: "인터넷, TV", 요금제: "기가, 베이직" });
  const c = await add({ 고객명: "셋째", 접속번호: "0420007777", 상품명: "GTT", 요금제: "기본" });
  const d = await add({ 고객명: "다음달", 접속번호: "0420008888", 상품명: "인터넷", 요금제: "기가", 접수일: "11.02", 개통일: "11.05" });
  assert.deepEqual(a.lines.map((l) => l.no), [1, 2, 3]);
  assert.deepEqual(b.lines.map((l) => `${l.saleType}${l.no}`), ["약정갱신1", "약정갱신2"], "약정갱신은 1부터 따로");
  assert.deepEqual(c.lines.map((l) => `${l.saleType}${l.no}`), ["순신규4"]);
  assert.deepEqual(d.lines.map((l) => `${l.month}/${l.no}`), ["2026-11/1"], "다음 달은 1부터 (월·판매구분별)");
  // 같은 요청 ID 재전송 → 새 상품 행·번호 없음
  const id = rid();
  const first = await postSales({ items: [{ requestId: id, sale: fieldsOf({ 고객명: "재전송", 접속번호: "0420009999", 상품명: "TV", 요금제: "베이직" }) }] });
  const again = await postSales({ items: [{ requestId: id, sale: fieldsOf({ 고객명: "재전송", 접속번호: "0420009999", 상품명: "TV", 요금제: "베이직" }) }] });
  assert.equal((again.results as { duplicate: boolean }[])[0].duplicate, true);
  assert.deepEqual((first.results as { sale: WiredSale }[])[0].sale.lines.map((l) => l.no), [5]);
  assert.equal(e.wiredSS.ledger("유선상품판매").length, 3 + 2 + 1 + 1 + 1);
  // 모든 (월·판매구분·번호) 가 하나뿐
  const all = (await getSales()).flatMap((s) => s.lines.map((l) => `${l.month}|${l.saleType}|${l.no}`));
  assert.equal(new Set(all).size, all.length, "번호 중복 없음");
  // 잘못된 입력은 아무것도 쓰지 않음 (번호도 쓰지 않음)
  const before = e.wiredSS.ledger("유선상품판매").length;
  const bad = await postSales({ items: [{ requestId: rid(), sale: { ...fieldsOf(), plans: ["하나만"] } }] });
  assert.equal(bad.status, 400);
  assert.equal(e.wiredSS.ledger("유선상품판매").length, before);
  const next = await add({ 고객명: "다음", 접속번호: "0420001111", 상품명: "TV", 요금제: "베이직" });
  assert.deepEqual(next.lines.map((l) => l.no), [6], "실패한 요청이 번호를 쓰지 않음");
});

test("4·6) 상품별 실적 3건·고객 접수 1건, 확보 300,000·고객혜택 200,000 은 한 번만 (900,000·600,000 아님), 추가TV 2대 = 2건", async () => {
  const e = await env();
  const s = await add();
  const b = saleBudget(s);
  assert.deepEqual([b.kos, b.other, b.benefit, b.remaining], [300000, 100000, 200000, 200000]);
  const two = await add({ 고객명: "추가티비", 접속번호: "0420002222", 상품명: "TV, 추가TV 2대", 요금제: "베이직, 추가요금", "확보금액(KOS제외)": "10만", "그외(스팟제외)": "", "그외 정책명": "", 고객혜택: "0" });
  assert.deepEqual(two.lines.map((l) => [l.product, l.plan]), [["TV", "베이직"], ["추가TV", "추가요금"], ["추가TV", "추가요금"]]);
  const sales = await getSales();
  const st = wiredStats(sales);
  assert.equal(st.total.received, 2, "고객 접수 2건");
  assert.equal(st.total.units, 6, "상품별 실적 3 + 3");
  assert.deepEqual(st.total.products, { 인터넷: 1, TV: 2, 추가TV: 2, GTT: 1 });
  const t = sumBudget(sales);
  assert.deepEqual([t.count, t.kos, t.benefit, t.remaining], [2, 400000, 200000, 300000], "예산은 고객 접수 단위로 한 번씩");
  assert.equal(unitsOf(s).length, 3);
});

test("7·8) 직원 양식에 충청정책 없음, 충청 없이 정상 등록 (오류·경고 없음)", async () => {
  await env();
  assert.ok(!WIRED_REPORT_TEMPLATE.includes("충청"), "양식에 충청 줄 없음");
  assert.ok(WIRED_REPORT_TEMPLATE.startsWith("[KT플라자 유성점 유선 판매보고]\n\n판매구분: 순신규 / 약정갱신\n고객명:"), "판매구분이 맨 위");
  assert.ok(WIRED_REPORT_TEMPLATE.includes("그외 정책명:") && WIRED_REPORT_TEMPLATE.includes("요금제도 상품명과 같은 순서로"));
  const [r] = parseWiredReports(v2Report(), "2026-10-13", STAFF_NAMES);
  assert.deepEqual(r.errors, []);
  assert.ok(!r.warnings.some((w) => w.includes("충청")), JSON.stringify(r.warnings));
  const s = await add();
  assert.deepEqual([s.spot, s.spotNo, s.spotEntries.length], [0, "", 0]);
});

test("판매구분 누락·못 읽음 → 순신규로 정하지 않고 오류 (화면에서 선택), 양식 그대로 두면 못 읽음", () => {
  for (const v of ["", "순신규 / 약정갱신", "몰라"]) {
    const [r] = parseWiredReports(v2Report({ 판매구분: v }), "2026-10-13", STAFF_NAMES);
    assert.equal(r.saleTypeUnknown, true, v);
    assert.ok(r.errors.some((e) => e.startsWith("판매구분")), v);
  }
  assert.equal(parseWiredReports(v2Report({ 판매구분: "약정 갱신" }), "2026-10-13", STAFF_NAMES)[0].fields.saleType, "약정갱신");
  // 판매구분이 맨 위인 보고 여러 개를 머리줄 없이 붙여도 나눔
  const two = [v2Report(), v2Report({ 판매구분: "약정갱신", 고객명: "둘째" })].map((t) => t.replace("[KT플라자 유성점 유선 판매보고]\n", "")).join("\n");
  const rs = parseWiredReports(two, "2026-10-13", STAFF_NAMES);
  assert.deepEqual(rs.map((r) => [r.fields.saleType, r.fields.customer]), [["순신규", "유선가짜2차"], ["약정갱신", "둘째"]]);
});

test("9·10·11) 그외: 총금액 1번 + 정책명 3개 저장, 정책명 없으면 '확인 필요'로 등록, 수정·조회·이력·되돌리기", async () => {
  await env();
  const s = await add();
  assert.equal(s.other, 100000);
  assert.equal(s.otherName, "정책A, 정책B, 정책C");
  assert.equal(saleBudget(s).other, 100000, "정책이 3개여도 100,000 한 번");
  const noName = await add({ 고객명: "정책명없음", 접속번호: "0420003333", 상품명: "TV", 요금제: "베이직", "그외 정책명": "" });
  assert.deepEqual([noName.other, noName.otherName], [100000, ""], "금액은 등록, 정책명은 나중에");
  // 점장이 정책명 추가 + 금액 수정 (그외 정책 관리)
  const r = await change({ op: "budget", id: noName.id, version: 1, kos: noName.kos, otherName: "정책D, 정책E", other: 120000, benefit: noName.benefit, reason: "other" });
  assert.equal(r.status, 200, JSON.stringify(r));
  const after = r.sale as WiredSale;
  assert.deepEqual([after.otherName, after.other], ["정책D, 정책E", 120000]);
  const h = await json(await historyGET(authed(`/api/wired/history?id=${noName.id}`)));
  const e1 = (h.history as { action: string; before: string; after: string }[])[0];
  assert.equal(e1.action, "그외 정책 수정");
  assert.deepEqual([JSON.parse(e1.before).other, JSON.parse(e1.after).other], [100000, 120000], "변경 전후 금액");
  const back = await change({ op: "budget", id: noName.id, version: 2, kos: noName.kos, otherName: "", other: 100000, benefit: noName.benefit, reason: "revert" });
  assert.deepEqual([(back.sale as WiredSale).otherName, (back.sale as WiredSale).other], ["", 100000]);
  // 기간·판매구분·상품·판매자 조회
  const all = await getSales();
  assert.equal(applyFilter(all, { from: "2026-10-01", to: "2026-10-31", seller: S, saleType: "순신규", product: "GTT" }).length, 1);
  assert.equal(applyFilter(all, { from: "", to: "", seller: "", saleType: "약정갱신" }).length, 0);
});

test("12·13) 충청정책: 점장 일괄등록·미리보기 대상만, 같은 번호 중복 제외, 같은 일괄 재전송 무시, 번호별 집계, 건별·일괄 취소", async () => {
  const e = await env();
  const a = await add();
  const b = await add({ 고객명: "둘째", 접속번호: "0420004444", 상품명: "인터넷", 요금제: "기가" });
  const c = await add({ 판매구분: "약정갱신", 고객명: "셋째", 접속번호: "0420007777", 상품명: "TV", 요금제: "베이직" });
  const batch = bid();
  const r = await spot({ op: "spotAdd", batchId: batch, spotNo: "충청3", amount: 50000, targets: [a.id, b.id] });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(r.added, 2);
  const again = await spot({ op: "spotAdd", batchId: batch, spotNo: "충청3", amount: 50000, targets: [a.id, b.id] });
  assert.deepEqual([again.duplicate, again.added], [true, 0], "같은 일괄 재전송 = 다시 쓰지 않음");
  const dupNo = await spot({ op: "spotAdd", batchId: bid(), spotNo: "충청3", amount: 50000, targets: [a.id, c.id] });
  assert.equal(dupNo.added, 1, "a 는 이미 충청3 → 제외, c 만");
  assert.match(String((dupNo.skipped as { reason: string }[])[0].reason), /이미 등록/);
  await spot({ op: "spotAdd", batchId: bid(), spotNo: "충청5", amount: 30000, targets: [a.id] });
  let sales = await getSales();
  const sa = sales.find((s) => s.id === a.id)!;
  assert.equal(saleBudget(sa).spot, 80000, "충청3 50,000 + 충청5 30,000");
  assert.equal(saleBudget(sa).remaining, 300000 + 100000 + 80000 - 200000);
  const groups = Object.fromEntries(spotGroups(sales).map((g) => [g.spotNo, [g.amount, g.sales.length]]));
  assert.deepEqual(groups, { 충청3: [150000, 3], 충청5: [30000, 1] });
  assert.equal(e.wiredSS.ledger("유선충청내역").length, 4);
  // 건별 취소 → 예산에서 빠짐, 행은 '취소'로 남음
  const one = sa.spotEntries.find((x) => x.spotNo === "충청5")!;
  const cancel = await spot({ op: "spotCancel", entryIds: [one.id] });
  assert.equal(cancel.cancelled, 1);
  // 일괄 되돌리기
  const undo = await spot({ op: "spotCancel", batchId: batch });
  assert.equal(undo.cancelled, 2);
  sales = await getSales();
  assert.equal(saleBudget(sales.find((s) => s.id === a.id)!).spot, 0);
  assert.equal(saleBudget(sales.find((s) => s.id === c.id)!).spot, 50000, "다른 일괄은 그대로");
  assert.equal(e.wiredSS.ledger("유선충청내역").length, 4, "지우지 않음");
  const st = e.wiredSS.col("유선충청내역", "상태");
  assert.deepEqual(e.wiredSS.ledger("유선충청내역").map((x) => x[st]), ["취소", "취소", "사용", "취소"]);
  // 취소한 뒤 같은 번호 다시 등록 가능, 이력
  assert.equal((await spot({ op: "spotAdd", batchId: bid(), spotNo: "충청3", amount: 40000, targets: [a.id] })).added, 1);
  const h = await json(await historyGET(authed(`/api/wired/history?id=${a.id}`)));
  assert.deepEqual((h.history as { kind: string; action: string }[]).filter((x) => x.kind === "충청").map((x) => x.action), ["충청 등록", "충청 등록", "충청 취소", "충청 취소", "충청 등록"]);
  // 잘못된 요청
  assert.equal((await spot({ op: "spotAdd", batchId: bid(), spotNo: "", amount: 1, targets: [a.id] })).status, 400);
  assert.equal((await spot({ op: "spotAdd", batchId: bid(), spotNo: "충청1", amount: 0, targets: [a.id] })).status, 400);
  assert.equal((await spot({ op: "spotAdd", batchId: bid(), spotNo: "충청1", amount: 1, targets: [a.id, a.id] })).status, 400);
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore, "무선장표 그대로");
  assert.equal(JSON.stringify(calculateBudget(await list())), e.wirelessBudget, "무선 예산 그대로");
});

test("14·15) 순신규/약정갱신 실적 구분, 상품별 개통·점장관리 유지, 일부 개통은 예정예산", async () => {
  await env();
  const a = await add({ 점장관리: "설치 일정 확인" });
  const b = await add({ 판매구분: "약정갱신", 고객명: "갱신", 접속번호: "0420006666", 상품명: "인터넷, TV", 요금제: "기가, 베이직" });
  await change({ op: "lineOpen", id: a.id, lineId: a.lines[0].id, version: 1, done: true });
  for (const l of b.lines) await change({ op: "lineOpen", id: b.id, lineId: l.id, version: 1, done: true });
  const m = await change({ op: "memo", id: a.id, version: 1, status: "처리완료" });
  assert.equal(m.status, 200);
  const sales = await getSales();
  const st = wiredStats(sales);
  const t = Object.fromEntries(st.bySaleType.map((x) => [x.group, [x.row.received, x.row.units, x.row.openedUnits, x.row.opened]]));
  // 3차 규칙: 약정갱신 인터넷·TV 는 개통관리 대상이 아님 → 개통 완료 집계·확정 판단에서 빠짐 (실적 2건은 그대로)
  assert.deepEqual(t, { 순신규: [1, 3, 1, 0], 약정갱신: [1, 2, 0, 0] });
  const sa = sales.find((s) => s.id === a.id)!;
  assert.equal(sa.opened, false, "3개 중 1개만 개통 → 아직 예정");
  assert.equal(sa.memoStatus, "처리완료");
  const planned = sumBudget(sales.filter((s) => !s.opened));
  const confirmed = sumBudget(sales.filter((s) => s.opened));
  assert.equal(planned.count + confirmed.count, 2);
  assert.equal(planned.remaining + confirmed.remaining, sumBudget(sales).remaining, "겹치거나 빠지는 금액 없음");
});

test("16) 1차 장표(27칸·판매구분 없음) 호환: 기존 행 그대로 읽기·접수 단위 개통, 새 등록 때 제목만 덧붙이고 기존 행 불변", async () => {
  // 1차 운영 시트 그대로: 27칸 제목 + 1차 행 1개, 시트 칸 수 27
  const v1 = new FakeWiredSpreadsheet();
  const sheet = v1.insertSheet("유선판매원장");
  const H = ["판매ID", "요청ID", "등록일시", "고객명", "접속번호", "판매자", "상품", "접수일", "개통예정일", "요금제", "고객혜택", "고객혜택번호",
    "확보금액(KOS제외)", "그외정책명", "그외금액", "충청번호", "충청금액", "동판", "점장관리", "개통완료", "개통완료일시", "개통처리자",
    "점장관리상태", "점장관리변경일시", "수정일시", "버전", "상태"];
  sheet.getRange(1, 1, 1, 27).setValues([H]);
  sheet.getRange(2, 1, 1, 27).setNumberFormat("@");
  const legacy = ["w-11111111-2222-3333-4444-555555555555", "req-legacy-000001", "2026-10-01 10:00:00", "이전고객", "0420000001", S, "인터넷,TV", "2026-10-01", "2026-10-05", "인터넷: 기가 / TV: 베이직",
    "50000", "", "100000", "옛정책", "30000", "충청1", "20000", "순동", "", "N", "", "", "미확인", "", "2026-10-01 10:00:00", "1", "사용"];
  sheet.getRange(2, 1, 1, 27).setValues([legacy]);
  sheet.maxCols = 27;
  const e = await env(v1);
  let sales = await getSales();
  assert.equal(sales.length, 1);
  const old = sales[0];
  assert.deepEqual([old.saleType, old.lines.length, old.spot, old.spotNo], ["", 0, 20000, "충청1"], "1차 행: 구분 없음·상품 행 없음·보고 충청 유지");
  assert.equal(saleBudget(old).remaining, 100000 + 30000 + 20000 - 50000);
  assert.equal(wiredStats(sales).total.units, 2, "1차 행도 상품별 실적은 상품 목록대로");
  assert.equal(sheet.maxCols, 27, "조회만으로는 시트를 바꾸지 않음");
  // 1차 행 개통은 접수 단위
  const o = await change({ op: "open", id: old.id, version: 1, done: true });
  assert.equal(o.status, 200, JSON.stringify(o));
  // 새 등록 → 제목에 판매구분만 덧붙임, 1차 행 값은 그대로
  const before = JSON.stringify(sheet.rows[1].slice(0, 19).map((c) => c.v));
  await add();
  assert.equal(sheet.rows[0][27].v, "판매구분");
  assert.equal(JSON.stringify(sheet.rows[1].slice(0, 19).map((c) => c.v)), before, "1차 행 고객·금액 칸 불변");
  sales = await getSales();
  assert.deepEqual(sales.map((s) => [s.saleType, s.lines.length]), [["", 0], ["순신규", 3]]);
  assert.equal(sales[0].opened, true);
  // 1차 행에도 충청 점장 등록 가능, 같은 번호(보고분 충청1)는 중복으로 제외
  const sp = await spot({ op: "spotAdd", batchId: bid(), spotNo: "충청1", amount: 5000, targets: [old.id] });
  assert.equal(sp.added, 0);
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore, "무선장표 그대로");
});
