/*
 * 유선관리 3차 — 접수월 조회, 약정갱신 개통관리 규칙 (인터넷·TV 제외, GTT 만), 예산 확정 기준.
 * 가짜 "유선 전용" 스프레드시트 + 가짜 고객만 (무선 가짜 장표는 그대로인지 함께 확인).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list, authed } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import { STAFF_NAMES } from "../harness/staff.ts";
import { FakeWiredSpreadsheet, connectWired, makeWiredGas } from "../harness/wired.ts";
import { GET as salesGET, POST as salesPOST } from "@/app/api/wired/sales/route";
import { POST as changePOST } from "@/app/api/wired/change/route";
import { calculateBudget } from "@/lib/budget";
import { parseWiredReports } from "@/lib/wired/report";
import { applyFilter, monthLabel, monthRange, noOpenTarget, saleBudget, sumBudget, unitsOf, wiredStats } from "@/lib/wired/calc";
import { isOpenTarget, type WiredSale } from "@/lib/wired/types";

const S = STAFF_NAMES[0];
const json = async (r: Response) => ({ status: r.status, ...((await r.json()) as Record<string, unknown>) });
const getSales = async () => ((await json(await salesGET(authed("/api/wired/sales")))).sales ?? []) as WiredSale[];
const change = async (body: unknown) => json(await changePOST(authed("/api/wired/change", { method: "POST", body: JSON.stringify(body) })));
let rq = 0;
const rid = () => `req-v3-${String(++rq).padStart(6, "0")}`;

function rep(o: Record<string, string> = {}) {
  const v = {
    판매구분: "약정갱신",
    고객명: "약정가짜고객",
    접속번호: "0420009001",
    판매자: S,
    상품명: "인터넷, TV, GTT",
    접수일: "12.01",
    개통일: "12.07",
    요금제: "에센스, 모든지, 에센스",
    고객혜택: "300,000원",
    고객혜택번호: "",
    "확보금액(KOS제외)": "200,000",
    "그외(스팟제외)": "50,000",
    "그외 정책명": "정책가",
    동판: "약동",
    점장관리: "gtt 확인",
    ...o,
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

async function add(o: Record<string, string> = {}) {
  const [r] = parseWiredReports(rep(o), "2026-11-30", STAFF_NAMES);
  assert.deepEqual(r.errors, [], JSON.stringify(r.errors));
  const res = await json(await salesPOST(authed("/api/wired/sales", { method: "POST", body: JSON.stringify({ items: [{ requestId: rid(), sale: r.fields }] }) })));
  assert.equal(res.status, 200, JSON.stringify(res));
  return (res.results as { sale: WiredSale }[])[0].sale;
}

test("1·2·3·9) 12월 접수 약정갱신 인터넷·TV·GTT: 12월 조회에만 나오고, 잔여예산 −50,000 한 번만", async () => {
  const e = await env();
  const s = await add();
  assert.equal(s.receivedAt, "2026-12-01");
  assert.deepEqual(s.lines.map((l) => `${l.saleType} No.${l.no} ${l.product} (${l.month})`), ["약정갱신 No.1 인터넷 (2026-12)", "약정갱신 No.2 TV (2026-12)", "순신규 No.1 GTT (2026-12)"]);
  const sales = await getSales();
  const dec = applyFilter(sales, { ...monthRange("2026-12"), seller: "" });
  const nov = applyFilter(sales, { ...monthRange("2026-11"), seller: "" });
  assert.equal(dec.length, 1, "12월 판매내역에 표시");
  assert.equal(nov.length, 0, "11월 조회에서는 제외");
  assert.equal(saleBudget(s).remaining, 200000 + 50000 - 300000);
  assert.equal(sumBudget(dec).remaining, -50000, "12월 유선예산 −50,000 (상품 3개여도 한 번)");
  assert.equal(monthLabel("2026-12"), "2026년 12월");
  assert.equal(e.wiredSS.ledger().length, 1);
});

test("4·5·8) 약정갱신 인터넷·TV·GTT: 실적 3건 유지, 개통관리 대상은 GTT 1건, 예산·실적에서 인터넷·TV 누락 없음", async () => {
  await env();
  const s = await add();
  const units = unitsOf(s);
  assert.equal(units.length, 3, "상품별 판매실적 3건");
  assert.deepEqual(units.filter((u) => u.target).map((u) => `${u.line!.saleType} No.${u.line!.no} ${u.product}`), ["순신규 No.1 GTT"], "개통관리에는 GTT 한 건 (4차: 순신규 번호)");
  const st = wiredStats(await getSales());
  assert.deepEqual([st.total.received, st.total.units, st.total.targets], [1, 3, 1]);
  assert.deepEqual(st.total.products, { 인터넷: 1, TV: 1, 추가TV: 0, GTT: 1 }, "인터넷·TV 실적 그대로");
  assert.deepEqual([s.kos, s.other, s.benefit, s.memo], [200000, 50000, 300000, "gtt 확인"], "예산·점장관리 그대로");
  assert.equal(s.opened, false, "GTT 미완료 → 예정");
  // 규칙 표
  assert.deepEqual(
    (["인터넷", "TV", "추가TV", "GTT"] as const).map((p) => [isOpenTarget("순신규", p), isOpenTarget("약정갱신", p)]),
    [[true, false], [true, false], [true, false], [true, true]],
  );
});

test("7) 약정갱신 GTT 개통 완료 체크 → 확정예산 (인터넷·TV 때문에 예정에 갇히지 않음), 해제 → 다시 예정", async () => {
  await env();
  const s = await add();
  const gtt = s.lines.find((l) => l.product === "GTT")!;
  const r = await change({ op: "lineOpen", id: s.id, lineId: gtt.id, version: 1, done: true });
  assert.equal(r.status, 200, JSON.stringify(r));
  const after = r.sale as WiredSale;
  assert.equal(after.opened, true, "GTT 완료 = 이 접수 확정");
  assert.ok(after.openedAt.length > 0);
  let sales = await getSales();
  assert.equal(sumBudget(sales.filter((x) => x.opened)).remaining, -50000, "확정예산으로 −50,000");
  assert.equal(sumBudget(sales.filter((x) => !x.opened)).count, 0);
  const undo = await change({ op: "lineOpen", id: s.id, lineId: gtt.id, version: 2, done: false });
  assert.equal((undo.sale as WiredSale).opened, false);
  sales = await getSales();
  assert.equal(sumBudget(sales.filter((x) => !x.opened)).remaining, -50000);
});

test("6) 순신규 인터넷·TV·GTT 는 기존처럼 3건 모두 개통 대상, 모두 완료해야 확정", async () => {
  await env();
  const s = await add({ 판매구분: "순신규", 고객명: "순신규가짜", 접속번호: "0420009002" });
  assert.deepEqual(unitsOf(s).map((u) => u.target), [true, true, true]);
  for (const [i, l] of s.lines.entries()) {
    const r = await change({ op: "lineOpen", id: s.id, lineId: l.id, version: 1, done: true });
    assert.equal((r.sale as WiredSale).opened, i === 2, `${i + 1}번째까지 완료`);
  }
});

test("GTT 없는 약정갱신(인터넷·TV): 개통관리 대상 없음 → 자동 확정하지 않고 예정 유지 (확정 기준 미정으로 표시)", async () => {
  await env();
  const s = await add({ 고객명: "순수약정", 접속번호: "0420009003", 상품명: "인터넷, TV", 요금제: "에센스, 모든지" });
  assert.equal(noOpenTarget(s), true);
  assert.equal(unitsOf(s).filter((u) => u.target).length, 0);
  assert.equal(s.opened, false, "예정 (자동 확정 안 함)");
  assert.equal(wiredStats([s]).total.units, 2, "실적 2건은 그대로");
  assert.equal(saleBudget(s).remaining, -50000, "예산 금액도 그대로 (예정에 포함)");
});

test("10) 1차(상품 행 없음) 기록은 기존 규칙 그대로, 무선 장표·예산 불변", async () => {
  const e = await env();
  await add();
  await add({ 판매구분: "순신규", 고객명: "다른", 접속번호: "0420009004", 상품명: "TV, 추가TV 2대", 요금제: "베이직, 추가" });
  const sales = await getSales();
  assert.equal(wiredStats(sales).total.units, 6);
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore, "무선장표 그대로");
  assert.equal(JSON.stringify(calculateBudget(await list())), e.wirelessBudget, "무선 예산 그대로");
});

/* ── C안: GTT 없는 약정갱신 점장 직접 확정 ── */
import { GET as historyGET } from "@/app/api/wired/history/route";

