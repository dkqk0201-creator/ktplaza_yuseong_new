"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { formatCtn, formatNumber } from "@/lib/format";
import { changeWired, fetchWiredHistory } from "@/lib/wired/api";
import {
  OPEN_STATE_LABEL,
  isMixedSale,
  isOverdue,
  isPartlyOpened,
  retypeLines,
  daysBetween,
  lineLabel,
  monthLabel,
  monthRange,
  noOpenTarget,
  openState,
  saleBudget,
  spotTotal,
  unitsOf,
  type OpenState,
  type WiredFilter,
} from "@/lib/wired/calc";
import { splitPlans, parseWiredAmount } from "@/lib/wired/report";
import { SALE_TYPES, WIRED_PRODUCTS, dongpanDisplay, joinPolicyNames, splitPolicyNames, type MemoStatus, type SaleType, type WiredHistoryEntry, type WiredProduct, type WiredSale } from "@/lib/wired/types";
import { putWiredSale, useWiredSales } from "@/components/wired/use-wired-sales";
import { SaleDeletePanel, SaleEditPanel } from "@/components/wired/wired-edit";

/* 유선 화면 공통 부품 */

export const won = (n: number) => `${formatNumber(n)}원`;
export const signedWon = (n: number) => (n > 0 ? `+${formatNumber(n)}원` : n < 0 ? `−${formatNumber(-n)}원` : "0원");
/** 접속번호: 휴대폰 형식이면 하이픈, 아니면 글자 그대로 (앞자리 0 보존) */
export const lineText = (line: string) => (/^\d{10,11}$/.test(line) ? formatCtn(line) : line);
export const md = (d: string) => (d ? `${d.slice(5, 7)}.${d.slice(8, 10)}` : "-");
/** 예정일이 오늘보다 지난 날 수 (지나지 않았으면 0) */
export const daysLate = (scheduledAt: string, today: string) => (scheduledAt < today ? daysBetween(scheduledAt, today) : 0);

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

/** 판매구분 표시 (구분 없는 1차 등록은 "이전 등록") */
export function SaleTypeBadge({ type }: { type: SaleType | "" }) {
  const tone = type === "순신규" ? "bg-sky-50 text-sky-800 ring-sky-200" : type === "약정갱신" ? "bg-violet-50 text-violet-800 ring-violet-200" : "bg-zinc-100 text-ink-muted ring-zinc-200";
  return <span className={`inline-flex rounded-md px-1.5 py-0.5 text-[11px] font-bold whitespace-nowrap ring-1 ring-inset ${tone}`}>{type || "이전 등록"}</span>;
}

/**
 * 접수의 판매구분 + 복합 표시. 접수(보고) 판매구분 배지 옆에
 *   - 복합 접수(약정갱신 인터넷·TV + 순신규 GTT): "＋순신규 GTT" — 예산은 접수 1번, 상품 실적은 상품별 구분
 *   - 4차 이전 등록이라 GTT 가 약정갱신 번호로 남은 접수: "GTT 번호 변경 필요"
 */
export function SaleTypeCell({ sale }: { sale: WiredSale }) {
  const mixed = isMixedSale(sale);
  const other = mixed ? sale.lines.filter((l) => l.saleType !== sale.saleType) : [];
  const retype = retypeLines(sale).length;
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <SaleTypeBadge type={sale.saleType} />
      {mixed && (
        <span title="한 고객 접수에 순신규·약정갱신 상품이 함께 있음 — 고객 접수·예산은 1건, 상품별 실적은 판매구분별로 따로 셈" className="text-[10px] font-semibold whitespace-nowrap text-sky-800">
          ＋{[...new Set(other.map((l) => l.saleType))].join("·")} {other.map((l) => l.product).join("·")} (복합)
        </span>
      )}
      {retype > 0 && <span className="rounded bg-amber-100 px-1 text-[10px] font-bold whitespace-nowrap text-amber-800">GTT 번호 변경 필요</span>}
    </span>
  );
}

