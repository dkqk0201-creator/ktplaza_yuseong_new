import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "@/app/api/incentive/route";
import { STAFF } from "@/lib/data/staff-list";
import { DEFAULT_POINTS, incentiveCounts, incentivePayouts } from "@/lib/incentive";
import type { SheetSale } from "@/lib/sheet-record";
import type { WiredSale } from "@/lib/wired/types";
import { DEFAULT_FILES } from "../harness/gas.ts";
import { authed, setup } from "../harness/web.ts";

const manager = STAFF[0];
const first = STAFF[2];
const second = STAFF[3];
const settings = {
  points: DEFAULT_POINTS,
  budgets: { wireless: 1001, cash: 105, wired: 100 },
};

test("후불·번이 가산·UMNP·더블스초·신동 및 개통된 유선 순신규를 직원별로 합산", () => {
  const sale = (staff: string, category: string, plan = "", dongpan = "", secondPerformance = "") => ({
    staff, category, plan, dongpan, secondPerformance, jeca: "", activatedAt: "2026-10-13",
  }) as SheetSale;
  const wired = {
    seller: second.name, scheduledAt: "2026-10-15",
    lines: [
      { id: "a", product: "인터넷", saleType: "순신규", opened: true, openedAt: "2026-11-01 12:00:00" },
      { id: "b", product: "TV", saleType: "순신규", opened: false, openedAt: "" },
      { id: "c", product: "TV", saleType: "순신규", opened: true, openedAt: "2026-09-30" },
      { id: "d", product: "TV", saleType: "약정갱신", opened: true, openedAt: "2026-10-13 12:00:00" },
      { id: "e", product: "GTT", saleType: "순신규", opened: true, openedAt: "2026-10-13 12:00:00" },
    ],
  } as WiredSale;
  const { rows, unmatched } = incentiveCounts("2026-10", [
    sale(first.name, "번호이동", "더블 유튜브 넷플 스초", "신동", "O"),
    sale(first.name, "UMNP", "더블스초"),
    sale(second.name, "기기변경", "유튜브스초"),
    sale(manager.name, "기기변경"),
  ], [wired]);
  const i = rows.findIndex((row) => row.id === first.id);
  const j = rows.findIndex((row) => row.id === second.id);
  assert.equal(unmatched, 0);
  assert.deepEqual(rows[i].counts, { postpaid: 1, portIn: 2, doubleScho: 1, second: 1, newWired: 0, dongpan: 1, shindong: 1, card: 0 });
  assert.equal(rows[j].counts.newWired, 2);
  const result = incentivePayouts(rows, settings);
  assert.equal(result.scores[i], 500);
  assert.equal(rows[j].counts.doubleScho, 0);
  assert.equal(result.scores[j], 300);
  assert.deepEqual(result.payouts.map((p) => p!.amounts[0]), [200, 21, 20]);
  assert.deepEqual(result.payouts.map((p) => p!.amounts.reduce((a, b) => a + b, 0)), [1001, 105, 100]);
});

test("월 설정 저장·이월과 동시 수정 보호, 무선장표 변경 없음", async () => {
  const { gas, ss } = setup({ files: [...DEFAULT_FILES, "incentive"] });
  const before = JSON.stringify(ss.month().rows);
  const post = (revision: string | null, nextSettings = settings) => POST(authed("/api/incentive", {
    method: "POST",
    body: JSON.stringify({ month: "2026-10", revision, settings: nextSettings }),
  })).then((r) => r.json());
  const saved = await post(null);
  assert.equal(saved.ok, true, saved.message);
  assert.deepEqual(saved.settings, settings);
  assert.equal((await post(null)).ok, false);
  const revised = { ...settings, budgets: { ...settings.budgets, wired: 500 } };
  const updated = await post(saved.revision, revised);
  assert.equal(updated.ok, true, updated.message);
  assert.notEqual(updated.revision, saved.revision);
  assert.deepEqual(updated.settings, revised);
  assert.equal((await post(saved.revision)).ok, false);
  const current = gas.doPost({ action: "incentive", op: "get", month: "2026-10" });
  assert.deepEqual(current.current.settings, revised);
  const next = gas.doPost({ action: "incentive", op: "get", month: "2026-11" });
  assert.equal(next.ok, true);
  assert.equal(next.current, null);
  assert.deepEqual(next.previousPoints, settings.points);
  assert.equal(JSON.stringify(ss.month().rows), before);
});
