/*
 * 유선관리 1차 — 화면 API → 유선 Apps Script(wired.gs) → 가짜 "유선 전용" 스프레드시트 (가짜 고객만).
 * 무선 가짜 장표·무선 Apps Script 와 따로 연결해, 유선 작업이 무선 쪽을 건드리지 않는지 함께 확인한다.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list, authed } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import { STAFF_NAMES } from "../harness/staff.ts";
import { FakeWiredSpreadsheet, connectWired, makeWiredGas, WIRED_URL } from "../harness/wired.ts";
import { GET as salesGET, POST as salesPOST } from "@/app/api/wired/sales/route";
import { POST as changePOST } from "@/app/api/wired/change/route";
import { GET as historyGET } from "@/app/api/wired/history/route";
import { calculateBudget } from "@/lib/budget";
import { parseWiredReports } from "@/lib/wired/report";
import { saleBudget, sumBudget, wiredStats } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";

const S = STAFF_NAMES[0];
const json = async (r: Response) => ({ status: r.status, ...((await r.json()) as Record<string, unknown>) });
const getSales = async () => json(await salesGET(authed("/api/wired/sales")));
const postSales = async (body: unknown) => json(await salesPOST(authed("/api/wired/sales", { method: "POST", body: JSON.stringify(body) })));
const change = async (body: unknown) => json(await changePOST(authed("/api/wired/change", { method: "POST", body: JSON.stringify(body) })));
let rq = 0;
const rid = () => `req-wired-${String(++rq).padStart(6, "0")}`;

/** 시험 시계 2026-10-13 → 10월 접수 */
function wiredReport(o: Record<string, string> = {}) {
  const v = {
    고객명: "유선가짜고객",
    접속번호: "0420001234",
    판매자: S,
    상품명: "인터넷+TV",
    접수일: "10.10",
    개통일: "10.15",
    요금제: "인터넷: 기가 / TV: 베이직",
    고객혜택: "10만",
    고객혜택번호: "00777",
    "확보금액(KOS제외)": "300,000",
    "그외(스팟제외)": "유선 특별정책 / 100,000원",
    "충청정책(스팟)": "충청3 / 50,000",
    동판: "신동",
    점장관리: "기존 인터넷 해지 위약금 확인 필요.\n설치 후 고객 연락 요청.",
    ...o,
  };
  return ["[KT플라자 유성점 유선 판매보고]", ...Object.entries(v).map(([k, x]) => `${k}: ${x}`)].join("\n");
}
const fieldsOf = (o: Record<string, string> = {}) => parseWiredReports(wiredReport(o), "2026-10-13", STAFF_NAMES)[0].fields;

async function env() {
  const { ss, gas } = setup();
  // 무선 판매 1건 (유선 작업 뒤에도 그대로인지 보려고)
  await register(report(PEOPLE[0].name, PEOPLE[0].ctn));
  const wiredSS = new FakeWiredSpreadsheet();
  const wired = makeWiredGas(wiredSS);
  const link = connectWired(wired, gas);
  const wirelessBefore = JSON.stringify(ss.month().rows);
  const wirelessBudget = JSON.stringify(calculateBudget(await list()));
  link.wirelessCalls.length = 0;
  return { ss, gas, wiredSS, wired, link, wirelessBefore, wirelessBudget };
}