/** 상품별 판매 (번호·상품) — "순신규 No.3 인터넷" */
export function UnitList({ sale, showPlan = false, showSaleType = false, numbers }: { sale: WiredSale; showPlan?: boolean; showSaleType?: boolean; numbers?: ReadonlyMap<string, number> }) {
  const units = unitsOf(sale);
  if (units.length > 0 && !units[0].line) return <ProductBadges products={sale.products} />;
  return (
    <ul className="space-y-0.5">
      {units.map((u) => (
        <li key={u.key} className="flex flex-wrap items-center gap-1 text-xs whitespace-nowrap">
          <span className="font-semibold tabular-nums text-ink-sub">{showSaleType || u.line!.saleType !== sale.saleType ? lineLabel(u.line, numbers) : `No.${numbers?.get(u.line!.id) ?? u.line!.no}`}</span>
          <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-semibold text-ink-sub">{u.product}</span>
          {u.opened && u.target && <span className="text-[10px] font-bold text-emerald-700">✓개통</span>}
          {!u.target && <span className="text-[10px] text-ink-muted">재약정</span>}
          {showPlan && u.plan && <span className="max-w-[10rem] truncate text-ink-muted" title={u.plan}>{u.plan}</span>}
        </li>
      ))}
    </ul>
  );
}

/** 그외 정책명 (여러 개) — 없는데 금액이 있으면 "정책명 확인 필요" */
export function PolicyNames({ sale }: { sale: Pick<WiredSale, "otherName" | "other"> }) {
  const names = splitPolicyNames(sale.otherName);
  if (names.length === 0) return sale.other > 0 ? <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">정책명 확인 필요</span> : null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {names.map((n) => (
        <span key={n} className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800 ring-1 ring-emerald-200">{n}</span>
      ))}
    </span>
  );
}

