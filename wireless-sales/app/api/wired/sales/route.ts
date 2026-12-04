import { AppsScriptError } from "@/lib/server/apps-script";
import { requireAuth } from "@/lib/server/auth";
import { createWiredSale, listWiredSales } from "@/lib/server/wired";
import { reply, wiredFailure } from "@/lib/server/wired-route";
import { activeStaffNames } from "@/lib/data/staff-list";
import { parseWiredInput, wiredInputError, WIRED_REQUEST_ID_RE } from "@/lib/wired/types";

/*
 * 유선 판매 (관리자 로그인 필요, 유선 전용 저장소만 사용 — 무선장표·무선 예산과 무관)
 *   GET                                         → 유선판매원장의 사용 중인 판매 전체 (+ 5차: 삭제된 판매·끝나지 않은 작업)
 *   POST { items: [{ requestId, sale }] }       → 유선 간편등록 (같은 requestId 재전송은 새로 쓰지 않음)
 */

export async function GET(request: Request) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  try {
    const { sales, invalidRows, deleted, incomplete } = await listWiredSales();
    return reply({ ok: true, message: "", sales, invalidRows, deleted, incomplete });
  } catch (error) {
    return wiredFailure(error, "조회");
  }
}

const MAX_ITEMS = 20;
const invalidBatch = (message: string) => reply({ ok: false, notSaved: true, message }, 400);

export async function POST(request: Request) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  let body: Record<string, unknown>;
  try {
    body = ((await request.json()) ?? {}) as Record<string, unknown>;
  } catch {
    return invalidBatch("요청 형식이 올바르지 않습니다.");
  }
  const items = Array.isArray(body.items) ? body.items : null;
  if (!items || items.length === 0 || items.length > MAX_ITEMS) return invalidBatch(`한 번에 1~${MAX_ITEMS}건까지 등록할 수 있습니다.`);
  // 전부 먼저 검사 — 하나라도 틀리면 아무것도 저장하지 않음
  const parsed: { requestId: string; sale: NonNullable<ReturnType<typeof parseWiredInput>> }[] = [];
  for (const [i, raw] of items.entries()) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const requestId = typeof o.requestId === "string" ? o.requestId : "";
    if (!WIRED_REQUEST_ID_RE.test(requestId)) return invalidBatch(`${i + 1}번째: 요청 ID 가 올바르지 않습니다.`);
    const sale = parseWiredInput(o.sale);
    if (!sale) return invalidBatch(`${i + 1}번째: 판매 정보 형식이 올바르지 않습니다.`);
    const err = wiredInputError(sale);
    if (err) return invalidBatch(`${i + 1}번째: ${err}`);
    if (!activeStaffNames(sale.receivedAt.slice(0, 7)).includes(sale.seller)) {
      return invalidBatch(`${i + 1}번째: 판매자 '${sale.seller}' 이(가) 그 달 직원 목록에 없습니다.`);
    }
    parsed.push({ requestId, sale });
  }
  if (new Set(parsed.map((p) => p.requestId)).size !== parsed.length) return invalidBatch("같은 요청 ID 가 두 번 들어 있습니다.");
  const results: { requestId: string; ok: boolean; message: string; duplicate?: boolean; sale?: unknown; notSaved?: boolean }[] = [];
  for (const p of parsed) {
    try {
      const r = await createWiredSale(p.requestId, p.sale);
      results.push({ requestId: p.requestId, ok: true, message: r.duplicate ? "이미 등록됨 (다시 저장하지 않음)" : "등록", duplicate: r.duplicate, sale: r.sale });
    } catch (error) {
      const res = wiredFailure(error, "등록");
      const b = (await res.json()) as { message: string };
      // Only explicit failures before a write can unlock editing.
      const notSaved = error instanceof AppsScriptError &&
        (error.code === "not_configured" || (error.code === "rejected" && error.details.busy === true));
      results.push({ requestId: p.requestId, ok: false, message: b.message, notSaved: notSaved || undefined });
    }
  }
  const okCount = results.filter((r) => r.ok).length;
  return reply({ ok: okCount === results.length, message: `${okCount}/${results.length}건 처리`, results }, okCount === results.length ? 200 : 207);
}
