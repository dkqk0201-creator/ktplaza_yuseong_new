import { requireAuth } from "@/lib/server/auth";
import { changeWiredSpot, type WiredSpotRequest } from "@/lib/server/wired";
import { reply, wiredFailure } from "@/lib/server/wired-route";
import { AMOUNT_MAX, WIRED_BATCH_ID_RE, WIRED_ID_RE, WIRED_SPOT_ID_RE } from "@/lib/wired/types";

/*
 * 유선 충청정책 (점장 등록 · 관리자 로그인 필요). 직원 카톡 보고에서는 자동 등록하지 않는다.
 *   { op: "spotAdd", batchId, spotNo, amount, targets: [판매ID…] }   여러 판매에 같은 충청번호·금액 일괄등록
 *       같은 판매에 같은 충청번호가 이미 있으면 그 판매는 제외 (중복 등록 방지), 같은 batchId 재전송은 다시 쓰지 않음
 *   { op: "spotCancel", entryIds: [...] } | { op: "spotCancel", batchId }   등록 취소(되돌리기) — 행을 지우지 않고 상태만 "취소"
 * 저장소: 유선 전용 장표(유선충청내역)만. 무선 충청관리·무선 예산과 무관.
 */

function parse(o: Record<string, unknown>): WiredSpotRequest | string {
  if (o.op === "spotAdd") {
    if (typeof o.batchId !== "string" || !WIRED_BATCH_ID_RE.test(o.batchId)) return "일괄 ID 가 올바르지 않습니다.";
    const spotNo = typeof o.spotNo === "string" ? o.spotNo.trim() : "";
    if (!spotNo || spotNo.length > 30) return "충청번호를 확인해 주세요.";
    if (typeof o.amount !== "number" || !Number.isInteger(o.amount) || o.amount < 1 || o.amount > AMOUNT_MAX) return "충청 확보금액을 확인해 주세요 (1원 이상).";
    const targets = Array.isArray(o.targets) ? o.targets : null;
    if (!targets || targets.length < 1 || targets.length > 100) return "대상 판매를 1~100건 선택해 주세요.";
    if (!targets.every((t) => typeof t === "string" && WIRED_ID_RE.test(t)) || new Set(targets).size !== targets.length) return "대상 판매 ID 가 올바르지 않거나 겹칩니다.";
    return { op: "spotAdd", batchId: o.batchId, spotNo, amount: o.amount, targets: targets as string[] };
  }
  if (o.op === "spotCancel") {
    if (Array.isArray(o.entryIds)) {
      if (o.entryIds.length < 1 || o.entryIds.length > 200 || !o.entryIds.every((x) => typeof x === "string" && WIRED_SPOT_ID_RE.test(x))) return "취소할 충청 등록을 확인해 주세요.";
      return { op: "spotCancel", entryIds: o.entryIds as string[] };
    }
    if (typeof o.batchId === "string" && WIRED_BATCH_ID_RE.test(o.batchId)) return { op: "spotCancel", batchId: o.batchId };
    return "취소할 충청 등록을 확인해 주세요.";
  }
  return "알 수 없는 작업입니다.";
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
    const r = await changeWiredSpot(req);
    return reply({ ok: true, message: r.message, sales: r.sales, added: r.added, cancelled: r.cancelled, skipped: r.skipped, duplicate: r.duplicate });
  } catch (error) {
    return wiredFailure(error, `충청(${req.op})`);
  }
}
