/*
 * (2026-11-30) 운영 12월 장표 "지금 모양 그대로" 시뮬레이션 — 가짜 고객만, 운영 시트에는 아무것도 쓰지 않음.
 *   fixtures/prod-12월-20261130.json = (1~5행 메모 글자는 지움) 운영 무선장표 12월 시트 A1:AL114 의 입력값·수식 (읽기 전용으로 받아 둔 사본).
 *   판매 자리 106행(9~114행), B열 No. = 1~103 + 101·102·103 (양식 시트에서 그대로 복사된 마지막 3행).
 *   확인: 첫 판매 No.1 · 번호 중복이 발급에 영향 없음 · 106건 이후 자동 확장 · 수식·합계 정상.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setup, register, report, list, signIn } from "../harness/web.ts";
import { FakeSheet } from "../harness/fake-spreadsheet.ts";
import { colNum as L } from "../harness/formula.ts";
import { calculateBudget } from "@/lib/budget";

const setNow = (globalThis as unknown as { __setTestNow: (iso?: string) => void }).__setTestNow;
after(() => setNow());
const DEC1 = "2026-12-01T10:00:00+09:00";
const FIXTURE = JSON.parse(readFileSync(new URL("../fixtures/prod-12월-20261130.json", import.meta.url), "utf8")) as (string | number | { f: string })[][];

/** 운영 12월 사본을 가짜 시트 "12월" 로 */
function prodDecember() {
  setNow(DEC1);
  const env = setup({ months: ["11월"], slots: 5 });
  const s = new FakeSheet("12월", 38);
  FIXTURE.forEach((row, i) =>
    row.forEach((v, j) => {
      const c = s.cell(i + 1, j + 1);
      if (v && typeof v === "object") c.formula = v.f;
      else c.value = v;
    }),
  );
  env.ss.sheets.set("12월", s);
  signIn(env.gas);
  return { ...env, dec: s };
}
const B = (s: FakeSheet, from: number, to: number) => Array.from({ length: to - from + 1 }, (_, k) => s.value(from + k, 2));
async function registerMany(from: number, count: number) {
  const out: { ok: boolean; row?: number; no?: string; message?: string }[] = [];
  for (let start = 0; start < count; start += 30) {
    const n = Math.min(30, count - start);
    const r = await register(...Array.from({ length: n }, (_, k) => report(`가짜고객${from + start + k}`, `010-0000-${9000 + from + start + k}`, { date: "12.01" })));
    out.push(...r.results);
  }
  return out;
}

test("0) 사본 = 운영 12월 모양: 판매 0건, 판매 자리 106행, 112~114행 No.101~103(중복 표시)", () => {
  const { dec } = prodDecember();
  assert.equal(dec.getLastRow(), 114);
  assert.deepEqual(B(dec, 109, 114), [101, 102, 103, 101, 102, 103]);
  for (let r = 9; r <= 114; r++) for (const c of [3, 4, 5]) assert.equal(dec.value(r, c), "", `${r}행 ${c}열 비어 있음`);
  assert.equal(dec.peek(8, L("N"))!.formula, "=SUM(N9:N)");
});

test("1) 12월 첫 판매: 9행·No.1, 저장 후 B열 1~106 으로 자동 정리 (중복 번호는 발급에 영향 없음)", async () => {
  const { dec, ss } = prodDecember();
  const novBefore = JSON.stringify(ss.month("11월").rows);
  const r = await register(report("가짜첫고객", "010-0000-9001", { date: "12.01" }));
  assert.deepEqual([r.results[0].ok, r.results[0].row, r.results[0].no], [true, 9, "1"], JSON.stringify(r));
  assert.deepEqual(B(dec, 9, 114), Array.from({ length: 106 }, (_, k) => k + 1), "중복 번호 101~103 → 104~106 으로 정리");
  const sales = await list("12월");
  assert.deepEqual(sales.map((s) => [s.row, s.no, s.customer]), [[9, "1", "가짜첫고객"]]);
  // 수식·합계
  assert.equal(dec.peek(9, L("N"))!.formula, "=SUM(O9:T9)");
  assert.equal(dec.peek(9, L("AC"))!.formula, "=N(N9)-N(U9)+N(AB9)");
  assert.equal(dec.value(8, L("T")), 50000);
  assert.equal(calculateBudget(sales).benefitSecured, 50000);
  assert.equal(JSON.stringify(ss.month("11월").rows), novBefore, "11월 시트 그대로");
  // 두 번째 판매 No.2
  const r2 = await register(report("가짜둘째", "010-0000-9002", { date: "12.01" }));
  assert.deepEqual([r2.results[0].row, r2.results[0].no], [10, "2"]);
});

test("2) 106칸까지 기존 자리, 107번째부터 자동 확장 (115행 No.107, 수식·8행 합계 포함)", async () => {
  const { dec } = prodDecember();
  const first = await registerMany(1, 106);
  assert.ok(first.every((x) => x.ok), JSON.stringify(first.find((x) => !x.ok)));
  assert.equal(dec.getLastRow(), 114, "106건은 기존 자리 안에서");
  assert.deepEqual(B(dec, 109, 114), [101, 102, 103, 104, 105, 106]);
  const more = await registerMany(500, 2);
  assert.deepEqual(more.map((x) => [x.ok, x.row, x.no]), [[true, 115, "107"], [true, 116, "108"]], JSON.stringify(more));
  assert.equal(dec.peek(116, L("N"))!.formula, "=SUM(O116:T116)");
  assert.equal(dec.peek(116, L("AC"))!.formula, "=N(N116)-N(U116)+N(AB116)");
  assert.equal(dec.value(8, L("T")), 108 * 50000);
  const sales = await list("12월");
  assert.equal(sales.length, 108);
  assert.deepEqual(sales.map((s) => s.no), Array.from({ length: 108 }, (_, k) => String(k + 1)));
});
