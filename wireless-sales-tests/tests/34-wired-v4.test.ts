/*
 * 유선관리 4차 — 약정갱신 보고의 GTT 는 순신규 판매구분·순신규 번호로 분리 (상품별 판매구분).
 * 고객 접수·예산은 1건 그대로, 실적은 상품별 판매구분, 개통관리·예산 확정 연동, 기존(3차) 데이터 번호 변경 절차.
 * 가짜 "유선 전용" 스프레드시트 + 가짜 고객만 (무선 가짜 장표·예산 불변도 함께 확인).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list, authed } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import { STAFF_NAMES } from "../harness/staff.ts";
import { FakeWiredSpreadsheet, connectWired, makeWiredGas, type WiredGas } from "../harness/wired.ts";
import { GET as salesGET, POST as salesPOST } from "@/app/api/wired/sales/route";
import { POST as changePOST } from "@/app/api/wired/change/route";
import { POST as spotPOST } from "@/app/api/wired/spot/route";
import { GET as historyGET } from "@/app/api/wired/history/route";
import { calculateBudget } from "@/lib/budget";
import { parseWiredReports } from "@/lib/wired/report";
import { applyFilter, isMixedSale, monthRange, noOpenTarget, retypeLines, saleBudget, sumBudget, unitSaleType, unitsIn, unitsOf, wiredStats } from "@/lib/wired/calc";
import { lineSaleType, type WiredSale, type WiredSaleInput } from "@/lib/wired/types";

const S = STAFF_NAMES[0];
const json = async (r: Response) => ({ status: r.status, ...((await r.json()) as Record<string, unknown>) });
const getSales = async () => ((await json(await salesGET(authed("/api/wired/sales")))).sales ?? []) as WiredSale[];
const change = async (body: unknown) => json(await changePOST(authed("/api/wired/change", { method: "POST", body: JSON.stringify(body) })));
let rq = 0;
const rid = () => `req-v4-${String(++rq).padStart(6, "0")}`;
const labels = (s: WiredSale) => s.lines.map((l) => `${l.product} ${l.saleType} No.${l.no}`);

function rep(o: Record<string, string> = {}) {
  const v = {
    판매구분: "약정갱신",
    고객명: "사갱신가짜",
    접속번호: "0420008001",
    판매자: S,
    상품명: "인터넷, TV, GTT",
    접수일: "12.01",
    개통일: "12.07",
    요금제: "에센스, 모든지, 에센스",
    고객혜택: "300,000원",
    고객혜택번호: "",
    "확보금액(KOS제외)": "200,000",
    "그외(스팟제외)": "50,000",
    "그외 정책명": "순신규활성화",
    동판: "약동",
    점장관리: "4차 확인",
    ...o,
  };
  return ["[KT플라자 유성점 유선 판매보고]", ...Object.entries(v).map(([k, x]) => `${k}: ${x}`)].join("\n");
}

let wiredGas: WiredGas;
async function env() {
  const { ss, gas } = setup();
  await register(report(PEOPLE[0].name, PEOPLE[0].ctn));
  const wiredSS = new FakeWiredSpreadsheet();
  wiredGas = makeWiredGas(wiredSS);
  connectWired(wiredGas, gas);
  return { ss, wiredSS, wirelessBefore: JSON.stringify(ss.month().rows), wirelessBudget: JSON.stringify(calculateBudget(await list())) };
}

async function postFields(fields: WiredSaleInput) {
  const res = await json(await salesPOST(authed("/api/wired/sales", { method: "POST", body: JSON.stringify({ items: [{ requestId: rid(), sale: fields }] }) })));
  assert.equal(res.status, 200, JSON.stringify(res));
  const r = (res.results as { ok: boolean; sale: WiredSale; message: string }[])[0];
  assert.ok(r.ok, r.message);
  return r.sale;
}
async function add(o: Record<string, string> = {}) {
  const [r] = parseWiredReports(rep(o), "2026-11-30", STAFF_NAMES);
  assert.deepEqual(r.errors, [], JSON.stringify(r.errors));
  return postFields(r.fields);
}

/** 3차까지 저장되던 모양으로 되돌림: 이 접수의 GTT 상품 행을 약정갱신 No.n 으로 (테스트 준비용 — 가짜 장표에만) */
function makeLegacy(e: { wiredSS: FakeWiredSpreadsheet }, saleId: string, no: number) {
  const sh = e.wiredSS.sheets.get("유선상품판매")!;
  const c = (h: string) => e.wiredSS.col("유선상품판매", h) + 1;
  for (let r = 2; r <= sh.getLastRow(); r++) {
    if (sh.peek(r, c("판매ID")) === saleId && sh.peek(r, c("상품")) === "GTT") {
      sh.cell(r, c("판매구분")).v = "약정갱신";
      sh.cell(r, c("번호")).v = String(no);
    }
  }
}