export function OpenBadge({ sale, today }: { sale: WiredSale; today: string }) {
  if (noOpenTarget(sale)) {
    return sale.renewConfirmed ? (
      <span title={`점장 직접 확정 ${sale.renewConfirmedAt} — 예산 확정용 (신규 개통 완료 아님)`} className="inline-flex items-center rounded-md bg-violet-50 px-2 py-0.5 text-xs font-bold whitespace-nowrap text-violet-800 ring-1 ring-violet-300 ring-inset">
        약정갱신 확정
      </span>
    ) : (
      <span title="약정갱신 인터넷·TV 는 개통관리 대상이 아닙니다. 유선 예산관리에서 [약정갱신 확정]으로 직접 확정합니다." className="inline-flex items-center rounded-md bg-zinc-100 px-2 py-0.5 text-xs font-bold whitespace-nowrap text-ink-sub ring-1 ring-zinc-200 ring-inset">
        약정갱신 확정 대기
      </span>
    );
  }
  if (isPartlyOpened(sale)) {
    const targets = unitsOf(sale).filter((u) => u.target);
    return (
      <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-xs font-bold whitespace-nowrap text-amber-800 ring-1 ring-amber-300 ring-inset">
        일부 개통 {targets.filter((u) => u.opened).length}/{targets.length}
      </span>
    );
  }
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

/** 주소의 ?month=YYYY-MM (간편등록 결과에서 "그 달 보기"로 올 때) */
function monthFromUrl(): string | null {
  if (typeof window === "undefined") return null;
  const m = new URLSearchParams(window.location.search).get("month");
  return m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : null;
}

export function usePeriod(today: string, initial: PeriodMode = "month") {
  const [mode, setMode] = useState<PeriodMode>(initial);
  const [month, setMonth] = useState(today.slice(0, 7));
  useEffect(() => {
    const m = monthFromUrl();
    if (m) {
      setMode("month");
      setMonth(m);
    }
  }, []);
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [seller, setSeller] = useState("");
  const [saleType, setSaleType] = useState<SaleType | "미지정" | "">("");
  const [product, setProduct] = useState<WiredProduct | "">("");
  const filter: WiredFilter = useMemo(() => {
    const extra = { seller, saleType, product };
    if (mode === "all") return { from: "", to: "", ...extra };
    if (mode === "month") return { ...monthRange(month), ...extra };
    return { from, to, ...extra };
  }, [mode, month, from, to, seller, saleType, product]);
  return { mode, setMode, month, setMonth, from, setFrom, to, setTo, seller, setSeller, saleType, setSaleType, product, setProduct, filter };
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
  // 자료가 있는 달 (접수일 기준) — 월별 조회에서 다른 달 자료를 놓치지 않도록 바로가기
  const dataMonths = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of sales) m.set(s.receivedAt.slice(0, 7), (m.get(s.receivedAt.slice(0, 7)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [sales]);
  const field = "h-9 rounded-lg border border-line bg-white px-2.5 text-sm text-ink";
  return (
    <>
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white p-3" role="group" aria-label="조회 조건">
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
      <select aria-label="판매구분 선택" value={p.saleType} onChange={(e) => p.setSaleType(e.target.value as SaleType | "미지정" | "")} className={field}>
        <option value="">순신규·약정갱신 전체</option>
        {SALE_TYPES.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
        {sales.some((s) => s.saleType === "") && <option value="미지정">이전 등록 (구분 없음)</option>}
      </select>
      <select aria-label="상품 선택" value={p.product} onChange={(e) => p.setProduct(e.target.value as WiredProduct | "")} className={field}>
        <option value="">상품 전체</option>
        {WIRED_PRODUCTS.map((x) => (
          <option key={x} value={x}>
            {x} 포함
          </option>
        ))}
      </select>
    </div>
    {p.mode === "month" && dataMonths.length > 0 && (
      <p className="mb-4 flex flex-wrap items-center gap-1.5 text-xs text-ink-sub" aria-label="자료가 있는 달">
        자료가 있는 달 (접수일 기준):
        {dataMonths.map(([m, n]) => (
          <button
            key={m}
            type="button"
            onClick={() => p.setMonth(m)}
            aria-pressed={p.month === m}
            className={`rounded-full px-2 py-0.5 font-semibold ring-1 ${p.month === m ? "bg-brand text-white ring-brand" : "bg-white text-ink-sub ring-line hover:ring-brand/50"}`}
          >
            {monthLabel(m)} {n}건
          </button>
        ))}
        {!dataMonths.some(([m]) => m === p.month) && <span className="font-semibold text-amber-700">· {monthLabel(p.month)}에는 접수 자료가 없습니다</span>}
      </p>
    )}
    {p.mode !== "month" && <div className="mb-2" />}
    </>
  );
}

/* ── 판매 상세 (예산 구성·이력·예산 수정) ── */
export function SaleDetailDialog({ sale, today, onClose, numbers }: { sale: WiredSale; today: string; onClose: () => void; numbers?: ReadonlyMap<string, number> }) {
  const [history, setHistory] = useState<WiredHistoryEntry[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [seq, setSeq] = useState(0);
  // 5차: 판매 수정·삭제 (예산만 고치는 기존 [예산·그외 정책 수정]과 동시에 열리지 않게)
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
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
  const units = unitsOf(sale);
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
          <SaleTypeCell sale={sale} />
          <ProductBadges products={sale.products} />
          <OpenBadge sale={sale} today={today} />
          {sale.memo.trim() && <MemoBadge status={sale.memoStatus} />}
          {sale.dongpan && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-xs font-semibold text-violet-800 ring-1 ring-violet-200">동판 {dongpanDisplay(sale.dongpan)}</span>}
        </div>
        {units[0]?.line && (
          <section aria-label="상품별 판매" className="mt-4 overflow-x-auto rounded-xl border border-line">
            <p className="border-b border-line px-3 py-2 text-sm font-bold text-ink">
              상품별 판매 {units.length}건 <span className="text-xs font-normal text-ink-muted">(고객 접수 1건 · 예산은 접수 단위로 한 번만 · 개통관리 대상 {units.filter((u) => u.target).length}건)</span>
            </p>
            <table className="w-full text-sm">
              <thead className="bg-zinc-50 text-xs text-ink-sub">
                <tr>
                  {[numbers ? "상품 순번" : "판매번호", "상품", "요금제", "개통"].map((h) => (
                    <th key={h} scope="col" className="px-3 py-1.5 text-left font-semibold">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {units.map((u) => (
                  <tr key={u.key}>
                    <td className="px-3 py-1.5 whitespace-nowrap font-semibold tabular-nums">{lineLabel(u.line, numbers)} <span className="text-[10px] font-normal text-ink-muted">({u.line!.month})</span></td>
                    <td className="px-3 py-1.5">{u.product}</td>
                    <td className="px-3 py-1.5">{u.plan || <span className="text-ink-muted">미입력</span>}</td>
                    <td className="px-3 py-1.5 text-xs whitespace-nowrap">{!u.target ? <span className="text-ink-muted">대상 아님 (약정갱신 재약정)</span> : u.opened ? <span className="font-bold text-emerald-700">완료 {u.line!.openedAt.slice(5, 16)}</span> : <span className="text-ink-sub">미완료</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {isMixedSale(sale) && (
              <p className="border-t border-line px-3 py-1.5 text-[11px] text-ink-muted">
                복합 접수: GTT 는 재약정 상품이 아니라 순신규 번호·순신규 실적으로 셉니다. 고객 접수·예산은 이 접수 1건으로 한 번만 계산합니다 (예산 화면의 판매구분 필터는 접수 판매구분 {sale.saleType} 기준).
              </p>
            )}
            <RetypePanel sale={sale} onDone={() => setSeq((x) => x + 1)} />
          </section>
        )}
        <dl className="mt-4 grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-ink-sub">요금제 원문</dt>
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
              <tr><td className="px-3 py-1.5">그외(스팟제외) 총금액 <PolicyNames sale={sale} /></td><td className="px-3 py-1.5 text-right text-emerald-700">+{won(b.other)}</td></tr>
              <tr>
                <td className="px-3 py-1.5">
                  충청정책(스팟)
                  {sale.spot > 0 && <span className="ml-1 text-xs text-ink-muted">[보고 {sale.spotNo || "번호 없음"} {won(sale.spot)}]</span>}
                  {sale.spotEntries.map((e) => (
                    <span key={e.id} className="ml-1 text-xs text-ink-muted">[{e.spotNo} {won(e.amount)}]</span>
                  ))}
                </td>
                <td className="px-3 py-1.5 text-right text-emerald-700">+{won(b.spot)}</td>
              </tr>
              <tr className="bg-zinc-50 font-semibold"><td className="px-3 py-1.5">확보 합계</td><td className="px-3 py-1.5 text-right">{won(b.secured)}</td></tr>
              <tr><td className="px-3 py-1.5">고객혜택</td><td className="px-3 py-1.5 text-right text-rose-600">−{won(b.benefit)}</td></tr>
              <tr className="bg-brand-soft/40 font-bold"><td className="px-3 py-1.5">유선 잔여예산 (이 판매)</td><td className="px-3 py-1.5 text-right">{signedWon(b.remaining)}</td></tr>
            </tbody>
          </table>
          <p className="px-3 py-1.5 text-[11px] text-ink-muted">
            {sale.opened && noOpenTarget(sale)
              ? `약정갱신 점장 직접 확정 (${sale.renewConfirmedAt.slice(0, 16)}) → 확정예산 (신규 개통 완료 아님)`
              : sale.opened
              ? "개통 대상 상품 모두 완료 → 확정예산"
              : noOpenTarget(sale)
                ? "약정갱신(개통 대상 없음) → 유선 예산관리에서 [약정갱신 확정] 전까지 예정예산"
                : isPartlyOpened(sale)
                  ? "일부 상품만 개통 → 아직 예정예산 (상품별 금액 배분 정보가 없어 나누지 않음)"
                  : "개통 미완료 → 예정예산"} · 상품이 여러 개여도 이 금액은 한 번만 · 충청정책은 충청정책 관리에서 등록
          </p>
        </section>

        {doneMsg && <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">✓ {doneMsg}</p>}
        {mode === "view" && (
          <>
            <BudgetEditor sale={sale} onSaved={() => setSeq((n) => n + 1)} />
            <p className="mt-1 text-[11px] text-ink-muted">[예산·그외 정책 수정]은 금액만 빠르게 고칩니다. 고객정보·상품·판매구분·접수일까지 바꾸려면 아래 [판매 수정]을 쓰세요.</p>
          </>
        )}
        {mode === "edit" && <SaleEditPanel key={sale.version} sale={sale} onCancel={() => setMode("view")} onDone={(m) => { setMode("view"); setDoneMsg(m); setSeq((n) => n + 1); }} />}
        {mode === "delete" && <SaleDeletePanel sale={sale} onCancel={() => setMode("view")} onDone={(m) => { setDoneMsg(m); onClose(); }} />}

        <section aria-label="변경 이력" className="mt-4">
          <p className="text-sm font-bold text-ink">변경 이력 (개통·예정일·점장관리·예산·충청·약정갱신 확정·판매 수정)</p>
          {historyError && <p className="mt-1 text-xs text-rose-600">이력을 불러오지 못했습니다: {historyError}</p>}
          {history && history.length === 0 && <p className="mt-1 text-xs text-ink-muted">아직 변경 이력이 없습니다.</p>}
          {history && history.length > 0 && (
            <ul className="mt-1 divide-y divide-line text-xs">
              {history.map((h, i) => (
                <li key={i} className="py-1.5">
                  <span className="tabular-nums text-ink-sub">{h.at}</span> · <span className="font-semibold">{h.action}</span> · {budgetLogText(h.before) || "-"} → {budgetLogText(h.after) || "-"} <span className="text-ink-muted">({h.by})</span>
                  {h.kind === "예산" && i === lastBudgetIndex(history) && parseBudgetLog(h.before) && (
                    <RevertButton sale={sale} entry={h} onDone={() => setSeq((n) => n + 1)} />
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
        {mode === "view" && (
          <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
            <button type="button" onClick={() => { setMode("edit"); setDoneMsg(null); }} className="rounded-lg border border-brand/50 bg-white px-4 py-2 text-sm font-semibold text-brand">판매 수정</button>
            <button type="button" onClick={() => { setMode("delete"); setDoneMsg(null); }} className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700">판매 삭제</button>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── 예산 이력 (변경 전/후 값이 JSON 으로 남음 — 1차 이력은 글자 그대로) ── */
export interface BudgetSnapshot {
  kos: number;
  otherName: string;
  other: number;
  benefit: number;
}

export function parseBudgetLog(text: string): BudgetSnapshot | null {
  if (!text.startsWith("{")) return null;
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    const n = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v >= 0;
    if (!n(o.kos) || !n(o.other) || !n(o.benefit) || typeof o.otherName !== "string") return null;
    return { kos: o.kos as number, otherName: o.otherName, other: o.other as number, benefit: o.benefit as number };
  } catch {
    return null;
  }
}

/** 이력 칸 글자 → 읽기 쉬운 글자 */
export function budgetLogText(text: string): string {
  const b = parseBudgetLog(text);
  if (!b) return text;
  return `확보 ${won(b.kos)} · 그외 ${b.otherName ? `[${b.otherName}] ` : ""}${won(b.other)} · 고객혜택 ${won(b.benefit)}`;
}

function lastBudgetIndex(h: WiredHistoryEntry[]): number {
  for (let i = h.length - 1; i >= 0; i--) if (h[i].kind === "예산") return i;
  return -1;
}

/**
 * 4차: 이전에 약정갱신 번호로 저장된 GTT → 순신규 번호로 변경 (기존 상품 행 수정).
 * 화면 안에서 한 번 더 확인 (브라우저 확인창 사용 안 함). 고객·예산·개통 예정일·점장관리·충청·그외는 그대로.
 */
export function RetypePanel({ sale, onDone }: { sale: WiredSale; onDone?: () => void }) {
  const lines = retypeLines(sale);
  const [step, setStep] = useState<"idle" | "confirm" | "busy">("idle");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  if (lines.length === 0 && !msg) return null;
  async function run() {
    setStep("busy");
    const r = await changeWired({ op: "lineRetype", id: sale.id, version: sale.version, lines: lines.map((l) => ({ id: l.id, version: l.version })) });
    setStep("idle");
    if (r.ok) {
      putWiredSale(r.sale);
      const now = r.sale.lines.filter((l) => lines.some((x) => x.id === l.id)).map((l) => `${l.product} ${l.saleType} No.${l.no}`);
      setMsg({ ok: true, text: `바꿨습니다: ${now.join(", ")} (변경 전 번호는 이력에 남고 다시 발급되지 않습니다)` });
      onDone?.();
    } else setMsg({ ok: false, text: r.message });
  }
  return (
    <div className="border-t border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
      {lines.length > 0 && (
        <>
          <p className="font-bold">GTT 판매번호 변경 필요 — GTT 는 재약정 상품이 아니라 순신규 번호로 분리합니다 (4차 이전 등록)</p>
          <p className="mt-0.5">
            {lines.map((l) => `GTT ${l.saleType} No.${l.no} (${l.month})`).join(", ")} → 순신규 다음 번호 (장표에서 그 달 순신규 번호를 확인해 겹치지 않게 부여)
          </p>
          <p className="mt-0.5 text-[11px]">접수·고객정보·요금제·예산·개통 예정일·개통 완료 상태·점장관리·충청·그외는 그대로입니다. 인터넷·TV 번호도 그대로입니다.</p>
          {step === "idle" && (
            <button type="button" onClick={() => setStep("confirm")} className="mt-1.5 rounded-lg border border-amber-400 bg-white px-2.5 py-1 font-semibold text-amber-900">
              GTT 순신규 번호로 변경…
            </button>
          )}
          {step !== "idle" && (
            <span className="mt-1.5 inline-flex flex-wrap items-center gap-2">
              <b>정말 바꿀까요?</b>
              <button type="button" disabled={step === "busy"} onClick={() => void run()} className="rounded-lg bg-amber-600 px-2.5 py-1 font-semibold text-white disabled:opacity-50">
                {step === "busy" ? "바꾸는 중…" : "변경 확인"}
              </button>
              <button type="button" disabled={step === "busy"} onClick={() => setStep("idle")} className="rounded-lg border border-line bg-white px-2.5 py-1 font-semibold text-ink-sub">
                취소
              </button>
            </span>
          )}
        </>
      )}
      {msg && <p role="status" className={`mt-1 font-semibold ${msg.ok ? "text-emerald-700" : "text-rose-700"}`}>{msg.text}</p>}
    </div>
  );
}

/** 마지막 예산 수정을 되돌리기 (변경 전 값으로 다시 저장 — 되돌리기도 이력에 남음) */
function RevertButton({ sale, entry, onDone }: { sale: WiredSale; entry: WiredHistoryEntry; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const prev = parseBudgetLog(entry.before)!;
  async function revert() {
    if (busy) return;
    const lines = [
      `확보금액(KOS제외) ${won(sale.kos)} → ${won(prev.kos)}`,
      `그외 ${sale.otherName || "-"} ${won(sale.other)} → ${prev.otherName || "-"} ${won(prev.other)}`,
      `고객혜택 ${won(sale.benefit)} → ${won(prev.benefit)}`,
    ];
    if (!window.confirm(`${entry.at} 수정 전 값으로 되돌릴까요?\n\n${lines.join("\n")}\n\n되돌리기도 이력에 남습니다.`)) return;
    setBusy(true);
    const r = await changeWired({ op: "budget", id: sale.id, version: sale.version, ...prev, reason: "revert" });
    setBusy(false);
    if (r.ok) {
      putWiredSale(r.sale);
      onDone();
    } else setMsg(r.message);
  }
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void revert()} className="ml-2 rounded border border-line px-2 py-0.5 text-[11px] font-semibold text-ink-sub hover:border-brand/50">
        {busy ? "되돌리는 중…" : "이 수정 되돌리기"}
      </button>
      {msg && <span className="ml-1 text-[11px] font-semibold text-rose-600">{msg}</span>}
    </>
  );
}

/** 예산 수정 (확보·그외 총금액·그외 정책명 여러 개·고객혜택): 수정 전후 비교 → 변경 확인 → 저장 (이력: 유선예산수정이력) */
export function BudgetEditor({ sale, onSaved, reason = "edit", startOpen = false }: { sale: WiredSale; onSaved?: () => void; reason?: "edit" | "other"; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const init = () => ({ kos: String(sale.kos), otherName: sale.otherName, other: String(sale.other), benefit: String(sale.benefit) });
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setF({ kos: String(sale.kos), otherName: sale.otherName, other: String(sale.other), benefit: String(sale.benefit) });
  }, [sale.version, sale.kos, sale.otherName, sale.other, sale.benefit]);
  const nums = { kos: parseWiredAmount(f.kos), other: parseWiredAmount(f.other), benefit: parseWiredAmount(f.benefit) };
  const bad = Object.entries(nums).filter(([, v]) => v === null).map(([k]) => k);
  const names = joinPolicyNames(splitPolicyNames(f.otherName));
  const next = bad.length ? null : { kos: nums.kos!, otherName: names, other: nums.other!, benefit: nums.benefit! };
  const before = saleBudget(sale);
  const spot = spotTotal(sale);
  const after = next ? next.kos + next.other + spot - next.benefit : null;
  const changed = !!next && (next.kos !== sale.kos || next.otherName !== sale.otherName || next.other !== sale.other || next.benefit !== sale.benefit);
  async function save() {
    if (!next || !changed || busy) return;
    const lines = [
      `확보금액(KOS제외) ${won(sale.kos)} → ${won(next.kos)}`,
      `그외 정책명 ${sale.otherName || "-"} → ${next.otherName || "-"}`,
      `그외 총금액 ${won(sale.other)} → ${won(next.other)}`,
      `고객혜택 ${won(sale.benefit)} → ${won(next.benefit)}`,
      `이 판매 잔여예산 ${signedWon(before.remaining)} → ${signedWon(after!)}`,
    ];
    if (!window.confirm(`유선 예산을 수정할까요?\n\n${lines.join("\n")}\n\n수정 전 값은 이력에 남고 되돌릴 수 있습니다. 무선예산에는 영향이 없습니다.`)) return;
    setBusy(true);
    const r = await changeWired({ op: "budget", id: sale.id, version: sale.version, ...next, reason });
    setBusy(false);
    if (r.ok) {
      putWiredSale(r.sale);
      setMsg({ ok: true, text: "저장했습니다." });
      setOpen(startOpen);
      onSaved?.();
    } else setMsg({ ok: false, text: r.message });
  }
  const input = "h-9 w-full rounded-lg border border-line px-2 text-sm tabular-nums";
  return (
    <section aria-label="예산 수정" className="mt-3">
      {!open ? (
        <button type="button" onClick={() => { setOpen(true); setMsg(null); }} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink hover:border-brand/50">
          예산·그외 정책 수정
        </button>
      ) : (
        <div className="rounded-xl border border-brand/30 bg-brand-soft/20 p-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="text-xs font-semibold text-ink-sub">확보금액(KOS제외)<input aria-label="확보금액(KOS제외)" className={input} value={f.kos} onChange={(e) => setF({ ...f, kos: e.target.value })} /></label>
            <label className="text-xs font-semibold text-ink-sub">그외 총금액<input aria-label="그외 금액" className={input} value={f.other} onChange={(e) => setF({ ...f, other: e.target.value })} /></label>
            <label className="col-span-2 text-xs font-semibold text-ink-sub">그외 정책명 (여러 개는 쉼표로)<input aria-label="그외 정책명" className={input} value={f.otherName} onChange={(e) => setF({ ...f, otherName: e.target.value })} placeholder="정책A, 정책B" /></label>
            <label className="text-xs font-semibold text-ink-sub">고객혜택 (−)<input aria-label="고객혜택" className={input} value={f.benefit} onChange={(e) => setF({ ...f, benefit: e.target.value })} /></label>
          </div>
          <p className="mt-2 text-xs">
            {bad.length > 0 ? (
              <span className="font-semibold text-rose-600">금액을 읽지 못한 칸이 있습니다 (예: 100000 · 10만).</span>
            ) : (
              <span className="text-ink-sub">
                이 판매 잔여예산 {signedWon(before.remaining)} → <b>{signedWon(after!)}</b> ({signedWon(after! - before.remaining)})
                {next && next.other > 0 && !next.otherName && <b className="ml-2 text-amber-700">정책명 확인 필요 (비워 둔 채 저장할 수 있음)</b>}
                {next && splitPolicyNames(next.otherName).length > 1 && <span className="ml-2">정책명 {splitPolicyNames(next.otherName).length}개 · 금액은 총액 한 번만</span>}
              </span>
            )}
          </p>
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={!changed || busy} onClick={() => void save()} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? "저장 중…" : changed ? "변경 확인 후 저장" : "바뀐 값 없음"}
            </button>
            {!startOpen && (
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink-sub">
                취소
              </button>
            )}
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
