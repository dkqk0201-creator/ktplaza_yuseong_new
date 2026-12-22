/*
 * 유선관리 5차 — 판매 수정·소프트 삭제·복구·작업기록(부분 실패 되돌리기).
 * 가짜 "유선 전용" 스프레드시트 + 가짜 고객만 (무선 가짜 장표·예산 불변도 함께 확인).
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
import { POST as spotPOST } from "@/app/api/wired/spot/route";
import { GET as historyGET } from "@/app/api/wired/history/route";
import { calculateBudget } from "@/lib/budget";
import { parseWiredReports } from "@/lib/wired/report";
import { applyFilter, monthRange, saleBudget, spotGroups, sumBudget, unitsOf, wiredStats, dongpanTotals } from "@/lib/wired/calc";
import type { WiredDeletedSale, WiredSale } from "@/lib/wired/types";

const S = STAFF_NAMES[0];
import { activeStaffNames } from "@/lib/data/staff-list";
const S2 = activeStaffNames("2026-12").find((n) => n !== S)!;
const json = async (r: Response) => ({ status: r.status, ...((await r.json()) as Record<string, unknown>) });
const all = async () => (await json(await salesGET(authed("/api/wired/sales")))) as unknown as { sales: WiredSale[]; deleted: WiredDeletedSale[]; incomplete: { opId: string; saleId: string }[] };
const getSales = async () => (await all()).sales;
const change = async (body: unknown) => json(await changePOST(authed("/api/wired/change", { method: "POST", body: JSON.stringify(body) })));
const edit = async (body: unknown) => json(await editPOST(authed("/api/wired/edit", { method: "POST", body: JSON.stringify(body) })));
let rq = 0;
const rid = () => `req-v5-${String(++rq).padStart(6, "0")}`;
const labels = (s: WiredSale) => s.lines.map((l) => `${l.product} ${l.saleType} No.${l.no}`);

function rep(o: Record<string, string> = {}) {
  const v = {
    판매구분: "약정갱신", 고객명: "오가짜", 접속번호: "0420005001", 판매자: S, 상품명: "인터넷, TV, GTT", 접수일: "12.01", 개통일: "12.07",
    요금제: "에센스, 모든지, 에센스", 고객혜택: "300,000원", 고객혜택번호: "", "확보금액(KOS제외)": "200,000", "그외(스팟제외)": "50,000",
    "그외 정책명": "정책가", 동판: "약동", 점장관리: "5차 확인", ...o,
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
/** 판매 → 수정 요청 본문 (기본값 = 그대로) */
function body(s: WiredSale, o: Partial<Record<string, unknown>> = {}, lines?: { id: string | null; version: number }[]) {
  const sale = {
    saleType: s.saleType, customer: s.customer, line: s.line, seller: s.seller, products: s.lines.length ? s.lines.map((l) => l.product) : s.products,
    plans: s.lines.length ? s.lines.map((l) => l.plan) : s.products.map(() => ""), receivedAt: s.receivedAt, scheduledAt: s.scheduledAt, plan: s.plan,
    benefit: s.benefit, benefitNo: s.benefitNo, kos: s.kos, otherName: s.otherName, other: s.other, spotNo: s.spotNo, spot: s.spot, dongpan: s.dongpan, memo: s.memo,
    ...((o.sale as object) ?? {}),
  };
  const { sale: _x, ...rest } = o;
  return { op: "edit", requestId: rid(), id: s.id, version: s.version, sale, lines: lines ?? s.lines.map((l) => ({ id: l.id, version: l.version })), sellerUnchanged: false, dryRun: false, ...rest };
}