test("1·2) 약정갱신 인터넷·TV·GTT 신규 등록: 인터넷·TV = 약정갱신 No.1·2, GTT = 순신규 No.1 (실제 상품 행 판매구분으로 저장)", async () => {
  const e = await env();
  const s = await add();
  assert.deepEqual(labels(s), ["인터넷 약정갱신 No.1", "TV 약정갱신 No.2", "GTT 순신규 No.1"]);
  assert.equal(s.saleType, "약정갱신", "접수(보고) 판매구분은 그대로");
  // 장표 원값 확인 — 화면 표시만이 아니라 유선상품판매 판매구분 칸이 실제로 다름
  const rows = e.wiredSS.ledger("유선상품판매");
  const ci = (h: string) => e.wiredSS.col("유선상품판매", h);
  assert.deepEqual(rows.map((r) => `${r[ci("상품")]}:${r[ci("판매구분")]}:${r[ci("번호")]}`), ["인터넷:약정갱신:1", "TV:약정갱신:2", "GTT:순신규:1"]);
  assert.equal(e.wiredSS.ledger().length, 1, "고객 접수는 1행 (순신규·약정갱신 두 접수로 나누지 않음)");
  assert.equal(isMixedSale(s), true);
  assert.deepEqual((["인터넷", "TV", "추가TV", "GTT"] as const).map((p) => lineSaleType("약정갱신", p)), ["약정갱신", "약정갱신", "약정갱신", "순신규"]);
});

test("2) 실적: 고객 접수 1 · 약정갱신 상품 2 · 순신규 상품 1 · 전체 3 — 판매구분 필터·판매자별도 같은 기준", async () => {
  await env();
  await add();
  const sales = await getSales();
  const st = wiredStats(sales);
  assert.deepEqual([st.total.received, st.total.units], [1, 3]);
  const row = (g: string) => st.bySaleType.find((x) => x.group === g)!.row;
  assert.deepEqual([row("약정갱신").received, row("약정갱신").units, row("약정갱신").products.GTT], [1, 2, 0]);
  assert.deepEqual([row("순신규").received, row("순신규").units, row("순신규").fromMixed, row("순신규").products.GTT], [0, 1, 1, 1]);
  assert.equal(st.bySaleType.reduce((a, x) => a + x.row.received, 0), 1, "판매구분별 고객 접수 합 = 1 (중복 없음)");
  assert.equal(st.bySeller[0].row.units, 3);
  // 판매구분 필터 (상품별 기준)
  const f = (t: "순신규" | "약정갱신") => ({ ...monthRange("2026-12"), seller: "", saleType: t });
  const n = applyFilter(sales, f("순신규"));
  const r = applyFilter(sales, f("약정갱신"));
  assert.deepEqual([n.length, n.flatMap((s) => unitsIn(s, f("순신규"))).length], [1, 1], "순신규 필터: GTT 1건");
  assert.deepEqual([r.length, r.flatMap((s) => unitsIn(s, f("약정갱신"))).length], [1, 2], "약정갱신 필터: 인터넷·TV 2건");
  assert.deepEqual([wiredStats(n, "순신규").total.units, wiredStats(r, "약정갱신").total.units], [1, 2]);
  assert.deepEqual(unitsOf(sales[0]).map(unitSaleType), ["약정갱신", "약정갱신", "순신규"]);
});

