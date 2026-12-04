import "server-only";
import { COLUMN_COUNT, type SheetRowArray } from "@/lib/sheet-columns";
import { parseReview, type SaleReview } from "@/lib/inspection-review";
import { emptyLink, type SaleIdState, type SaleLink, type SaleLinkField } from "@/lib/sale-link";
import { parseGoalItem, type GoalChange, type GoalHistoryItem, type GoalItem } from "@/lib/goals";
import { parseSalesConfig, type SalesConfig } from "@/lib/sales-config";
import type { InflowOption } from "@/lib/inflow-options";
import type { CampaignInput } from "@/lib/campaigns";
import {
  GOBULBI_HANDLER,
  parseGobulbiItem,
  type GobulbiBefore,
  type GobulbiItem,
  type GobulbiMonth,
} from "@/lib/gobulbi";

/*
 * Google Apps Script 웹앱과 통신한다.
 * - 저장: { secret, action: "save", row } → 판매 1건(A~AL 38칸, null 칸은 건드리지 않음)
 *         { secret, action: "save", rows } → 여러 건을 한 번에 (잠금·장표 읽기 1번)
 * - 조회: { secret, action: "list", sheet? } → 월 시트의 판매내역 (없으면 이번 달)
 * - 삭제: { secret, action: "delete", target }
 * - 목표: { secret, action: "goal-get" | "goal-set", month, goal? }
 * 주소와 비밀값은 서버 환경변수에서만 읽고, 어떤 경우에도 응답·로그에 넣지 않는다.
 * 어느 월 시트·어느 행인지는 Apps Script가 정한다.
 */

export type AppsScriptErrorCode =
  | "not_configured"
  | "timeout"
  | "network"
  | "bad_response"
  | "rejected";

export class AppsScriptError extends Error {
  constructor(
    public readonly code: AppsScriptErrorCode,
    message: string,
    /** Apps Script 가 거부할 때 함께 보낸 정보 (예: 조회 가능한 월 시트 목록) */
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "AppsScriptError";
  }
}

export interface AppsScriptSaveResult {
  sheet: string;
  row: number;
  no: string;
  message: string;
}

const REQUEST_TIMEOUT_MS = 30_000;
/** 여러 건 저장은 건수만큼 쓰기가 늘어나므로 조금 더 기다린다 */
const BATCH_TIMEOUT_MS = 60_000;
/** Apps Script save-handler.gs 의 WS_SAVE_BATCH_MAX 와 같아야 한다 */
export const SAVE_BATCH_MAX = 30;

function readConfig(action: unknown): { url: string; secret: string } {
  if (process.env.VERCEL_ENV === "preview" && (action === "list" || action === "spot-bulk")) {
    const url = process.env.SPOT_FIXTURE_URL;
    const secret = process.env.SPOT_FIXTURE_KEY;
    if (!url || !secret) throw new AppsScriptError("not_configured", "가상 장표 연결을 확인해 주세요.");
    return { url, secret };
  }
  const url = process.env.APPS_SCRIPT_URL?.trim();
  const secret = process.env.APPS_SCRIPT_API_SECRET?.trim();
  if (!url || !secret) {
    throw new AppsScriptError(
      "not_configured",
      "APPS_SCRIPT_URL 또는 APPS_SCRIPT_API_SECRET 환경변수가 설정되지 않았습니다.",
    );
  }
  try {
    new URL(url);
  } catch {
    throw new AppsScriptError(
      "not_configured",
      "APPS_SCRIPT_URL 환경변수가 올바른 주소가 아닙니다.",
    );
  }
  return { url, secret };
}

export function shortText(value: unknown, maxLength = 200): string {
  return typeof value === "string" ? value.slice(0, maxLength) : "";
}

/** Apps Script에 요청을 보내고 ok: true 인 JSON 응답만 돌려준다. */
export async function postToAppsScript(
  payload: Record<string, unknown>,
  rejectedMessage: string,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Record<string, unknown>> {
  const { url, secret } = readConfig(payload.action);

  let response: Response;
  try {
    // Apps Script는 응답을 다른 주소로 넘겨주므로(redirect) 따라가야 결과를 받을 수 있다
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, ...payload }),
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const timedOut =
      error instanceof DOMException &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    throw new AppsScriptError(
      timedOut ? "timeout" : "network",
      timedOut
        ? "Apps Script 응답 시간이 초과되었습니다."
        : "Apps Script에 연결하지 못했습니다.",
    );
  }

  const body = await response.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(body);
  } catch {
    // JSON 이 아니면(예: Apps Script 오류 페이지) 원인 확인용으로 응답 앞부분 글자를 함께 남긴다
    const snippet = body
      .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|&#39;|&quot;|&amp;/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
    throw new AppsScriptError(
      "bad_response",
      `Apps Script 응답을 읽을 수 없습니다. (HTTP ${response.status}${snippet ? `: ${snippet}` : ""})`,
    );
  }

  if (data.ok !== true) {
    throw new AppsScriptError(
      "rejected",
      shortText(data.message) || rejectedMessage,
      data,
    );
  }
  return data;
}

/*
 * 로그인 상태 (Apps Script auth-handler.gs, 스크립트 속성만 쓰고 장표에는 접근하지 않음).
 * 세션ID 는 보내지 않고 SHA-256 값만 보낸다.
 */
