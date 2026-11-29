import { WIRED_PRODUCTS, type WiredProduct, type WiredSaleInput, isValidDate, wiredInputError } from "@/lib/wired/types";

/*
 * 유선 카톡 판매보고 → 등록값 (화면 분석·서버 재검증 공통, 저장하지 않음).
 *
 * [KT플라자 유성점 유선 판매보고]
 * 고객명: / 접속번호: / 판매자: / 상품명: / 접수일: / 개통일: / 요금제: / 고객혜택: / 고객혜택번호:
 * 확보금액(KOS제외): / 그외(스팟제외): / 충청정책(스팟): / 동판: / 점장관리:
 *
 * - 여러 보고를 한 번에 붙여넣어도 됨 (머리줄 또는 "고객명:" 이 다시 나오면 새 보고)
 * - 점장관리는 여러 줄 그대로 (자르거나 바꾸지 않음, 앞뒤 빈 줄만 정리)
 * - 접속번호·고객혜택번호는 글자 그대로 (앞자리 0 보존)
 * - 금액: 100,000원 · 10만 · 10만원 · 1.5만 · 5천 · 0 · 빈칸/-/없음 = 0. 읽을 수 없으면 오류 (0으로 보지 않음)
 * - 그외(스팟제외): "정책명 / 금액" (정책명·금액 따로 저장)
 * - 충청정책(스팟): "번호 / 금액" (예: 충청3 / 50,000원)
 * - 날짜: 11.29 · 11/29 · 11월 29일 · 2026-11-29 (연도가 없으면 오늘과 가장 가까운 해)
 */

export const WIRED_REPORT_HEADER = "[KT플라자 유성점 유선 판매보고]";
export const WIRED_REPORT_TEMPLATE = [
  WIRED_REPORT_HEADER,
  "",
  "고객명:",
  "접속번호:",
  "판매자:",
  "상품명:",
  "접수일:",
  "개통일:",
  "요금제:",
  "고객혜택:",
  "고객혜택번호:",
  "확보금액(KOS제외):",
  "그외(스팟제외):",
  "충청정책(스팟):",
  "동판:",
  "점장관리:",
].join("\n");

type Key =
  | "customer" | "line" | "seller" | "products" | "receivedAt" | "scheduledAt" | "plan" | "benefit" | "benefitNo"
  | "kos" | "other" | "spot" | "dongpan" | "memo";

/** 띄어쓰기·대소문자를 없앤 라벨 → 칸 (긴 것부터 맞춤: 고객혜택번호 ≠ 고객혜택) */
const LABELS: [string, Key][] = [
  ["고객혜택번호", "benefitNo"],
  ["확보금액(kos제외)", "kos"],
  ["확보금액", "kos"],
  ["그외(스팟제외)", "other"],
  ["그외", "other"],
  ["충청정책(스팟)", "spot"],
  ["충청정책", "spot"],
  ["고객혜택", "benefit"],
  ["고객명", "customer"],
  ["접속번호", "line"],
  ["판매자", "seller"],
  ["상품명", "products"],
  ["상품", "products"],
  ["접수일", "receivedAt"],
  ["개통예정일", "scheduledAt"],
  ["개통일", "scheduledAt"],
  ["요금제", "plan"],
  ["동판", "dongpan"],
  ["점장관리", "memo"],
];

export interface WiredReport {
  /** 붙여넣은 보고 순서 (1부터) */
  index: number;
  fields: WiredSaleInput;
  /** 등록을 막는 문제 */
  errors: string[];
  /** 확인만 하면 되는 안내 */
  warnings: string[];
  /** 판매자가 직원 목록에 없을 때 true (화면에서 선택) */
  sellerUnknown: boolean;
}

function splitLabel(line: string): [Key, string] | null {
  const m = line.match(/^\s*([^:：]{1,20})\s*[:：]\s?(.*)$/);
  if (!m) return null;
  const label = m[1].replace(/\s+/g, "").toLowerCase();
  for (const [l, key] of LABELS) if (label === l) return [key, m[2]];
  return null;
}