test("4) 예산: 접수 1번 −50,000 그대로, 판매구분 필터(접수 기준)에서 양쪽에 중복 합산 안 됨, 그외·충청 1번", async () => {
  await env();
  const s = await add();
  assert.equal(saleBudget(s).remaining, -50000);
  const sales = await getSales();
  const b = (t: "" | "순신규" | "약정갱신") => sumBudget(applyFilter(sales, { ...monthRange("2026-12"), seller: "", saleType: t }, "receipt"));
  assert.equal(b("").remaining, -50000);
  assert.equal(b("약정갱신").remaining, -50000);
  assert.equal(b("순신규").count, 0, "순신규 예산에 복합 접수를 다시 넣지 않음");
  assert.equal(b("순신규").remaining + b("약정갱신").remaining, b("").remaining, "구분별 합 = 전체 (중복 없음)");
  assert.deepEqual([s.kos, s.other, s.otherName, s.benefit, s.spotEntries.length], [200000, 50000, "순신규활성화", 300000, 0]);
});

test("3·6) 개통관리·예산 확정: GTT(순신규) 만 대상, 개통 완료 → 접수 확정 / 직접 확정(C안)은 거부", async () => {
  await env();
  const s = await add();
  const t = unitsOf(s).filter((u) => u.target);
  assert.deepEqual(t.map((u) => `${u.line!.saleType} No.${u.line!.no} ${u.product}`), ["순신규 No.1 GTT"]);
  assert.equal(s.scheduledAt, "2026-12-07");
  assert.equal(noOpenTarget(s), false);
  const rc = await change({ op: "renewConfirm", id: s.id, version: 1, done: true });
  assert.equal(rc.status, 409, "GTT 가 있으면 직접 확정 대상 아님");
  const gtt = s.lines.find((l) => l.product === "GTT")!;
  const r = await change({ op: "lineOpen", id: s.id, lineId: gtt.id, version: 1, done: true });
  assert.equal((r.sale as WiredSale).opened, true, "GTT 개통 완료 = 고객 접수 예산 확정");
  const sales = await getSales();
  assert.equal(sumBudget(sales.filter((x) => x.opened)).remaining, -50000);
  assert.deepEqual([wiredStats(sales).total.openedUnits, wiredStats(sales).total.targets], [1, 1]);
});

test("6) 순수 약정갱신(인터넷·TV) = 점장 직접 확정 유지, 순신규만 = 상품별 개통 완료 기준 유지", async () => {
  await env();
  const pure = await add({ 고객명: "순수가짜", 접속번호: "0420008002", 상품명: "인터넷, TV", 요금제: "에센스, 모든지" });
  assert.deepEqual(labels(pure), ["인터넷 약정갱신 No.1", "TV 약정갱신 No.2"]);
  assert.equal(noOpenTarget(pure), true);
  assert.equal((await change({ op: "renewConfirm", id: pure.id, version: 1, done: true })).status, 200);
  const nw = await add({ 판매구분: "순신규", 고객명: "신규가짜", 접속번호: "0420008003" });
  assert.deepEqual(labels(nw), ["인터넷 순신규 No.1", "TV 순신규 No.2", "GTT 순신규 No.3"], "보고 전체가 순신규면 모두 순신규");
  assert.equal(isMixedSale(nw), false);
  assert.deepEqual(unitsOf(nw).map((u) => u.target), [true, true, true]);
});