test("C안) GTT 없는 약정갱신: [약정갱신 확정] → 확정예산, 해제 → 예정, 이력, 신규 개통 완료로 안 셈", async () => {
  const e = await env();
  const s = await add({ 고객명: "순수약정C", 접속번호: "0420009101", 상품명: "인터넷, TV", 요금제: "에센스, 모든지" });
  assert.deepEqual([s.opened, s.renewConfirmed], [false, false], "확정 전 = 예정");
  const r = await change({ op: "renewConfirm", id: s.id, version: 1, done: true });
  assert.equal(r.status, 200, JSON.stringify(r));
  const c = r.sale as WiredSale;
  assert.deepEqual([c.opened, c.renewConfirmed, c.renewConfirmedBy], [true, true, "관리자"]);
  assert.ok(c.renewConfirmedAt.length > 0);
  assert.ok(c.lines.every((l) => !l.opened), "상품 행은 그대로 (개통 완료 아님)");
  let sales = await getSales();
  assert.equal(sumBudget(sales.filter((x) => x.opened)).remaining, -50000, "확정예산으로 이동");
  const st = wiredStats(sales);
  assert.deepEqual([st.total.opened, st.total.openedUnits, st.total.targets, st.total.units], [0, 0, 0, 2], "개통 완료 집계에 안 들어감, 실적 2건 그대로");
  // 같은 상태로 다시 = 거부, 옛 버전 = 충돌
  assert.equal((await change({ op: "renewConfirm", id: s.id, version: 2, done: true })).status, 409);
  assert.equal((await change({ op: "renewConfirm", id: s.id, version: 1, done: false })).status, 409);
  const u = await change({ op: "renewConfirm", id: s.id, version: 2, done: false });
  assert.equal(u.status, 200);
  assert.deepEqual([(u.sale as WiredSale).opened, (u.sale as WiredSale).renewConfirmed], [false, false]);
  sales = await getSales();
  assert.equal(sumBudget(sales.filter((x) => !x.opened)).remaining, -50000, "다시 예정예산");
  const h = await json(await historyGET(authed(`/api/wired/history?id=${s.id}`)));
  assert.deepEqual(
    (h.history as { kind: string; action: string; before: string; after: string }[]).map((x) => [x.kind, x.action, x.before.slice(0, 2), x.after]),
    [["예산확정", "약정갱신 확정", "예정", "확정"], ["예산확정", "약정갱신 확정 해제", "확정", "예정"]],
  );
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore, "무선장표 그대로");
});