/** 금액 글자 → 원. 빈칸·-·없음 = 0, 못 읽으면 null */
export function parseWiredAmount(text: string): number | null {
  const t = text.replace(/\s+/g, "").replace(/,/g, "");
  if (t === "" || t === "-" || t === "없음" || t === "x" || t === "X" || t === "0원") return 0;
  let m = t.match(/^(\d+)원?$/);
  if (m) return Number(m[1]);
  m = t.match(/^(\d+(?:\.\d+)?)만(?:(\d+)천)?원?$/);
  if (m) {
    const v = Math.round(Number(m[1]) * 10000) + (m[2] ? Number(m[2]) * 1000 : 0);
    return Number.isFinite(v) ? v : null;
  }
  m = t.match(/^(\d+)천원?$/);
  if (m) return Number(m[1]) * 1000;
  return null;
}

/** 오늘과 가장 가까운 해로 날짜 완성. 못 읽으면 "" */
export function parseWiredDate(text: string, today: string): string {
  const t = text.replace(/\([^)]*\)/g, "").replace(/\s+/g, "").replace(/일$/, "");
  let y: number | null = null;
  let mo: number;
  let d: number;
  let m = t.match(/^(\d{4})[.\-/년](\d{1,2})[.\-/월](\d{1,2})\.?$/);
  if (m) {
    y = Number(m[1]);
    mo = Number(m[2]);
    d = Number(m[3]);
  } else {
    m = t.match(/^(\d{1,2})[.\-/월](\d{1,2})\.?$/);
    if (!m) return "";
    mo = Number(m[1]);
    d = Number(m[2]);
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  if (y !== null) {
    const s = `${y}-${pad(mo)}-${pad(d)}`;
    return isValidDate(s) ? s : "";
  }
  const ty = Number(today.slice(0, 4));
  const base = Date.parse(`${today}T00:00:00Z`);
  let best = "";
  let bestGap = Infinity;
  for (const yy of [ty - 1, ty, ty + 1]) {
    const s = `${yy}-${pad(mo)}-${pad(d)}`;
    if (!isValidDate(s)) continue;
    const gap = Math.abs(Date.parse(`${s}T00:00:00Z`) - base);
    if (gap < bestGap) {
      bestGap = gap;
      best = s;
    }
  }
  return best;
}

/** 상품명 → 상품 목록 (추가TV 2대 → 추가TV 두 번). 모르는 말은 unknown 으로 */
export function parseWiredProducts(text: string): { products: WiredProduct[]; unknown: string[] } {
  let t = text.replace(/추가\s*(tv|TV|티비|Tv)/g, "추가TV");
  t = t.replace(/(추가TV)\s*[x×*]\s*(\d)/g, (_, p, n) => Array(Number(n)).fill(p).join(","));
  t = t.replace(/(추가TV)\s*(\d)\s*대/g, (_, p, n) => Array(Number(n)).fill(p).join(","));
  // 구분: 쉼표·+·/·띄어쓰기, 홀로 쓴 "및·와·과" (단어 안의 글자는 나누지 않음)
  const parts = t.split(/[,+/·&\s]+/).map((p) => p.trim()).filter((p) => p && p !== "및" && p !== "와" && p !== "과");
  const products: WiredProduct[] = [];
  const unknown: string[] = [];
  for (const p of parts) {
    const k = p.toLowerCase();
    const v: WiredProduct | null =
      k === "인터넷" || k === "internet" || k === "인넷" ? "인터넷"
        : k === "tv" || k === "티비" ? "TV"
          : k === "추가tv" ? "추가TV"
            : k === "gtt" ? "GTT"
              : null;
    if (v) products.push(v);
    else unknown.push(p);
  }
  // 화면·장표에서 보기 좋게 인터넷 → TV → 추가TV → GTT 순
  products.sort((a, b) => WIRED_PRODUCTS.indexOf(a) - WIRED_PRODUCTS.indexOf(b));
  return { products, unknown };
}

