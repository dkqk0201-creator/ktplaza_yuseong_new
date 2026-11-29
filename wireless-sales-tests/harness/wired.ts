/*
 * 유선 Apps Script(apps-script-wired/wired.gs)를 가짜 "유선 전용" 스프레드시트에 붙여 실행 (테스트 전용).
 * 무선 가짜 장표(FakeSpreadsheet)와 완전히 별개의 객체 → 유선 요청이 무선장표에 닿는지 바로 드러난다.
 *
 * 가짜 시트는 구글시트처럼 동작하는 부분만 흉내 낸다:
 *   - 글자 서식(@)이 아닌 칸에 숫자 모양 글자를 쓰면 숫자로 바뀜 (앞자리 0 사라짐), 날짜 모양 글자는 Date 로 바뀜
 *     → 접속번호·날짜를 글자 서식으로 쓰는지 시험할 수 있다.
 */
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { WS_DIR } from "./gas.ts";

export const WIRED_URL = "https://wired-apps-script.invalid/exec";
export const WIRED_SECRET = "wired-test-secret";
process.env.WIRED_APPS_SCRIPT_URL = WIRED_URL;
process.env.WIRED_APPS_SCRIPT_API_SECRET = WIRED_SECRET;

type Cell = { v: unknown; fmt: string };

export class FakeWiredSheet {
  rows: Cell[][] = [];
  frozen = 0;
  /** 구글시트 새 시트 = 26칸. 쓰기는 칸을 늘리고(실제 동작), 읽기는 칸 밖이면 오류 (코드가 칸 밖을 읽지 않는지 시험) */
  maxCols = 26;
  constructor(public name: string) {}
  getName() { return this.name; }
  getMaxRows() { return 1000; }
  getMaxColumns() { return this.maxCols; }
  insertColumnsAfter(after: number, n: number) { if (after !== this.maxCols) throw new Error("테스트: 맨 끝에만 칸 추가"); this.maxCols += n; }
  getLastRow() {
    for (let r = this.rows.length; r >= 1; r--) if ((this.rows[r - 1] ?? []).some((c) => c && c.v !== "" && c.v !== null && c.v !== undefined)) return r;
    return 0;
  }
  setFrozenRows(n: number) { this.frozen = n; }
  cell(r: number, c: number): Cell {
    while (this.rows.length < r) this.rows.push([]);
    const row = this.rows[r - 1];
    while (row.length < c) row.push({ v: "", fmt: "" });
    return row[c - 1];
  }
  peek(r: number, c: number): unknown { return this.rows[r - 1]?.[c - 1]?.v ?? ""; }
  getRange(r: number, c: number, nr = 1, nc = 1) {
    const sheet = this;
    const each = (f: (cell: Cell, i: number, j: number) => void) => {
      for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) f(sheet.cell(r + i, c + j), i, j);
    };
    const write = (cell: Cell, v: unknown) => {
      if (typeof v === "string" && cell.fmt !== "@") {
        // 구글시트 자동 변환 흉내
        if (/^-?\d+(\.\d+)?$/.test(v.trim())) { cell.v = Number(v); return; }
        const m = v.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (m) { cell.v = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), -9)); return; }
      }
      cell.v = v;
    };
    return {
      getValues: () => { if (c + nc - 1 > sheet.maxCols) throw new Error(`범위가 시트 칸 수(${sheet.maxCols})를 벗어남`); const out: unknown[][] = []; for (let i = 0; i < nr; i++) { const row: unknown[] = []; for (let j = 0; j < nc; j++) row.push(sheet.cell(r + i, c + j).v); out.push(row); } return out; },
      getValue: () => sheet.cell(r, c).v,
      setValues: (vals: unknown[][]) => { if (vals.length !== nr || vals.some((x) => x.length !== nc)) throw new Error("setValues 크기가 범위와 다름"); sheet.maxCols = Math.max(sheet.maxCols, c + nc - 1); each((cell, i, j) => write(cell, vals[i][j])); },
      setValue: (v: unknown) => { sheet.maxCols = Math.max(sheet.maxCols, c + nc - 1); each((cell) => write(cell, v)); },
      setNumberFormat: (f: string) => { each((cell) => { cell.fmt = f; }); },
    };
  }
}

