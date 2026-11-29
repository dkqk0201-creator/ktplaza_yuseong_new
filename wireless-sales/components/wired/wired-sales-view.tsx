"use client";

import { useMemo, useState } from "react";
import { applyFilter, saleBudget } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";
import { EmptyBox } from "@/components/work-ui";
import { MemoBadge, OpenBadge, PeriodFilter, SaleDetailDialog, SaleTypeBadge, UnitList, WiredGate, lineText, md, signedWon, usePeriod, won } from "@/components/wired/wired-common";
import { unitsOf } from "@/lib/wired/calc";

/* 유선 판매내역: 접수일 기준 기간·판매자·판매구분·상품·검색 → 고객 접수 목록 (상품별 판매번호 함께), 행을 누르면 상세(상품별 판매·예산 구성·이력·예산 수정) */
export function WiredSalesView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = useMemo(() => {
    const t = q.trim();
    const digits = t.replace(/\D/g, "");
    return applyFilter(sales, p.filter)
      .filter((s) => !t || s.customer.includes(t) || s.seller.includes(t) || (digits.length >= 3 && s.line.replace(/\D/g, "").includes(digits)))
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.createdAt.localeCompare(a.createdAt));
  }, [sales, p.filter, q]);
  const detail = openId ? sales.find((s) => s.id === openId) : undefined;
  const unitCount = rows.reduce((a, s) => a + unitsOf(s).length, 0);
  return (
    <>
      <PeriodFilter p={p} sales={sales} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="고객명·판매자·접속번호 검색" aria-label="검색" className="h-9 w-64 rounded-lg border border-line px-3 text-sm" />
        <span className="text-sm text-ink-sub">
          고객 접수 <b className="text-ink">{rows.length}</b>건 · 상품별 판매 <b className="text-ink">{unitCount}</b>건
        </span>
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
                    <td className="px-3 py-2.5"><SaleTypeBadge type={s.saleType} /></td>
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
      {detail && <SaleDetailDialog sale={detail} today={today} onClose={() => setOpenId(null)} />}
    </>
  );
}