const AUTH_HANDLER = "ws-auth";

function checkAuthHandler(data: Record<string, unknown>) {
  if (data.handler !== AUTH_HANDLER) {
    throw new AppsScriptError(
      "bad_response",
      "Apps Script에 로그인 처리(auth-handler.gs)가 배포되어 있지 않습니다.",
    );
  }
}

/** 응답을 그대로 받는다 (ok:false 도 정상 응답 — 잠김·실패를 구분하려고) */
async function postAuth(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
  try {
    const data = await postToAppsScript(payload, "Apps Script가 로그인 요청을 거부했습니다.");
    checkAuthHandler(data);
    return data;
  } catch (error) {
    if (error instanceof AppsScriptError && error.code === "rejected") {
      checkAuthHandler(error.details);
      return error.details;
    }
    throw error;
  }
}

export type AuthLoginOutcome =
  | { ok: true }
  | { ok: false; reason: "locked"; retryAfterSec: number }
  | { ok: false; reason: "invalid" };

/**
 * 로그인 시도 1건 기록. 맞았으면 세션을 등록하고, 틀렸으면 실패 횟수를 올린다.
 * 잠겨 있으면 맞았어도 거부한다 (Apps Script 가 잠금 안에서 한 번에 판단).
 */
export async function authLoginInAppsScript(input: {
  passed: boolean;
  sessionHash: string;
  exp: number;
  step: number | null;
}): Promise<AuthLoginOutcome> {
  const data = await postAuth({
    action: "auth-login",
    result: input.passed ? "ok" : "fail",
    session: input.sessionHash,
    exp: input.exp,
    step: input.step,
  });
  if (data.ok === true) return { ok: true };
  if (data.code === "locked") {
    const retry = Number(data.retryAfterSec);
    return { ok: false, reason: "locked", retryAfterSec: Number.isFinite(retry) && retry > 0 ? Math.ceil(retry) : 60 };
  }
  if (data.code === "invalid") return { ok: false, reason: "invalid" };
  throw new AppsScriptError("bad_response", "Apps Script 로그인 응답을 이해하지 못했습니다.");
}

/** 이 세션이 아직 살아 있는지 */
export async function authCheckInAppsScript(sessionHash: string): Promise<boolean> {
  const data = await postAuth({ action: "auth-check", session: sessionHash });
  return data.ok === true;
}

/** 로그아웃 (all=true 면 모든 기기) */
export async function authLogoutInAppsScript(sessionHash: string, all: boolean): Promise<void> {
  const data = await postAuth({ action: "auth-logout", session: sessionHash, all });
  // 지웠다는 확인이 없으면(잠금 대기 초과 등) 실패로 본다 — 쿠키만 지우고 성공이라 하지 않음
  if (data.ok !== true) {
    throw new AppsScriptError("rejected", "Apps Script가 로그아웃을 처리하지 못했습니다.", data);
  }
}

export async function saveRowToAppsScript(
  row: SheetRowArray,
): Promise<AppsScriptSaveResult> {
  checkRow(row);
  const data = await postToAppsScript(
    { action: "save", row },
    "Apps Script가 저장을 거부했습니다.",
  );

  const sheet = shortText(data.sheet, 50);
  const no = data.no === undefined || data.no === null ? "" : String(data.no);
  const rowNumber = Number(data.row);
  // UMNP 판매는 No. 가 빈칸 (B열 판매 No. 없음)
  if (!sheet || !Number.isInteger(rowNumber)) {
    throw new AppsScriptError(
      "bad_response",
      "Apps Script 응답에 저장 위치(sheet, row, no)가 없습니다.",
    );
  }

  return { sheet, row: rowNumber, no, message: shortText(data.message) };
}

function checkRow(row: SheetRowArray) {
  if (row.length !== COLUMN_COUNT) {
    throw new AppsScriptError(
      "bad_response",
      `전송할 행이 ${COLUMN_COUNT}칸(A~AL)이 아닙니다.`,
    );
  }
  if (row[1] !== null) {
    throw new AppsScriptError("bad_response", "B열(No.)은 보낼 수 없습니다.");
  }
}

export type AppsScriptBatchItem =
  | {
      ok: true;
      sheet: string;
      row: number;
      no: string;
      /** 참고내용을 보조 시트에 보관했는지 (Apps Script 가 예전 버전이면 false) */
      notesSaved: boolean;
      /** 새 판매 고유 ID (sale-link.gs 가 없는 예전 Apps Script 면 없음) */
      saleId?: string;
      /** 판매연결(유입경로 등) 저장 결과: true / false(실패) / null(sale-link.gs 없음) */
      linksSaved: boolean | null;
      /** 같은 등록요청 ID 로 이미 저장돼 있던 판매 (장표에 다시 쓰지 않음) */
      repeated?: boolean;
    }
  | { ok: false; error: AppsScriptError };

/**
 * 여러 건을 Apps Script 한 번 호출로 저장한다 (잠금·열 구조 확인·장표 읽기 1번).
 * 결과는 보낸 순서대로 건별 성공/실패.
 * Apps Script 가 아직 예전 버전(여러 건 저장 미지원)이면, 아무것도 쓰지 않고
 * 거부한 것이 확실하므로 1건씩 저장하는 예전 방식으로 이어서 처리한다.
 */
