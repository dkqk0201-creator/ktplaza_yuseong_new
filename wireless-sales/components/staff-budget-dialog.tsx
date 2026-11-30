"use client";

import { useEffect, useMemo, useState } from "react";
import { formatNumber } from "@/lib/format";
import { fetchOtherNames } from "@/lib/policy-edit-api";
import { maskedCtn, monthDayText } from "@/lib/sale-display";
import type { SheetSale } from "@/lib/sheet-record";
import { staffBudgetDetail, type BudgetItem, type SaleBudgetDetail } from "@/lib/staff-budget-detail";

/*
 * 직원 이름 클릭 → 그 직원 판매 고객별 예산 상세 (조회 전용, 2026-11-30).
 * 직원 실적표와 같은 월 시트·날짜 선택·직원명 기준 (lib/staff-budget-detail.ts). 금액 수정 기능 없음.
 * 그외 정책명은 열 때 한 번 읽기 전용으로 불러온다 (못 불러와도 금액은 그대로 보임).
 */

function won(n: number) {
  return `${formatNumber(n)}원`;
}
function Money({ value, strong = false }: { value: number; strong?: boolean }) {
  return <span className={`tabular-nums ${value < 0 ? "text-rose-600" : "text-ink"} ${strong ? "font-bold" : ""}`}>{won(value)}</span>;
}

export function StaffBudgetDialog({
  sheet,
  sheetLabel,
  sales,
  staff,
  day,
  periodLabel,
  expected,
  onClose,
}: {
  sheet: string;
  sheetLabel: string;
  sales: SheetSale[];
  staff: string;
  day: string;
  periodLabel: string;
  /** 직원 실적표의 그 직원 금액 (상세 합계와 같은지 화면에서 바로 확인) */
  expected: { benefitSecured: number; benefitUsed: number; cash: number; totalAmount: number };
  onClose: () => void;
}) {
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [namesState, setNamesState] = useState<"loading" | "ok" | "error">("loading");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchOtherNames([sheet]).then((r) => {
      if (cancelled) return;
      if (r.ok) {
        setNames(new Map((r.names ?? []).map((x) => [`${x.sheet}:${x.row}`, x.name])));
        setNamesState("ok");
      } else setNamesState("error");
    });
    return () => {
      cancelled = true;
    };
  }, [sheet]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const d = useMemo(() => staffBudgetDetail(sales, sheet, staff, day, names), [sales, sheet, staff, day, names]);
  const match =
    d.securedTotal === expected.benefitSecured &&
    d.usedTotal === expected.benefitUsed &&
    d.cash === expected.cash &&
    d.balance === expected.totalAmount;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="staff-budget-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-3xl flex-col rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 id="staff-budget-title" className="text-lg font-bold text-ink">{staff} 고객별 예산 상세</h2>
            <p className="mt-0.5 text-xs text-ink-sub">{sheetLabel} · {periodLabel} · C열 개통일 기준 · 판매 {d.sales.length}건 · 조회 전용</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm font-semibold text-ink-sub ring-1 ring-line hover:bg-zinc-50">닫기</button>
        </div>

        <div className="overflow-y-auto px-5 py-4">
          <section aria-label="직원 예산 합계" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Total label="확보예산 (고혜확보)" value={d.securedTotal} />
            <Total label="사용예산 (고혜사용)" value={d.usedTotal} />
            <Total label="현금잔여" value={d.cash} />
            <Total label="최종 잔액 (합계금액)" value={d.balance} strong />
          </section>
          <p role="status" className={`mt-2 text-xs font-semibold ${match ? "text-emerald-700" : "text-rose-700"}`}>
            {match ? "✓ 직원 실적표 금액과 일치합니다." : "직원 실적표 금액과 다릅니다. 새로고침 후 다시 확인해 주세요."}
          </p>
          {namesState === "error" && <p className="mt-1 text-xs text-amber-700">그외 정책명을 불러오지 못했습니다 (금액은 그대로 표시).</p>}

          {d.sales.length === 0 ? (
            <p className="mt-4 rounded-xl border border-line p-4 text-sm text-ink-sub">이 기간에 이 직원의 판매가 없습니다.</p>
          ) : (
            <ul className="mt-4 space-y-2" aria-label="고객별 예산">
              {d.sales.map((x) => (
                <SaleRow key={x.key} x={x} open={open === x.key} onToggle={() => setOpen(open === x.key ? null : x.key)} />
              ))}
            </ul>
          )}
          <p className="mt-4 text-[11px] leading-relaxed text-ink-muted">
            확보예산 = 디초/삼초(P)+애플매니아(Q)+2ND연계정책(R)+그외(스팟제외)(S)+고객혜택(T) · 사용예산 = 고객혜택 사용(V)+추가지원금(W)+디초/삼초 사용(X)+2ND 사용(Y) ·
            현금잔여 = 중고판매 잔여(AB) · 최종 잔액 = 확보 − 사용 + 현금잔여 (예산관리·직원 실적표와 같은 계산, 음수 그대로) ·
            충청/스팟(O열)은 직원 실적표처럼 합계에 넣지 않고 참고로만 표시 · 판매는 장표 행 단위로 따로 표시 (같은 고객이라도 판매가 다르면 따로).
          </p>
        </div>
      </div>
    </div>
  );
}

