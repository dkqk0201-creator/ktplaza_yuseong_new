"use client";

import { useMemo, useState } from "react";
import { applyFilter, isMixedSale, retypeLines, saleBudget, unitSaleType } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";
import { EmptyBox } from "@/components/work-ui";
import { useWiredSales } from "@/components/wired/use-wired-sales";
import { DeletedSalesPanel, IncompleteOpsBanner } from "@/components/wired/wired-edit";
import { MemoBadge, OpenBadge, PeriodFilter, SaleDetailDialog, SaleTypeCell, UnitList, WiredGate, lineText, md, signedWon, usePeriod, won } from "@/components/wired/wired-common";
import { unitsIn } from "@/lib/wired/calc";

/* 유선 판매내역: 접수일 기준 기간·판매자·판매구분·상품·검색 → 고객 접수 목록 (상품별 판매번호 함께), 행을 누르면 상세(상품별 판매·예산 구성·이력·예산 수정) */
export function WiredSalesView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const { deleted, incomplete } = useWiredSales();
  const rows = useMemo(() => {
    const t = q.trim();
    const digits = t.replace(/\D/g, "");
    return applyFilter(sales, p.filter)
      .filter((s) => !t || s.customer.includes(t) || s.seller.includes(t) || (digits.length >= 3 && s.line.replace(/\D/g, "").includes(digits)))
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.createdAt.localeCompare(a.createdAt));
  }, [sales, p.filter, q]);
  const detail = openId ? sales.find((s) => s.id === openId) : undefined;
  // 상품별 판매 = 상품 행의 판매구분 기준 (판매구분 필터를 고르면 그 구분 상품만). 복합 접수의 GTT 는 순신규
  const units = rows.flatMap((s) => unitsIn(s, p.filter));
  const unitCount = units.length;
  const byType = { 순신규: units.filter((u) => unitSaleType(u) === "순신규").length, 약정갱신: units.filter((u) => unitSaleType(u) === "약정갱신").length };
  const mixedCount = rows.filter(isMixedSale).length;
  const needRetype = sales.filter((s) => retypeLines(s).length > 0);
  return (
    <>
      <PeriodFilter p={p} sales={sales} />
      <IncompleteOpsBanner ops={incomplete} sales={sales} />
      <div className="mb-3">
        <button type="button" aria-pressed={showDeleted} onClick={() => setShowDeleted(!showDeleted)} className={`rounded-full px-3 py-1 text-xs font-semibold ring-1 ${showDeleted ? "bg-rose-700 text-white ring-rose-700" : "bg-white text-rose-800 ring-rose-200"}`}>
          {showDeleted ? "판매내역으로 돌아가기" : `삭제된 판매 보기 (${deleted.length})`}
        </button>
        {showDeleted && <span className="ml-2 text-xs text-ink-muted">삭제된 판매는 실적·예산·개통관리에 들어가지 않습니다 (기간 필터와 관계없이 전체).</span>}
      </div>
      {showDeleted ? <DeletedSalesPanel deleted={deleted} /> : (<>
      {needRetype.length > 0 && (
        <div role="note" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <b>GTT 판매번호 변경 필요 {needRetype.length}건</b> — 4차 이전에 약정갱신 번호로 저장된 GTT 입니다 (GTT 는 순신규). 고객을 눌러 상세에서 변경할 수 있습니다:{" "}
          {needRetype.map((s) => (
            <button key={s.id} type="button" onClick={() => setOpenId(s.id)} className="mr-1 font-semibold underline underline-offset-2">
              {s.customer} {s.receivedAt.slice(5)}
            </button>
          ))}
        </div>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="고객명·판매자·접속번호 검색" aria-label="검색" className="h-9 w-64 rounded-lg border border-line px-3 text-sm" />
        <span className="text-sm text-ink-sub">
          고객 접수 <b className="text-ink">{rows.length}</b>건 · 상품별 판매 <b className="text-ink">{unitCount}</b>건
          <span className="text-ink-muted"> (순신규 {byType.순신규} · 약정갱신 {byType.약정갱신})</span>
        </span>
        {mixedCount > 0 && (
          <span className="text-xs text-ink-muted">
            복합 접수 {mixedCount}건 포함 — 상품은 상품별 판매구분으로 세고, 고객 접수·예산은 접수 1건으로 한 번만{p.filter.saleType ? " (판매구분 필터는 선택한 구분 상품이 있는 접수를 보여 줌)" : ""}
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <EmptyBox text="조건에 맞는 유선 판매가 없습니다." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full min-w-[1150px] text-sm">
            <thead className="bg-zinc-50 text-xs text-ink-sub">
              <tr>
                {["접수일", "개통 예정일", "판매구분", "고객명", "접속번호", "판매자", "상품별 판매 (번호·상품·요금제)", "확보 합계", "고객혜택", "잔여", "동판", "개통", "점장관리"].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {rows.map((s) => {
                const b = saleBudget(s);
                return (
                  <tr key={s.id} className="cursor-pointer hover:bg-zinc-50" onClick={() => setOpenId(s.id)}>
                    <td className="px-3 py-2.5 whitespace-nowrap">{md(s.receivedAt)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{md(s.scheduledAt)}</td>
                    <td className="px-3 py-2.5"><SaleTypeCell sale={s} /></td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-semibold">
                      <button type="button" className="underline-offset-2 hover:underline" onClick={(e) => { e.stopPropagation(); setOpenId(s.id); }}>{s.customer}</button>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{lineText(s.line)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{s.seller}</td>
                    <td className="px-3 py-2.5"><UnitList sale={s} showPlan /></td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap text-emerald-700">{won(b.secured)}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap text-rose-600">−{won(b.benefit)}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold">{signedWon(b.remaining)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{s.dongpan || <span className="text-ink-muted">-</span>}</td>
                    <td className="px-3 py-2.5"><OpenBadge sale={s} today={today} /></td>
                    <td className="px-3 py-2.5">{s.memo.trim() ? <MemoBadge status={s.memoStatus} /> : <span className="text-ink-muted">-</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      </>)}
      {detail && <SaleDetailDialog sale={detail} today={today} onClose={() => setOpenId(null)} />}
    </>
  );
}
