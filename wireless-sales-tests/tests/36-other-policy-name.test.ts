/*
 * 무선 예산관리 > 정책 확보 관리 — 그외(스팟제외) 정책명 (2026-11-30). 가짜 시트·가짜 고객만.
 * S열에는 금액만, 정책명은 별도 시트 "그외정책명"(판매당 1행, 판매 ID 또는 식별값 해시로 연결).
 * 정책명만 바꾸면 장표 월 시트·예산 그대로, 금액과 함께 바꾸면 금액만 기존대로 반영. 이력·되돌리기.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { setup, register, report, list, authed } from "../harness/web.ts";
import { PEOPLE } from "../harness/fake-people.ts";
import { colNum as L } from "../harness/formula.ts";
import { kstDate } from "../harness/fake-spreadsheet.ts";
import { POST, GET } from "@/app/api/budget/policy/route";
import { normalizeOtherNames, parseEditItem, toEditItem, type PolicySale } from "@/lib/policy-edit";
import { calculateBudget } from "@/lib/budget";
import type { SheetSale } from "@/lib/sheet-record";

const post = (b: unknown) =>
  POST(authed("/api/budget/policy", { method: "POST", body: JSON.stringify(b) })).then(async (r) => ({ status: r.status, ...(await r.json()) }));
const names = (sheets: string) => GET(authed(`/api/budget/policy?names=${encodeURIComponent(sheets)}`)).then(async (r) => ({ status: r.status, ...(await r.json()) }));
let n = 0;
const rid = () => `req-oname-${String(++n).padStart(6, "0")}`;
const withSheet = (sales: SheetSale[], sheet: string): PolicySale[] => sales.map((s) => ({ ...s, sheet }));

/** 10월: 웹앱 등록 2건(판매 ID 있음) + 11월: 손으로 넣은 과거 판매 2건 (판매 ID 없음, 1건은 No. 없음) */
async function env() {
  const e = setup({ months: ["10월", "11월"] });
  await register(report(PEOPLE[0].name, PEOPLE[0].ctn, { date: "10.29" }), report(PEOPLE[1].name, PEOPLE[1].ctn, { date: "10.30" }));
  const oct = e.ss.month("10월");
  const [a, b] = await list("10월");
  oct.cell(a.row, L("S")).value = 70000;
  oct.cell(b.row, L("S")).value = 100000;
  const nov = e.ss.month("11월");
  const put = (r: number, no: string, date: string, i: number) => {
    nov.cell(r, 2).value = no;
    nov.cell(r, 3).value = kstDate(date);
    nov.cell(r, 4).value = PEOPLE[i].name;
    nov.cell(r, 5).value = PEOPLE[i].ctn;
    nov.cell(r, L("J")).value = "A17";
    nov.cell(r, L("N")).formula = `=SUM(O${r}:T${r})`;
    nov.cell(r, L("S")).value = 30000;
  };
  put(9, "1", "2026-11-02", 2);
  put(10, "", "2026-11-03", 3); // 판매 No. 없는 과거 판매
  nov.cell(10, 3).note = "점장 메모: 기존 셀 메모"; // 기존 메모 (판매 ID 아님)
  return { ...e, oct, nov, a, b };
}
const all = async () => [...withSheet(await list("10월"), "10월"), ...withSheet(await list("11월"), "11월")];
const sheetSnap = (sh: { allText(): string[] }) => sh.allText().join("\n");

test("1·6) 정책명 없는 기존 판매도 정상 조회 (정책명 시트 없음 → 빈 목록, 오류 없음)", async () => {
  const { ss } = await env();
  const r = await names("10월,11월");
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.deepEqual(r.names, []);
  assert.equal(ss.sheets.has("그외정책명"), false, "조회만으로 시트를 만들지 않음");
  assert.equal((await names("운영")).status, 400);
});