test("1·6) 번호: 접수월·판매구분별 독립, GTT 여러 건은 각각 순신규 번호, 순신규 기존 번호와 충돌 없음", async () => {
  await env();
  const nw = await add({ 판매구분: "순신규", 고객명: "신규12", 접속번호: "0420008011" }); // 12월 순신규 1~3
  const [r] = parseWiredReports(rep({ 고객명: "다중GTT", 접속번호: "0420008012" }), "2026-11-30", STAFF_NAMES);
  const multi = await postFields({ ...r.fields, products: ["인터넷", "GTT", "TV", "GTT"], plans: ["에센스", "에센스", "모든지", "베이직"] });
  assert.deepEqual(labels(multi), ["인터넷 약정갱신 No.1", "GTT 순신규 No.4", "TV 약정갱신 No.2", "GTT 순신규 No.5"], "적은 순서 그대로, GTT 마다 순신규 번호");
  const nov = await add({ 고객명: "11월가짜", 접속번호: "0420008013", 접수일: "11.30", 개통일: "12.02" });
  assert.deepEqual(labels(nov), ["인터넷 약정갱신 No.1", "TV 약정갱신 No.2", "GTT 순신규 No.1"], "11월은 따로 1번부터");
  const all = (await getSales()).flatMap((s) => s.lines.map((l) => `${l.month}/${l.saleType}/${l.no}`));
  assert.equal(new Set(all).size, all.length, "같은 달·같은 구분 번호 중복 없음");
  assert.equal(labels(nw).length, 3);
  const st = wiredStats(applyFilter(await getSales(), { ...monthRange("2026-12"), seller: "" }));
  assert.deepEqual([st.total.received, st.total.units], [2, 7]);
  assert.deepEqual([st.bySaleType.find((x) => x.group === "순신규")!.row.units, st.bySaleType.find((x) => x.group === "약정갱신")!.row.units], [5, 2]);
});

