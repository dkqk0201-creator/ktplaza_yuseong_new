"use client";

import { useMemo } from "react";
import { PRODUCT_ORDER, WIRED_PERIOD_BASIS_LABEL, applyFilter, wiredStats, type WiredStatsRow } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";
import { EmptyBox } from "@/components/work-ui";
import { PeriodFilter, SumTile, WiredGate, usePeriod } from "@/components/wired/wired-common";

/*
 * 유선 실적현황.
 *   고객 접수 = 기간 안에 접수된 고객 건수 (고객 1명이 인터넷·TV·GTT 여도 1건)
 *   상품별 판매실적 = 상품마다 1건 (인터넷·TV·GTT = 3건, 추가TV 2대 = 2건) — 판매번호 1개 = 1건
 *   개통 완료 = 상품마다 따로 체크 (고객 단위 완료 = 개통 대상 상품 모두 완료). 개통 대상 = 순신규 전부 + 약정갱신 GTT
 *     (약정갱신 인터넷·TV 는 재약정이라 개통 대상이 아니지만 상품별 판매실적에는 그대로 들어감)
 *   순신규 / 약정갱신 따로 집계 (1차 이전 등록은 "미지정")
 *   기간 기준 = 접수일 (lib/wired/calc.ts WIRED_PERIOD_BASIS 에서 바꿀 수 있음)
 */
export function WiredStatsView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today);
  const rows = useMemo(() => applyFilter(sales, p.filter), [sales, p.filter]);
  // 상품별 판매실적은 상품 행의 판매구분 기준 (판매구분 필터를 고르면 그 구분 상품만 셈)
  const st = useMemo(() => wiredStats(rows, p.filter.saleType), [rows, p.filter.saleType]);
  const rate = st.total.targets ? Math.round((st.total.openedUnits / st.total.targets) * 100) : 0;
  const type = (g: string) => st.bySaleType.find((x) => x.group === g)?.row;
  return (
    <>
      <PeriodFilter p={p} sales={sales} />
      <p className="mb-2 text-xs text-ink-muted">
        기간 기준: {WIRED_PERIOD_BASIS_LABEL} · 고객 접수는 고객 단위로 한 번, 상품별 판매실적은 상품마다 1건 (인터넷·TV·GTT = 3건, 추가TV 2대 = 2건).
        상품의 판매구분은 상품별 — 약정갱신 보고의 GTT 는 순신규 상품으로 셉니다 (판매구분별 표의 고객 접수는 접수(보고) 판매구분 칸에서 한 번만).
        {st.total.mixed > 0 && ` 복합 접수 ${st.total.mixed}건 포함.`}
      </p>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <SumTile label="고객 접수" value={`${st.total.received}건`} note={`개통 대상 모두 완료 ${st.total.opened}건`} />
        <SumTile label="상품별 판매실적" value={`${st.total.units}건`} tone="brand" note={`개통 대상 ${st.total.targets}건 중 완료 ${st.total.openedUnits}건 (${rate}%)`} />
        <SumTile label="순신규 (상품별)" value={`${type("순신규")?.units ?? 0}건`} note={typeNote(type("순신규"))} />
        <SumTile label="약정갱신 (상품별)" value={`${type("약정갱신")?.units ?? 0}건`} note={typeNote(type("약정갱신"))} />
      </div>
      <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {PRODUCT_ORDER.map((pr) => (
          <SumTile key={pr} label={`${pr} (판매/개통완료)`} value={`${st.total.products[pr]} / ${st.total.openedProducts[pr]}`} />
        ))}
      </div>
      {rows.length === 0 ? (
        <EmptyBox text="조건에 맞는 유선 판매가 없습니다." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <StatsTable title="판매구분별 실적 (순신규·약정갱신)" head="판매구분" rows={st.bySaleType.map((x) => ({ key: x.group === "미지정" ? "이전 등록 (구분 없음)" : x.group, row: x.row }))} />
          <StatsTable title="판매자별 실적" head="판매자" rows={st.bySeller.map((x) => ({ key: x.seller, row: x.row }))} />
          <StatsTable title="동판 구분별 실적 (순동·신동·약동)" head="동판" rows={st.byDongpan.map((x) => ({ key: x.group, row: x.row }))} />
        </div>
      )}
    </>
  );
}

function typeNote(r: WiredStatsRow | undefined): string {
  if (!r) return "고객 0건";
  return `고객 ${r.received}건${r.fromMixed > 0 ? ` · 복합 접수 상품 ${r.fromMixed}건 포함` : ""}`;
}

function StatsTable({ title, head, rows }: { title: string; head: string; rows: { key: string; row: WiredStatsRow }[] }) {
  return (
    <section aria-label={title} className="overflow-x-auto rounded-xl border border-line bg-white">
      <table className="w-full min-w-[640px] text-sm tabular-nums">
        <caption className="border-b border-line px-4 py-2.5 text-left text-sm font-bold text-ink">{title}</caption>
        <thead className="bg-zinc-50 text-xs text-ink-sub">
          <tr>
            <th scope="col" className="px-3 py-2 text-left font-semibold">{head}</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">고객 접수</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">상품별 판매</th>
            <th scope="col" className="px-3 py-2 text-right font-semibold">개통 완료 / 대상</th>
            {PRODUCT_ORDER.map((p) => (
              <th key={p} scope="col" className="px-3 py-2 text-right font-semibold whitespace-nowrap">{p}</th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map(({ key, row }) => (
            <tr key={key}>
              <th scope="row" className="px-3 py-2 text-left font-semibold">{key}</th>
              <td className="px-3 py-2 text-right">
                {row.received}
                {row.fromMixed > 0 && <span className="block text-[10px] text-ink-muted">+복합 접수 상품 {row.fromMixed}</span>}
              </td>
              <td className="px-3 py-2 text-right font-semibold">{row.units}</td>
              <td className="px-3 py-2 text-right text-emerald-700">{row.openedUnits} / {row.targets}</td>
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
      <p className="px-3 py-1.5 text-[11px] text-ink-muted">상품 칸: 판매 (괄호 = 개통 완료)</p>
    </section>
  );
}
