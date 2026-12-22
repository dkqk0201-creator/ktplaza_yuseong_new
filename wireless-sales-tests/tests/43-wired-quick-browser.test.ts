import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const modules = process.env.E2E_NODE_MODULES || "/opt/npm-tools/node_modules";
const { chromium } = createRequire(path.join(modules, "x.js"))("playwright") as typeof import("playwright");
type Browser = import("playwright").Browser;
type TestContext = import("node:test").TestContext;
type Result = { requestId: string; ok: boolean; message?: string; duplicate?: boolean; notSaved?: boolean };
type RejectedBatch = { notSaved: true };
type Item = { requestId: string; sale: { customer: string } };
const url = "http://wired-quick.test/wired/quick";
const dir = mkdtempSync(path.join(os.tmpdir(), "wired-quick-"));
const script = path.join(dir, "app.js");
let browser: Browser;

before(async () => {
  const { bundle } = await import("../e2e/build.mjs");
  await bundle(script, "wired-quick-client.tsx");
  browser = await chromium.launch({
    executablePath: process.env.E2E_CHROMIUM_PATH || undefined,
  });
});
after(async () => {
  await browser?.close();
  rmSync(dir, { recursive: true, force: true });
});

const report = (n: number) => [
  "[KT플라자 유성점 유선 판매보고]",
  "판매구분: 순신규",
  `고객명: 가짜유선고객${n}`,
  `접속번호: 042000000${n}`,
  "판매자: 시험직원",
  "상품명: 인터넷",
  "접수일: 11.20",
  "개통일: 11.25",
  "요금제: 기가 500M",
].join("\n");

async function screen(
  t: TestContext,
  viewport = { width: 1280, height: 720 },
  respond: (items: Item[], attempt: number) => Result[] | RejectedBatch | null = (items) =>
    items.map(({ requestId }) => ({ requestId, ok: true })),
) {
  const page = await browser.newPage({ viewport });
  t.after(() => page.close());
  page.setDefaultTimeout(8_000);
  page.on("pageerror", (error) => t.diagnostic(error.message));
  const calls: Item[][] = [];
  // Catch every outbound request. All reads and writes use fake data.
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.url() === url) {
      return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<meta name="viewport" content="width=device-width"><main id="app"></main><div style="height:100vh"></div><script src="/app.js"></script>' });
    }
    if (request.url() === new URL("/app.js", url).href) return route.fulfill({ path: script });
    if (request.url() !== new URL("/api/wired/sales", url).href) return route.abort();
    if (request.method() === "GET") return route.fulfill({ json: { ok: true, sales: [] } });

    const { items } = request.postDataJSON() as { items: Item[] };
    calls.push(items);
    const results = respond(items, calls.length);
    if (!results) return route.abort();
    if (!Array.isArray(results)) {
      return route.fulfill({ status: 400, json: { ok: false, message: "저장 전 검증 실패", ...results } });
    }
    const ok = results.length === items.length && results.every((r) => r.ok);
    return route.fulfill({ status: ok ? 200 : 207, json: { ok, results, message: "모의 등록 응답" } });
  });
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto(url);
  const input = page.getByRole("textbox", { name: "유선 판매보고 내용" });
  const analyze = page.getByRole("button", { name: "판매내용 분석하기" });
  const cards = page.getByRole("article");
  const select = page.getByRole("checkbox");
  const register = (n: number) => page.getByRole("button", { name: `선택한 ${n}건 등록` });
  async function prepare(...reports: string[]) {
    const text = reports.join("\n\n");
    await input.fill(text);
    await analyze.click();
    assert.equal(await input.inputValue(), text);
    assert.equal(await cards.count(), reports.length);
    assert.equal(await select.filter({ visible: true }).count(), reports.length);
    assert.ok(await select.first().isChecked(), await cards.first().innerText());
    return text;
  }
  async function reset(n: number) {
    await page.getByRole("status").filter({ hasText: `유선 판매 ${n}건을 등록했습니다.` }).waitFor();
    assert.equal(await input.inputValue(), "");
    assert.equal(await cards.count(), 0);
    assert.equal(await select.count(), 0);
    assert.equal(await page.getByRole("button", { name: /선택한 .*건 등록/ }).count(), 0);
    assert.ok(await analyze.isDisabled());
    await page.waitForFunction(() => {
      const input = document.activeElement;
      return input instanceof HTMLTextAreaElement && Math.abs(input.getBoundingClientRect().top) < 2;
    });
  }
  return { page, input, analyze, cards, select, calls, prepare, register, reset };
}