function Total({ label, value, strong = false }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className={`rounded-xl border px-3 py-2 ${strong ? "border-brand/40 bg-brand-soft/40" : "border-line"}`}>
      <p className="text-[11px] text-ink-sub">{label}</p>
      <p className="mt-0.5 text-base"><Money value={value} strong={strong} /></p>
    </div>
  );
}

function SaleRow({ x, open, onToggle }: { x: SaleBudgetDetail; open: boolean; onToggle: () => void }) {
  const s = x.sale;
  return (
    <li className="rounded-xl border border-line">
      <button type="button" onClick={onToggle} aria-expanded={open} className="w-full px-3 py-2.5 text-left hover:bg-zinc-50">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className="text-sm">
            <span className="text-xs text-ink-muted tabular-nums">{monthDayText(s.activatedAt)} · {s.no ? `No.${s.no}` : "No. 없음"}</span>{" "}
            <b className="text-ink">{s.customer || "-"}</b>{" "}
            <span className="text-xs text-ink-sub tabular-nums">{s.ctn ? maskedCtn(s.ctn) : "-"}</span>
          </span>
          <span className="text-sm">잔액 <Money value={x.balance} strong /></span>
        </div>
        <div className="mt-1 flex flex-wrap justify-between gap-x-3 text-xs text-ink-sub">
          <span>{s.model || "-"} · {s.plan || "-"}</span>
          <span className="tabular-nums">확보 {won(x.securedTotal)} · 사용 {won(x.usedTotal)} · 현금 {won(x.cash)} {open ? "▲" : "▼"}</span>
        </div>
      </button>
      {open && (
        <div className="grid gap-3 border-t border-line px-3 py-3 text-sm sm:grid-cols-2">
          <Items title="확보예산" items={x.secured} total={x.securedTotal} />
          <Items title="사용예산" items={x.used} total={x.usedTotal} />
          <dl className="space-y-1 sm:col-span-2">
            <div className="flex justify-between"><dt className="text-ink-sub">현금잔여 (AB 중고판매 잔여)</dt><dd><Money value={x.cash} /></dd></div>
            <div className="flex justify-between border-t border-line pt-1"><dt className="font-semibold text-ink">최종 잔액 (확보 − 사용 + 현금잔여)</dt><dd><Money value={x.balance} strong /></dd></div>
            {x.spot !== 0 && <div className="flex justify-between text-xs text-ink-muted"><dt>참고: 충청/스팟 (O열, 합계 제외)</dt><dd className="tabular-nums">{won(x.spot)}</dd></div>}
            <div className="flex justify-between text-xs text-ink-muted"><dt>담당 직원 · 개통구분</dt><dd>{s.staff || "-"} · {s.category || "-"}</dd></div>
          </dl>
          {x.unread.length > 0 && (
            <p className="text-xs font-semibold text-amber-700 sm:col-span-2">금액으로 읽지 못한 칸({x.unread.join(", ")})은 0원으로 계산됩니다 — 장표 확인 필요.</p>
          )}
        </div>
      )}
    </li>
  );
}

function Items({ title, items, total }: { title: string; items: BudgetItem[]; total: number }) {
  const shown = items.filter((i) => i.amount !== 0 || (i.names && i.names.length > 0));
  return (
    <div>
      <p className="mb-1 text-xs font-bold text-ink-sub">{title}</p>
      {shown.length === 0 ? (
        <p className="text-xs text-ink-muted">해당 항목 없음 (모두 0원)</p>
      ) : (
        <ul className="space-y-0.5">
          {shown.map((i) => (
            <li key={i.letter} className="flex justify-between gap-2">
              <span className="text-ink">
                {i.label} <span className="text-[10px] text-ink-muted">({i.letter})</span>
                {i.names && <span className="block text-[11px] text-ink-sub">정책명: {i.names.join(", ")}</span>}
              </span>
              <Money value={i.amount} />
            </li>
          ))}
        </ul>
      )}
      <p className="mt-1 flex justify-between border-t border-line pt-1 text-xs font-semibold"><span>{title} 합계</span><Money value={total} /></p>
    </div>
  );
}
