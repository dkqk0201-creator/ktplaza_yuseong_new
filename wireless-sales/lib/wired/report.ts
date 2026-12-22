import { type SaleType, type WiredProduct, type WiredSaleInput, dongpanInput, decodeDongpan, isValidDate, joinPolicyNames, splitPolicyNames, wiredInputError } from "@/lib/wired/types";

/*
 * 유선 카톡 판매보고 → 등록값 (화면 분석·서버 재검증 공통, 저장하지 않음).
 *
 * [KT플라자 유성점 유선 판매보고]   (2차 양식, 2026-11-29)
 * 판매구분: / 고객명: / 접속번호: / 판매자: / 상품명: / 접수일: / 개통일: / 요금제: / 고객혜택: / 고객혜택번호:
 * 확보금액(KOS제외): / 그외(스팟제외): / 그외 정책명: / 동판: / 점장관리:
 *
 * - 판매구분: 순신규 / 약정갱신 — 없거나 못 읽으면 순신규로 정하지 않고 등록 전 선택 (오류)
 * - 상품명: 적은 순서 그대로 (인터넷, TV, GTT → 상품별 판매 3건). 추가TV 2대 = 추가TV 2건
 * - 요금제: 상품명과 같은 순서로 쉼표·/·줄바꿈 구분 (첫 번째 = 첫 상품 …). "TV: 베이직" 처럼 상품 이름을 붙여도 됨.
 *   개수가 다르면 다른 상품의 요금제를 끌어다 쓰지 않고 오류 (추가TV 2대는 요금제 1개)
 * - 그외(스팟제외): 총금액 하나 + 그외 정책명: 여러 개 (쉼표 구분) → 금액은 한 번만. 정책명이 없으면 경고만 (등록 가능)
 * - 충청정책은 양식에서 빠짐 (점장이 유선 예산관리 > 충청정책 관리에서 등록). 1차 양식의 "충청정책(스팟):" 줄은 그대로 읽는다
 * - 1차 양식 "그외(스팟제외): 정책명 / 금액" 도 읽는다
 * - 여러 보고를 한 번에 붙여넣어도 됨 (머리줄 또는 "고객명:" 이 다시 나오면 새 보고)
 * - 점장관리는 여러 줄 그대로 (자르거나 바꾸지 않음, 앞뒤 빈 줄만 정리)
 * - 접속번호·고객혜택번호는 글자 그대로 (앞자리 0 보존)
 * - 금액: 100,000원 · 10만 · 10만원 · 1.5만 · 5천 · 0 · 빈칸/-/없음 = 0. 읽을 수 없으면 오류 (0으로 보지 않음)
 * - 충청정책(스팟) (1차 양식): "번호 / 금액" (예: 충청3 / 50,000원)
 * - 날짜: 11.29 · 11/29 · 11월 29일 · 2026-11-29 (연도가 없으면 오늘과 가장 가까운 해)
 */

export const WIRED_REPORT_HEADER = "[KT플라자 유성점 유선 판매보고]";
export const WIRED_REPORT_TEMPLATE = [
  WIRED_REPORT_HEADER,
  "",
  "판매구분: 순신규 / 약정갱신",
  "고객명:",
  "접속번호:",
  "판매자:",
  "상품명:",
  "접수일:",
  "개통일:",
  "요금제:",
  "확보금액(KOS제외):",
  "그외(스팟제외):",
  "그외 정책명:",
  "※ 상품명은 인터넷, TV, GTT 처럼 순서대로 · 요금제도 상품명과 같은 순서로 쉼표로 구분해 적어 주세요.",
  "고객혜택:",
  "고객혜택번호:",
  "동판: 순동 / 신동 / 약동",
  "동판건수:",
  "점장관리:",
].join("\n");

type Key =
  | "saleType" | "otherNames" | "customer" | "line" | "seller" | "products" | "receivedAt" | "scheduledAt" | "plan" | "benefit" | "benefitNo"
  | "kos" | "other" | "spot" | "dongpan" | "dongpanCount" | "memo";