test("5) 기존(3차) 혼합 판매 번호 변경: 기존 행 수정, GTT 약정갱신 No.3 → 순신규 다음 번호, 나머지 전부 보존, 옛 번호 재사용 안 함", async () => {
  const e = await env();
  // 12월 순신규 번호가 이미 1~3 사용 중인 상황
  await add({ 판매구분: "순신규", 고객명: "기존순신규", 접속번호: "0420008021" });
  const legacy = await add({ 고객명: "기존혼합", 접속번호: "0420008022" });
  makeLegacy(e, legacy.id, 3);
  let sales = await getSales();
  let cur = sales.find((s) => s.id === legacy.id)!;
  assert.deepEqual(labels(cur), ["인터넷 약정갱신 No.1", "TV 약정갱신 No.2", "GTT 약정갱신 No.3"], "3차 모양 준비");
  assert.equal(retypeLines(cur).length, 1);
  // 충청·개통 완료를 먼저 걸어 둠 (보존 확인용)
  const spot = await json(await spotPOST(authed("/api/wired/spot", { method: "POST", body: JSON.stringify({ op: "spotAdd", batchId: "wb-v4test-000001", spotNo: "충청1", amount: 30000, targets: [legacy.id] }) })));
  assert.equal(spot.status, 200, JSON.stringify(spot));
  const gtt = cur.lines.find((l) => l.product === "GTT")!;
  const op = await change({ op: "lineOpen", id: legacy.id, lineId: gtt.id, version: gtt.version, done: true });
  assert.equal(op.status, 200);
  sales = await getSales();
  cur = sales.find((s) => s.id === legacy.id)!;
  const ledgerBefore = JSON.stringify(e.wiredSS.ledger());
  const spotsBefore = JSON.stringify(e.wiredSS.ledger("유선충청내역"));
  const budgetBefore = saleBudget(cur);

  // 읽기 전용 미리보기
  const pv = wiredGas.doPost({ secret: "wired-test-secret", action: "wired", op: "retypePreview" });
  assert.equal(pv.ok, true);
  assert.deepEqual((pv.items as { saleId: string; from: { no: number }; to: { saleType: string; no: number } }[]).map((x) => [x.saleId, x.from.no, x.to.saleType, x.to.no]), [[legacy.id, 3, "순신규", 4]]);
  assert.equal(JSON.stringify(e.wiredSS.ledger()), ledgerBefore, "미리보기는 아무것도 바꾸지 않음");

  // 옛 버전 → 충돌, 맞는 버전 → 변경
  const curGtt = cur.lines.find((l) => l.product === "GTT")!;
  assert.equal((await change({ op: "lineRetype", id: legacy.id, version: cur.version, lines: [{ id: curGtt.id, version: curGtt.version - 1 }] })).status, 409);
  const r = await change({ op: "lineRetype", id: legacy.id, version: cur.version, lines: [{ id: curGtt.id, version: curGtt.version }] });
  assert.equal(r.status, 200, JSON.stringify(r));
  const after = r.sale as WiredSale;
  assert.deepEqual(labels(after), ["인터넷 약정갱신 No.1", "TV 약정갱신 No.2", "GTT 순신규 No.4"], "인터넷·TV 번호 그대로, GTT 만 순신규 다음 번호");
  const ag = after.lines.find((l) => l.product === "GTT")!;
  assert.deepEqual([ag.id, ag.plan, ag.opened, ag.openedAt], [curGtt.id, curGtt.plan, true, curGtt.openedAt], "같은 상품 행 (ID·요금제·개통 완료 그대로)");
  assert.equal(after.opened, true, "GTT 개통 완료 = 접수 확정 연동 유지");
  assert.equal(JSON.stringify(e.wiredSS.ledger()), ledgerBefore, "접수 행(고객·예산·예정일·점장관리·그외·버전) 전혀 안 바뀜");
  assert.equal(JSON.stringify(e.wiredSS.ledger("유선충청내역")), spotsBefore, "충청 그대로");
  assert.deepEqual(saleBudget(after), budgetBefore, "예산 그대로");
  assert.deepEqual([after.customer, after.line, after.scheduledAt, after.memo, after.otherName, after.spotEntries.length], [cur.customer, cur.line, "2026-12-07", "4차 확인", "순신규활성화", 1]);
  // 이력
  const h = await json(await historyGET(authed(`/api/wired/history?id=${legacy.id}`)));
  const hx = (h.history as { kind: string; action: string; before: string; after: string }[]).filter((x) => x.kind === "판매번호");
  assert.deepEqual(hx.map((x) => [x.before, x.after]), [["GTT 2026-12 약정갱신 No.3", "GTT 2026-12 순신규 No.4"]]);
  // 옛 번호 보존 행 (사용 안 함)
  const ci = (n: string) => e.wiredSS.col("유선상품판매", n);
  const kept = e.wiredSS.ledger("유선상품판매").filter((x) => x[ci("상태")] === "변경전번호");
  assert.deepEqual(kept.map((x) => `${x[ci("판매구분")]}:${x[ci("번호")]}:${x[ci("상품")]}`), ["약정갱신:3:GTT"]);
  // 다시 실행 = 거부 (중복 변경 없음)
  assert.equal((await change({ op: "lineRetype", id: legacy.id, version: cur.version, lines: [{ id: ag.id, version: ag.version }] })).status, 409);
  // 이후 등록: 약정갱신 No.3 은 다시 쓰지 않음, 순신규는 5부터
  const next = await add({ 고객명: "다음등록", 접속번호: "0420008023" });
  assert.deepEqual(labels(next), ["인터넷 약정갱신 No.4", "TV 약정갱신 No.5", "GTT 순신규 No.5"]);
  // 실적: 고객 3, 상품 9 그대로
  sales = await getSales();
  const st = wiredStats(sales);
  assert.deepEqual([st.total.received, st.total.units], [3, 9]);
  assert.equal(sumBudget(sales).remaining, -50000 * 2 + 30000 + (200000 + 50000 - 300000), "예산 합계 = 접수별 1번씩");
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore, "무선장표 그대로");
  assert.equal(JSON.stringify(calculateBudget(await list())), e.wirelessBudget, "무선 예산 그대로");
});

test("5) 번호 변경 대상이 아니면 거부 (순수 약정갱신·순신규·4차 등록)", async () => {
  await env();
  const pure = await add({ 고객명: "순수", 접속번호: "0420008031", 상품명: "인터넷, TV", 요금제: "에센스, 모든지" });
  const mixed = await add({ 고객명: "4차혼합", 접속번호: "0420008032" });
  for (const s of [pure, mixed]) {
    const l = s.lines[s.lines.length - 1];
    const r = await change({ op: "lineRetype", id: s.id, version: s.version, lines: [{ id: l.id, version: l.version }] });
    assert.equal(r.status, 409, JSON.stringify(r));
  }
  assert.equal((await change({ op: "lineRetype", id: pure.id, version: 1, lines: [] })).status, 400);
  assert.equal((await change({ op: "lineRetype", id: pure.id, version: 1, lines: [{ id: "x", version: 1 }] })).status, 400);
});
