"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { formatCtn, formatNumber } from "@/lib/format";
import { changeWired, fetchWiredHistory } from "@/lib/wired/api";
import {
  OPEN_STATE_LABEL,
  isOverdue,
  daysBetween,
  monthRange,
  openState,
  saleBudget,
  type OpenState,
  type WiredFilter,
} from "@/lib/wired/calc";
import { splitPlans, parseWiredAmount } from "@/lib/wired/report";
import type { MemoStatus, WiredHistoryEntry, WiredSale } from "@/lib/wired/types";
import { putWiredSale, useWiredSales } from "@/components/wired/use-wired-sales";

/* 유선 화면 공통 부품 */

export const won = (n: number) => `${formatNumber(n)}원`;
export const signedWon = (n: number) => (n > 0 ? `+${formatNumber(n)}원` : n < 0 ? `−${formatNumber(-n)}원` : "0원");
/** 접속번호: 휴대폰 형식이면 하이픈, 아니면 글자 그대로 (앞자리 0 보존) */
export const lineText = (line: string) => (/^\d{10,11}$/.test(line) ? formatCtn(line) : line);
export const md = (d: string) => (d ? `${d.slice(5, 7)}.${d.slice(8, 10)}` : "-");

/** 유선 판매를 불러온 뒤 화면을 그린다 (불러오기 실패 시 0건으로 보이지 않게) */
export function WiredGate({ children }: { children: (sales: WiredSale[], reload: () => void) => ReactNode }) {
  const { sales, status, message, invalidRows, reload } = useWiredSales();
  if (!sales) {
    if (status === "error")
      return (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-bold">유선 판매를 불러오지 못했습니다.</p>
          <p className="mt-1">{message}</p>
          <button type="button" onClick={() => void reload()} className="mt-2 rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white">
            다시 조회
          </button>
        </div>
      );
    return (
      <p role="status" className="rounded-xl border border-line bg-white p-6 text-center text-sm text-ink-sub">
        유선 판매를 불러오는 중…
      </p>
    );
  }
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        <span className="rounded-md bg-sky-50 px-2 py-0.5 font-semibold text-sky-800 ring-1 ring-sky-200">유선 전용 장표 · 무선예산과 합산하지 않음</span>
        <button type="button" onClick={() => void reload()} disabled={status === "loading"} className="rounded-md border border-line px-2 py-0.5 font-semibold text-ink-sub hover:bg-zinc-50 disabled:opacity-50">
          {status === "loading" ? "조회 중…" : "새로고침"}
        </button>
        {status === "error" && <span className="font-semibold text-rose-600">최신 조회 실패: {message} (이전 조회값 표시 중)</span>}
        {invalidRows > 0 && <span className="font-semibold text-amber-700">읽지 못한 장표 행 {invalidRows}개는 빠져 있습니다 (유선판매원장 확인)</span>}
      </div>
      {children(sales, () => void reload())}
    </>
  );
}

export function ProductBadges({ products }: { products: readonly string[] }) {
  return (
    <span className="inline-flex flex-wrap gap-1">
      {products.map((p, i) => (
        <span key={`${p}-${i}`} className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-semibold text-ink-sub">
          {p}
        </span>
      ))}
    </span>
  );
}

export function OpenBadge({ sale, today }: { sale: WiredSale; today: string }) {
  const st: OpenState = openState(sale, today);
  const overdue = isOverdue(sale, today);
  const tone =
    st === "done" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : st === "check" ? "bg-rose-100 text-rose-700 ring-rose-300" : "bg-zinc-100 text-ink-sub ring-zinc-300";
  return (
    <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-bold whitespace-nowrap ring-1 ring-inset ${tone}`}>
      {OPEN_STATE_LABEL[st]}
      {overdue && ` · ${daysBetween(sale.scheduledAt, today)}일 지남`}
      {st === "check" && !overdue && " · 오늘"}
    </span>
  );
}

export function MemoBadge({ status }: { status: MemoStatus }) {
  const tone = status === "처리완료" ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : status === "확인" ? "bg-sky-50 text-sky-800 ring-sky-200" : "bg-amber-100 text-amber-800 ring-amber-300";
  return <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold whitespace-nowrap ring-1 ring-inset ${tone}`}>{status}</span>;
}

/* ── 기간·직원 조회 조건 (집계 기준: 접수일) ── */
export type PeriodMode = "month" | "range" | "all";

export function usePeriod(today: string, initial: PeriodMode = "month") {
  const [mode, setMode] = useState<PeriodMode>(initial);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [seller, setSeller] = useState("");
  const filter: WiredFilter = useMemo(() => {
    if (mode === "all") return { from: "", to: "", seller };
    if (mode === "month") return { ...monthRange(month), seller };
    return { from, to, seller };
  }, [mode, month, from, to, seller]);
  return { mode, setMode, month, setMonth, from, setFrom, to, setTo, seller, setSeller, filter };
}