export async function saveRowsToAppsScript(
  rows: SheetRowArray[],
  /** rows 와 같은 순서의 판매보고 참고내용 (장표 A~AL 이 아닌 보조 시트에 보관) */
  notes?: (Record<string, string> | null)[],
  /** rows 와 같은 순서의 판매연결 정보 (유입경로·캠페인·굿바이·판매 직원ID — 보조 시트 "웹앱판매연결") */
  links?: (Partial<SaleLink> | null)[],
): Promise<AppsScriptBatchItem[]> {
  if (rows.length === 0 || rows.length > SAVE_BATCH_MAX) {
    throw new AppsScriptError(
      "bad_response",
      `한 번에 1~${SAVE_BATCH_MAX}건까지 저장할 수 있습니다.`,
    );
  }
  rows.forEach(checkRow);

  let data: Record<string, unknown>;
  try {
    data = await postToAppsScript(
      { action: "save", rows, ...(notes ? { notes } : {}), ...(links ? { links } : {}) },
      "Apps Script가 저장을 거부했습니다.",
      BATCH_TIMEOUT_MS,
    );
  } catch (error) {
    // 예전 save-handler 는 row 가 없으면 저장 전에 "38칸(A~AL)이 아닙니다" 로 거부한다
    if (
      error instanceof AppsScriptError &&
      error.code === "rejected" &&
      error.message.includes("칸(A~AL)이 아닙니다")
    ) {
      const fallback: AppsScriptBatchItem[] = [];
      for (const row of rows) {
        try {
          fallback.push({
            ok: true,
            notesSaved: false,
            linksSaved: null,
            ...(await saveRowToAppsScript(row)),
          });
        } catch (e) {
          if (!(e instanceof AppsScriptError)) throw e;
          fallback.push({ ok: false, error: e });
        }
      }
      return fallback;
    }
    throw error;
  }

  const sheet = shortText(data.sheet, 50);
  const results = Array.isArray(data.results) ? data.results : null;
  if (!sheet || !results || results.length !== rows.length) {
    throw new AppsScriptError(
      "bad_response",
      "Apps Script 응답에 건별 저장 결과가 없습니다.",
    );
  }
  const notesSaved = data.notesSaved === true;
  const linksSaved = typeof data.linksSaved === "boolean" ? data.linksSaved : null;
  return results.map((item): AppsScriptBatchItem => {
    const r = (item ?? {}) as Record<string, unknown>;
    const rowNumber = Number(r.row);
    const no = r.no === undefined || r.no === null ? "" : String(r.no);
    const saleId = parseSaleId(r.saleId);
    // UMNP 판매는 No. 가 빈칸
    if (r.ok === true && Number.isInteger(rowNumber)) {
      return { ok: true, sheet, row: rowNumber, no, notesSaved, linksSaved, ...(saleId ? { saleId } : {}), ...(r.repeated === true ? { repeated: true } : {}) };
    }
    if (r.ok === true) {
      return {
        ok: false,
        error: new AppsScriptError(
          "bad_response",
          "Apps Script 응답에 저장 위치(row, no)가 없습니다.",
        ),
      };
    }
    return {
      ok: false,
      error: new AppsScriptError(
        "rejected",
        shortText(r.message) || "Apps Script가 저장을 거부했습니다.",
      ),
    };
  });
}

export interface AppsScriptListRow {
  /** 장표의 실제 행 번호 (9행부터) */
  row: number;
  /** B열 No. */
  no: string;
  /** A~AL 38칸 값 */
  values: unknown[];
  /** 판매보고 참고내용 (보조 시트, 이 판매에 정확히 연결된 경우만) */
  notes?: Record<string, string>;
  /** O열(SPOT정책) 셀 메모 원문 */
  spotNote?: string;
  /** 검수 보완 요청 (보조 시트 "검수보완", 이 판매에 정확히 연결된 경우만) */
  review?: SaleReview;
  /** 판매 고유 ID·상태·판매연결 (sale-link.gs, 예전 Apps Script 면 없음) */
  saleId?: string;
  saleIdState?: SaleIdState;
  link?: SaleLink;
}

const SALE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function parseSaleId(value: unknown): string | undefined {
  return typeof value === "string" && SALE_ID.test(value) ? value : undefined;
}
function parseSaleIdState(value: unknown): SaleIdState | undefined {
  return value === "ok" || value === "none" || value === "duplicate" || value === "mismatch" ? value : undefined;
}
/** 판매연결: 알려진 항목의 글자만 (짧게) */
export function parseLink(value: unknown): SaleLink | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const link = emptyLink();
  for (const key of Object.keys(link) as (keyof SaleLink)[]) {
    const v = raw[key];
    if (typeof v === "string") link[key] = v.trim().slice(0, 60);
  }
  return link;
}

export interface AppsScriptListResult {
  sheet: string;
  rows: AppsScriptListRow[];
  /** 스프레드시트에 있는 월 시트 이름 (예: ["9월", "10월"]) */
  sheets: string[];
}

