"use client";

import { useEffect, useRef, useState } from "react";
import { activeStaffNames } from "@/lib/data/staff-list";
import { editWired, fetchWiredHistory, newRequestId } from "@/lib/wired/api";
import { saleBudget, spotTotal } from "@/lib/wired/calc";
import { parseWiredAmount } from "@/lib/wired/report";
import {
  SALE_TYPES,
  WIRED_DONGPAN,
  decodeDongpan,
  dongpanInput,
  WIRED_PRODUCTS,
  isOpenTarget,
  isValidDate,
  joinPolicyNames,
  lineSaleType,
  splitPolicyNames,
  type SaleType,
  type WiredDeletedSale,
  type WiredEditPlan,
  type WiredHistoryEntry,
  type WiredIncompleteOp,
  type WiredProduct,
  type WiredSale,
} from "@/lib/wired/types";
import { loadWiredSales, putWiredSale } from "@/components/wired/use-wired-sales";
import { lineText, md, signedWon, won } from "@/components/wired/wired-common";

/*
 * 5차: 유선 판매 수정 · 판매 삭제(소프트) · 삭제된 판매 보기·복구 · 끝나지 않은 작업 되돌리기.
 * 2026-11-30: 판매 삭제는 확인 한 번·사유 입력 없음. 삭제된 판매 보기·복구 화면(DeletedSalesPanel)은 일반 판매내역에서 뺐다
 *   (코드·Apps Script 복구 기능은 관리자 복구용으로 그대로 둠).
 * 확인은 모두 화면 안에서 한 번 더 (브라우저 확인창 사용 안 함). 저장 전 서버 미리보기(dryRun)로
 * 번호가 어떻게 바뀌는지·무엇이 바뀌는지 보여 주고, 같은 요청ID 로 저장 → 중복 클릭해도 한 번만 반영.
 */

const field = "h-9 w-full rounded-lg border border-line bg-white px-2 text-sm";
const btn = "rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-ink-sub hover:border-brand/50 disabled:opacity-50";
const primary = "rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50";
const danger = "rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50";

interface Item {
  key: string;
  lineId: string | null;
  version: number;
  product: WiredProduct;
  plan: string;
  /** 개통 완료된 개통 대상 상품 (제거 불가) */
  locked: boolean;
  label: string;
}

function initItems(s: WiredSale): Item[] {
  if (s.lines.length === 0) return s.products.map((p, i) => ({ key: `old-${i}`, lineId: null, version: 0, product: p, plan: "", locked: true, label: "번호 없음" }));
  return s.lines.map((l) => ({ key: l.id, lineId: l.id, version: l.version, product: l.product, plan: l.plan, locked: l.opened && isOpenTarget(l.saleType, l.product), label: `${l.saleType} No.${l.no}` }));
}

const ACTION_LABEL: Record<string, string> = { keep: "그대로", plan: "요금제 변경 (번호 그대로)", renumber: "판매번호 변경", add: "새로 추가" };