test("1~5·9·12) 고객명·접속번호·판매자·접수일 같은 달·예정일·요금제·금액 수정: 번호·상품ID 그대로, 예산 재계산, 이력", async () => {
  const e = await env();
  const s = await add();
  const ids = s.lines.map((l) => l.id);
  const plans = ["에센스", "베이직", "에센스"];
  const dry = await edit({ ...body(s, { sale: { customer: "오가짜수정", line: "0420005999", seller: S2, receivedAt: "2026-12-03", scheduledAt: "2026-12-09", plans, benefit: 250000, kos: 220000, other: 40000, otherName: "정책가, 정책나" } }), dryRun: true });
  assert.equal(dry.status, 200, JSON.stringify(dry));
  const plan = dry.plan as { changes: { label: string; before: unknown; after: unknown }[]; lines: { action: string; from: string; to: string }[] };
  assert.deepEqual(plan.changes.map((c) => c.label), ["고객명", "접속번호", "판매자", "접수일", "개통 예정일", "고객혜택", "확보금액(KOS제외)", "그외(스팟제외)", "그외 정책명"]);
  assert.deepEqual(plan.lines.map((l) => l.action), ["keep", "plan", "keep"], "TV 요금제만 바뀜, 같은 달이라 번호 그대로");
  assert.equal(JSON.stringify((await getSales())[0]), JSON.stringify(s), "미리보기는 저장 안 함");
  const r = await edit(body(s, { sale: { customer: "오가짜수정", line: "0420005999", seller: S2, receivedAt: "2026-12-03", scheduledAt: "2026-12-09", plans, benefit: 250000, kos: 220000, other: 40000, otherName: "정책가, 정책나" } }));
  assert.equal(r.status, 200, JSON.stringify(r));
  const a = r.sale as WiredSale;
  assert.deepEqual([a.customer, a.line, a.seller, a.receivedAt, a.scheduledAt, a.benefit, a.kos, a.other, a.otherName, a.version], ["오가짜수정", "0420005999", S2, "2026-12-03", "2026-12-09", 250000, 220000, 40000, "정책가, 정책나", 2]);
  assert.deepEqual(a.lines.map((l) => l.id), ids, "상품 ID 그대로");
  assert.deepEqual(labels(a), ["인터넷 약정갱신 No.1", "TV 약정갱신 No.2", "GTT 순신규 No.1"], "번호 그대로");
  assert.deepEqual(a.lines.map((l) => l.plan), plans);
  assert.equal(saleBudget(a).remaining, 220000 + 40000 - 250000, "잔여 10,000");
  assert.equal(e.wiredSS.ledger().length, 1, "접수 행 1개 그대로 (새로 만들지 않음)");
  const h = await json(await historyGET(authed(`/api/wired/history?id=${s.id}`)));
  const hx = (h.history as { kind: string; action: string; before: string }[]).filter((x) => x.kind === "판매");
  assert.equal(hx.length, 1);
  assert.match(hx[0].before, /고객혜택 300000→250000/);
  assert.match(hx[0].before, /TV 요금제 모든지→베이직/);
  // 같은 요청 다시 = 중복 처리 안 함, 옛 버전 = 충돌, 바뀐 것 없음 = 거부
  const again = await edit({ ...body(s, { sale: { customer: "또" } }), requestId: (r as unknown as { requestId?: string }).requestId ?? "req-v5-dup000" });
  assert.equal(again.status, 409, "옛 버전은 충돌");
  assert.equal((await edit(body(a))).status, 409, "바뀐 내용 없음");
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore, "무선장표 그대로");
});

test("12·15) 같은 요청ID 재전송은 다시 저장하지 않음 (중복 클릭)", async () => {
  await env();
  const s = await add();
  const b = body(s, { sale: { memo: "한 번만" } });
  const r1 = await edit(b);
  const r2 = await edit(b);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r2.duplicate, true);
  assert.equal((r2.sale as WiredSale).version, 2, "두 번 반영되지 않음");
});