/** 참고내용: 글자 값만 (항목 id 는 영문) */
function parseNotes(value: unknown): Record<string, string> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (/^[A-Za-z]{1,40}$/.test(k) && typeof v === "string" && v.trim()) {
      out[k] = v.slice(0, 500);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** O열 메모: 글자만, 앞뒤 공백 제거, 2000자까지 */
function parseSpotNoteText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim().slice(0, 2000);
  return text || undefined;
}

export function monthSheetNames(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map(String).filter((name) => /^(1[0-2]|[1-9])월$/.test(name))
    : [];
}

/** 월 시트의 판매내역을 읽어 온다. sheet 가 없으면 Apps Script가 이번 달 시트를 고른다. */
export async function listRowsFromAppsScript(
  sheet?: string,
): Promise<AppsScriptListResult> {
  const data = await postToAppsScript(
    sheet ? { action: "list", sheet } : { action: "list" },
    "Apps Script가 조회를 거부했습니다.",
  );

  const sheetName = shortText(data.sheet, 50);
  if (!sheetName || !Array.isArray(data.rows)) {
    throw new AppsScriptError(
      "bad_response",
      "Apps Script 조회 응답에 sheet 또는 rows가 없습니다.",
    );
  }

  const rows: AppsScriptListRow[] = [];
  for (const item of data.rows as unknown[]) {
    if (typeof item !== "object" || item === null) continue;
    const { row, no, values } = item as Record<string, unknown>;
    const rowNumber = Number(row);
    if (!Number.isInteger(rowNumber) || !Array.isArray(values)) continue;
    rows.push({
      row: rowNumber,
      no: no === undefined || no === null ? "" : String(no),
      values: values.slice(0, COLUMN_COUNT),
      notes: parseNotes((item as Record<string, unknown>).notes),
      spotNote: parseSpotNoteText((item as Record<string, unknown>).spotNote),
      review: parseReview((item as Record<string, unknown>).review),
      saleId: parseSaleId((item as Record<string, unknown>).saleId),
      saleIdState: parseSaleIdState((item as Record<string, unknown>).saleIdState),
      link: parseLink((item as Record<string, unknown>).link),
    });
  }
  return { sheet: sheetName, rows, sheets: monthSheetNames(data.sheets) };
}

/** 삭제 대상: 화면에서 본 판매 건의 위치와 확인용 값 */
export interface DeleteTarget {
  sheet: string;
  row: number;
  no: string;
  activatedAt: string;
  customer: string;
  ctn: string;
}

/**
 * 판매 1건 삭제를 요청한다. Apps Script가 장표의 현재 값(No.·개통일·고객·CTN)을
 * 다시 확인한 뒤 A열·C~AL열 값만 비운다 (행 삭제 아님, B열 유지).
 */
export async function deleteRowFromAppsScript(
  target: DeleteTarget,
): Promise<{ sheet: string; row: number; no: string }> {
  const data = await postToAppsScript(
    { action: "delete", target },
    "Apps Script가 삭제를 거부했습니다.",
  );
  const sheet = shortText(data.sheet, 50);
  const rowNumber = Number(data.row);
  if (!sheet || !Number.isInteger(rowNumber)) {
    throw new AppsScriptError(
      "bad_response",
      "Apps Script 삭제 응답에 sheet 또는 row가 없습니다.",
    );
  }
  return {
    sheet,
    row: rowNumber,
    no: data.no === undefined || data.no === null ? "" : String(data.no),
  };
}

/** 월별 무선 목표 읽기 (month: "2026-10"). 저장된 목표가 없으면 null */
export async function getGoalFromAppsScript(
  month: string,
): Promise<number | null> {
  const data = await postToAppsScript(
    { action: "goal-get", month },
    "Apps Script가 목표 조회를 거부했습니다.",
  );
  if (data.goal === null || data.goal === undefined) return null;
  const goal = Number(data.goal);
  if (!Number.isFinite(goal)) {
    throw new AppsScriptError(
      "bad_response",
      "목표 응답 형식이 올바르지 않습니다.",
    );
  }
  return goal;
}

/** 월별 무선 목표 저장 */
export async function setGoalInAppsScript(
  month: string,
  goal: number,
): Promise<number> {
  const data = await postToAppsScript(
    { action: "goal-set", month, goal },
    "Apps Script가 목표 저장을 거부했습니다.",
  );
  return Number(data.goal);
}

/** 수정할 칸 1개: col 0=A … 37=AL (B·C 는 서버·Apps Script 모두에서 거부) */
export interface UpdateCell {
  col: number;
  /** 화면에서 본 값 (장표 현재 값과 대조) */
  before: string;
  /** 새 값 (금액은 숫자, 지우기는 "") */
  value: string | number;
}

/**
 * 쓰지 않고 현재 값만 확인하는 칸 (중고판매 Z·AA 수정 시 AB·AC 재계산에 쓴 N·U·Z·AA·AB·AC).
 * value 가 없으므로 이 확인 기능이 없는 예전 update-handler.gs 는 요청 전체를
 * "형식 오류"로 거부한다 → 아무 칸도 쓰지 않는다 (확인 없이 덮어쓰는 일이 없다).
 */
export interface UpdateCheckCell {
  col: number;
  before: string;
  check: true;
}

