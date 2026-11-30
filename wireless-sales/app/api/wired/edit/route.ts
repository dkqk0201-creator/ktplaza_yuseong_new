import { requireAuth } from "@/lib/server/auth";
import { wiredEditOp, type WiredEditRequest } from "@/lib/server/wired";
import { reply, wiredFailure } from "@/lib/server/wired-route";
import { activeStaffNames } from "@/lib/data/staff-list";
import { WIRED_ID_RE, WIRED_LINE_ID_RE, WIRED_REQUEST_ID_RE, parseWiredInput, wiredInputError } from "@/lib/wired/types";

/*
 * 5차: 유선 판매 수정·삭제·복구 (관리자 로그인 필요 — 이 앱은 점장 1명 전용 로그인이라 로그인 = 관리자).
 * 화면에서 버튼을 숨기는 것과 별개로 여기서 로그인·입력을 다시 확인하고, Apps Script 가 잠금 안에서
 * 버전(동시 수정)·요청ID(중복 클릭)·번호 충돌을 한 번 더 확인한다.
 *   { op: "edit", requestId, id, version, sale, lines: [{id|null, version}], sellerUnchanged?, dryRun? }
 *   { op: "delete", requestId, id, version, reason?, dryRun? }    소프트 삭제 (상태만 "삭제"). 사유가 없으면 WIRED_DELETE_DEFAULT_REASON
 *   { op: "restore", requestId, id, version, dryRun? }            삭제한 판매 복구
 *   { op: "journalRevert", opId }                                 끝나지 않은 작업을 변경 전으로 되돌림
 */

/** 사유 입력 없이 삭제할 때 기록되는 문구 (작업 이력·삭제 기록에 남음) */
const WIRED_DELETE_DEFAULT_REASON = "사유 입력 없음 (점장 삭제)";

function parse(o: Record<string, unknown>): WiredEditRequest | string {
  if (o.op === "journalRevert") {
    if (typeof o.opId !== "string" || !/^wj-[0-9a-f-]{8,40}$/.test(o.opId)) return "작업 ID 가 올바르지 않습니다.";
    return { op: "journalRevert", opId: o.opId };
  }
  if (typeof o.requestId !== "string" || !WIRED_REQUEST_ID_RE.test(o.requestId)) return "요청 ID 가 올바르지 않습니다.";
  if (typeof o.id !== "string" || !WIRED_ID_RE.test(o.id)) return "판매 ID 가 올바르지 않습니다.";
  if (typeof o.version !== "number" || !Number.isInteger(o.version) || o.version < 1) return "버전 정보가 없습니다. 새로고침해 주세요.";
  const base = { requestId: o.requestId, id: o.id, version: o.version, dryRun: o.dryRun === true };
  switch (o.op) {
    case "delete": {
      // 2026-11-30: 화면에서 삭제 사유 입력을 없앰 → 사유가 없으면 정해진 문구로 기록 (Apps Script 는 그대로 사유 1~200자 확인)
      const reason = typeof o.reason === "string" ? o.reason.trim() : "";
      if (reason.length > 200) return "삭제 사유는 200자까지 적을 수 있습니다.";
      return { op: "delete", ...base, reason: reason || WIRED_DELETE_DEFAULT_REASON };
    }
    case "restore":
      return { op: "restore", ...base };
    case "edit": {
      const raw = (o.sale ?? {}) as Record<string, unknown>;
      // 이전 등록(1차)은 판매구분이 "" — 검사만 순신규로 하고 그대로 보냄 (상품·구분 변경은 Apps Script 가 막음)
      const legacy = raw.saleType === "";
      // 접속번호는 등록과 같게 숫자만 저장 (화면 표시는 하이픈)
      const rawLine = typeof raw.line === "string" ? raw.line.replace(/[^0-9]/g, "") : raw.line;
      const sale = parseWiredInput({ ...raw, line: rawLine, ...(legacy ? { saleType: "순신규" } : {}) });
      if (!sale) return "수정 내용 형식이 올바르지 않습니다.";
      const err = wiredInputError(sale);
      if (err) return err;
      const sellerUnchanged = o.sellerUnchanged === true;
      if (!sellerUnchanged && !activeStaffNames(sale.receivedAt.slice(0, 7)).includes(sale.seller)) return `판매자 '${sale.seller}' 이(가) 그 달 직원 목록에 없습니다.`;
      const ls = Array.isArray(o.lines) ? o.lines : null;
      if (!ls || (!legacy && ls.length !== sale.products.length) || ls.length > 8) return "상품 정보가 올바르지 않습니다. 새로고침해 주세요.";
      const lines: { id: string | null; version: number }[] = [];
      for (const x of ls as Record<string, unknown>[]) {
        if (!x || (x.id !== null && (typeof x.id !== "string" || !WIRED_LINE_ID_RE.test(x.id)))) return "상품 판매 ID 가 올바르지 않습니다.";
        const version = typeof x.version === "number" && Number.isInteger(x.version) && x.version >= 0 ? x.version : -1;
        if (version < 0) return "상품 버전 정보가 없습니다. 새로고침해 주세요.";
        lines.push({ id: x.id as string | null, version });
      }
      return { op: "edit", ...base, sale: legacy ? { ...sale, saleType: "" } : sale, lines, sellerUnchanged };
    }
    default:
      return "알 수 없는 작업입니다.";
  }
}

export async function POST(request: Request) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  let body: Record<string, unknown>;
  try {
    body = ((await request.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return reply({ ok: false, message: "요청 형식이 올바르지 않습니다." }, 400);
  }
  const req = parse(body);
  if (typeof req === "string") return reply({ ok: false, message: req }, 400);
  try {
    const r = await wiredEditOp(req);
    return reply({ ok: true, message: r.message, duplicate: r.duplicate, sale: r.sale, plan: r.plan, impact: r.impact });
  } catch (error) {
    return wiredFailure(error, `판매 ${req.op}`);
  }
}
