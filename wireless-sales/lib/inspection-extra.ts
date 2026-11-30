import { BENEFIT_SECURED_KEYS } from "@/lib/budget";
import type { SheetSale } from "@/lib/sheet-record";
import { SECURED_ITEMS } from "@/lib/staff-budget-detail";

/*
 * 무선 검수관리 — 모델명·요금제·정책 확보금액 표시와 추가 필터 (조회 전용, 2026-11-30).
 *
 * 정책 확보금액 = P + Q + R + S + T  (디초/삼초 · 애플매니아 · 2ND연계정책 · 그외(스팟제외) · 고객혜택)
 *   - 예산관리 "고객혜택 확보금액"(lib/budget.ts BENEFIT_SECURED_KEYS)·직원 실적표 "고혜확보"와 같은 열, 같은 계산.
 *   - 충청/스팟(O열)은 합계에 넣지 않는다 (예산관리에서도 따로 "스팟예산"). 화면에는 참고로만 따로 표시.
 *   - N열(총 확보금액)은 O열까지 더한 장표 값이라 쓰지 않는다 (O 중복 방지).
 *   - 사용금액(V~Y)·중고폰(Z~AB)·최종 잔액(AC)은 섞지 않는다.
 *   - 빈칸·"-"·읽을 수 없는 글자는 0 (예산관리와 같음). 음수는 그대로.
 * 장표를 바꾸지 않는다 (계산만). 화면은 components/inspection-view.tsx.
 */

/** 장표 열 순서(P→T)로 표시 */
export const POLICY_ITEMS = [...SECURED_ITEMS].sort((a, b) => a.letter.localeCompare(b.letter));
export type PolicyItemKey = (typeof POLICY_ITEMS)[number]["key"];

// 예산관리 확보 열과 같은지 (어긋나면 금액이 달라지므로 바로 알 수 있게)
if (
  POLICY_ITEMS.length !== BENEFIT_SECURED_KEYS.length ||
  !POLICY_ITEMS.every((it) => (BENEFIT_SECURED_KEYS as readonly string[]).includes(it.key))
) {
  throw new Error("검수관리 정책 확보 항목이 예산관리 확보 열과 다릅니다.");
}

export interface PolicySecured {
  /** P+Q+R+S+T */
  total: number;
  items: { key: PolicyItemKey; letter: string; label: string; amount: number }[];
  /** O열 충청/스팟 — 참고용, total 에 포함하지 않음 */
  spot: number;
}

export function policySecured(sale: SheetSale): PolicySecured {
  const items = POLICY_ITEMS.map((it) => ({ key: it.key, letter: it.letter, label: it.label, amount: sale[it.key] ?? 0 }));
  return { total: items.reduce((t, x) => t + x.amount, 0), items, spot: sale.spot ?? 0 };
}

/* ── 필터 ─────────────────────────────────────────────── */

/** 모델명·요금제가 빈칸인 판매를 고르는 값 */
export const BLANK = "__blank__";

export type SecuredPresence = "all" | "has" | "none";
/** 정책 종류별 확보 유무: P~T 중 하나, 또는 O(충청/스팟, 참고) */
export type PolicyKind = "" | PolicyItemKey | "spot";

export interface InspectionExtraFilter {
  /** "" = 전체, BLANK = 모델명 없음 */
  model: string;
  plan: string;
  secured: SecuredPresence;
  /** 정책 확보금액 범위 (원, 양 끝 포함). null = 제한 없음 */
  min: number | null;
  max: number | null;
  kind: PolicyKind;
  /** 부가(AI열): "" = 전체 */
  addon: "" | AddonKind;
}

export const EMPTY_EXTRA_FILTER: InspectionExtraFilter = {
  model: "",
  plan: "",
  secured: "all",
  min: null,
  max: null,
  kind: "",
  addon: "",
};

export function isExtraFilterActive(f: InspectionExtraFilter): boolean {
  return Boolean(f.model || f.plan || f.secured !== "all" || f.min !== null || f.max !== null || f.kind || f.addon);
}

const norm = (v: string) => v.replace(/\s+/g, " ").trim();

/**
 * 모델명 비교용 키 (2026-11-30): 앞뒤·중복 공백 무시 + 영문 대소문자만 무시 ("a17" = "A17" = " A17 ").
 * 그 밖의 글자(숫자·한글·하이픈 등)는 그대로라 "A17"·"A175"·"A17S"·"S26-256G" 는 서로 다른 모델.
 * 화면 비교에만 쓰고 장표의 원본 모델명은 바꾸지 않는다.
 */
export function modelKey(value: string): string {
  return norm(value).toUpperCase();
}

function matchText(value: string, want: string, key: (v: string) => string = norm): boolean {
  if (!want) return true;
  const v = norm(value);
  return want === BLANK ? v === "" || v === "-" : key(v) === want;
}

