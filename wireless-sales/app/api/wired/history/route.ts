import { requireAuth } from "@/lib/server/auth";
import { wiredHistory } from "@/lib/server/wired";
import { reply, wiredFailure } from "@/lib/server/wired-route";
import { WIRED_ID_RE } from "@/lib/wired/types";

/* 유선 판매 1건의 개통·점장관리·예산 수정 이력 (관리자 로그인 필요) — GET ?id=w-... */
export async function GET(request: Request) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!WIRED_ID_RE.test(id)) return reply({ ok: false, message: "판매 ID 가 올바르지 않습니다." }, 400);
  try {
    return reply({ ok: true, message: "", history: await wiredHistory(id) });
  } catch (error) {
    return wiredFailure(error, "이력 조회");
  }
}