let ssSeq = 0;
export class FakeWiredSpreadsheet {
  id = `wired-ss-${++ssSeq}`;
  sheets = new Map<string, FakeWiredSheet>();
  getId() { return this.id; }
  getSheetByName(n: string) { return this.sheets.get(n) ?? null; }
  insertSheet(n: string) { if (this.sheets.has(n)) throw new Error("이미 있는 시트"); const s = new FakeWiredSheet(n); this.sheets.set(n, s); return s; }
  getSheets() { return [...this.sheets.values()]; }
  /** 원장 시트의 데이터 행 (제목 제외) 원값 */
  ledger(name = "유선판매원장"): unknown[][] {
    const s = this.sheets.get(name);
    if (!s) return [];
    return s.rows.slice(1).filter((r) => r.some((c) => c.v !== "")).map((r) => r.map((c) => c.v));
  }
  /** 시트 제목 → 칸 번호 */
  col(name: string, header: string): number {
    return (this.sheets.get(name)?.rows[0] ?? []).map((c) => c.v).indexOf(header);
  }
}

export interface WiredGasOptions {
  /** 스크립트 속성 WIRED_SPREADSHEET_ID 로 열 문서 (기본: ss) */
  openTarget?: { getId(): string; getSheetByName(n: string): unknown };
  busy?: boolean;
  props?: Record<string, string | null>;
}

export function makeWiredGas(ss: FakeWiredSpreadsheet, opts: WiredGasOptions = {}) {
  const props = new Map<string, string>([["API_SECRET", WIRED_SECRET], ["WIRED_SPREADSHEET_ID", (opts.openTarget ?? ss).getId()]]);
  for (const [k, v] of Object.entries(opts.props ?? {})) { if (v === null) props.delete(k); else props.set(k, v); }
  const calls: Record<string, unknown>[] = [];
  const pad = (n: number) => String(n).padStart(2, "0");
  const ctx: Record<string, unknown> = {
    console: { log() {}, error() {}, warn() {} },
    SpreadsheetApp: {
      openById(id: string) {
        const target = opts.openTarget ?? ss;
        if (id === target.getId()) return target;
        throw new Error("문서를 열 수 없습니다");
      },
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props.get(k) ?? null }) },
    LockService: { getScriptLock: () => ({ tryLock: () => !opts.busy, releaseLock() {} }) },
    Utilities: {
      getUuid: () => randomUUID(),
      formatDate(v: Date, _tz: string, f: string) {
        const k = new Date(v.getTime() + 9 * 3600_000);
        const parts: Record<string, string> = { yyyy: String(k.getUTCFullYear()), MM: pad(k.getUTCMonth() + 1), dd: pad(k.getUTCDate()), HH: pad(k.getUTCHours()), mm: pad(k.getUTCMinutes()), ss: pad(k.getUTCSeconds()) };
        return f.replace(/yyyy|MM|dd|HH|mm|ss/g, (t) => parts[t]);
      },
    },
    ContentService: {
      MimeType: { JSON: "json" },
      createTextOutput: (s: string) => ({ content: s, setMimeType() { return this; } }),
    },
    Date,
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(path.join(WS_DIR, "apps-script-wired", "wired.gs"), "utf8"), ctx, { filename: "wired.gs" });
  return {
    calls,
    ctx,
    doPost(body: Record<string, unknown>) {
      calls.push(body);
      const out = (ctx.doPost as (e: unknown) => { content: string })({ postData: { contents: JSON.stringify(body) } });
      return JSON.parse(out.content) as Record<string, unknown>;
    },
  };
}
export type WiredGas = ReturnType<typeof makeWiredGas>;

/**
 * fetch 연결: 유선 주소로 가는 요청 → 유선 가짜 Apps Script, 그 밖(로그인 확인 등) → 무선 가짜 Apps Script.
 * 무선 쪽으로 간 업무 요청을 기록해 "유선 작업이 무선 Apps Script 를 부르지 않는지" 확인할 수 있게 한다.
 */
export function connectWired(wired: WiredGas, wireless: { doPost(b: Record<string, unknown>): unknown }) {
  const wirelessCalls: Record<string, unknown>[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    if (String(url) === WIRED_URL) return Response.json(wired.doPost(body));
    const { secret: _s, ...rest } = body;
    wirelessCalls.push(rest);
    return Response.json(wireless.doPost(rest));
  }) as typeof fetch;
  return { wirelessCalls };
}