/** 참고내용(웹앱참고) 한 항목 수정: 정책명(modelPolicyName)만 허용 */
export interface NotePatch {
  /** 참고 항목 id (정책명·고혜(요금)·2ND 자부담 등, lib/sale-form-layout.ts NOTE_FIELD_IDS) */
  field: string;
  /** 화면에서 본 값 (보관된 현재 값과 대조) */
  before: string;
  /** 새 값 ("" = 지우기) */
  value: string;
}

/** 예전 update-handler.gs 가 확인 칸을 받았을 때 돌려주는 거부 문구 */
const OLD_HANDLER_FORMAT_ERROR = "수정할 항목 형식이 올바르지 않습니다.";

/** update-handler.gs 가 모든 응답에 붙이는 표시 (다른 수정 코드의 응답과 구분) */
export const SALE_UPDATE_HANDLER = "ws-sale-update";

/**
 * 기존 판매 1건 수정: { action: "sale-update", target, changes }
 * target.sheet 는 실제 월 시트 이름("10월")이어야 한다 ("2026년 10월" 같은 화면 표시용 글자 금지).
 * Apps Script 가 같은 시트·같은 행의 No.·개통일·고객·CTN 과 바꿀 칸의 현재 값을 확인한 뒤
 * 바뀐 칸만 고친다. 새 행을 찾지 않는다.
 */
export async function updateRowInAppsScript(
  target: DeleteTarget,
  changes: UpdateCell[],
  checks: UpdateCheckCell[] = [],
  /**
   * onlyChanges: 바꿀 칸만 쓴다 (Apps Script 가 N·U·AB·AC 수식 변환도 하지 않음)
   * notePatches: 장표 밖 참고내용(웹앱참고) 항목 수정 (여러 개 가능, 바꾼 항목만). 있으면 changes 가 비어도 된다.
   *   바꾸지 않은 다른 참고 항목은 Apps Script 가 그대로 둔다.
   */
  options: {
    onlyChanges?: boolean;
    notePatches?: NotePatch[];
    /** 판매연결(유입경로·캠페인·리본)을 같은 요청·같은 잠금에서 함께 저장 (있으면 changes 가 비어도 된다) */
    link?: { saleId: string; staffId: string; patches: SaleLinkPatch[] };
  } = {},
): Promise<{
  sheet: string;
  row: number;
  no: string;
  values: unknown[];
  /** notePatch 를 보냈을 때만: 저장 후 이 판매의 참고내용 */
  notes?: Record<string, string>;
  /** notePatch 를 보냈을 때만: 참고내용 저장 성공 여부 */
  notePatched?: boolean;
  /** G열이 O 가 되어 진행 중 검수 보완 요청을 닫았으면 true */
  reviewClosed?: boolean;
  /** link 를 보냈을 때만: 판매연결 저장 성공 여부 (false = 장표 수정은 됐고 판매연결만 실패) */
  linkSaved?: boolean;
  saleId?: string;
  link?: SaleLink;
}> {
  const notePatches = options.notePatches ?? [];
  const notePatch = notePatches.length > 0 ? notePatches : null;
  const linkPart = options.link && options.link.patches.length > 0 ? options.link : null;
  if (
    (changes.length === 0 && !notePatch && !linkPart) ||
    (notePatch && options.onlyChanges) ||
    [...changes, ...checks].some((c) => c.col === 1 || c.col === 2)
  ) {
    throw new AppsScriptError(
      "bad_response",
      "No.(B열)·개통일(C열)은 수정할 수 없습니다.",
    );
  }
  if (!/^(1[0-2]|[1-9])월$/.test(target.sheet)) {
    throw new AppsScriptError(
      "bad_response",
      `월 시트 이름이 올바르지 않습니다: ${target.sheet}`,
    );
  }
  const notDeployed = (reply: string) =>
    new AppsScriptError(
      "rejected",
      "Apps Script에 최신 판매 수정 코드(update-handler.gs)가 배포되어 있지 않아 수정하지 않았습니다. " +
        "안내대로 update-handler.gs 교체·doPost 한 줄 추가 후 새 버전으로 배포해 주세요." +
        (reply ? ` (Apps Script 응답: ${reply})` : ""),
    );
  let data: Record<string, unknown>;
  try {
    data = await postToAppsScript(
      {
        action: "sale-update",
        target,
        changes: [
          ...changes,
          ...checks,
          // col: -1 → 정책명 수정 기능이 없는 예전 update-handler.gs 는 요청 전체를 "형식 오류"로 거부 (아무것도 안 씀)
          ...notePatches.map((p) => ({
            col: -1,
            before: null,
            note: p.field,
            noteBefore: p.before,
            noteValue: p.value,
          })),
        ],
        ...(options.onlyChanges ? { keepRowFormulas: true } : {}),
        ...(linkPart ? { link: linkPart } : {}),
      },
      "Apps Script가 수정을 거부했습니다.",
    );
  } catch (error) {
    // 정책명 항목을 모르는 예전 update-handler.gs: 아무것도 쓰지 않고 거부했다
    if (
      notePatch &&
      error instanceof AppsScriptError &&
      error.code === "rejected" &&
      error.details.handler === SALE_UPDATE_HANDLER &&
      error.message === OLD_HANDLER_FORMAT_ERROR
    ) {
      throw new AppsScriptError(
        "rejected",
        "참고 항목(장표 저장 안 함) 수정은 Apps Script에 최신 update-handler.gs·notes.gs 를 배포해야 저장할 수 있습니다. " +
          "이번 수정은 장표에 저장되지 않았습니다.",
      );
    }
    // 확인 칸을 모르는 예전 update-handler.gs: 아무것도 쓰지 않고 거부했다
    if (
      checks.length > 0 &&
      error instanceof AppsScriptError &&
      error.code === "rejected" &&
      error.details.handler === SALE_UPDATE_HANDLER &&
      error.message === OLD_HANDLER_FORMAT_ERROR
    ) {
      throw new AppsScriptError(
        "rejected",
        "중고판매(Z·AA) 수정은 Apps Script에 최신 update-handler.gs 를 배포해야 저장할 수 있습니다. " +
          "이번 수정은 장표에 저장되지 않았습니다. (다른 항목 수정은 지금도 가능합니다)",
      );
    }
    // 우리 update-handler 가 아닌 다른 코드가 대답했으면 원인을 분명히 알려준다
    if (
      error instanceof AppsScriptError &&
      error.code === "rejected" &&
      error.details.handler !== SALE_UPDATE_HANDLER
    ) {
      throw notDeployed(error.message);
    }
    throw error;
  }
  if (data.handler !== SALE_UPDATE_HANDLER) throw notDeployed("");
  const sheet = shortText(data.sheet, 50);
  const rowNumber = Number(data.row);
  if (
    !sheet ||
    rowNumber !== target.row ||
    !Array.isArray(data.values) ||
    data.values.length < COLUMN_COUNT
  ) {
    throw new AppsScriptError(
      "bad_response",
      "Apps Script 수정 응답을 확인하지 못했습니다. update-handler.gs 가 추가·배포되었는지 확인해 주세요.",
    );
  }
  return {
    sheet,
    row: rowNumber,
    no: data.no === undefined || data.no === null ? "" : String(data.no),
    values: data.values.slice(0, COLUMN_COUNT),
    ...(data.reviewClosed === true ? { reviewClosed: true } : {}),
    ...(linkPart
      ? (() => {
          const saleId = parseSaleId(data.saleId);
          const link = parseLink(data.link);
          // 예전 update-handler.gs 는 link 를 모른 채 장표만 고친다 → 판매연결은 저장 안 됨으로 알림
          return { linkSaved: data.linkSaved === true && !!saleId && !!link, ...(saleId ? { saleId } : {}), ...(link ? { link } : {}) };
        })()
      : {}),
    ...(notePatch
      ? {
          notePatched: data.notePatched === true,
          notes: parseNotes(data.notes) ?? {},
        }
      : {}),
  };
}