test("유선 간편등록 PC: 분석은 입력을 유지하고 단건 저장 후 다음 보고를 등록할 수 있다", async (t) => {
  const ui = await screen(t);
  await ui.prepare(report(1));
  assert.equal(ui.calls.length, 0);
  await ui.register(1).click();
  await ui.reset(1);

  await ui.prepare(report(2));
  await ui.register(1).click();
  await ui.reset(1);
  assert.deepEqual(ui.calls.map(([item]) => item.sale.customer), ["가짜유선고객1", "가짜유선고객2"]);
  assert.notEqual(ui.calls[0][0].requestId, ui.calls[1][0].requestId);
});

test("유선 간편등록 모바일: 여러 선택 건이 저장되면 초기화한다", async (t) => {
  const ui = await screen(t, { width: 390, height: 844 });
  await ui.prepare(report(1), report(2), report(3));
  await ui.select.nth(2).uncheck();
  await ui.register(2).click();
  await ui.reset(2);
  assert.equal(ui.calls[0].length, 2);
});

test("유선 간편등록: 통신 실패는 화면을 유지하고 같은 요청 ID로 재시도한다", async (t) => {
  const ui = await screen(t, undefined, ([item], attempt) =>
    attempt === 1 ? null : [{ requestId: item.requestId, ok: true, duplicate: true }],
  );
  const text = await ui.prepare(report(1));
  await ui.register(1).click();
  await ui.cards.getByText(/등록 실패/).waitFor();
  assert.equal(await ui.input.inputValue(), text);
  assert.equal(await ui.cards.count(), 1);
  assert.ok(await ui.select.isChecked());
  assert.ok(await ui.analyze.isDisabled());

  await ui.register(1).click();
  await ui.reset(1);
  assert.deepEqual(ui.calls[1], ui.calls[0]);
});

test("유선 간편등록: 일부 저장된 경우 실패한 판매만 전송한다", async (t) => {
  const ui = await screen(t, undefined, (items, attempt) =>
    items.map(({ requestId }, index) => ({ requestId, ok: attempt > 1 || index === 0, message: "모의 실패" })),
  );
  const text = await ui.prepare(report(1), report(2));
  await ui.register(2).click();
  await ui.cards.getByText(/등록 응답을 확인하지 못했습니다/).waitFor();
  assert.equal(await ui.input.inputValue(), text);
  assert.equal(await ui.cards.count(), 2);
  assert.ok(await ui.select.nth(0).isDisabled());
  assert.ok(await ui.select.nth(1).isChecked());

  await ui.register(1).click();
  await ui.reset(2);
  assert.deepEqual(ui.calls[1], [ui.calls[0][1]]);
});

test("유선 간편등록: 응답이 누락된 요청은 성공으로 간주하지 않는다", async (t) => {
  const ui = await screen(t, undefined, (items, attempt) =>
    (attempt === 1 ? items.slice(0, 1) : items).map(({ requestId }) => ({ requestId, ok: true })),
  );
  const text = await ui.prepare(report(1), report(2));
  await ui.register(2).click();
  await ui.cards.getByText(/등록 응답을 확인하지 못했습니다/).waitFor();
  assert.equal(await ui.input.inputValue(), text);
  await ui.register(1).click();
  await ui.reset(2);
  assert.deepEqual(ui.calls[1], [ui.calls[0][1]]);
});

test("유선 간편등록: 저장 전 검증 실패 후 원본 수정 및 재분석이 가능하다", async (t) => {
  const ui = await screen(t, undefined, (items, attempt) =>
    attempt === 1 ? { notSaved: true } : items.map(({ requestId }) => ({ requestId, ok: true })),
  );
  await ui.prepare(report(1));
  await ui.register(1).click();
  await ui.cards.getByText("등록 실패: 저장 전 검증 실패").waitFor();
  assert.ok(await ui.input.isEditable());
  await ui.input.fill(report(2));
  assert.ok(await ui.register(0).isDisabled(), "수정 전의 분석 결과는 전송하지 않음");
  await ui.analyze.click();
  await ui.register(1).click();
  await ui.reset(1);
  assert.equal(ui.calls[1][0].sale.customer, "가짜유선고객2");
  assert.notEqual(ui.calls[1][0].requestId, ui.calls[0][0].requestId);
});