test("6·7·8) 상품 추가·제거·판매구분 변경·접수월 변경: 번호 재발급, 옛 번호 보존·재사용 안 함, GTT 는 순신규", async () => {
  const e = await env();
  await add({ 판매구분: "순신규", 고객명: "다른순신규", 접속번호: "0420005010" }); // 12월 순신규 1~3
  const s = await add(); // 인터넷 약갱1, TV 약갱2, GTT 순신규4
  assert.deepEqual(labels(s), ["인터넷 약정갱신 No.1", "TV 약정갱신 No.2", "GTT 순신규 No.4"]);
  const [inet, tv, gtt] = s.lines;
  // TV 제거 + 추가TV 추가
  const r1 = await edit(body(s, { sale: { products: ["인터넷", "GTT", "추가TV"], plans: ["에센스", "에센스", "추가"] } }, [{ id: inet.id, version: 1 }, { id: gtt.id, version: 1 }, { id: null, version: 0 }]));
  assert.equal(r1.status, 200, JSON.stringify(r1));
  const a = r1.sale as WiredSale;
  assert.deepEqual(labels(a), ["인터넷 약정갱신 No.1", "GTT 순신규 No.4", "추가TV 약정갱신 No.3"], "TV No.2 는 보존(재사용 안 함), 추가TV 새 번호");
  // 판매구분 약정갱신 → 순신규: 인터넷·추가TV 순신규 새 번호, GTT 는 그대로 순신규 No.4
  const dry = await edit({ ...body(a, { sale: { saleType: "순신규" } }), dryRun: true });
  const pl = (dry.plan as { lines: { action: string; product: string; from: string; to: string }[] }).lines;
  assert.deepEqual(pl.map((x) => `${x.product}:${x.action}:${x.from}→${x.to}`), [
    "인터넷:renumber:약정갱신 No.1 (2026-12)→순신규 No.5 (2026-12)",
    "GTT:keep:순신규 No.4 (2026-12)→순신규 No.4 (2026-12)",
    "추가TV:renumber:약정갱신 No.3 (2026-12)→순신규 No.6 (2026-12)",
  ], "저장 전 번호 미리보기");
  const r2 = await edit(body(a, { sale: { saleType: "순신규" } }));
  const b = r2.sale as WiredSale;
  assert.deepEqual(labels(b), ["인터넷 순신규 No.5", "GTT 순신규 No.4", "추가TV 순신규 No.6"]);
  assert.deepEqual(b.lines.map((l) => l.id), a.lines.map((l) => l.id), "상품 ID 유지");
  assert.deepEqual(unitsOf(b).map((u) => u.target), [true, true, true], "순신규 → 모두 개통 대상");
  // 접수월 변경 12월 → 11월: 11월 번호로 재발급
  const r3 = await edit(body(b, { sale: { receivedAt: "2026-11-28", scheduledAt: "2026-12-07" } }));
  const c = r3.sale as WiredSale;
  assert.deepEqual(labels(c), ["인터넷 순신규 No.1", "GTT 순신규 No.2", "추가TV 순신규 No.3"]);
  assert.deepEqual(c.lines.map((l) => l.month), ["2026-11", "2026-11", "2026-11"]);
  // 12월 새 등록: 순신규 7 부터, 약정갱신 4 부터 (옛 번호 재사용 안 함)
  const n = await add({ 고객명: "다음", 접속번호: "0420005011" });
  assert.deepEqual(labels(n), ["인터넷 약정갱신 No.4", "TV 약정갱신 No.5", "GTT 순신규 No.7"]);
  // 실적·필터
  const sales = await getSales();
  const dec = applyFilter(sales, { ...monthRange("2026-12"), seller: "" });
  const nov = applyFilter(sales, { ...monthRange("2026-11"), seller: "" });
  assert.deepEqual([dec.length, wiredStats(dec).total.units, nov.length, wiredStats(nov).total.units], [2, 6, 1, 3]);
  const used = sales.flatMap((x) => x.lines.map((l) => `${l.month}/${l.saleType}/${l.no}`));
  assert.equal(new Set(used).size, used.length, "번호 중복 없음");
  const ci = (h: string) => e.wiredSS.col("유선상품판매", h);
  const st = e.wiredSS.ledger("유선상품판매").map((x) => x[ci("상태")]);
  assert.deepEqual([st.filter((x) => x === "취소").length, st.filter((x) => x === "변경전번호").length], [1, 5], "TV 제거=취소 1, 번호 바뀐 옛 번호 보존 5");
});

test("6) 개통 완료된 상품은 제거 불가, 상품 종류 변경 불가 (제거 후 추가)", async () => {
  await env();
  const s = await add({ 판매구분: "순신규" });
  const op = await change({ op: "lineOpen", id: s.id, lineId: s.lines[0].id, version: 1, done: true });
  const cur = (op.sale as WiredSale);
  const r = await edit(body(cur, { sale: { products: ["TV", "GTT"], plans: ["모든지", "에센스"] } }, [{ id: cur.lines[1].id, version: 1 }, { id: cur.lines[2].id, version: 1 }]));
  assert.equal(r.status, 409);
  assert.match(String(r.message), /개통 완료 상태라 제거할 수 없습니다/);
  const r2 = await edit(body(cur, { sale: { products: ["TV", "TV", "GTT"] } }));
  assert.equal(r2.status, 409);
  assert.match(String(r2.message), /상품 종류는 바꿀 수 없습니다/);
  // 개통 완료 상품의 요금제만 바꾸는 것은 가능, 완료 상태 유지
  const r3 = await edit(body(cur, { sale: { plans: ["프리미엄", "모든지", "에센스"] } }));
  assert.equal(r3.status, 200);
  assert.equal((r3.sale as WiredSale).lines[0].opened, true);
  // 동시 수정: 화면이 본 상품 버전이 다르면 거부
  const stale = await edit(body(s, { sale: { memo: "x" } }));
  assert.equal(stale.status, 409);
});