test("2·3·4·7) 정책명 입력·여러 개 저장 → S열·월 시트·예산 그대로, 금액은 총액 1번", async () => {
  const { ss, oct, nov, a, b } = await env();
  const octBefore = sheetSnap(oct);
  const novBefore = sheetSnap(nov);
  const budget0 = calculateBudget(await list("10월"));
  const [sa, sb] = (await all()).filter((s) => s.sheet === "10월");
  const r = await post({
    op: "apply",
    requestId: rid(),
    items: [
      toEditItem(sa, {}, { before: "", after: "순신규활성화" }),
      toEditItem(sb, {}, { before: "", after: "순신규활성화, 특별지원, 추가정책" }),
    ],
  });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(r.result.applied, 2);
  assert.equal(r.result.delta, 0, "정책명만 → 확보 증감 0");
  assert.equal(sheetSnap(oct), octBefore, "10월 시트 한 칸도 안 바뀜 (S열 숫자 그대로)");
  assert.equal(sheetSnap(nov), novBefore);
  assert.equal(oct.value(b.row, L("S")), 100000, "S열 = 금액만");
  const budget1 = calculateBudget(await list("10월"));
  assert.deepEqual(budget1, budget0, "예산 전부 그대로");
  const nm = await names("10월");
  assert.deepEqual(nm.names.map((x: { row: number; name: string }) => [x.row, x.name]), [[a.row, "순신규활성화"], [b.row, "순신규활성화, 특별지원, 추가정책"]]);
  // 정책명 시트: 판매 ID 로 연결, 고객 이름·번호 없음
  const sh = ss.sheets.get("그외정책명")!;
  const text = sh.allText().join("\n");
  assert.match(text, /id:/);
  assert.equal(text.includes(PEOPLE[0].name), false);
  assert.equal(text.includes(PEOPLE[0].ctn.replace(/\D/g, "").slice(-4)), false);
  // 정책명만 수정 (기존 확보금액 유지)
  const [sa2] = (await all()).filter((s) => s.sheet === "10월");
  const r2 = await post({ op: "apply", requestId: rid(), items: [toEditItem(sa2, {}, { before: "순신규활성화", after: "순신규활성화2" })] });
  assert.equal(r2.result.applied, 1);
  assert.equal(oct.value(a.row, L("S")), 70000);
  assert.equal((await names("10월")).names[0].name, "순신규활성화2");
});

test("5·8) 금액과 정책명 동시 수정: S열·N·예산은 금액만큼, 정책명 함께 저장", async () => {
  const { oct, a } = await env();
  const budget0 = calculateBudget(await list("10월"));
  const [sa] = (await all()).filter((s) => s.sheet === "10월");
  const r = await post({ op: "apply", requestId: rid(), items: [toEditItem(sa, { other: 90000 }, { before: "", after: "특별지원" })] });
  assert.equal(r.result.applied, 1);
  assert.equal(r.result.delta, 20000);
  assert.equal(oct.value(a.row, L("S")), 90000);
  const budget1 = calculateBudget(await list("10월"));
  assert.equal(budget1.benefitSecured - budget0.benefitSecured, 20000);
  assert.equal(budget1.total - budget0.total, 20000);
  assert.equal((await names("10월")).names[0].name, "특별지원");
});

test("10) 판매 ID·판매 No. 없는 과거 판매도 정책명 저장 (식별값 해시로 연결), 기존 셀 메모 그대로", async () => {
  const { ss, nov } = await env();
  const novS = (await all()).filter((s) => s.sheet === "11월");
  const noNo = novS.find((s) => s.row === 10)!;
  assert.equal(noNo.no, "");
  assert.equal(noNo.saleId ?? "", "");
  const r = await post({ op: "apply", requestId: rid(), items: [toEditItem(noNo, {}, { before: "", after: "과거정책" })] });
  assert.equal(r.result.applied, 1, JSON.stringify(r));
  assert.equal(nov.peek(10, 3)?.note, "점장 메모: 기존 셀 메모", "메모 그대로");
  const nm = await names("11월");
  assert.deepEqual(nm.names.map((x: { row: number; name: string }) => [x.row, x.name]), [[10, "과거정책"]], "같은 달 다른 판매(9행)에는 붙지 않음");
  assert.match(ss.sheets.get("그외정책명")!.allText().join("\n"), /fp:[0-9a-f]{24}/);
  // 행 위치가 바뀌어도(정렬) 같은 판매를 따라감
  const copy = (r: number) => Array.from({ length: 38 }, (_, i) => { const c = nov.peek(r, i + 1); return { value: c?.value ?? "", formula: c?.formula ?? "", note: c?.note ?? "" }; });
  const vals = copy(10);
  const vals9 = copy(9);
  for (let c = 1; c <= 38; c++) {
    const x = nov.cell(9, c), y = nov.cell(10, c);
    const [v9, v10] = [vals9[c - 1], vals[c - 1]];
    x.value = v10?.value ?? ""; x.formula = (v10?.formula ?? "").replace(/10/g, "9"); x.note = v10?.note ?? "";
    y.value = v9?.value ?? ""; y.formula = (v9?.formula ?? "").replace(/9/g, "10"); y.note = v9?.note ?? "";
  }
  const nm2 = await names("11월");
  assert.deepEqual(nm2.names.map((x: { row: number; name: string }) => [x.row, x.name]), [[9, "과거정책"]]);
});

