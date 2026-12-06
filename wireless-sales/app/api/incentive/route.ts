import { todayInKorea } from "@/lib/format";
import { DEFAULT_POINTS, EMPTY_BUDGETS, incentiveCounts, parseIncentiveSettings } from "@/lib/incentive";
import { sheetForMonth } from "@/lib/month-sheet";
import { listRowsFromAppsScript, postToAppsScript } from "@/lib/server/apps-script";
import { requireAuth } from "@/lib/server/auth";
import { listWiredSales } from "@/lib/server/wired";
import { parseSheetRow } from "@/lib/sheet-record";

function reply(body: object, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

async function stored(payload: Record<string, unknown>) {
  const data = await postToAppsScript({ action: "incentive", ...payload }, "인센 설정을 처리하지 못했습니다.");
  if (data.handler !== "ws-incentive") throw new Error("인센 설정 Apps Script 배포를 확인해 주세요.");
  if (data.current === null) return { revision: null, settings: {
    points: data.previousPoints
      ? parseIncentiveSettings({ points: data.previousPoints, budgets: EMPTY_BUDGETS })?.points ?? DEFAULT_POINTS
      : DEFAULT_POINTS,
    budgets: EMPTY_BUDGETS,
    wirelessExcluded: 0,
    additions: {},
  } };
  const current = data.current as { settings?: unknown; revision?: unknown } | undefined;
  const settings = parseIncentiveSettings(current?.settings);
  if (!settings || typeof current?.revision !== "string") throw new Error("저장된 인센 설정을 확인해 주세요.");
  return { revision: current.revision, settings };
}

export async function GET(request: Request) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  const month = new URL(request.url).searchParams.get("month") ?? "";
  const today = todayInKorea();
  const sheet = sheetForMonth(month, today);
  if (!sheet || month > today.slice(0, 7)) return reply({ ok: false, message: "최근 12개월 안의 정산월을 선택해 주세요." }, 400);

  try {
    const [config, wireless, wired] = await Promise.all([
      stored({ op: "get", month }), listRowsFromAppsScript(sheet), listWiredSales(),
    ]);
    if (wireless.sheet !== sheet) throw new Error("선택한 무선 장표를 불러오지 못했습니다.");
    const sales = wireless.rows.map((row) => parseSheetRow(row.row, row.no, row.values));
    return reply({ ok: true, ...config, ...incentiveCounts(month, sales, wired.sales, Object.keys(config.settings.additions)), invalidWired: wired.invalidRows });
  } catch (error) {
    return reply({ ok: false, message: error instanceof Error ? error.message : "인센 실적을 불러오지 못했습니다." }, 502);
  }
}

export async function POST(request: Request) {
  const denied = await requireAuth(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const today = todayInKorea();
  if (typeof body?.month !== "string" || !sheetForMonth(body.month, today) || body.month > today.slice(0, 7) ||
      !(body.revision === null || (typeof body.revision === "string" && /^[\da-f-]{36}$/i.test(body.revision)))) {
    return reply({ ok: false, message: "정산월 또는 저장 정보를 확인해 주세요." }, 400);
  }
  const settings = parseIncentiveSettings(body.settings);
  if (!settings) return reply({ ok: false, message: "포인트와 예산 입력값을 확인해 주세요." }, 400);
  try {
    return reply({ ok: true, ...await stored({ op: "save", month: body.month, revision: body.revision, settings }) });
  } catch (error) {
    return reply({ ok: false, message: error instanceof Error ? error.message : "설정을 저장하지 못했습니다." }, 502);
  }
}
