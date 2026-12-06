import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "@/app/api/incentive/route";
import { STAFF } from "@/lib/data/staff-list";
import { DEFAULT_POINTS, incentiveCounts, incentiveManagerRate, incentivePayouts, parseIncentiveSettings } from "@/lib/incentive";
import type { SheetSale } from "@/lib/sheet-record";
import type { WiredSale } from "@/lib/wired/types";
import { DEFAULT_FILES } from "../harness/gas.ts";
import { authed, setup } from "../harness/web.ts";

const manager = STAFF[0];
const first = STAFF[2];
const second = STAFF[3];
const settings = {
  points: DEFAULT_POINTS,
  wirelessExcluded: 0,
  additions: {},
  budgets: { wireless: 1001, cash: 105, wired: 100 },
};

test("후불·번이 가산·UMNP·더블스초·신동 및 개통된 유선 순신규를 직원별로 합산", () => {
  const sale = (staff: string, category: string, plan = "", dongpan = "", secondPerformance = "") => ({
    staff, category, plan, dongpan, secondPerformance, jeca: "", activatedAt: "2026-10-13",
  }) as SheetSale;
  const wired = {
    seller: second.name, receivedAt: "2026-10-14", dongpan: "신동", scheduledAt: "2026-10-15",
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
  ], [wired, { ...wired, receivedAt: "2026-09-30", dongpan: "약동", lines: [], products: [] }]);
  const i = rows.findIndex((row) => row.id === first.id);
  const j = rows.findIndex((row) => row.id === second.id);
  assert.equal(unmatched, 0);
  assert.deepEqual(rows[i].counts, { postpaid: 1, portIn: 2, doubleScho: 1, second: 1, newWired: 0, dongpan: 1, shindong: 1, card: 0 });
  assert.equal(rows[j].counts.newWired, 2);
  assert.equal(rows[j].counts.dongpan, 0);
  assert.equal(rows[j].counts.shindong, 0);
  const result = incentivePayouts(rows, settings);
  assert.equal(result.scores[i], 500);
  assert.equal(result.staffScore, 800, "점장 1P는 배분 합계에서 제외");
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
  const revised = {
    ...settings, budgets: { ...settings.budgets, wired: 500 }, wirelessExcluded: 300,
    additions: { [first.id]: { amount: 200, policy: "추가 정책" }, [manager.id]: { amount: 100, policy: "점장 정책" } },
  };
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

test("합산 예산의 배율을 먼저 적용하고 무선 제외금액은 포인트 배분에서 차감", () => {
  const wireless = 4000000;
  assert.equal(incentiveManagerRate({ wireless, cash: 999999, wired: null }), 20);
  assert.equal(incentiveManagerRate({ wireless, cash: 1000000, wired: null }), 25);
  assert.equal(incentiveManagerRate({ wireless, cash: 5000000, wired: 999999 }), 25);
  assert.equal(incentiveManagerRate({ wireless, cash: 5000000, wired: 1000000 }), 30);
  const sale = { staff: first.name, category: "기기변경", plan: "", dongpan: "", secondPerformance: "", jeca: "", activatedAt: "2026-10-13" } as SheetSale;
  const { rows } = incentiveCounts("2026-10", [sale], []);
  const value = {
    ...settings, budgets: { wireless, cash: 1000000, wired: null }, wirelessExcluded: 300000,
    additions: { [first.id]: { amount: 250000, policy: "직원 정책" } },
  };
  const p = incentivePayouts(rows, value).payouts;
  assert.equal(p[0]!.amounts[rows.findIndex((row) => row.manager)], 1000000);
  assert.equal(p[0]!.amounts[rows.findIndex((row) => row.id === first.id)], 2700000);
  assert.equal(p[0]!.amounts.reduce((sum, amount) => sum + amount, 0), 3700000);
  assert.equal(p[1]!.amounts.reduce((sum, amount) => sum + amount, 0), 1000000);
  assert.equal(parseIncentiveSettings({ ...value, wirelessExcluded: 249999 }), null);
  assert.equal(parseIncentiveSettings({ ...value, wirelessExcluded: 3000001 }), null);
  assert.equal(parseIncentiveSettings({ ...settings, wirelessExcluded: undefined, additions: undefined })?.wirelessExcluded, 0);
  const odd = incentivePayouts(rows, { ...settings, budgets: { wireless: 4, cash: 4, wired: 4 } }).payouts;
  assert.equal(odd.reduce((sum, bucket) => sum + bucket!.amounts[rows.findIndex((row) => row.manager)], 0), 2);
});