export function kindAmount(sale: SheetSale, kind: Exclude<PolicyKind, "">): number {
  return kind === "spot" ? (sale.spot ?? 0) : (sale[kind] ?? 0);
}

/**
 * 모든 조건을 동시에 만족하는지 (AND).
 * 확보금액 있음 = P~T 합계가 0 이 아님 · 없음 = 0 원 (빈칸·"-" 포함).
 * 정책 종류 = 그 열 금액이 0 이 아님.
 */
export function matchExtraFilter(sale: SheetSale, f: InspectionExtraFilter): boolean {
  if (!matchText(sale.model, f.model, modelKey)) return false;
  if (!matchText(sale.plan, f.plan)) return false;
  const total = policySecured(sale).total;
  if (f.secured === "has" && total === 0) return false;
  if (f.secured === "none" && total !== 0) return false;
  if (f.min !== null && total < f.min) return false;
  if (f.max !== null && total > f.max) return false;
  if (f.kind === "spot") {
    // 충청/스팟 있음 = O열 금액이 0원보다 큼 (빈칸·"-"·0원·음수 제외)
    if (!(spotAmount(sale) > 0)) return false;
  } else if (f.kind && kindAmount(sale, f.kind) === 0) return false;
  if (f.addon && addonKind(sale) !== f.addon) return false;
  return true;
}

export interface TextOption {
  value: string;
  label: string;
  count: number;
}

/**
 * 선택한 월 실제 데이터에서 선택지 (많은 순 → 가나다), 빈칸은 맨 뒤 "(없음)".
 * 모델명은 대소문자만 다른 표기를 한 항목으로 합치고 (값 = modelKey), 이름은 가장 많이 쓴 표기 (같으면 대문자 쪽).
 */
export function textOptions(sales: readonly SheetSale[], field: "model" | "plan"): TextOption[] {
  const key = field === "model" ? modelKey : norm;
  const groups = new Map<string, { count: number; spellings: Map<string, number> }>();
  let blank = 0;
  for (const s of sales) {
    const v = norm(s[field]);
    if (!v || v === "-") {
      blank++;
      continue;
    }
    const k = key(v);
    const g = groups.get(k) ?? { count: 0, spellings: new Map<string, number>() };
    g.count++;
    g.spellings.set(v, (g.spellings.get(v) ?? 0) + 1);
    groups.set(k, g);
  }
  const labelOf = (g: { spellings: Map<string, number> }) =>
    [...g.spellings].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0][0];
  const out = [...groups]
    .map(([value, g]) => ({ value, label: labelOf(g), count: g.count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "ko"));
  if (blank) out.push({ value: BLANK, label: field === "model" ? "(모델명 없음)" : "(요금제 없음)", count: blank });
  return out;
}

/** "100,000" · "10만" · "" → 숫자 (빈칸은 null, 읽을 수 없으면 undefined) */
export function parseWonInput(text: string): number | null | undefined {
  const t = text.replace(/[,\s원]/g, "");
  if (!t) return null;
  const man = /^(-?\d+(?:\.\d+)?)만$/.exec(t);
  if (man) return Math.round(Number(man[1]) * 10000);
  return /^-?\d+$/.test(t) ? Number(t) : undefined;
}

/* ── 충청/스팟(O열)·부가(AI열) (2026-11-30) ─────────────────── */

/**
 * 충청/스팟 확보금액 = O열 그대로 (빈칸·"-" = 0). 정책 확보금액(P+Q+R+S+T)과 따로 보여 주고 서로 더하지 않는다.
 */
export function spotAmount(sale: SheetSale): number {
  return sale.spot ?? 0;
}

export type AddonKind = "필L" | "필S" | "X" | "기타";
export const ADDON_KINDS: readonly AddonKind[] = ["필L", "필S", "X"];

/**
 * 부가(AI열) 구분: 공백 무시·대소문자 무시로 "필L"·"필S", 빈칸·"X"·"-" 는 X.
 * 간편등록이 저장하는 값(필L/필S/X)과 같은 규칙. 그 밖의 글자는 "기타" (화면에는 원래 글자를 그대로).
 */
export function addonKind(sale: SheetSale): AddonKind {
  const v = sale.addon.replace(/\s+/g, "").toUpperCase();
  if (v === "필L") return "필L";
  if (v === "필S") return "필S";
  if (v === "" || v === "X" || v === "-") return "X";
  return "기타";
}

/** 부가 필터 선택지 (그 달 건수), 기타는 있을 때만 */
export function addonOptions(sales: readonly SheetSale[]): TextOption[] {
  const counts = new Map<AddonKind, number>();
  for (const s of sales) counts.set(addonKind(s), (counts.get(addonKind(s)) ?? 0) + 1);
  const kinds: AddonKind[] = [...ADDON_KINDS, ...(counts.get("기타") ? (["기타"] as const) : [])];
  return kinds.map((k) => ({ value: k, label: k, count: counts.get(k) ?? 0 }));
}