test("14) 확정 규칙 유지: 약정갱신 직접 확정 → GTT 추가하면 확정 해제(개통 기준), GTT 제거하면 확정 대기", async () => {
  await env();
  const pure = await add({ 상품명: "인터넷, TV", 요금제: "에센스, 모든지" });
  const c = (await change({ op: "renewConfirm", id: pure.id, version: 1, done: true })).sale as WiredSale;
  assert.equal(c.opened, true);
  const dry = await edit({ ...body(c, { sale: { products: ["인터넷", "TV", "GTT"], plans: ["에센스", "모든지", "에센스"] } }, [...c.lines.map((l) => ({ id: l.id, version: l.version })), { id: null, version: 0 }]), dryRun: true });
  assert.match((dry.plan as { notes: string[] }).notes.join(), /직접 확정이 해제/);
  const r = await edit(body(c, { sale: { products: ["인터넷", "TV", "GTT"], plans: ["에센스", "모든지", "에센스"] } }, [...c.lines.map((l) => ({ id: l.id, version: l.version })), { id: null, version: 0 }]));
  const a = r.sale as WiredSale;
  assert.deepEqual([a.opened, a.renewConfirmed, labels(a)[2]], [false, false, "GTT 순신규 No.1"]);
  const gtt = a.lines[2];
  const b = (await edit(body(a, { sale: { products: ["인터넷", "TV"], plans: ["에센스", "모든지"] } }, a.lines.slice(0, 2).map((l) => ({ id: l.id, version: l.version }))))).sale as WiredSale;
  assert.deepEqual([b.opened, b.renewConfirmed, b.lines.length], [false, false, 2], "다시 GTT 없는 약정갱신 = 확정 대기");
  assert.ok(!b.lines.some((l) => l.id === gtt.id));
});

test("10·11·13) 삭제(2단계·사유)·실적/예산/개통/충청 제외 → 삭제된 판매 보기 → 복구(중복 없이 다시 포함)", async () => {
  const e = await env();
  const keep = await add({ 판매구분: "순신규", 고객명: "남는판매", 접속번호: "0420005020", 고객혜택: "100,000원" });
  const s = await add({ 고객명: "지울판매", 접속번호: "0420005021" });
  const sp = await json(await spotPOST(authed("/api/wired/spot", { method: "POST", body: JSON.stringify({ op: "spotAdd", batchId: "wb-v5test-000001", spotNo: "충청5", amount: 30000, targets: [s.id, keep.id] }) })));
  assert.equal(sp.status, 200);
  let sales = await getSales();
  const before = sumBudget(sales);
  const cur = sales.find((x) => x.id === s.id)!;
  const dry = await edit({ op: "delete", requestId: rid(), id: s.id, version: cur.version, reason: "중복 등록", dryRun: true });
  assert.equal(dry.status, 200);
  const imp = dry.impact as { lines: string[]; spotEntries: number; spotAmount: number; remaining: number };
  assert.deepEqual([imp.lines.length, imp.spotEntries, imp.spotAmount, imp.remaining], [3, 1, 30000, 200000 + 50000 + 30000 - 300000]);
  assert.equal((await getSales()).length, 2, "미리보기는 삭제 안 함");
  // 2026-11-30: 삭제 사유 입력은 없어짐 (빈 사유도 거부하지 않음 — 아래는 기존 화면처럼 사유를 보낸 경우). 사유 없는 삭제는 39-wired-month-staff 에서
  assert.equal((await edit({ op: "delete", requestId: rid(), id: s.id, version: cur.version, reason: "x".repeat(201) })).status, 400, "사유 200자 초과는 거부");
  const d = await edit({ op: "delete", requestId: rid(), id: s.id, version: cur.version, reason: "중복 등록" });
  assert.equal(d.status, 200, JSON.stringify(d));
  const after = await all();
  sales = after.sales;
  assert.deepEqual(sales.map((x) => x.id), [keep.id], "판매내역에서 빠짐");
  assert.equal(sumBudget(sales).remaining, before.remaining - (200000 + 50000 + 30000 - 300000), "예산에서 그 판매 기여분만 빠짐");
  assert.equal(wiredStats(sales).total.units, 3);
  assert.equal(sales.flatMap(unitsOf).filter((u) => u.target).length, 3, "개통관리에서 빠짐");
  assert.deepEqual(spotGroups(sales).map((g) => [g.spotNo, g.amount, g.sales.length]), [["충청5", 30000, 1]], "충청 합계에서 빠짐 (등록은 보존)");
  assert.equal(after.deleted.length, 1);
  const del = after.deleted[0];
  assert.deepEqual([del.sale.customer, del.reason, del.deletedBy, labels(del.sale).length, del.sale.spotEntries.length], ["지울판매", "중복 등록", "관리자", 3, 1]);
  assert.ok(del.deletedAt.length > 0);
  assert.equal(e.wiredSS.ledger().length, 2, "장표 행은 지우지 않음");
  const ci = (h: string) => e.wiredSS.col("유선판매원장", h);
  assert.deepEqual(e.wiredSS.ledger().map((x) => x[ci("상태")]), ["사용", "삭제"]);
  // 삭제된 판매는 다른 작업 거부
  assert.equal((await change({ op: "memo", id: s.id, version: del.sale.version, status: "확인" })).status, 409);
  // 새 등록 번호는 삭제된 번호를 다시 쓰지 않음
  const n = await add({ 고객명: "다음", 접속번호: "0420005022" });
  assert.deepEqual(labels(n), ["인터넷 약정갱신 No.3", "TV 약정갱신 No.4", "GTT 순신규 No.5"]);
  // 복구
  const rs = await edit({ op: "restore", requestId: rid(), id: s.id, version: del.sale.version });
  assert.equal(rs.status, 200, JSON.stringify(rs));
  const back = await all();
  assert.equal(back.deleted.length, 0);
  assert.equal(back.sales.length, 3);
  const restored = back.sales.find((x) => x.id === s.id)!;
  assert.deepEqual(labels(restored), labels(s), "번호 그대로 복구");
  assert.deepEqual(restored.lines.map((l) => l.id), s.lines.map((l) => l.id));
  assert.equal(restored.spotEntries.length, 1, "충청 연결 그대로");
  assert.equal(sumBudget(back.sales).remaining, before.remaining + saleBudget(n).remaining, "복구 = 다시 한 번만 포함");
  const h = await json(await historyGET(authed(`/api/wired/history?id=${s.id}`)));
  assert.deepEqual((h.history as { kind: string; action: string }[]).filter((x) => x.kind === "판매").map((x) => x.action), ["판매 삭제", "판매 복구"]);
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore, "무선장표 그대로");
  assert.equal(JSON.stringify(calculateBudget(await list())), e.wirelessBudget, "무선 예산 그대로");
});