/** inspection-review.gs 가 모든 응답에 붙이는 표시 */
export const INSPECTION_REVIEW_HANDLER = "ws-inspection-review";

/**
 * 검수 보완 요청 저장(save)·취소(cancel): { action: "inspection-review", op, target, before, content }
 * 월 시트에는 쓰지 않는다. Apps Script 가 판매 식별(행 + No.·개통일·고객·CTN)과
 * 저장된 미비내용(before)을 확인한 뒤 보조 시트 "검수보완" 에만 저장한다.
 */
export async function saveReviewInAppsScript(
  target: DeleteTarget,
  op: "save" | "cancel",
  before: string,
  content: string,
): Promise<{ review: SaleReview | undefined; message: string }> {
  if (!/^(1[0-2]|[1-9])월$/.test(target.sheet)) {
    throw new AppsScriptError("bad_response", `월 시트 이름이 올바르지 않습니다: ${target.sheet}`);
  }
  const notDeployed = new AppsScriptError(
    "rejected",
    "Apps Script에 검수 보완 요청 코드(inspection-review.gs)와 최신 update-handler.gs 가 배포되어 있지 않아 저장하지 않았습니다.",
  );
  let data: Record<string, unknown>;
  try {
    data = await postToAppsScript(
      { action: "inspection-review", op, target, before, content },
      "Apps Script가 보완 요청 저장을 거부했습니다.",
    );
  } catch (error) {
    if (
      error instanceof AppsScriptError &&
      error.code === "rejected" &&
      error.details.handler !== INSPECTION_REVIEW_HANDLER
    ) {
      throw notDeployed;
    }
    throw error;
  }
  if (data.handler !== INSPECTION_REVIEW_HANDLER) throw notDeployed;
  return { review: parseReview(data.review), message: shortText(data.message) };
}

/* ── 예산관리 고불비사용 (gobulbi.gs, 별도 시트 "고불비사용내역") ─────────── */

const GOBULBI_NOT_DEPLOYED =
  "Apps Script에 고불비사용 코드(gobulbi.gs)와 최신 update-handler.gs 가 배포되어 있지 않아 처리하지 않았습니다.";