test("1) 등록: 유선 전용 시트에만 1행, 접속번호·고객혜택번호 앞자리 0·날짜 글자 그대로, 점장관리 원문, 무선장표 불변", async () => {
  const e = await env();
  const r = await postSales({ items: [{ requestId: rid(), sale: fieldsOf() }] });
  assert.equal(r.status, 200, JSON.stringify(r));
  const saved = (r.results as { sale: WiredSale }[])[0].sale;
  assert.equal(saved.line, "0420001234");
  assert.equal(saved.benefitNo, "00777");
  assert.deepEqual(saved.products, ["인터넷", "TV"]);
  assert.equal(saved.memo, "기존 인터넷 해지 위약금 확인 필요.\n설치 후 고객 연락 요청.");
  assert.deepEqual([saved.kos, saved.otherName, saved.other, saved.spotNo, saved.spot, saved.benefit], [300000, "유선 특별정책", 100000, "충청3", 50000, 100000]);
  assert.deepEqual([saved.opened, saved.memoStatus, saved.version], [false, "미확인", 1]);
  const rows = e.wiredSS.ledger();
  assert.equal(rows.length, 1, "인터넷+TV 도 1행");
  const header = e.wiredSS.getSheetByName("유선판매원장")!.rows[0].map((c) => c.v);
  const col = (h: string) => header.indexOf(h);
  assert.equal(rows[0][col("접속번호")], "0420001234", "장표 칸에 글자로 (숫자로 바뀌어 0 이 사라지지 않음)");
  assert.equal(rows[0][col("고객혜택번호")], "00777");
  assert.equal(rows[0][col("접수일")], "2026-10-10", "날짜 자동 변환 없음");
  assert.equal(rows[0][col("상품")], "인터넷,TV");
  // 무선 쪽: 장표·예산 그대로, 업무 요청 없음 (로그인 확인만)
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore);
  assert.equal(JSON.stringify(calculateBudget(await list())), e.wirelessBudget);
  assert.ok(e.link.wirelessCalls.filter((c) => !String(c.action).startsWith("auth-")).length <= 1, "무선 쪽은 위 list() 조회뿐");
  assert.ok(!e.wiredSS.getSheetByName("10월"), "유선 문서에 무선 시트 없음");
});

test("2) 중복 등록 방지: 같은 요청 ID 재전송 = 새 행 없음, 한 번에 같은 ID 두 개 = 거부", async () => {
  const e = await env();
  const id = rid();
  const a = await postSales({ items: [{ requestId: id, sale: fieldsOf() }] });
  const b = await postSales({ items: [{ requestId: id, sale: fieldsOf() }] });
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal((b.results as { duplicate: boolean }[])[0].duplicate, true);
  assert.equal(e.wiredSS.ledger().length, 1);
  const twice = await postSales({ items: [{ requestId: "req-same-000001", sale: fieldsOf() }, { requestId: "req-same-000001", sale: fieldsOf({ 고객명: "다른" }) }] });
  assert.equal(twice.status, 400);
  assert.equal(e.wiredSS.ledger().length, 1);
});

test("3) 잘못된 입력은 아무것도 저장하지 않음 (필수값·날짜·금액·판매자·여러 건 중 하나라도)", async () => {
  const e = await env();
  const good = fieldsOf();
  const cases = [
    { ...good, line: "" },
    { ...good, receivedAt: "2026-02-30" },
    { ...good, scheduledAt: "2026-10-01" },
    { ...good, benefit: -1 },
    { ...good, kos: 1.5 },
    { ...good, seller: "없는직원" },
    { ...good, products: [] },
    { ...good, other: 1000, otherName: "" },
  ];
  for (const sale of cases) {
    const r = await postSales({ items: [{ requestId: rid(), sale }] });
    assert.equal(r.status, 400, JSON.stringify(sale).slice(0, 80));
  }
  const mixed = await postSales({ items: [{ requestId: rid(), sale: good }, { requestId: rid(), sale: { ...good, line: "abc" } }] });
  assert.equal(mixed.status, 400);
  assert.equal(e.wiredSS.ledger().length, 0);
});

async function oneSale(e: Awaited<ReturnType<typeof env>>, o: Record<string, string> = {}) {
  const r = await postSales({ items: [{ requestId: rid(), sale: fieldsOf(o) }] });
  assert.equal(r.status, 200, JSON.stringify(r));
  return (r.results as { sale: WiredSale }[])[0].sale;
}

