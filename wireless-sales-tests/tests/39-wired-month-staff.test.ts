/*
 * (2026-11-30) 유선 — 판매 삭제 간소화 · 월별 판매내역 · 유선 직원 실적관리.
 * 가짜 "유선 전용" 스프레드시트 + 가짜 고객만 (무선 가짜 장표·예산 불변도 확인).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list, authed } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import { STAFF_NAMES } from "../harness/staff.ts";
import { FakeWiredSpreadsheet, connectWired, makeWiredGas } from "../harness/wired.ts";
import { GET as salesGET, POST as salesPOST } from "@/app/api/wired/sales/route";
import { POST as changePOST } from "@/app/api/wired/change/route";
import { POST as editPOST } from "@/app/api/wired/edit/route";
import { calculateBudget } from "@/lib/budget";
import { parseWiredReports } from "@/lib/wired/report";
import { activeStaffNames } from "@/lib/data/staff-list";
import {
  activeLineNumbers, applyFilter, dataMonths, monthOptions, monthRange, monthSummary, shiftMonth, sumBudget, wiredStaffPerformance, wiredStats,
} from "@/lib/wired/calc";
import type { WiredDeletedSale, WiredSale } from "@/lib/wired/types";

const S = STAFF_NAMES[0];
const S2 = activeStaffNames("2026-12").find((n) => n !== S)!;
const json = async (r: Response) => ({ status: r.status, ...((await r.json()) as Record<string, unknown>) });
const all = async () => (await json(await salesGET(authed("/api/wired/sales")))) as unknown as { sales: WiredSale[]; deleted: WiredDeletedSale[] };
const getSales = async () => (await all()).sales;
const change = async (body: unknown) => json(await changePOST(authed("/api/wired/change", { method: "POST", body: JSON.stringify(body) })));
const edit = async (body: unknown) => json(await editPOST(authed("/api/wired/edit", { method: "POST", body: JSON.stringify(body) })));
let rq = 0;
const rid = () => `req-v6-${String(++rq).padStart(6, "0")}`;
const labels = (s: WiredSale) => s.lines.map((l) => `${l.product} ${l.saleType} No.${l.no}`);

let line = 6000;
function rep(o: Record<string, string> = {}) {
  const v = {
    판매구분: "순신규", 고객명: "가짜고객", 접속번호: `042000${++line}`, 판매자: S, 상품명: "인터넷", 접수일: "11.20", 개통일: "11.27",
    요금제: "에센스", 고객혜택: "100,000원", 고객혜택번호: "", "확보금액(KOS제외)": "200,000", "그외(스팟제외)": "0",
    "그외 정책명": "", 동판: "순동", 점장관리: "", ...o,
  };
  return ["[KT플라자 유성점 유선 판매보고]", ...Object.entries(v).map(([k, x]) => `${k}: ${x}`)].join("\n");
}
async function env() {
  const { ss, gas } = setup();
  await register(report(PEOPLE[0].name, PEOPLE[0].ctn));
  const wiredSS = new FakeWiredSpreadsheet();
  connectWired(makeWiredGas(wiredSS), gas);
  return { ss, wiredSS, wirelessBefore: JSON.stringify(ss.month().rows), wirelessBudget: JSON.stringify(calculateBudget(await list())) };
}
async function add(o: Record<string, string> = {}, today = "2026-12-01") {
  const [r] = parseWiredReports(rep(o), today, STAFF_NAMES);
  assert.deepEqual(r.errors, [], JSON.stringify(r.errors));
  const res = await json(await salesPOST(authed("/api/wired/sales", { method: "POST", body: JSON.stringify({ items: [{ requestId: rid(), sale: r.fields }] }) })));
  assert.equal(res.status, 200, JSON.stringify(res));
  return (res.results as { sale: WiredSale }[])[0].sale;
}

/* ── 2. 판매 삭제 간소화 ── */
test("2-1) 사유 없이 삭제: 미리 확인(장표 그대로) → 한 번에 삭제, 소프트 삭제·이력·삭제 시각 기록", async () => {
  const e = await env();
  const s = await add({ 고객명: "지울고객", 상품명: "인터넷, TV", 요금제: "에센스, 모든지" });
  const keep = await add({ 고객명: "남는고객" });
  const dry = await edit({ op: "delete", requestId: rid(), id: s.id, version: s.version, dryRun: true });
  assert.equal(dry.status, 200, JSON.stringify(dry));
  assert.equal((await getSales()).length, 2, "확인 단계는 삭제하지 않음");
  const reqId = rid();
  const d = await edit({ op: "delete", requestId: reqId, id: s.id, version: s.version });
  assert.equal(d.status, 200, JSON.stringify(d));
  const after = await all();
  assert.deepEqual(after.sales.map((x) => x.id), [keep.id], "판매내역·실적·예산에서 빠짐");
  assert.equal(after.deleted.length, 1);
  assert.equal(after.deleted[0].reason, "사유 입력 없음 (점장 삭제)", "정해진 문구로 기록");
  assert.ok(after.deleted[0].deletedAt.length > 0, "삭제 시각 기록");
  assert.deepEqual(labels(after.deleted[0].sale), labels(s), "판매번호 보존");
  assert.equal(e.wiredSS.ledger().length, 2, "장표 행은 지우지 않음 (소프트 삭제)");
  // 같은 요청 다시 보내도 한 번만
  const again = await edit({ op: "delete", requestId: reqId, id: s.id, version: s.version });
  assert.ok(again.status === 200 || again.status === 409, JSON.stringify(again));
  assert.equal((await all()).deleted.length, 1);
  // 판매번호 재발급 금지: 새 판매는 삭제된 번호를 다시 쓰지 않음
  const next = await add({ 고객명: "새고객" });
  const used = new Set(s.lines.map((l) => `${l.saleType}|${l.month}|${l.no}`));
  for (const l of next.lines) assert.ok(!used.has(`${l.saleType}|${l.month}|${l.no}`), "삭제된 번호 재사용 안 함");
  // 무선 장표·예산 불변
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore);
  assert.equal(JSON.stringify(calculateBudget(await list())), e.wirelessBudget);
});

