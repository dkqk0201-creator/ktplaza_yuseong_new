import "server-only";
import { AppsScriptError } from "@/lib/server/apps-script";

/* 유선 API 공통 응답·오류 (고객명·접속번호는 로그에 남기지 않음) */

export function reply(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

const FAILURE: Record<AppsScriptError["code"], { status: number; message: string }> = {
  not_configured: { status: 503, message: "유선 저장소 연결 설정이 아직 완료되지 않았습니다." },
  timeout: { status: 504, message: "유선 저장소 응답이 늦어 처리 여부를 확인하지 못했습니다. 새로고침해 확인한 뒤 다시 시도해 주세요." },
  network: { status: 502, message: "유선 저장소에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요." },
  bad_response: { status: 502, message: "유선 저장소 응답을 확인하지 못했습니다. 새로고침해 확인해 주세요." },
  rejected: { status: 409, message: "유선 요청을 처리하지 못했습니다." },
};

export function wiredFailure(error: unknown, what: string) {
  if (error instanceof AppsScriptError) {
    console.error(`[유선] ${what} 실패 (${error.code})`);
    const f = FAILURE[error.code];
    const message = error.code === "rejected" || error.code === "not_configured" ? error.message || f.message : f.message;
    return reply({ ok: false, message, conflict: error.details.conflict === true || undefined, busy: error.details.busy === true || undefined }, f.status);
  }
  console.error(`[유선] ${what} 오류`);
  return reply({ ok: false, message: "유선 처리 중 오류가 발생했습니다." }, 500);
}