test("4) 개통 완료 체크·해제·예정일 변경 + 이력, 예정/확정 예산 자동 이동", async () => {
  const e = await env();
  const s = await oneSale(e);
  const done = await change({ op: "open", id: s.id, version: 1, done: true });
  assert.equal(done.status, 200, JSON.stringify(done));
  const s2 = done.sale as WiredSale;
  assert.deepEqual([s2.opened, s2.version, s2.openedBy], [true, 2, "관리자"]);
  assert.ok(s2.openedAt.startsWith("2026-10-13"));
  const all = (await getSales()).sales as WiredSale[];
  assert.equal(sumBudget(all.filter((x) => x.opened)).remaining, saleBudget(s).remaining, "확정예산으로");
  assert.equal(sumBudget(all.filter((x) => !x.opened)).count, 0);
  const undo = await change({ op: "open", id: s.id, version: 2, done: false });
  assert.equal((undo.sale as WiredSale).opened, false);
  const re = await change({ op: "schedule", id: s.id, version: 3, date: "2026-10-20" });
  assert.equal((re.sale as WiredSale).scheduledAt, "2026-10-20");
  const tooEarly = await change({ op: "schedule", id: s.id, version: 4, date: "2026-10-01" });
  assert.equal(tooEarly.status, 409);
  const h = await json(await historyGET(authed(`/api/wired/history?id=${s.id}`)));
  const acts = (h.history as { action: string; before: string; after: string }[]).map((x) => `${x.action}:${x.before}→${x.after}`);
  assert.equal(acts.length, 3);
  assert.ok(acts[0].startsWith("개통 완료:미완료→완료"));
  assert.ok(acts[1].startsWith("개통 완료 해제:완료"));
  assert.equal(acts[2], "개통 예정일 변경:2026-10-15→2026-10-20");
});

test("5) 동시 수정 충돌: 화면이 본 버전과 다르면 거부 (덮어쓰지 않음)", async () => {
  const e = await env();
  const s = await oneSale(e);
  assert.equal((await change({ op: "memo", id: s.id, version: 1, status: "확인" })).status, 200);
  const stale = await change({ op: "open", id: s.id, version: 1, done: true });
  assert.equal(stale.status, 409);
  assert.equal(stale.conflict, true);
  const now = ((await getSales()).sales as WiredSale[])[0];
  assert.deepEqual([now.opened, now.memoStatus, now.version], [false, "확인", 2]);
});

test("6) 점장관리: 상태 미확인→확인→처리완료 (원문 그대로, 개통과 독립), 이력", async () => {
  const e = await env();
  const s = await oneSale(e);
  const a = await change({ op: "open", id: s.id, version: 1, done: true });
  assert.equal((a.sale as WiredSale).memoStatus, "미확인", "개통 완료해도 점장관리는 그대로");
  await change({ op: "memo", id: s.id, version: 2, status: "확인" });
  const c = await change({ op: "memo", id: s.id, version: 3, status: "처리완료" });
  const cs = c.sale as WiredSale;
  assert.equal(cs.memoStatus, "처리완료");
  assert.equal(cs.memo, "기존 인터넷 해지 위약금 확인 필요.\n설치 후 고객 연락 요청.");
  assert.equal(cs.opened, true);
  // 처리완료도 목록에 남음
  assert.equal(((await getSales()).sales as WiredSale[]).length, 1);
  const bad = await change({ op: "memo", id: s.id, version: 4, status: "삭제" });
  assert.equal(bad.status, 400);
  const h = await json(await historyGET(authed(`/api/wired/history?id=${s.id}`)));
  assert.deepEqual((h.history as { kind: string; after: string }[]).filter((x) => x.kind === "점장관리").map((x) => x.after), ["확인", "처리완료"]);
});