/** 띄어쓰기·대소문자를 없앤 라벨 → 칸 (긴 것부터 맞춤: 고객혜택번호 ≠ 고객혜택) */
const LABELS: [string, Key][] = [
  ["판매구분", "saleType"],
  ["그외정책명", "otherNames"],
  ["그외(스팟제외)정책명", "otherNames"],
  ["정책명", "otherNames"],
  ["고객혜택번호", "benefitNo"],
  ["확보금액(kos제외)", "kos"],
  ["확보금액", "kos"],
  ["그외(스팟제외)", "other"],
  ["그외", "other"],
  ["충청정책(스팟)", "spot"],
  ["충청정책", "spot"],
  ["고객혜택(kos제외)", "benefit"],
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
  ["동판건수", "dongpanCount"],
  ["동판갯수", "dongpanCount"],
  ["동판개수", "dongpanCount"],
  ["동판수량", "dongpanCount"],
  ["동판종류", "dongpan"],
  ["동판", "dongpan"],
  ["점장관리", "memo"],
];

/** 분석 카드 수정에 쓰는 원문 칸. 오류가 있던 금액·상품도 원문 그대로 보존한다. */
export const WIRED_EDIT_FIELDS = [
  ["saleType", "판매구분"], ["customer", "고객명"], ["line", "접속번호"], ["seller", "판매자"],
  ["products", "상품명"], ["receivedAt", "접수일"], ["scheduledAt", "개통일"], ["plan", "요금제"],
  ["kos", "확보금액(KOS제외)"], ["other", "그외(스팟제외)"], ["otherNames", "그외 정책명"],
  ["benefit", "고객혜택"], ["benefitNo", "고객혜택번호"], ["spot", "충청정책(스팟)"],
  ["dongpan", "동판 종류"], ["dongpanCount", "동판 건수"], ["memo", "점장관리"],
] as const satisfies readonly (readonly [Key, string])[];
export type WiredEditValues = Record<Key, string>;

export function editedWiredReport(values: WiredEditValues, index: number, today: string, staff: readonly string[]): WiredReport {
  // 같은 보고의 값만 재검증. 점장관리 내용은 별도로 보존 (줄 안의 콜론도 메모).
  const lines = WIRED_EDIT_FIELDS.filter(([k]) => k !== "memo").map(([k, label]) => `${label}: ${values[k].replace(/[\r\n]+/g, " ")}`);
  const report = parseOne(lines, index, today, staff);
  report.fields.memo = values.memo;
  report.editValues.memo = values.memo;
  report.source += "\n점장관리: " + values.memo;
  const err = wiredInputError(report.fields);
  if (err && !report.errors.includes(err)) report.errors.push(err);
  return report;
}