export function PeriodFilter({
  p,
  sales,
  allowAll = true,
}: {
  p: ReturnType<typeof usePeriod>;
  sales: readonly WiredSale[];
  allowAll?: boolean;
}) {
  const months = useMemo(() => {
    const set = new Set(sales.map((s) => s.receivedAt.slice(0, 7)));
    set.add(p.month);
    return [...set].sort().reverse();
  }, [sales, p.month]);
  const sellers = useMemo(() => [...new Set(sales.map((s) => s.seller))].sort(), [sales]);
  const field = "h-9 rounded-lg border border-line bg-white px-2.5 text-sm text-ink";
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white p-3" role="group" aria-label="조회 조건">
      <span className="text-xs font-semibold text-ink-sub">접수일 기준</span>
      <select aria-label="기간 방식" value={p.mode} onChange={(e) => p.setMode(e.target.value as PeriodMode)} className={field}>
        <option value="month">월별</option>
        <option value="range">날짜 범위</option>
        {allowAll && <option value="all">전체 기간</option>}
      </select>
      {p.mode === "month" && (
        <select aria-label="월 선택" value={p.month} onChange={(e) => p.setMonth(e.target.value)} className={field}>
          {months.map((m) => (
            <option key={m} value={m}>
              {m.slice(0, 4)}년 {Number(m.slice(5))}월
            </option>
          ))}
        </select>
      )}
      {p.mode === "range" && (
        <>
          <input type="date" aria-label="시작일" value={p.from} onChange={(e) => p.setFrom(e.target.value)} className={field} />
          <span className="text-ink-muted">~</span>
          <input type="date" aria-label="종료일" value={p.to} onChange={(e) => p.setTo(e.target.value)} className={field} />
        </>
      )}
      <select aria-label="판매자 선택" value={p.seller} onChange={(e) => p.setSeller(e.target.value)} className={field}>
        <option value="">판매자 전체</option>
        {sellers.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </div>
  );
}