test("7) 예산 수정: 4항목 변경·전후 이력, 잔여예산 재계산, 무선 예산 불변, 정책명 없는 그외 금액 거부", async () => {
  const e = await env();
  const s = await oneSale(e);
  assert.equal(saleBudget(s).remaining, 300000 + 100000 + 50000 - 100000);
  const r = await change({ op: "budget", id: s.id, version: 1, kos: 250000, otherName: "유선 특별정책2", other: 120000, spotNo: "충청5", spot: 0, benefit: 150000 });
  assert.equal(r.status, 200, JSON.stringify(r));
  const s2 = r.sale as WiredSale;
  assert.equal(saleBudget(s2).remaining, 250000 + 120000 + 0 - 150000);
  const h = await json(await historyGET(authed(`/api/wired/history?id=${s.id}`)));
  const b = (h.history as { kind: string; before: string; after: string }[]).find((x) => x.kind === "예산")!;
  assert.ok(b.before.includes("확보(KOS제외) 300000") && b.before.includes("고객혜택 100000"));
  assert.ok(b.after.includes("확보(KOS제외) 250000") && b.after.includes("[유선 특별정책2] 120000") && b.after.includes("[충청5] 0"));
  assert.ok(!b.before.includes("0420001234") && !b.before.includes("유선가짜고객"), "이력에 접속번호·고객명 없음");
  assert.equal((await change({ op: "budget", id: s.id, version: 2, kos: 1, otherName: "", other: 5, spotNo: "", spot: 0, benefit: 0 })).status, 400);
  assert.equal((await change({ op: "budget", id: s.id, version: 2, kos: -1, otherName: "", other: 0, spotNo: "", spot: 0, benefit: 0 })).status, 400);
  assert.equal(JSON.stringify(calculateBudget(await list())), e.wirelessBudget, "무선 예산 그대로");
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore, "무선장표 그대로");
});

test("8) 실적: 인터넷+TV 고객은 접수 1건, 상품별은 각각", async () => {
  const e = await env();
  await oneSale(e);
  await oneSale(e, { 고객명: "둘째", 접속번호: "0420009999", 상품명: "GTT" });
  const st = wiredStats((await getSales()).sales as WiredSale[]);
  assert.equal(st.total.received, 2);
  assert.deepEqual(st.total.products, { 인터넷: 1, TV: 1, 추가TV: 0, GTT: 1 });
});

test("9) 저장소 보호: 무선장표 문서·무선 주소를 유선에 연결하면 거부, 설정 없으면 503, 다른 곳 응답은 받지 않음", async () => {
  const e = await env();
  // 무선장표처럼 보이는 문서를 유선 저장소로 연결
  const looksWireless = new FakeWiredSpreadsheet();
  looksWireless.insertSheet("무선장표 양식");
  const wrong = makeWiredGas(new FakeWiredSpreadsheet(), { openTarget: looksWireless });
  connectWired(wrong, e.gas);
  const r = await postSales({ items: [{ requestId: rid(), sale: fieldsOf() }] });
  assert.equal(r.status, 207);
  assert.match(String((r.results as { message: string }[])[0].message), /무선장표/);
  assert.equal(looksWireless.getSheetByName("유선판매원장"), null, "아무것도 만들지 않음");
  // 무선 Apps Script 주소를 유선 주소로 잘못 넣은 경우
  const keep = process.env.WIRED_APPS_SCRIPT_URL;
  process.env.WIRED_APPS_SCRIPT_URL = process.env.APPS_SCRIPT_URL;
  const same = await getSales();
  assert.equal(same.status, 503);
  delete process.env.WIRED_APPS_SCRIPT_URL;
  assert.equal((await getSales()).status, 503);
  process.env.WIRED_APPS_SCRIPT_URL = keep;
  // 유선 주소에서 무선 Apps Script 가 응답하면(handler 다름) 받지 않음
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const { secret: _s, ...b } = JSON.parse(String(init.body));
    return Response.json(String(url) === WIRED_URL ? { ok: true, sales: [] } : e.gas.doPost(b));
  }) as typeof fetch;
  assert.equal((await getSales()).status, 502);
});

test("10) 로그인 없이는 유선 조회·등록·변경·이력 모두 거부, 유선 요청이 Apps Script 로 가지 않음", async () => {
  const e = await env();
  const before = e.wired.calls.length;
  const anon = (url: string, init: RequestInit = {}) => new Request(new URL(url, "https://wireless.test"), { ...init, headers: { origin: "https://wireless.test" } });
  assert.equal((await salesGET(anon("/api/wired/sales"))).status, 401);
  assert.equal((await salesPOST(anon("/api/wired/sales", { method: "POST", body: "{}" }))).status, 401);
  assert.equal((await changePOST(anon("/api/wired/change", { method: "POST", body: "{}" }))).status, 401);
  assert.equal((await historyGET(anon("/api/wired/history?id=w-00000000-0000"))).status, 401);
  assert.equal(e.wired.calls.length, before);
});