/* ── 판매 수정 ── */
export function SaleEditPanel({ sale, onDone, onCancel }: { sale: WiredSale; onDone: (message: string) => void; onCancel: () => void }) {
  const legacy = sale.lines.length === 0;
  const originalDongpan = decodeDongpan(sale.dongpan);
  const [f, setF] = useState({
    customer: sale.customer, line: sale.line, seller: sale.seller, receivedAt: sale.receivedAt, scheduledAt: sale.scheduledAt,
    saleType: sale.saleType, benefit: String(sale.benefit), benefitNo: sale.benefitNo, kos: String(sale.kos), other: String(sale.other),
    otherName: sale.otherName, dongpan: originalDongpan.type ?? sale.dongpan, dongpanCount: String(originalDongpan.count ?? ""), memo: sale.memo,
  });
  const [items, setItems] = useState<Item[]>(() => initItems(sale));
  const [addProduct, setAddProduct] = useState<WiredProduct>("인터넷");
  const [step, setStep] = useState<"form" | "checking" | "review" | "saving">("form");
  const [plan, setPlan] = useState<WiredEditPlan | null>(null);
  const [requestId, setRequestId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  // 빠른 두 번 클릭 방지 (화면 상태가 바뀌기 전 두 번째 클릭) — 서버도 같은 요청ID 는 한 번만 반영
  const busy = useRef(false);
  const month = f.receivedAt.slice(0, 7);
  const sellers = [...new Set([sale.seller, ...(isValidDate(f.receivedAt) ? activeStaffNames(month) : [])])];
  const nums = { benefit: parseWiredAmount(f.benefit), kos: parseWiredAmount(f.kos), other: parseWiredAmount(f.other) };
  const removed = sale.lines.filter((l) => !items.some((i) => i.lineId === l.id));

  function payload(dryRun: boolean, rid: string) {
    return {
      op: "edit" as const,
      requestId: rid,
      id: sale.id,
      version: sale.version,
      dryRun,
      sellerUnchanged: f.seller === sale.seller,
      lines: legacy ? [] : items.map((i) => ({ id: i.lineId, version: i.lineId ? i.version : 0 })),
      sale: {
        saleType: legacy ? ("" as const) : (f.saleType as SaleType),
        customer: f.customer.trim(), line: f.line.trim(), seller: f.seller, receivedAt: f.receivedAt, scheduledAt: f.scheduledAt,
        products: items.map((i) => i.product), plans: items.map((i) => i.plan.trim()), plan: legacy ? sale.plan : items.map((i) => i.plan.trim()).join(", "),
        benefit: nums.benefit ?? -1, benefitNo: f.benefitNo.trim(), kos: nums.kos ?? -1, other: nums.other ?? -1,
        otherName: joinPolicyNames(splitPolicyNames(f.otherName)), spotNo: sale.spotNo, spot: sale.spot, dongpan: dongpanInput(f.dongpan, f.dongpanCount).value, memo: f.memo,
      },
    };
  }
  function localError(): string | null {
    if (!f.customer.trim()) return "고객명을 입력해 주세요.";
    if (!/\d/.test(f.line) || !/^[0-9\-\s()]{4,30}$/.test(f.line.trim())) return "접속번호를 확인해 주세요 (숫자·하이픈).";
    if (!isValidDate(f.receivedAt) || !isValidDate(f.scheduledAt)) return "접수일·개통 예정일을 확인해 주세요.";
    if (f.scheduledAt < f.receivedAt) return "개통 예정일이 접수일보다 앞섭니다.";
    if (Object.values(nums).some((v) => v === null)) return "금액을 읽지 못한 칸이 있습니다 (예: 100000 · 10만).";
    const dongpanError = dongpanInput(f.dongpan, f.dongpanCount).error;
    if (dongpanError) return dongpanError;
    if (items.length === 0) return "상품이 하나 이상 있어야 합니다.";
    return null;
  }
  async function check() {
    const le = localError();
    if (le) return setErr(le);
    setErr(null);
    setStep("checking");
    const rid = newRequestId();
    const r = await editWired(payload(true, rid));
    if (!r.ok || !r.plan) {
      setStep("form");
      return setErr(r.ok ? "미리보기를 받지 못했습니다." : r.message);
    }
    setPlan(r.plan);
    setRequestId(rid);
    setStep("review");
  }
  async function save() {
    if (step === "saving" || busy.current) return;
    busy.current = true;
    setStep("saving");
    const r = await editWired(payload(false, requestId));
    busy.current = false;
    if (!r.ok) {
      setStep("review");
      return setErr(r.conflict ? `${r.message} (화면을 닫고 새로고침한 뒤 다시 해 주세요)` : r.message);
    }
    if (r.sale) putWiredSale(r.sale);
    onDone(r.duplicate ? "이미 저장된 수정입니다." : "판매를 수정했습니다.");
  }
  const before = saleBudget(sale);
  const after = Object.values(nums).every((v) => v !== null) ? nums.kos! + nums.other! + spotTotal(sale) - nums.benefit! : null;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  return (
    <section aria-label="판매 수정" className="mt-4 rounded-xl border-2 border-brand/40 bg-brand-soft/10 p-3">
      <p className="text-sm font-bold text-ink">판매 수정</p>
      <p className="mt-0.5 text-[11px] text-ink-muted">
        고객정보·상품·금액을 한 번에 고칩니다. 저장 전에 수정 전후와 판매번호 변화를 보여 드립니다. 충청정책은 충청정책 관리에서 바꿉니다.
        {legacy && " 이전 등록(1차, 번호 없음) 판매는 상품·판매구분을 바꿀 수 없습니다."}
      </p>
      {step === "form" || step === "checking" ? (
        <>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-xs font-semibold text-ink-sub">고객명<input aria-label="고객명" className={field} value={f.customer} onChange={set("customer")} /></label>
            <label className="text-xs font-semibold text-ink-sub">접속번호<input aria-label="접속번호" inputMode="tel" className={field} value={f.line} onChange={set("line")} /></label>
            <label className="text-xs font-semibold text-ink-sub">판매자
              <select aria-label="판매자" className={field} value={f.seller} onChange={set("seller")}>
                {sellers.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label className="text-xs font-semibold text-ink-sub">접수일<input aria-label="접수일" type="date" className={field} value={f.receivedAt} onChange={set("receivedAt")} /></label>
            <label className="text-xs font-semibold text-ink-sub">개통 예정일<input aria-label="개통 예정일" type="date" className={field} value={f.scheduledAt} onChange={set("scheduledAt")} /></label>
            <label className="text-xs font-semibold text-ink-sub">판매구분
              <select aria-label="판매구분" className={field} value={f.saleType} disabled={legacy} onChange={set("saleType")}>
                {legacy && <option value="">이전 등록 (구분 없음)</option>}
                {SALE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>

          <div className="mt-3 rounded-lg border border-line bg-white p-2">
            <p className="text-xs font-bold text-ink">상품별 판매 · 요금제</p>
            <ul className="mt-1 space-y-1.5">
              {items.map((it, i) => {
                const t = legacy ? "" : lineSaleType(f.saleType as SaleType, it.product);
                return (
                  <li key={it.key} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="w-28 shrink-0 text-xs font-semibold text-ink-sub">{it.lineId ? it.label : legacy ? "번호 없음" : "새 상품"}</span>
                    <b className="w-14 shrink-0">{it.product}</b>
                    <input aria-label={`${it.product} 요금제`} disabled={legacy} className={`${field} min-w-[8rem] flex-1`} value={it.plan} placeholder="요금제" onChange={(e) => setItems(items.map((x, j) => (j === i ? { ...x, plan: e.target.value } : x)))} />
                    {!legacy && <span className="text-[11px] text-ink-muted">{t}</span>}
                    {!legacy && (
                      <button type="button" disabled={it.locked} title={it.locked ? "개통 완료된 상품은 제거할 수 없습니다 (개통관리에서 완료 해제 후)" : "이 상품 제거 (번호는 보존)"} onClick={() => setItems(items.filter((_, j) => j !== i))} className="rounded border border-rose-200 px-2 py-0.5 text-xs font-semibold text-rose-700 disabled:opacity-40">
                        제거
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {!legacy && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select aria-label="추가할 상품" className="h-8 rounded-lg border border-line px-2 text-sm" value={addProduct} onChange={(e) => setAddProduct(e.target.value as WiredProduct)}>
                  {WIRED_PRODUCTS.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
                <button type="button" className={btn} disabled={items.length >= 8} onClick={() => setItems([...items, { key: `new-${Date.now()}-${items.length}`, lineId: null, version: 0, product: addProduct, plan: "", locked: false, label: "새 상품" }])}>
                  + 상품 추가
                </button>
                {removed.length > 0 && <span className="text-[11px] text-rose-700">제거: {removed.map((l) => `${l.product} ${l.saleType} No.${l.no}`).join(", ")} (번호는 다시 쓰지 않음)</span>}
              </div>
            )}
            <p className="mt-1 text-[11px] text-ink-muted">상품 종류를 바꾸려면 제거한 뒤 새로 추가합니다. 약정갱신 보고의 GTT 는 순신규 번호를 받습니다.</p>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="text-xs font-semibold text-ink-sub">확보금액(KOS제외)<input aria-label="확보금액(KOS제외)" inputMode="numeric" className={field} value={f.kos} onChange={set("kos")} /></label>
            <label className="text-xs font-semibold text-ink-sub">그외(스팟제외) 총금액<input aria-label="그외 금액" inputMode="numeric" className={field} value={f.other} onChange={set("other")} /></label>
            <label className="text-xs font-semibold text-ink-sub">고객혜택 (−)<input aria-label="고객혜택" inputMode="numeric" className={field} value={f.benefit} onChange={set("benefit")} /></label>
            <label className="text-xs font-semibold text-ink-sub">고객혜택번호<input aria-label="고객혜택번호" className={field} value={f.benefitNo} onChange={set("benefitNo")} /></label>
            <label className="col-span-2 text-xs font-semibold text-ink-sub">그외 정책명 (여러 개는 쉼표로)<input aria-label="그외 정책명" className={field} value={f.otherName} onChange={set("otherName")} placeholder="정책A, 정책B" /></label>
            <label className="text-xs font-semibold text-ink-sub">동판
              <select aria-label="동판" className={field} value={f.dongpan} onChange={(e) => setF({ ...f, dongpan: e.target.value, dongpanCount: e.target.value ? f.dongpanCount : "" })}>
                <option value="">없음</option>
                {WIRED_DONGPAN.map((d) => <option key={d} value={d}>{d}</option>)}
                {f.dongpan && !(WIRED_DONGPAN as readonly string[]).includes(f.dongpan) && <option value={f.dongpan}>{f.dongpan}</option>}
              </select>
            </label>
            <label className="text-xs font-semibold text-ink-sub">동판 건수
              <input aria-label="동판 건수" inputMode="numeric" className={field} value={f.dongpanCount} onChange={set("dongpanCount")} placeholder="예: 2" disabled={!f.dongpan} />
            </label>
          </div>
          <label className="mt-2 block text-xs font-semibold text-ink-sub">점장관리 메모<textarea aria-label="점장관리 메모" rows={2} className="mt-0.5 w-full rounded-lg border border-line px-2 py-1 text-sm" value={f.memo} onChange={set("memo")} /></label>
          <p className="mt-2 text-xs text-ink-sub">
            이 판매 잔여예산 {signedWon(before.remaining)} → <b>{after === null ? "금액 확인 필요" : signedWon(after)}</b> (접수 1건 기준, 충청 {won(spotTotal(sale))} 포함)
          </p>
          {err && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">{err}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={primary} disabled={step === "checking"} onClick={() => void check()}>{step === "checking" ? "확인 중…" : "변경 내용 확인"}</button>
            <button type="button" className={btn} disabled={step === "checking"} onClick={onCancel}>수정 취소</button>
          </div>
        </>
      ) : (
        plan && (
          <div className="mt-2">
            <p className="text-xs font-bold text-ink">수정 전후 비교 (아직 저장 전)</p>
            <div className="mt-1 overflow-x-auto rounded-lg border border-line bg-white">
              <table className="w-full text-sm">
                <thead className="bg-zinc-50 text-xs text-ink-sub"><tr><th className="px-2 py-1 text-left">항목</th><th className="px-2 py-1 text-left">수정 전</th><th className="px-2 py-1 text-left">수정 후</th></tr></thead>
                <tbody className="divide-y divide-line">
                  {plan.changes.map((c) => (
                    <tr key={c.field}>
                      <td className="px-2 py-1 font-semibold whitespace-nowrap">{c.label}</td>
                      <td className="px-2 py-1 text-ink-sub">{showVal(c.field, c.before)}</td>
                      <td className="px-2 py-1 font-semibold">{showVal(c.field, c.after)}</td>
                    </tr>
                  ))}
                  <tr className="bg-brand-soft/30">
                    <td className="px-2 py-1 font-bold whitespace-nowrap">유선 잔여예산</td>
                    <td className="px-2 py-1">{signedWon(before.remaining)}</td>
                    <td className="px-2 py-1 font-bold">{after === null ? "-" : signedWon(after)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs font-bold text-ink">상품별 판매번호</p>
            <ul className="mt-1 space-y-0.5 text-sm">
              {plan.lines.map((l, i) => (
                <li key={i} className={l.action === "keep" ? "text-ink-sub" : "font-semibold"}>
                  {l.product}: {ACTION_LABEL[l.action]}
                  {l.action === "renumber" && <> — {l.from} → <b className="text-brand">{l.to}</b> (옛 번호는 보존, 다시 발급 안 함)</>}
                  {l.action === "add" && <> — <b className="text-brand">{l.to}</b></>}
                  {(l.action === "keep" || l.action === "plan") && <> — {l.to}</>}
                  {l.plan !== l.beforePlan && l.action !== "add" && <span className="text-xs"> · 요금제 {l.beforePlan || "-"} → {l.plan || "-"}</span>}
                </li>
              ))}
              {plan.removed.map((r) => <li key={r.lineId} className="font-semibold text-rose-700">{r.product}: 제거 — {r.label} (번호 보존, 실적·개통관리에서 빠짐)</li>)}
            </ul>
            {plan.notes.map((n) => <p key={n} className="mt-1 text-xs font-semibold text-violet-800">{n}</p>)}
            {err && <p role="alert" className="mt-2 text-sm font-semibold text-rose-600">{err}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className={primary} disabled={step === "saving"} onClick={() => void save()}>{step === "saving" ? "저장 중…" : "수정 저장"}</button>
              <button type="button" className={btn} disabled={step === "saving"} onClick={() => { setStep("form"); setErr(null); }}>다시 고치기</button>
            </div>
          </div>
        )
      )}
    </section>
  );
}

function showVal(fieldName: string, v: string | number): string {
  if (typeof v === "number" || ["benefit", "kos", "other"].includes(fieldName)) return won(Number(v));
  if (fieldName === "line") return lineText(String(v));
  return v === "" ? "(없음)" : String(v);
}

/* ── 판매 삭제 (소프트 — 확인 한 번, 2026-11-30 간소화) ──
 * [판매 삭제]를 누르면 이 창이 열리면서 삭제 가능 여부·영향(예산·연결된 정책)을 자동으로 확인하고(dryRun, 장표 변경 없음),
 * "이 판매를 삭제할까요?" 한 번만 묻는다. 삭제 사유는 입력하지 않는다 (서버가 정해진 문구로 이력에 기록).
 * 삭제는 소프트 삭제 그대로: 상태만 "삭제" → 판매내역·실적·예산·개통관리에서 빠지고 판매번호는 다시 발급하지 않음,
 * 삭제 시각·작업 이력 자동 기록, 같은 요청 ID 로 중복 삭제 방지, 개통 완료·약정갱신 확정 건은 Apps Script 가 거부.
 */
export function SaleDeletePanel({ sale, onDone, onCancel }: { sale: WiredSale; onDone: (message: string) => void; onCancel: () => void }) {
  const [step, setStep] = useState<"checking" | "confirm" | "blocked" | "saving">("checking");
  const [impact, setImpact] = useState<Record<string, unknown> | null>(null);
  const [requestId, setRequestId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const busy = useRef(false);
  const started = useRef(false);
  const b = saleBudget(sale);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void (async () => {
      const rid = newRequestId();
      const r = await editWired({ op: "delete", requestId: rid, id: sale.id, version: sale.version, dryRun: true });
      if (!r.ok) {
        setErr(r.message);
        setStep("blocked");
        return;
      }
      setImpact(r.impact);
      setRequestId(rid);
      setStep("confirm");
    })();
  }, [sale.id, sale.version]);
  async function run() {
    if (step !== "confirm" || busy.current) return;
    busy.current = true;
    setStep("saving");
    const r = await editWired({ op: "delete", requestId, id: sale.id, version: sale.version, dryRun: false });
    if (!r.ok) {
      busy.current = false;
      setStep("confirm");
      return setErr(r.message);
    }
    await loadWiredSales(true);
    onDone("판매를 삭제했습니다.");
  }
  const spotN = Number(impact?.spotEntries ?? sale.spotEntries.length);
  return (
    <section aria-label="판매 삭제" className="mt-4 rounded-xl border-2 border-rose-300 bg-rose-50/60 p-3 text-sm">
      <p className="font-bold text-rose-800">판매 삭제</p>
      <dl className="mt-2 grid grid-cols-[6.5rem_1fr] gap-x-2 gap-y-1">
        <dt className="text-ink-sub">고객명</dt><dd className="font-semibold">{sale.customer} <span className="text-xs text-ink-sub">{lineText(sale.line)}</span></dd>
        <dt className="text-ink-sub">접수일</dt><dd>{sale.receivedAt}</dd>
        <dt className="text-ink-sub">상품·판매번호</dt>
        <dd>{sale.lines.length ? sale.lines.map((l) => `${l.product} ${l.saleType} No.${l.no}`).join(", ") : `${sale.products.join(", ")} (번호 없음)`}</dd>
        <dt className="text-ink-sub">예산 (잔여)</dt><dd className="font-semibold">{signedWon(b.remaining)} <span className="text-xs font-normal text-ink-sub">(확보 {won(b.secured)} − 고객혜택 {won(b.benefit)})</span></dd>
        {(spotN > 0 || sale.other > 0) && (
          <>
            <dt className="text-ink-sub">연결된 정책</dt>
            <dd>
              {spotN > 0 && <span>충청정책 {spotN}건 {won(spotTotal(sale) - sale.spot)} </span>}
              {sale.other > 0 && <span>· 그외 {sale.otherName || "(정책명 없음)"} {won(sale.other)}</span>}
              <span className="block text-[11px] text-ink-muted">등록 기록은 지우지 않고 보존합니다. 삭제하면 그외·충청 합계에서 빠집니다.</span>
            </dd>
          </>
        )}
      </dl>
      <p className="mt-2 text-[11px] text-ink-muted">장표에서 지우지 않고 &quot;삭제&quot; 상태로 바꿉니다. 판매내역·실적·개통관리·예산에서 빠지고, 판매번호는 다시 발급하지 않습니다.</p>
      {err && <p role="alert" className="mt-2 font-semibold text-rose-700">{err}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {step === "checking" && <span className="text-ink-sub">삭제할 수 있는지 확인 중…</span>}
        {(step === "confirm" || step === "saving") && (
          <>
            <b className="text-rose-800">이 판매를 삭제할까요?</b>
            <button type="button" className={danger} disabled={step === "saving"} onClick={() => void run()}>{step === "saving" ? "삭제 중…" : "삭제"}</button>
          </>
        )}
        <button type="button" className={btn} disabled={step === "saving"} onClick={onCancel}>{step === "blocked" ? "닫기" : "취소"}</button>
      </div>
    </section>
  );
}

/* ── 삭제된 판매 보기 · 복구 ── */
export function DeletedSalesPanel({ deleted }: { deleted: WiredDeletedSale[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = [...deleted].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  if (rows.length === 0) return <p className="rounded-xl border border-line bg-white p-4 text-sm text-ink-sub">삭제된 유선 판매가 없습니다.</p>;
  return (
    <div className="overflow-x-auto rounded-xl border border-rose-200 bg-white">
      <table className="w-full min-w-[900px] text-sm">
        <thead className="bg-rose-50 text-xs text-rose-900">
          <tr>{["삭제 고객", "접수일", "판매자", "상품별 판매번호", "삭제 일시", "삭제 사유", "삭제 전 예산", ""].map((h) => <th key={h} scope="col" className="px-3 py-2 text-left font-semibold whitespace-nowrap">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((d) => (
            <DeletedRow key={d.sale.id} d={d} open={openId === d.sale.id} onToggle={() => setOpenId(openId === d.sale.id ? null : d.sale.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DeletedRow({ d, open, onToggle }: { d: WiredDeletedSale; open: boolean; onToggle: () => void }) {
  const s = d.sale;
  const [history, setHistory] = useState<WiredHistoryEntry[] | null>(null);
  const [step, setStep] = useState<"idle" | "checking" | "confirm" | "saving">("idle");
  const [impact, setImpact] = useState<Record<string, unknown> | null>(null);
  const [requestId, setRequestId] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const busy = useRef(false);
  async function toggle() {
    onToggle();
    if (!open && !history) {
      const r = await fetchWiredHistory(s.id);
      setHistory(r.ok ? r.history : []);
    }
  }
  async function check() {
    setStep("checking");
    setMsg(null);
    const rid = newRequestId();
    const r = await editWired({ op: "restore", requestId: rid, id: s.id, version: s.version, dryRun: true });
    if (!r.ok) {
      setStep("idle");
      return setMsg({ ok: false, text: r.message });
    }
    setImpact(r.impact);
    setRequestId(rid);
    setStep("confirm");
  }
  async function run() {
    if (step === "saving" || busy.current) return;
    busy.current = true;
    setStep("saving");
    const r = await editWired({ op: "restore", requestId, id: s.id, version: s.version, dryRun: false });
    if (!r.ok) {
      busy.current = false;
      setStep("confirm");
      return setMsg({ ok: false, text: r.message });
    }
    setMsg({ ok: true, text: "복구했습니다." });
    await loadWiredSales(true);
  }
  return (
    <>
      <tr>
        <td className="px-3 py-2 font-semibold whitespace-nowrap">{s.customer} <span className="block text-[11px] font-normal text-ink-sub">{lineText(s.line)}</span></td>
        <td className="px-3 py-2 whitespace-nowrap">{md(s.receivedAt)}</td>
        <td className="px-3 py-2 whitespace-nowrap">{s.seller}</td>
        <td className="px-3 py-2 text-xs">{s.lines.length ? s.lines.map((l) => `${l.product} ${l.saleType} No.${l.no}`).join(", ") : s.products.join(", ")}</td>
        <td className="px-3 py-2 text-xs whitespace-nowrap tabular-nums">{d.deletedAt || "-"}</td>
        <td className="px-3 py-2 text-xs">{d.reason || "-"}</td>
        <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">{signedWon(saleBudget(s).remaining)}</td>
        <td className="px-3 py-2 whitespace-nowrap">
          <button type="button" className="mr-1 rounded border border-line px-2 py-0.5 text-xs font-semibold text-ink-sub" onClick={() => void toggle()}>{open ? "닫기" : "이력"}</button>
          {step === "idle" || step === "checking" ? (
            <button type="button" disabled={step === "checking"} className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-800" onClick={() => void check()}>{step === "checking" ? "확인 중…" : "판매 복구…"}</button>
          ) : (
            <span className="inline-flex gap-1">
              <button type="button" disabled={step === "saving"} className="rounded bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white" onClick={() => void run()}>{step === "saving" ? "복구 중…" : "복구 확인"}</button>
              <button type="button" disabled={step === "saving"} className="rounded border border-line px-2 py-0.5 text-xs" onClick={() => setStep("idle")}>취소</button>
            </span>
          )}
        </td>
      </tr>
      {(step === "confirm" || step === "saving") && impact && (
        <tr><td colSpan={8} className="bg-emerald-50 px-3 py-1.5 text-xs text-emerald-900">
          복구하면 {String((impact.lines as string[] | undefined)?.join(", ") ?? "")} 이(가) 다시 판매내역·실적·개통관리에 들어가고, 예산 {signedWon(Number(impact.remaining ?? 0))} 이 한 번 다시 포함됩니다
          {Number(impact.spotEntries ?? 0) > 0 && ` (충청정책 ${impact.spotEntries}건 연결 그대로)`}. 판매번호 충돌 없음 확인됨.
        </td></tr>
      )}
      {msg && <tr><td colSpan={8} className={`px-3 py-1.5 text-xs font-semibold ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</td></tr>}
      {open && (
        <tr><td colSpan={8} className="bg-zinc-50 px-3 py-2 text-xs">
          {d.deletedBy && <p>삭제: {d.deletedAt} ({d.deletedBy})</p>}
          {!history ? <p>이력 불러오는 중…</p> : history.length === 0 ? <p>이력 없음</p> : (
            <ul className="divide-y divide-line">{history.map((h, i) => <li key={i} className="py-1"><span className="tabular-nums text-ink-sub">{h.at}</span> · <b>{h.action}</b> · {h.before || "-"} → {h.after || "-"} <span className="text-ink-muted">({h.by})</span></li>)}</ul>
          )}
        </td></tr>
      )}
    </>
  );
}

/* ── 끝나지 않은 작업 (시트 쓰기 중 실패) ── */
export function IncompleteOpsBanner({ ops, sales }: { ops: WiredIncompleteOp[]; sales: WiredSale[] }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const running = useRef(false);
  if (ops.length === 0) return null;
  async function revert(opId: string) {
    if (running.current) return;
    running.current = true;
    setBusy(opId);
    const r = await editWired({ op: "journalRevert", opId });
    setBusy(null);
    setConfirm(null);
    setMsg(r.message);
    await loadWiredSales(true);
    running.current = false;
  }
  return (
    <div role="alert" className="mb-3 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-900">
      <b>끝나지 않은 작업 {ops.length}건</b> — 저장 도중 멈춰 장표 일부만 바뀌었을 수 있습니다. 변경 전 상태로 되돌린 뒤 다시 해 주세요.
      <ul className="mt-1 space-y-1">
        {ops.map((o) => (
          <li key={o.opId} className="flex flex-wrap items-center gap-2 text-xs">
            <span>{o.at} · {o.action} · {sales.find((s) => s.id === o.saleId)?.customer ?? o.saleId.slice(0, 10)}</span>
            {confirm === o.opId ? (
              <>
                <button type="button" disabled={busy === o.opId} className="rounded bg-rose-600 px-2 py-0.5 font-semibold text-white" onClick={() => void revert(o.opId)}>{busy === o.opId ? "되돌리는 중…" : "되돌리기 확인"}</button>
                <button type="button" className="rounded border border-line bg-white px-2 py-0.5" onClick={() => setConfirm(null)}>취소</button>
              </>
            ) : (
              <button type="button" className="rounded border border-rose-300 bg-white px-2 py-0.5 font-semibold" onClick={() => setConfirm(o.opId)}>변경 전으로 되돌리기…</button>
            )}
          </li>
        ))}
      </ul>
      {msg && <p className="mt-1 text-xs font-semibold">{msg}</p>}
    </div>
  );
}