/** gobulbi.gs 에 요청. 우리 코드(handler 표시)가 대답한 ok 응답만 돌려준다 */
async function postGobulbi(
  payload: Record<string, unknown>,
  rejectedMessage: string,
): Promise<Record<string, unknown>> {
  let data: Record<string, unknown>;
  try {
    data = await postToAppsScript({ action: "gobulbi", ...payload }, rejectedMessage);
  } catch (error) {
    if (
      error instanceof AppsScriptError &&
      error.code === "rejected" &&
      error.details.handler !== GOBULBI_HANDLER
    ) {
      // 다른 코드(예전 Apps Script)가 거부: 고불비 기능이 아직 배포되지 않음
      throw new AppsScriptError("rejected", GOBULBI_NOT_DEPLOYED, { notDeployed: true });
    }
    throw error;
  }
  if (data.handler !== GOBULBI_HANDLER) {
    throw new AppsScriptError("rejected", GOBULBI_NOT_DEPLOYED, { notDeployed: true });
  }
  return data;
}

/** 한 달 고불비사용 (삭제 제외, 지급일 기준) */
export async function listGobulbiFromAppsScript(month: string): Promise<GobulbiMonth> {
  const data = await postGobulbi({ op: "list", month }, "Apps Script가 고불비사용 조회를 거부했습니다.");
  if (data.month !== month || !Array.isArray(data.items) || typeof data.total !== "number") {
    throw new AppsScriptError("bad_response", "고불비사용 조회 응답 형식이 올바르지 않습니다.");
  }
  const items: GobulbiItem[] = [];
  for (const raw of data.items) {
    const item = parseGobulbiItem(raw);
    if (!item) throw new AppsScriptError("bad_response", "고불비사용 내역 형식이 올바르지 않습니다.");
    items.push(item);
  }
  const total = items.reduce((t, i) => t + i.amount, 0);
  if (total !== data.total) {
    throw new AppsScriptError("bad_response", "고불비사용 합계가 내역과 맞지 않습니다.");
  }
  return {
    month,
    items,
    total,
    invalidRows: typeof data.invalidRows === "number" ? data.invalidRows : 0,
  };
}

export interface GobulbiInput {
  content: string;
  amount: number;
  seller: string;
}

function savedItem(data: Record<string, unknown>): GobulbiItem {
  const item = parseGobulbiItem(data.item);
  if (!item) throw new AppsScriptError("bad_response", "고불비사용 저장 응답을 확인하지 못했습니다.");
  return item;
}

export async function createGobulbiInAppsScript(
  month: string,
  id: string,
  input: GobulbiInput,
): Promise<{ item: GobulbiItem; duplicate: boolean; message: string }> {
  const data = await postGobulbi(
    { op: "create", month, id, ...input },
    "Apps Script가 고불비사용 등록을 거부했습니다.",
  );
  const item = savedItem(data);
  if (item.id !== id || item.amount !== input.amount || item.content !== input.content || item.seller !== input.seller) {
    throw new AppsScriptError("bad_response", "저장된 고불비사용 내용이 요청과 다릅니다. 새로고침해 확인해 주세요.");
  }
  return { item, duplicate: data.duplicate === true, message: shortText(data.message) };
}

export async function updateGobulbiInAppsScript(
  id: string,
  before: GobulbiBefore,
  input: GobulbiInput,
): Promise<{ item: GobulbiItem; message: string }> {
  const data = await postGobulbi(
    { op: "update", id, before, ...input },
    "Apps Script가 고불비사용 수정을 거부했습니다.",
  );
  const item = savedItem(data);
  if (item.id !== id || item.amount !== input.amount || item.content !== input.content || item.seller !== input.seller) {
    throw new AppsScriptError("bad_response", "수정된 고불비사용 내용이 요청과 다릅니다. 새로고침해 확인해 주세요.");
  }
  return { item, message: shortText(data.message) };
}

export async function deleteGobulbiInAppsScript(
  id: string,
  before: GobulbiBefore,
): Promise<{ message: string }> {
  const data = await postGobulbi({ op: "delete", id, before }, "Apps Script가 고불비사용 삭제를 거부했습니다.");
  if (data.id !== id) {
    throw new AppsScriptError("bad_response", "고불비사용 삭제 응답을 확인하지 못했습니다. 새로고침해 확인해 주세요.");
  }
  return { message: shortText(data.message) };
}

/* ---------- 판매연결 (sale-link.gs) ---------- */

export const SALE_LINK_HANDLER = "ws-sale-link";

export interface SaleLinkPatch {
  field: SaleLinkField;
  /** 화면에서 본 값 (저장된 현재 값과 대조) */
  before: string;
  /** 새 값 ("" = 지우기) */
  value: string;
}

/**
 * 판매 1건의 판매연결 정보 저장. Apps Script 가 행·No.·개통일·고객·CTN·판매 ID 와 각 항목의 현재 값을 확인한 뒤 저장한다.
 * 예전 판매(ID 없음, saleId "")는 확인이 끝난 그 행에만 새 ID 를 만든다. ID 가 중복된 판매는 거부(확인 필요).
 */