export interface WiredReport {
  editValues: WiredEditValues;
  source: string;
  /** 붙여넣은 보고 순서 (1부터) */
  index: number;
  fields: WiredSaleInput;
  /** 등록을 막는 문제 */
  errors: string[];
  /** 확인만 하면 되는 안내 */
  warnings: string[];
  /** 판매자가 직원 목록에 없을 때 true (화면에서 선택) */
  sellerUnknown: boolean;
  /** 판매구분을 못 읽었을 때 true (화면에서 선택, 순신규로 임의 처리하지 않음) */
  saleTypeUnknown: boolean;
  /** 요금제를 상품에 맞추지 못한 이유 (있으면 등록 불가) */
  planError: string | null;
  /** 그외 금액은 있는데 정책명이 없음 (등록 가능, 점장이 나중에 수정) */
  otherNameMissing: boolean;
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

/** 상품명 → 상품 항목 (적은 순서 그대로, 추가TV 2대 → 수량 2). 모르는 말은 unknown 으로 */
export function parseWiredItems(text: string): { items: { product: WiredProduct; qty: number }[]; unknown: string[] } {
  let t = text.replace(/추가\s*(tv|TV|티비|Tv)/g, "추가TV");
  t = t.replace(/(추가TV)\s*[x×*]\s*(\d)/g, (_, p, n) => `${p}#${n}`);
  t = t.replace(/(추가TV)\s*(\d)\s*대/g, (_, p, n) => `${p}#${n}`);
  // 구분: 쉼표·+·/·띄어쓰기, 홀로 쓴 "및·와·과" (단어 안의 글자는 나누지 않음)
  const parts = t.split(/[,+/·&\s]+/).map((p) => p.trim()).filter((p) => p && p !== "및" && p !== "와" && p !== "과");
  const items: { product: WiredProduct; qty: number }[] = [];
  const unknown: string[] = [];
  for (const p of parts) {
    const [name, n] = p.split("#");
    const k = name.toLowerCase();
    const v: WiredProduct | null =
      k === "인터넷" || k === "internet" || k === "인넷" ? "인터넷"
        : k === "tv" || k === "티비" ? "TV"
          : k === "추가tv" ? "추가TV"
            : k === "gtt" ? "GTT"
              : null;
    const qty = n ? Number(n) : 1;
    if (v && qty >= 1 && qty <= 5) items.push({ product: v, qty });
    else unknown.push(name);
  }
  return { items, unknown };
}

/** 상품명 → 상품 1개씩 목록 (추가TV 2대 → 추가TV 두 번), 적은 순서 그대로 */
export function parseWiredProducts(text: string): { products: WiredProduct[]; unknown: string[] } {
  const { items, unknown } = parseWiredItems(text);
  return { products: items.flatMap((x) => Array<WiredProduct>(x.qty).fill(x.product)), unknown };
}

/**
 * 요금제 → 상품 항목별 요금제 (상품명과 같은 순서). 상품 1개면 원문 전체가 그 상품의 요금제.
 * 상품 이름을 붙인 칸("TV: 베이직")은 그 상품에, 나머지는 남은 상품에 순서대로.
 * 개수가 맞지 않거나 이름이 맞지 않으면 error (다른 상품의 요금제를 끌어다 쓰지 않음).
 */
export function assignPlans(plan: string, items: readonly { product: WiredProduct; qty: number }[]): { plans: string[]; error: string | null } {
  const t = plan.trim();
  if (items.length === 0) return { plans: [], error: null };
  if (!t) return { plans: items.map(() => ""), error: null };
  if (items.length === 1) {
    const m = t.match(/^(추가\s*TV|추가\s*티비|인터넷|TV|티비|GTT)\s*[:：]\s*(.+)$/i);
    const named = m ? parseWiredProducts(m[1]).products[0] : null;
    if (named && named !== items[0].product) return { plans: [""], error: `요금제에 '${named}' 이(가) 적혀 있는데 상품은 ${items[0].product} 입니다.` };
    return { plans: [m && named ? m[2].trim() : t], error: null };
  }
  const parts = t.split(/\s*(?:\/|,|，|\n)\s*/).filter(Boolean);
  const out: (string | null)[] = items.map(() => null);
  const free: string[] = [];
  for (const p of parts) {
    const m = p.match(/^(추가\s*TV|추가\s*티비|인터넷|TV|티비|GTT)\s*[:：]\s*(.+)$/i);
    const named = m ? parseWiredProducts(m[1]).products[0] : null;
    if (!m || !named) {
      free.push(p);
      continue;
    }
    const i = items.findIndex((it, j) => it.product === named && out[j] === null);
    if (i < 0) return { plans: items.map(() => ""), error: `요금제의 '${named}' 이(가) 상품명에 없거나 두 번 적혀 있습니다.` };
    out[i] = m[2].trim();
  }
  const empty = out.filter((x) => x === null).length;
  if (free.length !== empty) {
    const names = items.map((x) => x.product).join(", ");
    return {
      plans: items.map(() => ""),
      error: `상품 ${items.length}개(${names})인데 요금제가 ${parts.length}개입니다. 상품명과 같은 순서로 쉼표로 나눠 적어 주세요.`,
    };
  }
  let k = 0;
  return { plans: out.map((x) => (x === null ? free[k++] : x)), error: null };
}

/** 판매구분 글자 → 순신규/약정갱신 (못 읽으면 null) */
export function parseSaleType(text: string): SaleType | null {
  const t = text.replace(/\s+/g, "");
  if (!t) return null;
  const isNew = /순신규|^신규$/.test(t);
  const isRenew = /약정갱신|^갱신$|재약정|약갱/.test(t);
  if (isNew === isRenew) return null; // 둘 다 적힘(양식 그대로) 또는 모르는 말
  return isNew ? "순신규" : "약정갱신";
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
  let seenType = false;
  const flush = () => {
    if (cur.some((l) => l.trim())) blocks.push(cur);
    cur = [];
    seenCustomer = false;
    seenType = false;
  };
  for (const line of lines) {
    if (/유선\s*판매\s*보고/.test(line)) {
      flush();
      continue;
    }
    const lab = splitLabel(line);
    // 새 보고의 시작: 판매구분(맨 위) 또는 고객명이 다시 나올 때
    if (lab && lab[0] === "saleType") {
      if (seenType || seenCustomer) flush();
      seenType = true;
    }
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
    if (line.trim().startsWith("※ 상품명은")) continue; // 양식 안내 줄
    if (memoLines !== null) memoLines.push(line);
    else if (line.trim()) warnings.push(`알 수 없는 줄은 저장하지 않습니다: "${line.trim().slice(0, 30)}"`);
  }
  const memo = memoLines === null ? (raw.get("memo") ?? "") : trimBlankLines(memoLines);
  const get = (k: Key) => raw.get(k) ?? "";

  const saleType = parseSaleType(get("saleType"));
  if (!saleType) errors.push(get("saleType") ? `판매구분 '${get("saleType")}' 을(를) 읽지 못했습니다. 순신규·약정갱신 중 선택해 주세요.` : "판매구분이 없습니다. 순신규·약정갱신 중 선택해 주세요.");
  const { items, unknown } = parseWiredItems(get("products"));
  const products = items.flatMap((x) => Array<WiredProduct>(x.qty).fill(x.product));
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
  // 그외: 2차 양식 = 총금액 + "그외 정책명:" 여러 개 / 1차 양식 = "정책명 / 금액"
  let other: { name: string; amount: number | null };
  if (raw.has("otherNames")) {
    const a = parseWiredAmount(get("other"));
    other = a !== null ? { name: "", amount: a } : parseNameAmount(get("other"));
    other = { name: joinPolicyNames([...splitPolicyNames(other.name), ...splitPolicyNames(get("otherNames"))]), amount: other.amount };
  } else other = parseNameAmount(get("other"));
  if (other.amount === null) errors.push(`그외(스팟제외) '${get("other")}' 의 금액을 읽지 못했습니다 (예: 100,000원).`);
  const otherNameMissing = (other.amount ?? 0) > 0 && !other.name;
  if (otherNameMissing) warnings.push("그외 정책명 확인 필요 — 금액은 등록되고, 정책명은 유선 예산관리 > 그외 정책 관리에서 나중에 넣을 수 있습니다.");
  const spot = parseNameAmount(get("spot"));
  if (spot.amount === null) errors.push(`충청정책(스팟) '${get("spot")}' 의 금액을 읽지 못했습니다 ("번호 / 금액").`);
  if ((spot.amount ?? 0) > 0) warnings.push(`이전 양식의 충청정책(스팟) ${spot.name || "번호 없음"} 금액도 함께 저장합니다. 새 양식에서는 점장이 충청정책 관리에서 등록합니다.`);
  const planned = assignPlans(get("plan"), items);
  if (planned.error) errors.push(`요금제 확인 필요: ${planned.error}`);

  const seller = matchSeller(get("seller"), staff);
  const dong = dongpanInput(get("dongpan"), get("dongpanCount"));
  const dongpan = dong.value;
  const decoded = decodeDongpan(dongpan);
  if (dong.error) errors.push(dong.error);
  else if (decoded.type && decoded.count === null) warnings.push("동판 건수 미입력 — 건수 합계에서 제외됩니다. 분석 내용 수정에서 입력할 수 있습니다.");
  else if (dongpan && !decoded.type) warnings.push(`동판 '${dongpan}' 은(는) 순동·신동·약동이 아니어서 그대로 저장하고 실적에서 '기타'로 셉니다.`);

  const fields: WiredSaleInput = {
    saleType: saleType ?? "순신규",
    customer: get("customer"),
    line: get("line").replace(/\s+/g, ""),
    seller: seller.seller,
    products,
    plans: items.flatMap((x, i) => Array<string>(x.qty).fill(planned.plans[i] ?? "")),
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
  if (products.length > 0 && !get("plan")) warnings.push("요금제가 비어 있습니다.");
  return { editValues: Object.fromEntries(WIRED_EDIT_FIELDS.map(([k]) => [k, k === "memo" ? memo : !dong.error && decoded.type && k === "dongpan" ? decoded.type : !dong.error && decoded.type && k === "dongpanCount" ? String(decoded.count ?? "") : get(k)])) as WiredEditValues, source: lines.join("\n").trim(), index, fields, errors, warnings, sellerUnknown: !!get("seller") && seller.unknown, saleTypeUnknown: !saleType, planError: planned.error, otherNameMissing };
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