test("10) 개통 완료·약정갱신 확정된 판매는 삭제 차단 (사유 안내)", async () => {
  await env();
  const s = await add({ 판매구분: "순신규" });
  const o = (await change({ op: "lineOpen", id: s.id, lineId: s.lines[0].id, version: 1, done: true })).sale as WiredSale;
  const r = await edit({ op: "delete", requestId: rid(), id: s.id, version: o.version, reason: "x", dryRun: true });
  assert.equal(r.status, 409);
  assert.match(String(r.message), /개통 완료된 상품/);
  const pure = await add({ 고객명: "순수", 접속번호: "0420005031", 상품명: "인터넷, TV", 요금제: "에센스, 모든지" });
  await change({ op: "renewConfirm", id: pure.id, version: 1, done: true });
  const r2 = await edit({ op: "delete", requestId: rid(), id: pure.id, version: 2, reason: "x" });
  assert.equal(r2.status, 409);
  assert.match(String(r2.message), /확정 해제/);
});

test("15) 복구 시 번호 충돌이면 덮어쓰지 않고 거부", async () => {
  const e = await env();
  const s = await add({ 판매구분: "순신규" });
  const d = await edit({ op: "delete", requestId: rid(), id: s.id, version: 1, reason: "테스트" });
  assert.equal(d.status, 200);
  // 장표를 손으로 고쳐 다른 판매가 같은 번호를 쓰게 된 상황 (가짜 장표)
  const other = await add({ 판매구분: "순신규", 고객명: "충돌", 접속번호: "0420005040" });
  const sh = e.wiredSS.sheets.get("유선상품판매")!;
  const c = (h: string) => e.wiredSS.col("유선상품판매", h) + 1;
  for (let r = 2; r <= sh.getLastRow(); r++) if (sh.peek(r, c("판매ID")) === other.id && sh.peek(r, c("상품")) === "인터넷") sh.cell(r, c("번호")).v = "1";
  const rs = await edit({ op: "restore", requestId: rid(), id: s.id, version: 2 });
  assert.equal(rs.status, 409);
  assert.match(String(rs.message), /겹쳐 복구하지 않았습니다/);
  assert.equal((await all()).deleted.length, 1, "그대로 삭제 상태");
});