/** "정책명 / 금액" → [정책명, 금액] (금액을 못 읽으면 null) */
export function parseNameAmount(text: string): { name: string; amount: number | null } {
  const t = text.trim();
  if (t === "" || t === "-" || t === "없음") return { name: "", amount: 0 };
  const slash = t.lastIndexOf("/");
  if (slash >= 0) return { name: t.slice(0, slash).trim(), amount: parseWiredAmount(t.slice(slash + 1)) };
  const m = t.match(/^(.*?)[\s:]*([\d,]+(?:\.\d+)?(?:만(?:\d+천)?|천)?원?)$/);
  if (m) return { name: m[1].trim(), amount: parseWiredAmount(m[2]) };
  return { name: t, amount: null };
}

/** 판매자 이름 맞추기 ("윤기석님" → 윤기석). 목록에 없으면 원문 + unknown */
export function matchSeller(text: string, staff: readonly string[]): { seller: string; unknown: boolean } {
  const t = text.trim().replace(/\s+/g, "").replace(/(님|사원|주임|대리|매니저)$/, "");
  const hit = staff.find((s) => s === t);
  return hit ? { seller: hit, unknown: false } : { seller: text.trim(), unknown: true };
}

function splitReports(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[][] = [];
  let cur: string[] = [];
  let seenCustomer = false;
  const flush = () => {
    if (cur.some((l) => l.trim())) blocks.push(cur);
    cur = [];
    seenCustomer = false;
  };
  for (const line of lines) {
    if (/유선\s*판매\s*보고/.test(line)) {
      flush();
      continue;
    }
    const lab = splitLabel(line);
    if (lab && lab[0] === "customer") {
      if (seenCustomer) flush();
      seenCustomer = true;
    }
    cur.push(line);
  }
  flush();
  return blocks;
}

/** 붙여넣은 글 → 보고 목록 */
export function parseWiredReports(text: string, today: string, staff: readonly string[]): WiredReport[] {
  return splitReports(text).map((lines, i) => parseOne(lines, i + 1, today, staff));
}