test("C안) 직접 확정은 GTT 없는 약정갱신만 — 순신규·약정갱신+GTT 는 거부 (개통관리에서 확정)", async () => {
  await env();
  const withGtt = await add({ 고객명: "약정GTT", 접속번호: "0420009102" });
  const newSale = await add({ 판매구분: "순신규", 고객명: "순신규C", 접속번호: "0420009103" });
  for (const s of [withGtt, newSale]) {
    const r = await change({ op: "renewConfirm", id: s.id, version: 1, done: true });
    assert.equal(r.status, 409, JSON.stringify(r));
    assert.match(String(r.message), /GTT 없는 약정갱신/);
  }
  assert.equal((await change({ op: "renewConfirm", id: withGtt.id, version: 1 })).status, 400, "확정 여부 없음");
  assert.ok((await getSales()).every((s) => !s.opened && !s.renewConfirmed));
});

import { parseWiredSale } from "@/lib/wired/types";
test("호환) 확정 칸이 없는 이전 Apps Script 응답도 읽음 (확정 안 됨으로)", async () => {
  await env();
  const s = await add({ 고객명: "호환확인", 접속번호: "0420009104", 상품명: "인터넷, TV", 요금제: "에센스, 모든지" });
  const raw = JSON.parse(JSON.stringify(s)) as Record<string, unknown>;
  delete raw.renewConfirmed;
  delete raw.renewConfirmedAt;
  delete raw.renewConfirmedBy;
  raw.opened = true; // 이전 규칙의 접수 opened 값이 와도 화면 규칙으로 다시 계산
  const p = parseWiredSale(raw)!;
  assert.ok(p);
  assert.deepEqual([p.renewConfirmed, p.opened], [false, false]);
});