test("유선 간편등록: 일부 성공 후 미저장이 확인된 카드만 수정하여 전송한다", async (t) => {
  const ui = await screen(t, undefined, (items, attempt) =>
    items.map(({ requestId }, index) => ({
      requestId, ok: attempt > 1 || index === 0, notSaved: attempt === 1 && index === 1, message: "모의 응답",
    })),
  );
  await ui.prepare(report(1), report(2));
  await ui.register(2).click();
  await ui.cards.getByText("등록 실패: 모의 응답").waitFor();
  assert.ok(!(await ui.input.isEditable()));
  assert.ok(await ui.select.first().isDisabled());
  await ui.page.getByRole("button", { name: "실패한 보고 수정" }).click();
  const correction = ui.page.getByRole("textbox", { name: "실패한 유선 판매보고 내용" });
  assert.match(await correction.inputValue(), /가짜유선고객2/);
  const apply = ui.page.getByRole("button", { name: "수정한 보고 분석" });
  await correction.fill(report(1));
  await apply.click();
  await ui.page.getByRole("alert").filter({ hasText: /이미 등록했거나/ }).waitFor();
  assert.ok(await ui.register(0).isDisabled());
  await correction.fill(report(3));
  await apply.click();
  await ui.register(1).click();
  await ui.reset(2);
  assert.equal(ui.calls[1].length, 1);
  assert.equal(ui.calls[1][0].requestId, ui.calls[0][1].requestId);
  assert.equal(ui.calls[1][0].sale.customer, "가짜유선고객3");
});

test("유선 간편등록: 통신 실패 뒤 검증 거부가 와도 기존 미확인 상태와 요청을 유지한다", async (t) => {
  const ui = await screen(t, undefined, ([item], attempt) => {
    if (attempt === 1) return null;
    if (attempt === 2) return { notSaved: true };
    return [{ requestId: item.requestId, ok: true, duplicate: true }];
  });
  await ui.prepare(report(1));
  await ui.register(1).click();
  await ui.page.getByText(/화면을 새로고침하지 말고/).waitFor();
  await ui.register(1).click();
  await ui.cards.getByText("등록 실패: 저장 전 검증 실패").waitFor();
  assert.ok(!(await ui.input.isEditable()));
  assert.ok(await ui.analyze.isDisabled());
  assert.equal(await ui.page.getByRole("button", { name: "실패한 보고 수정" }).count(), 0);
  await ui.register(1).click();
  await ui.reset(1);
  assert.deepEqual(ui.calls.slice(1), [ui.calls[0], ui.calls[0]]);
});

test("유선 간편등록: 카드에서 고객혜택을 수정·취소하고 수정된 금액만 등록한다", async (t) => {
  const ui = await screen(t);
  const text = await ui.prepare(report(1) + "\n고객혜택(KOS제외): 14만원\n확보금액(KOS제외): 15만원", report(2));
  const first = ui.cards.first();
  await first.getByText("−140,000원", { exact: true }).waitFor();
  await first.getByRole("button", { name: "분석 내용 수정" }).click();
  const edit = first.getByRole("region", { name: "분석 내용 수정" });
  const benefit = edit.getByRole("textbox", { name: "고객혜택", exact: true });
  await benefit.fill("잘못된 금액");
  assert.ok(await ui.register(0).isDisabled());
  await edit.getByRole("button", { name: "수정 반영" }).click();
  await edit.getByRole("alert").waitFor();
  await edit.getByRole("button", { name: "수정 취소" }).click();
  await first.getByText("−140,000원", { exact: true }).waitFor();
  await first.getByRole("button", { name: "분석 내용 수정" }).click();
  await benefit.fill("130000");
  await edit.getByRole("button", { name: "수정 반영" }).click();
  await first.getByText("−130,000원", { exact: true }).waitFor();
  assert.match(await first.innerText(), /\+20,000원/);
  assert.equal(await ui.input.inputValue(), text);
  assert.equal(ui.calls.length, 0);
  await ui.register(2).click();
  await ui.reset(2);
  assert.equal((ui.calls[0][0].sale as { benefit?: number }).benefit, 130000);
  assert.equal((ui.calls[0][1].sale as { benefit?: number }).benefit, 0);
});
