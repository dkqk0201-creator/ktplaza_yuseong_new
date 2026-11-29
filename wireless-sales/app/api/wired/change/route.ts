import { requireAuth } from "@/lib/server/auth";
import { changeWiredSale, type WiredChange } from "@/lib/server/wired";
import { reply, wiredFailure } from "@/lib/server/wired-route";
import { AMOUNT_MAX, MEMO_STATUSES, WIRED_ID_RE, isValidDate, type MemoStatus } from "@/lib/wired/types";

/*
 * 유선 판매 변경 (관리자 로그인 필요). 화면에서 본 version 과 장표 version 이 같을 때만 바꾼다 (동시 수정 충돌 방지).
 *   { op: "open", id, version, done }                 개통 완료 체크 / 해제 (이력: 유선개통이력)
 *   { op: "schedule", id, version, date }             개통 예정일 변경 (이력: 유선개통이력)
 *   { op: "memo", id, version, status }               점장관리 상태 (이력: 유선점장관리이력)
 *   { op: "budget", id, version, kos, otherName, other, spotNo, spot, benefit }  예산 4항목 (이력: 유선예산수정이력)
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
    case "schedule":
      if (typeof o.date !== "string" || !isValidDate(o.date)) return "개통 예정일을 확인해 주세요.";
      return { op: "schedule", ...base, date: o.date };
    case "memo":
      if (!(MEMO_STATUSES as readonly unknown[]).includes(o.status)) return "점장관리 상태를 확인해 주세요.";
      return { op: "memo", ...base, status: o.status as MemoStatus };
    case "budget": {
      if (![o.kos, o.other, o.spot, o.benefit].every(amount)) return "금액을 확인해 주세요 (0 이상 정수).";
      if (typeof o.otherName !== "string" || o.otherName.length > 100 || typeof o.spotNo !== "string" || o.spotNo.length > 60) return "정책명·번호를 확인해 주세요.";
      if ((o.other as number) > 0 && !o.otherName.trim()) return "그외(스팟제외) 정책명이 없습니다.";
      return {
        op: "budget", ...base, kos: o.kos as number, otherName: o.otherName.trim(), other: o.other as number,
        spotNo: o.spotNo.trim(), spot: o.spot as number, benefit: o.benefit as number,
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