function parseOne(lines: string[], index: number, today: string, staff: readonly string[]): WiredReport {
  const raw = new Map<Key, string>();
  let memoLines: string[] | null = null;
  const errors: string[] = [];
  const warnings: string[] = [];
  for (const line of lines) {
    const lab = splitLabel(line);
    if (lab) {
      const [key, value] = lab;
      if (key === "memo") {
        memoLines = [value];
        continue;
      }
      // 점장관리 다음에 다른 라벨이 오면 점장관리는 거기서 끝 (점장관리 원문은 memoLines 에 이미 모아 둠)
      if (memoLines !== null) {
        raw.set("memo", trimBlankLines(memoLines));
        memoLines = null;
      }
      if (raw.has(key)) warnings.push(`'${line.trim().split(/[:：]/)[0]}' 항목이 두 번 있어 마지막 값을 씁니다.`);
      raw.set(key, value.trim());
      continue;
    }
    if (memoLines !== null) memoLines.push(line);
    else if (line.trim()) warnings.push(`알 수 없는 줄은 저장하지 않습니다: "${line.trim().slice(0, 30)}"`);
  }
  const memo = memoLines === null ? (raw.get("memo") ?? "") : trimBlankLines(memoLines);
  const get = (k: Key) => raw.get(k) ?? "";

  const { products, unknown } = parseWiredProducts(get("products"));
  if (unknown.length) errors.push(`상품명 '${unknown.join(", ")}' 을(를) 알 수 없습니다 (인터넷·TV·추가TV·GTT).`);
  const receivedAt = parseWiredDate(get("receivedAt"), today);
  if (get("receivedAt") && !receivedAt) errors.push(`접수일 '${get("receivedAt")}' 을(를) 날짜로 읽지 못했습니다.`);
  const scheduledAt = parseWiredDate(get("scheduledAt"), today);
  if (get("scheduledAt") && !scheduledAt) errors.push(`개통일 '${get("scheduledAt")}' 을(를) 날짜로 읽지 못했습니다.`);

  const amountOf = (k: Key, label: string) => {
    const v = parseWiredAmount(get(k));
    if (v === null) {
      errors.push(`${label} '${get(k)}' 을(를) 금액으로 읽지 못했습니다.`);
      return 0;
    }
    return v;
  };
  const benefit = amountOf("benefit", "고객혜택");
  const kos = amountOf("kos", "확보금액(KOS제외)");
  const other = parseNameAmount(get("other"));
  if (other.amount === null) errors.push(`그외(스팟제외) '${get("other")}' 의 금액을 읽지 못했습니다 ("정책명 / 금액").`);
  const spot = parseNameAmount(get("spot"));
  if (spot.amount === null) errors.push(`충청정책(스팟) '${get("spot")}' 의 금액을 읽지 못했습니다 ("번호 / 금액").`);
  if ((spot.amount ?? 0) > 0 && !spot.name) warnings.push("충청정책(스팟) 번호가 없습니다 (금액만 저장).");

  const seller = matchSeller(get("seller"), staff);
  const dongpan = get("dongpan");
  if (dongpan && !["순동", "신동", "약동"].includes(dongpan)) warnings.push(`동판 '${dongpan}' 은(는) 순동·신동·약동이 아니어서 그대로 저장하고 실적에서 '기타'로 셉니다.`);

  const fields: WiredSaleInput = {
    customer: get("customer"),
    line: get("line").replace(/\s+/g, ""),
    seller: seller.seller,
    products,
    receivedAt,
    scheduledAt,
    plan: get("plan"),
    benefit,
    benefitNo: get("benefitNo"),
    kos,
    otherName: other.name,
    other: other.amount ?? 0,
    spotNo: spot.name,
    spot: spot.amount ?? 0,
    dongpan,
    memo,
  };
  const required: [Key, string][] = [["customer", "고객명"], ["line", "접속번호"], ["seller", "판매자"], ["products", "상품명"], ["receivedAt", "접수일"], ["scheduledAt", "개통일"]];
  for (const [k, label] of required) if (!get(k)) errors.push(`${label}이(가) 비어 있습니다.`);
  if (get("seller") && seller.unknown) errors.push(`판매자 '${get("seller")}' 이(가) 직원 목록에 없습니다. 아래에서 선택해 주세요.`);
  if (errors.length === 0) {
    const e = wiredInputError(fields);
    if (e) errors.push(e);
  }
  if (products.length > 1 && fields.plan && splitPlans(fields.plan, products).every((x) => !x.product) && !/[/,\n]/.test(fields.plan)) warnings.push("상품이 여러 개인데 요금제가 하나만 적혀 있습니다 (\"인터넷: … / TV: …\" 로 나눠 적을 수 있어요).");
  return { index, fields, errors, warnings, sellerUnknown: !!get("seller") && seller.unknown };
}

function trimBlankLines(lines: string[]): string {
  let a = 0;
  let b = lines.length;
  while (a < b && !lines[a].trim()) a++;
  while (b > a && !lines[b - 1].trim()) b--;
  return lines.slice(a, b).map((l, i) => (i === 0 ? l.trim() : l.replace(/\s+$/, ""))).join("\n");
}

/** 요금제 원문 → 상품별 요금제 (구분이 없으면 전체 1개) */
export function splitPlans(plan: string, products: readonly WiredProduct[]): { product: WiredProduct | null; plan: string }[] {
  const t = plan.trim();
  if (!t) return [];
  const parts = t.split(/\s*(?:\/|,|\n)\s*/).filter(Boolean);
  const out: { product: WiredProduct | null; plan: string }[] = [];
  for (const p of parts) {
    const m = p.match(/^(추가\s*TV|추가\s*티비|인터넷|TV|티비|GTT)\s*[:：-]?\s*(.*)$/i);
    if (m) {
      const { products: ps } = parseWiredProducts(m[1]);
      out.push({ product: ps[0] ?? null, plan: m[2].trim() || p });
    } else out.push({ product: products.length === 1 ? products[0] : null, plan: p });
  }
  return out;
}
