"use client";

import { useMemo } from "react";
import { PRODUCT_ORDER, WIRED_PERIOD_BASIS_LABEL, applyFilter, wiredStats, type WiredStatsRow } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";
import { EmptyBox } from "@/components/work-ui";
import { PeriodFilter, SumTile, WiredGate, usePeriod } from "@/components/wired/wired-common";

/*
 * 유선 실적현황 (1차: 기본 조회·집계).
 *   접수 = 기간 안에 접수된 판매 건수 (고객 1명이 인터넷+TV 여도 1건)
 *   개통 완료 = 그중 점장이 개통 완료 체크한 건수
 *   상품별 = 상품마다 따로 (인터넷+TV 판매는 인터넷 1, TV 1)
 *   기간 기준 = 접수일 (lib/wired/calc.ts WIRED_PERIOD_BASIS 에서 바꿀 수 있음)
 */
export function WiredStatsView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today);
  const rows = useMemo(() => applyFilter(sales, p.filter), [sales, p.filter]);
  const st = useMemo(() => wiredStats(rows), [rows]);
  const rate = st.total.received ? Math.round((st.total.opened / st.total.received) * 100) : 0;
  return (
    <>
      <PeriodFilter p={p} sales={sales} />
      <p className="mb-2 text-xs text-ink-muted">기간 기준: {WIRED_PERIOD_BASIS_LABEL} · 접수 건수는 고객(판매) 단위로 한 번만, 상품별은 상품마다 따로 셉니다.</p>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        <SumTile label="유선 접수" value={`${st.total.received}건`} />
        <SumTile label="개통 완료" value={`${st.total.opened}건`} tone="plus" note={`완료율 ${rate}%`} />
        {PRODUCT_ORDER.map((pr) => (
          <SumTile key={pr} label={`${pr} (접수/완료)`} value={`${st.total.products[pr]} / ${st.total.openedProducts[pr]}`} />
        ))}
      </div>
      {rows.length === 0 ? (
        <EmptyBox text="조건에 맞는 유선 판매가 없습니다." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <StatsTable title="판매자별 실적" head="판매자" rows={st.bySeller.map((x) => ({ key: x.seller, row: x.row }))} />
          <StatsTable title="동판 구분별 실적 (순동·신동·약동)" head="동판" rows={st.byDongpan.map((x) => ({ key: x.group, row: x.row }))} />
        </div>
      )}
    </>
  );
}

function StatsTable({ title, head, rows }: { title: string; head: string; rows: { key: string; row: WiredStatsRow }[] }) {
  return (
    <section aria-label={title} className="overflow-x-auto rounded-xl border border-line bg-white">
      <table className="w-full min-w-[560px] text-sm tabular-nums">
        <caption className="border-b border-line px-4 py-2.5 text-left text-sm font-bold text-ink">{title}</caption>
        <thead className="bg-zinc-50 text-xs text-ink-sub">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-semibold">{head}</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">접수</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">개통 완료</th>
            {PRODUCT_ORDER.map((p) => (
              <th key={p} scope="col" className="px-3 py-2 text-right font-semibold whitespace-nowrap">{p}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map(({ key, row }) => (
            <tr key={key}>
              <th scope="row" className="px-3 py-2 text-left font-semibold">{key}</th>
              <td className="px-3 py-2 text-right">{row.received}</td>
              <td className="px-3 py-2 text-right text-emerald-700">{row.opened}</td>
              {PRODUCT_ORDER.map((p) => (
                <td key={p} className="px-3 py-2 text-right">
                  {row.products[p]}
                  {row.products[p] > 0 && <span className="text-[11px] text-ink-muted"> ({row.openedProducts[p]})</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-3 py-1.5 text-[11px] text-ink-muted">상품 칸: 접수 (괄호 = 개통 완료)</p>
    </section>
  );
}