test("2-2) 개통 완료 상품이 있는 판매는 사유 없이도 삭제 거부 (기존 제한 유지), 로그인 없으면 거부", async () => {
  await env();
  const s = await add({ 고객명: "개통고객" });
  const o = (await change({ op: "lineOpen", id: s.id, lineId: s.lines[0].id, version: 1, done: true })).sale as WiredSale;
  const r = await edit({ op: "delete", requestId: rid(), id: s.id, version: o.version, dryRun: true });
  assert.notEqual(r.status, 200);
  assert.match(String(r.message), /개통 완료/);
  assert.equal((await getSales()).length, 1);
  const res = await editPOST(new Request("http://localhost/api/wired/edit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "delete", requestId: rid(), id: s.id, version: 1 }) }));
  assert.ok(res.status === 401 || res.status === 403, String(res.status));
});

/* ── 4. 월별 판매내역 ── */
test("4) 월별 조회: 월 선택·자료 있는 달·월 이동, 선택 월 판매만, 접수·상품·순신규/약정갱신 합계 = 실적현황", async () => {
  await env();
  await add({ 고객명: "11월A", 접수일: "11.20", 상품명: "인터넷, TV", 요금제: "에센스, 모든지" }, "2026-11-30");
  await add({ 고객명: "11월B", 접수일: "11.28", 개통일: "12.03", 판매구분: "약정갱신", 상품명: "인터넷, TV, GTT", 요금제: "에센스, 모든지, 에센스", 판매자: S2 }, "2026-11-30");
  await add({ 고객명: "12월A", 접수일: "12.01", 개통일: "12.07", 상품명: "인터넷, 추가TV 2대", 요금제: "에센스, 모든지" });
  const sales = await getSales();
  assert.deepEqual(dataMonths(sales), [["2026-12", 1], ["2026-11", 2]]);
  assert.deepEqual(monthOptions(sales, "2026-12-01", "2026-12"), ["2026-12", "2026-11"]);
  assert.deepEqual(monthOptions([], "2026-12-01", "2026-10"), ["2026-12", "2026-10"]);
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2027-01", -1), "2026-12");
  const nov = applyFilter(sales, { ...monthRange("2026-11"), seller: "" });
  const dec = applyFilter(sales, { ...monthRange("2026-12"), seller: "" });
  assert.deepEqual(nov.map((s) => s.customer).sort(), ["11월A", "11월B"]);
  assert.deepEqual(dec.map((s) => s.customer), ["12월A"]);
  const n = monthSummary(nov);
  assert.deepEqual([n.received, n.units, n.newUnits, n.renewUnits], [2, 5, 3, 2], "11월: 접수 2, 상품 5 (순신규 인터넷·TV·GTT, 약정갱신 인터넷·TV)");
  assert.deepEqual(n.products, { 인터넷: 2, TV: 2, 추가TV: 0, GTT: 1 });
  const d = monthSummary(dec);
  assert.deepEqual([d.received, d.units, d.products.추가TV], [1, 3, 2], "추가TV 2대 = 2건");
  // 실적현황과 같은 숫자
  const st = wiredStats(nov);
  assert.deepEqual([n.received, n.units], [st.total.received, st.total.units]);
  // 판매자·판매구분·상품 필터
  assert.equal(applyFilter(sales, { ...monthRange("2026-11"), seller: S2 }).length, 1);
  assert.equal(monthSummary(applyFilter(sales, { ...monthRange("2026-11"), seller: "", saleType: "약정갱신" }), "약정갱신").units, 2);
  assert.equal(applyFilter(sales, { ...monthRange("2026-11"), seller: "", product: "GTT" }).length, 1);
  // 예산은 접수 1번 (월 바뀌면 합계도 바뀜)
  assert.equal(sumBudget(nov).count, 2);
  assert.equal(sumBudget(dec).count, 1);
});

/* ── 5. 유선 직원 실적관리 ── */
test("5) 직원별: 약정갱신 인터넷·TV·GTT = 접수 1 · 약정갱신 인터넷 1·TV 1 · 순신규 GTT 1 · 상품 3, 추가TV 대수, 삭제 제외, 합계 = 실적현황", async () => {
  const e = await env();
  const r1 = await add({ 고객명: "갱신고객", 접수일: "12.01", 개통일: "12.07", 판매구분: "약정갱신", 상품명: "인터넷, TV, GTT", 요금제: "에센스, 모든지, 에센스" });
  await add({ 고객명: "신규고객", 접수일: "12.01", 개통일: "12.07", 상품명: "인터넷, 추가TV 2대", 요금제: "에센스, 모든지", 판매자: S2 });
  const gone = await add({ 고객명: "삭제고객", 접수일: "12.01", 개통일: "12.07", 상품명: "TV" });
  await add({ 고객명: "11월고객", 접수일: "11.25", 상품명: "인터넷" }, "2026-11-30");
  assert.equal((await edit({ op: "delete", requestId: rid(), id: gone.id, version: gone.version })).status, 200);
  assert.deepEqual(labels(r1).map((x) => x.replace(/ No\.\d+$/, "")), ["인터넷 약정갱신", "TV 약정갱신", "GTT 순신규"]);

  const sales = await getSales();
  const dec = applyFilter(sales, { ...monthRange("2026-12"), seller: "" });
  const { rows, total } = wiredStaffPerformance(dec);
  const one = rows.find((r) => r.seller === S)!;
  assert.deepEqual(
    [one.received, one.units, one.newUnits, one.renewUnits, one.renewProducts.인터넷, one.renewProducts.TV, one.newProducts.GTT],
    [1, 3, 1, 2, 1, 1, 1],
  );
  const two = rows.find((r) => r.seller === S2)!;
  assert.deepEqual([two.received, two.units, two.products.추가TV, two.newProducts.추가TV], [1, 3, 2, 2]);
  assert.deepEqual([total.received, total.units, total.newUnits, total.renewUnits], [2, 6, 4, 2], "삭제고객·11월 판매 제외");
  // 실적현황(wiredStats)과 일치
  const st = wiredStats(dec);
  assert.deepEqual([total.received, total.units, total.products], [st.total.received, st.total.units, st.total.products]);
  for (const r of rows) {
    const b = st.bySeller.find((x) => x.seller === r.seller)!.row;
    assert.deepEqual([r.received, r.units, r.products], [b.received, b.units, b.products], r.seller);
  }
  // 직원 합계 = 매장 합계
  assert.equal(rows.reduce((t, r) => t + r.units, 0), total.units);
  // 무선 판매는 섞이지 않음 (무선 장표·예산 불변)
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore);
  assert.equal(JSON.stringify(calculateBudget(await list())), e.wirelessBudget);
});

test("판매내역 순번은 삭제한 상품을 제외하고 월·판매구분별 1번부터 표시", async () => {
  await env();
  const renew = { 판매구분: "약정갱신", 접수일: "12.05", 개통일: "12.05", 고객혜택: "0", 동판: "약동" };
  const removed = await add({ ...renew, 상품명: "인터넷, TV, 추가TV", 요금제: "에센스, 모든지, 모든지" });
  const current = await add({ ...renew, 상품명: "인터넷, TV", 요금제: "에센스, 모든지" });
  assert.deepEqual(current.lines.map((line) => line.no), [4, 5]);
  const deleted = await edit({ op: "delete", requestId: rid(), id: removed.id, version: removed.version });
  assert.equal(deleted.status, 200);
  const newSale = await add({ 접수일: "12.05", 개통일: "12.07" });
  const previous = await add();
  const numbers = activeLineNumbers(await getSales());
  assert.deepEqual(current.lines.map((line) => numbers.get(line.id)), [1, 2]);
  assert.ok(removed.lines.every((line) => !numbers.has(line.id)));
  assert.equal(numbers.get(newSale.lines[0].id), 1);
  assert.equal(numbers.get(previous.lines[0].id), 1);
});
