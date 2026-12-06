import { requireAuth } from "@/lib/server/auth";
import { changeWiredSale, type WiredChange } from "@/lib/server/wired";
import { reply, wiredFailure } from "@/lib/server/wired-route";
import { AMOUNT_MAX, MEMO_STATUSES, WIRED_ID_RE, WIRED_LINE_ID_RE, isValidDate, joinPolicyNames, splitPolicyNames, type MemoStatus } from "@/lib/wired/types";

/*
 * 유선 판매 변경 (관리자 로그인 필요). 화면에서 본 version 과 장표 version 이 같을 때만 바꾼다 (동시 수정 충돌 방지).
 *   { op: "lineOpen", id, lineId, version, done }     상품 1개 개통 완료 체크 / 해제 (version = 상품 행 버전, 이력: 유선개통이력)
 *   { op: "open", id, version, done }                 1차 이전 등록(상품 행 없음) 개통 완료 체크 / 해제
 *   { op: "renewConfirm", id, version, done }         GTT 없는 약정갱신 예산 확정 / 해제 (점장 직접, 이력: 유선예산수정이력)
 *   { op: "lineRetype", id, version, lines: [{id, version}] }  4차: 약정갱신 번호로 남은 GTT → 순신규 번호 (기존 상품 행 수정, 예산·접수 그대로, 이력: 유선개통이력)
 *   { op: "schedule", id, version, date }             개통 예정일 변경 (이력: 유선개통이력)
 *   { op: "memo", id, version, status }               점장관리 상태 (이력: 유선점장관리이력)
 *   { op: "budget", id, version, kos, otherName, other, benefit, reason? }  확보·그외(정책명 여러 개)·고객혜택 (이력: 유선예산수정이력)
 *       충청정책은 여기서 바꾸지 않는다 (/api/wired/spot). reason: edit | other(그외 정책 관리) | revert(되돌리기)
 */

const amount = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= AMOUNT_MAX;

function parseChange(o: Record<string, unknown>): WiredChange | string {
  if (typeof o.id !== "string" || !WIRED_ID_RE.test(o.id)) return "판매 ID 가 올바르지 않습니다.";
  if (typeof o.version !== "number" || !Number.isInteger(o.version) || o.version < 1) return "버전 정보가 없습니다. 새로고침해 주세요.";
  const base = { id: o.id, version: o.version };
  switch (o.op) {
    case "open":
      if (typeof o.done !== "boolean") return "완료 여부가 없습니다.";
      return { op: "open", ...base, done: o.done };
    case "renewConfirm":
      if (typeof o.done !== "boolean") return "확정 여부가 없습니다.";
      return { op: "renewConfirm", ...base, done: o.done };
    case "groupOpen":
    case "lineRetype": {
      const ls = o.lines;
      if (!Array.isArray(ls) || ls.length < 1 || ls.length > 8) return "변경할 상품 정보가 없습니다. 새로고침해 주세요.";
      const lines: { id: string; version: number }[] = [];
      for (const x of ls as Record<string, unknown>[]) {
        if (!x || typeof x.id !== "string" || !WIRED_LINE_ID_RE.test(x.id) || typeof x.version !== "number" || !Number.isInteger(x.version) || x.version < 1) return "상품 판매 ID 가 올바르지 않습니다.";
        lines.push({ id: x.id, version: x.version });
      }
      if (o.op === "groupOpen") {
        if ((o.group !== "standard" && o.group !== "gtt") || typeof o.done !== "boolean" ||
            typeof o.requestId !== "string" || !/^req-[0-9a-z-]{6,60}$/.test(o.requestId)) {
          return "개통 완료 요청을 확인해 주세요.";
        }
        return { op: "groupOpen", ...base, lines, group: o.group, done: o.done, requestId: o.requestId };
      }
      return { op: "lineRetype", ...base, lines };
    }
    case "lineOpen":
      if (typeof o.lineId !== "string" || !WIRED_LINE_ID_RE.test(o.lineId)) return "상품 판매 ID 가 올바르지 않습니다.";
      if (typeof o.done !== "boolean") return "완료 여부가 없습니다.";
      return { op: "lineOpen", ...base, lineId: o.lineId, done: o.done };
    case "schedule":
      if (typeof o.date !== "string" || !isValidDate(o.date)) return "개통 예정일을 확인해 주세요.";
      return { op: "schedule", ...base, date: o.date };
    case "memo":
      if (!(MEMO_STATUSES as readonly unknown[]).includes(o.status)) return "점장관리 상태를 확인해 주세요.";
      return { op: "memo", ...base, status: o.status as MemoStatus };
    case "budget": {
      if (![o.kos, o.other, o.benefit].every(amount)) return "금액을 확인해 주세요 (0 이상 정수).";
      if (typeof o.otherName !== "string" || o.otherName.length > 300) return "그외 정책명을 확인해 주세요.";
      if (o.spot !== undefined || o.spotNo !== undefined) return "충청정책은 유선 예산관리 > 충청정책 관리에서 바꿔 주세요.";
      const reason = o.reason === undefined ? "edit" : o.reason;
      if (reason !== "edit" && reason !== "other" && reason !== "revert") return "알 수 없는 수정 구분입니다.";
      return {
        op: "budget", ...base, kos: o.kos as number, otherName: joinPolicyNames(splitPolicyNames(o.otherName)), other: o.other as number,
        benefit: o.benefit as number, reason,
      };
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
  const change = parseChange(body);
  if (typeof change === "string") return reply({ ok: false, message: change }, 400);
  try {
    const sale = await changeWiredSale(change);
    return reply({ ok: true, message: "저장했습니다.", sale });
  } catch (error) {
    return wiredFailure(error, `변경(${change.op})`);
  }
}