test("7·15) 중간 실패: 작업기록 진행중으로 남고 목록에 표시 → 되돌리기로 변경 전 상태 복원", async () => {
  const e = await env();
  const s = await add();
  const ledger0 = JSON.stringify(e.wiredSS.ledger());
  const lines0 = JSON.stringify(e.wiredSS.ledger("유선상품판매"));
  // 접수 행 쓰기만 실패하게 (상품 행은 이미 바뀐 뒤)
  const sh = e.wiredSS.sheets.get("유선판매원장")!;
  const orig = sh.getRange.bind(sh);
  let fail = true;
  sh.getRange = ((r: number, c: number, nr?: number, nc?: number) => {
    const rg = orig(r, c, nr, nc);
    if (fail && r === 2 && c === 1 && nc && nc > 20) return { ...rg, setValues: () => { fail = false; throw new Error("테스트: 쓰기 실패"); } };
    return rg;
  }) as typeof sh.getRange;
  const r = await edit(body(s, { sale: { saleType: "순신규", benefit: 1 } }));
  assert.notEqual(r.status, 200);
  assert.notEqual(JSON.stringify(e.wiredSS.ledger("유선상품판매")), lines0, "상품 행은 일부 바뀐 상태");
  const a = await all();
  assert.equal(a.incomplete.length, 1, "끝나지 않은 작업 표시");
  assert.equal(a.incomplete[0].saleId, s.id);
  // 진행중 작업이 있으면 그 판매의 다른 수정은 막음
  assert.equal((await edit(body(s, { sale: { memo: "x" } }))).status, 409);
  const rv = await edit({ op: "journalRevert", opId: a.incomplete[0].opId });
  assert.equal(rv.status, 200, JSON.stringify(rv));
  assert.equal(JSON.stringify(e.wiredSS.ledger()), ledger0, "접수 행 변경 전 그대로");
  const now = (await all());
  assert.equal(now.incomplete.length, 0);
  assert.deepEqual(labels(now.sales[0]), labels(s), "상품 번호 변경 전으로");
  assert.deepEqual(now.sales[0].lines.map((l) => l.id), s.lines.map((l) => l.id));
  const ok = await edit(body(now.sales[0], { sale: { memo: "되돌린 뒤 정상 수정" } }));
  assert.equal(ok.status, 200, "되돌린 뒤 다시 수정 가능");
});

test("이전 등록(1차, 번호 없음): 고객정보·금액만 수정, 상품·구분 변경 거부", async () => {
  await env();
  const s = await add();
  // 1차 모양은 별도 테스트(30번대)에서 다룸 — 여기선 API 입력 검사만
  const bad = await edit({ ...body(s, { sale: { saleType: "" } }) });
  assert.equal(bad.status, 409, "번호 있는 판매를 구분 없음으로 바꿀 수 없음");
});

test("권한: 로그인 없이 수정·삭제·복구 API 거부", async () => {
  await env();
  const s = await add();
  const res = await editPOST(new Request("http://localhost/api/wired/edit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "delete", requestId: rid(), id: s.id, version: 1, reason: "x" }) }));
  assert.ok(res.status === 401 || res.status === 403, String(res.status));
  assert.equal((await getSales()).length, 1);
});

test("동판 건수 등록·조회·수정: 기존 동판 열 사용, 상품 ID·예산·무선 데이터 보존", async () => {
  const e = await env();
  const s = await add({ 동판: "약동", 동판건수: "2" });
  assert.equal(s.dongpan, "약동 2건");
  assert.equal((await getSales())[0].dongpan, "약동 2건");
  assert.equal(dongpanTotals(await getSales()).약동.count, 2);
  const res = await edit(body(s, { sale: { dongpan: "신동 4건" } }));
  assert.equal(res.status, 200, JSON.stringify(res));
  const fresh = (await getSales()).find(x => x.id === s.id)!;
  assert.equal(fresh.dongpan, "신동 4건");
  assert.equal(dongpanTotals(await getSales()).신동.count, 4);
  assert.deepEqual(fresh.lines.map(x => x.id), s.lines.map(x => x.id));
  assert.deepEqual(saleBudget(fresh), saleBudget(s));
  assert.equal(JSON.stringify(e.ss.month().rows), e.wirelessBefore);
});