test("9) 이력·되돌리기: 정책명만 / 금액+정책명 되돌리면 이전 값, 그사이 다시 바뀌면 건너뜀", async () => {
  const { ss, oct, a } = await env();
  const budget0 = calculateBudget(await list("10월"));
  const [sa] = (await all()).filter((s) => s.sheet === "10월");
  const id1 = rid();
  await post({ op: "apply", requestId: id1, items: [toEditItem(sa, { other: 80000 }, { before: "", after: "정책A, 정책B" })] });
  const h = await GET(authed("/api/budget/policy")).then((x) => x.json());
  assert.equal(h.history[0].names, 1);
  assert.equal(h.history[0].other, 10000);
  // 이력 시트에 정책명 전후·판매키
  const hist = ss.sheets.get("정책확보수정이력")!;
  const txt = hist.allText().join("\n");
  assert.match(txt, /변경 후 그외 정책명/);
  assert.match(txt, /정책A, 정책B/);
  const u = await post({ op: "undo", requestId: id1 });
  assert.equal(u.status, 200, JSON.stringify(u));
  assert.equal(u.undo.restored, 1);
  assert.equal(oct.value(a.row, L("S")), 70000);
  assert.deepEqual((await names("10월")).names, [], "정책명도 이전(없음)으로");
  assert.deepEqual(calculateBudget(await list("10월")), budget0, "예산 원래대로");
  // 그사이 다시 바뀐 정책명은 덮어쓰지 않음
  const [sa2] = (await all()).filter((s) => s.sheet === "10월");
  const id2 = rid();
  await post({ op: "apply", requestId: id2, items: [toEditItem(sa2, {}, { before: "", after: "X" })] });
  const [sa3] = (await all()).filter((s) => s.sheet === "10월");
  await post({ op: "apply", requestId: rid(), items: [toEditItem(sa3, {}, { before: "X", after: "Y" })] });
  const u2 = await post({ op: "undo", requestId: id2 });
  assert.equal(u2.undo.restored, 0);
  assert.match(u2.undo.skipped.join(), /정책명이 다시 바뀌어/);
  assert.equal((await names("10월")).names[0].name, "Y");
});

test("충돌·중복: 화면에서 본 정책명과 다르면 거부, 같은 요청 재전송은 한 번만, 형식 검사", async () => {
  await env();
  const [sa] = (await all()).filter((s) => s.sheet === "10월");
  const id = rid();
  const item = toEditItem(sa, {}, { before: "", after: "A" });
  assert.equal((await post({ op: "apply", requestId: id, items: [item] })).result.applied, 1);
  assert.equal((await post({ op: "apply", requestId: id, items: [item] })).result.repeated, true);
  const stale = await post({ op: "apply", requestId: rid(), items: [toEditItem(sa, {}, { before: "", after: "B" })] });
  assert.equal(stale.result.applied, 0);
  assert.match(stale.result.results[0].message, /정책명이 바뀌어/);
  assert.equal(normalizeOtherNames(" 순신규활성화 ,특별지원,, 특별지원 "), "순신규활성화, 특별지원");
  assert.equal(normalizeOtherNames("a\nb"), null);
  assert.equal(normalizeOtherNames(Array.from({ length: 11 }, (_, i) => `p${i}`).join(",")), null);
  const base = toEditItem(sa, {}, { before: "", after: "A" });
  assert.ok(parseEditItem(base));
  assert.equal(parseEditItem({ ...base, afterName: 3 }), null);
  assert.equal(parseEditItem({ ...base, afterName: "", beforeName: "" }), null, "바뀐 것 없음");
});

test("예전 18열 이력 시트도 그대로 읽고, 처음 저장할 때 제목 3칸만 덧붙임 (기존 이력 행 보존)", async () => {
  const { ss } = await env();
  const [sa, sb] = (await all()).filter((s) => s.sheet === "10월");
  // 예전 방식 이력 1건 (정책명 열 없음)
  await post({ op: "apply", requestId: rid(), items: [toEditItem(sa, { benefit: 5000 })] });
  const hist = ss.sheets.get("정책확보수정이력")!;
  for (let c = 19; c <= 21; c++) { hist.cell(1, c).value = ""; hist.cell(2, c).value = ""; }
  const row2 = Array.from({ length: 18 }, (_, i) => hist.peek(2, i + 1)?.value);
  const h = await GET(authed("/api/budget/policy")).then((x) => x.json());
  assert.equal(h.ok, true);
  assert.equal(h.history.length, 1);
  await post({ op: "apply", requestId: rid(), items: [toEditItem(sb, {}, { before: "", after: "새정책" })] });
  assert.equal(hist.peek(1, 21)?.value, "변경 후 그외 정책명");
  assert.deepEqual(Array.from({ length: 18 }, (_, i) => hist.peek(2, i + 1)?.value), row2, "기존 이력 행 그대로");
  const h2 = await GET(authed("/api/budget/policy")).then((x) => x.json());
  assert.equal(h2.history.length, 2);
});