export async function saveSaleLinkInAppsScript(input: {
  target: { sheet: string; row: number; no: string; activatedAt: string; customer: string; ctn: string };
  saleId: string;
  staffId: string;
  patches: SaleLinkPatch[];
  /** 확인 필요(mismatch) 판매를 새 ID 로 다시 연결 (예전 기록은 옮기지 않고 분리) */
  relink?: boolean;
}): Promise<{ saleId: string; link: SaleLink }> {
  let data: Record<string, unknown>;
  try {
    data = await postToAppsScript({ action: "sale-link-set", ...input }, "Apps Script가 판매연결 저장을 거부했습니다.");
  } catch (error) {
    // 예전 Apps Script(sale-link.gs 없음)는 이 요청을 다른 처리기로 넘겨 handler 표시 없이 거부한다
    if (error instanceof AppsScriptError && error.code === "rejected") {
      const details = error.details as Record<string, unknown> | undefined;
      if (details?.handler !== SALE_LINK_HANDLER) {
        throw new AppsScriptError("bad_response", "Apps Script에 판매연결 처리(sale-link.gs)가 배포되어 있지 않습니다.");
      }
    }
    throw error;
  }
  const saleId = parseSaleId(data.saleId);
  const link = parseLink(data.link);
  if (data.handler !== SALE_LINK_HANDLER || !saleId || !link) {
    throw new AppsScriptError("bad_response", "Apps Script에 판매연결 처리(sale-link.gs)가 배포되어 있지 않습니다.");
  }
  return { saleId, link };
}

/* ---------- 목표관리 (goal-handler.gs: goal-board-*) ---------- */

export const GOAL_HANDLER = "ws-goal";

async function postGoalBoard(payload: Record<string, unknown>, fallback: string): Promise<Record<string, unknown>> {
  const data = await postToAppsScript(payload, fallback);
  if (data.handler !== GOAL_HANDLER) {
    throw new AppsScriptError("bad_response", "Apps Script에 목표관리(goal-handler.gs 최신)가 배포되어 있지 않습니다.");
  }
  return data;
}

export async function getGoalBoardFromAppsScript(month: string): Promise<GoalItem[]> {
  const data = await postGoalBoard({ action: "goal-board-get", month }, "Apps Script가 목표 조회를 거부했습니다.");
  return Array.isArray(data.goals) ? data.goals.map(parseGoalItem).filter((g): g is GoalItem => g !== null) : [];
}

export async function setGoalBoardInAppsScript(month: string, items: GoalChange[]): Promise<GoalItem[]> {
  const data = await postGoalBoard(
    { action: "goal-board-set", month, by: "점장(웹앱)", items },
    "Apps Script가 목표 저장을 거부했습니다.",
  );
  return Array.isArray(data.goals) ? data.goals.map(parseGoalItem).filter((g): g is GoalItem => g !== null) : [];
}

export async function getGoalHistoryFromAppsScript(month: string): Promise<GoalHistoryItem[]> {
  const data = await postGoalBoard({ action: "goal-history-get", month }, "Apps Script가 목표 이력 조회를 거부했습니다.");
  if (!Array.isArray(data.history)) return [];
  const out: GoalHistoryItem[] = [];
  for (const raw of data.history.slice(0, 200)) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
    out.push({
      at: shortText(r.at, 20),
      scope: r.scope === "staff" ? "staff" : "store",
      staffId: shortText(r.staffId, 10),
      metric: shortText(r.metric, 20),
      before: num(r.before),
      after: num(r.after),
      by: shortText(r.by, 20),
    });
  }
  return out;
}

/* ---------- 유입경로 항목 · 캠페인 목록 (config-handler.gs, update-handler.gs 입구로 전달) ---------- */

export const CONFIG_HANDLER = "ws-config";

async function postConfig(payload: Record<string, unknown>, fallback: string): Promise<Record<string, unknown>> {
  let data: Record<string, unknown>;
  try {
    data = await postToAppsScript(payload, fallback);
  } catch (error) {
    if (error instanceof AppsScriptError && error.code === "rejected" && error.details.handler !== CONFIG_HANDLER) {
      throw new AppsScriptError("bad_response", "Apps Script에 유입경로·캠페인 설정(config-handler.gs)이 배포되어 있지 않습니다.");
    }
    throw error;
  }
  if (data.handler !== CONFIG_HANDLER) {
    throw new AppsScriptError("bad_response", "Apps Script에 유입경로·캠페인 설정(config-handler.gs)이 배포되어 있지 않습니다.");
  }
  return data;
}

export async function getSalesConfigFromAppsScript(): Promise<SalesConfig> {
  return parseSalesConfig(await postConfig({ action: "config-get" }, "Apps Script가 설정 조회를 거부했습니다."));
}

export async function saveInflowOptionsInAppsScript(items: InflowOption[], version: string): Promise<SalesConfig> {
  return parseSalesConfig(await postConfig({ action: "config-inflow-save", items, version }, "Apps Script가 유입경로 저장을 거부했습니다."));
}

export async function saveCampaignInAppsScript(
  campaign: CampaignInput & { id?: string },
  version: string,
): Promise<{ id: string; config: SalesConfig }> {
  const data = await postConfig({ action: "config-campaign-save", campaign, version }, "Apps Script가 캠페인 저장을 거부했습니다.");
  const id = typeof data.id === "string" && /^CMP-\d{4}$/.test(data.id) ? data.id : "";
  if (!id) throw new AppsScriptError("bad_response", "Apps Script 캠페인 저장 응답을 확인하지 못했습니다.");
  return { id, config: parseSalesConfig(data) };
}

export async function attachCampaignInAppsScript(campaignId: string, apply: boolean): Promise<number> {
  const data = await postConfig({ action: "config-campaign-attach", campaignId, apply }, "Apps Script가 캠페인 연결을 거부했습니다.");
  const n = Number(data.count);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}