/* ── 판매 상세 (예산 구성·이력·예산 수정) ── */
export function SaleDetailDialog({ sale, today, onClose }: { sale: WiredSale; today: string; onClose: () => void }) {
  const [history, setHistory] = useState<WiredHistoryEntry[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [seq, setSeq] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void fetchWiredHistory(sale.id).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        setHistory(r.history);
        setHistoryError(null);
      } else setHistoryError(r.message);
    });
    return () => {
      cancelled = true;
    };
  }, [sale.id, seq, sale.version]);
  const b = saleBudget(sale);
  const plans = splitPlans(sale.plan, sale.products);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/30 sm:items-center" role="dialog" aria-modal="true" aria-label="유선 판매 상세" onClick={onClose}>
      <div className="max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <div className="min-w-0">
            <p className="text-lg font-bold text-ink">
              {sale.customer} <span className="text-sm font-semibold text-ink-sub">{lineText(sale.line)}</span>
            </p>
            <p className="mt-0.5 text-xs text-ink-muted">
              {sale.seller} · 접수 {sale.receivedAt} · 개통 예정 {sale.scheduledAt} · 등록 {sale.createdAt}
            </p>
          </div>
          <button type="button" onClick={onClose} className="ml-auto rounded-lg border border-line px-3 py-1 text-sm font-semibold text-ink-sub">
            닫기
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <ProductBadges products={sale.products} />
          <OpenBadge sale={sale} today={today} />
          {sale.memo.trim() && <MemoBadge status={sale.memoStatus} />}
          {sale.dongpan && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-xs font-semibold text-violet-800 ring-1 ring-violet-200">동판 {sale.dongpan}</span>}
        </div>
        <dl className="mt-4 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-ink-sub">요금제</dt>
          <dd>
            {plans.length === 0 ? (
              <span className="text-ink-muted">미입력</span>
            ) : (
              <ul>
                {plans.map((p, i) => (
                  <li key={i}>
                    {p.product && <span className="mr-1 font-semibold">{p.product}</span>}
                    {p.plan}
                  </li>
                ))}
              </ul>
            )}
          </dd>
          <dt className="text-ink-sub">고객혜택번호</dt>
          <dd>{sale.benefitNo || <span className="text-ink-muted">없음</span>}</dd>
          <dt className="text-ink-sub">점장관리</dt>
          <dd className="whitespace-pre-wrap">{sale.memo || <span className="text-ink-muted">없음</span>}</dd>
        </dl>

        <section aria-label="판매별 예산 구성" className="mt-4 rounded-xl border border-line">
          <p className="border-b border-line px-3 py-2 text-sm font-bold text-ink">예산 구성 (이 판매 1건)</p>
          <table className="w-full text-sm tabular-nums">
            <tbody className="divide-y divide-line">
              <tr><td className="px-3 py-1.5">확보금액(KOS제외)</td><td className="px-3 py-1.5 text-right text-emerald-700">+{won(b.kos)}</td></tr>
              <tr><td className="px-3 py-1.5">그외(스팟제외){sale.otherName && <span className="ml-1 text-xs text-ink-muted">[{sale.otherName}]</span>}</td><td className="px-3 py-1.5 text-right text-emerald-700">+{won(b.other)}</td></tr>
              <tr><td className="px-3 py-1.5">충청정책(스팟){sale.spotNo && <span className="ml-1 text-xs text-ink-muted">[{sale.spotNo}]</span>}</td><td className="px-3 py-1.5 text-right text-emerald-700">+{won(b.spot)}</td></tr>
              <tr className="bg-zinc-50 font-semibold"><td className="px-3 py-1.5">확보 합계</td><td className="px-3 py-1.5 text-right">{won(b.secured)}</td></tr>
              <tr><td className="px-3 py-1.5">고객혜택</td><td className="px-3 py-1.5 text-right text-rose-600">−{won(b.benefit)}</td></tr>
              <tr className="bg-brand-soft/40 font-bold"><td className="px-3 py-1.5">유선 잔여예산 (이 판매)</td><td className="px-3 py-1.5 text-right">{signedWon(b.remaining)}</td></tr>
            </tbody>
          </table>
          <p className="px-3 py-1.5 text-[11px] text-ink-muted">{sale.opened ? "개통 완료 → 확정예산" : "개통 미완료 → 예정예산"} · 고객혜택번호·동판은 계산에 넣지 않음</p>
        </section>

        <BudgetEditor sale={sale} onSaved={() => setSeq((n) => n + 1)} />

        <section aria-label="변경 이력" className="mt-4">
          <p className="text-sm font-bold text-ink">변경 이력 (개통·예정일·점장관리·예산)</p>
          {historyError && <p className="mt-1 text-xs text-rose-600">이력을 불러오지 못했습니다: {historyError}</p>}
          {history && history.length === 0 && <p className="mt-1 text-xs text-ink-muted">아직 변경 이력이 없습니다.</p>}
          {history && history.length > 0 && (
            <ul className="mt-1 divide-y divide-line text-xs">
              {history.map((h, i) => (
                <li key={i} className="py-1.5">
                  <span className="tabular-nums text-ink-sub">{h.at}</span> · <span className="font-semibold">{h.action}</span> · {h.before || "-"} → {h.after || "-"} <span className="text-ink-muted">({h.by})</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** 예산 4항목 수정: 수정 전후 비교 → 변경 확인 → 저장 (이력: 유선예산수정이력) */
export function BudgetEditor({ sale, onSaved }: { sale: WiredSale; onSaved?: () => void }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ kos: String(sale.kos), otherName: sale.otherName, other: String(sale.other), spotNo: sale.spotNo, spot: String(sale.spot), benefit: String(sale.benefit) });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setF({ kos: String(sale.kos), otherName: sale.otherName, other: String(sale.other), spotNo: sale.spotNo, spot: String(sale.spot), benefit: String(sale.benefit) });
  }, [sale.version, sale.kos, sale.otherName, sale.other, sale.spotNo, sale.spot, sale.benefit]);
  const nums = { kos: parseWiredAmount(f.kos), other: parseWiredAmount(f.other), spot: parseWiredAmount(f.spot), benefit: parseWiredAmount(f.benefit) };
  const bad = Object.entries(nums).filter(([, v]) => v === null).map(([k]) => k);
  const next = bad.length ? null : { kos: nums.kos!, otherName: f.otherName.trim(), other: nums.other!, spotNo: f.spotNo.trim(), spot: nums.spot!, benefit: nums.benefit! };
  const before = saleBudget(sale);
  const after = next ? next.kos + next.other + next.spot - next.benefit : null;
  const changed = !!next && (next.kos !== sale.kos || next.otherName !== sale.otherName || next.other !== sale.other || next.spotNo !== sale.spotNo || next.spot !== sale.spot || next.benefit !== sale.benefit);
  const nameMissing = !!next && next.other > 0 && !next.otherName;
  async function save() {
    if (!next || !changed || nameMissing || busy) return;
    const lines = [
      `확보금액(KOS제외) ${won(sale.kos)} → ${won(next.kos)}`,
      `그외(스팟제외) ${sale.otherName || "-"} ${won(sale.other)} → ${next.otherName || "-"} ${won(next.other)}`,
      `충청정책(스팟) ${sale.spotNo || "-"} ${won(sale.spot)} → ${next.spotNo || "-"} ${won(next.spot)}`,
      `고객혜택 ${won(sale.benefit)} → ${won(next.benefit)}`,
      `이 판매 잔여예산 ${signedWon(before.remaining)} → ${signedWon(after!)}`,
    ];
    if (!window.confirm(`유선 예산을 수정할까요?\n\n${lines.join("\n")}\n\n수정 전 금액은 유선예산수정이력에 남습니다. 무선예산에는 영향이 없습니다.`)) return;
    setBusy(true);
    const r = await changeWired({ op: "budget", id: sale.id, version: sale.version, ...next });
    setBusy(false);
    if (r.ok) {
      putWiredSale(r.sale);
      setMsg({ ok: true, text: "예산을 수정했습니다." });
      setOpen(false);
      onSaved?.();
    } else setMsg({ ok: false, text: r.message });
  }
  const input = "h-9 w-full rounded-lg border border-line px-2 text-sm tabular-nums";
  return (
    <section aria-label="예산 수정" className="mt-3">
      {!open ? (
        <button type="button" onClick={() => { setOpen(true); setMsg(null); }} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink hover:border-brand/50">
          예산 4항목 수정
        </button>
      ) : (
        <div className="rounded-xl border border-brand/30 bg-brand-soft/20 p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <label className="text-xs font-semibold text-ink-sub">확보금액(KOS제외)<input aria-label="확보금액(KOS제외)" className={input} value={f.kos} onChange={(e) => setF({ ...f, kos: e.target.value })} /></label>
            <label className="text-xs font-semibold text-ink-sub">그외 정책명<input aria-label="그외 정책명" className={input} value={f.otherName} onChange={(e) => setF({ ...f, otherName: e.target.value })} /></label>
            <label className="text-xs font-semibold text-ink-sub">그외 금액<input aria-label="그외 금액" className={input} value={f.other} onChange={(e) => setF({ ...f, other: e.target.value })} /></label>
            <label className="text-xs font-semibold text-ink-sub">충청 번호<input aria-label="충청 번호" className={input} value={f.spotNo} onChange={(e) => setF({ ...f, spotNo: e.target.value })} /></label>
            <label className="text-xs font-semibold text-ink-sub">충청 금액<input aria-label="충청 금액" className={input} value={f.spot} onChange={(e) => setF({ ...f, spot: e.target.value })} /></label>
            <label className="text-xs font-semibold text-ink-sub">고객혜택 (−)<input aria-label="고객혜택" className={input} value={f.benefit} onChange={(e) => setF({ ...f, benefit: e.target.value })} /></label>
          </div>
          <p className="mt-2 text-xs">
            {bad.length > 0 ? (
              <span className="font-semibold text-rose-600">금액을 읽지 못한 칸이 있습니다 (예: 100000 · 10만).</span>
            ) : nameMissing ? (
              <span className="font-semibold text-rose-600">그외 금액이 있으면 정책명이 필요합니다.</span>
            ) : (
              <span className="text-ink-sub">
                이 판매 잔여예산 {signedWon(before.remaining)} → <b>{signedWon(after!)}</b> ({signedWon(after! - before.remaining)})
              </span>
            )}
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={!changed || nameMissing || busy} onClick={() => void save()} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? "저장 중…" : changed ? "변경 확인 후 저장" : "바뀐 금액 없음"}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink-sub">
              취소
            </button>
          </div>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mt-1 text-xs font-semibold ${msg.ok ? "text-emerald-700" : "text-rose-600"}`}>{msg.text}</p>}
    </section>
  );
}

export function SumTile({ label, value, tone = "default", active, onClick, note }: { label: string; value: string; tone?: "plus" | "minus" | "brand" | "warn" | "default"; active?: boolean; onClick?: () => void; note?: string }) {
  const color = tone === "plus" ? "text-emerald-700" : tone === "minus" ? "text-rose-600" : tone === "brand" ? "text-brand" : tone === "warn" ? "text-rose-600" : "text-ink";
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      {...(onClick ? { type: "button" as const, onClick, "aria-pressed": !!active } : {})}
      className={`rounded-xl border bg-white p-3 text-left ${active ? "border-brand ring-2 ring-brand/15" : "border-line"} ${onClick ? "hover:border-zinc-300" : ""}`}
    >
      <p className="text-xs font-medium text-ink-sub">{label}</p>
      <p className={`mt-1 truncate text-xl font-bold tabular-nums ${color}`}>{value}</p>
      {note && <p className="mt-0.5 text-[11px] text-ink-muted">{note}</p>}
    </Tag>
  );
}
