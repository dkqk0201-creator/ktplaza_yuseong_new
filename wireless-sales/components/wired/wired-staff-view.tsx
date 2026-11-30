"use client";

import { useMemo, useState } from "react";
import { applyFilter, dataMonths, monthLabel, monthOptions, shiftMonth, wiredStaffPerformance, type WiredStaffRow } from "@/lib/wired/calc";
import { WIRED_PRODUCTS, type WiredSale } from "@/lib/wired/types";
import { EmptyBox } from "@/components/work-ui";
import { WiredGate, usePeriod } from "@/components/wired/wired-common";

/*
 * 유선 직원 실적관리 (조회 전용, 2026-11-30 신설).
 *   월 = 고객 접수 월 (유선 판매내역·실적현황과 같은 기준). 삭제된 판매는 들어오지 않음.
 *   고객 접수 = 접수 1건 1번 / 상품 판매 = 상품마다 1건, 추가TV 는 대수만큼 / 판매구분은 상품별
 *   (약정갱신 보고의 인터넷·TV 는 약정갱신, GTT 는 순신규). 유선 목표 데이터가 없어 목표·달성률은 표시하지 않음.
 *   무선 판매는 이 화면에 들어오지 않는다 (유선 판매 저장소만 읽음).
 */
export function WiredStaffView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

const field = "h-9 rounded-lg border border-line bg-white px-2.5 text-sm text-ink";

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today);
  const [seller, setSeller] = useState("");
  const months = useMemo(() => monthOptions(sales, today, p.month), [sales, today, p.month]);
  const withData = useMemo(() => dataMonths(sales), [sales]);
  const monthSales = useMemo(() => applyFilter(sales, { from: p.filter.from, to: p.filter.to, seller: "" }), [sales, p.filter.from, p.filter.to]);
  const { rows, total } = useMemo(() => wiredStaffPerformance(monthSales), [monthSales]);
  const shown = seller ? rows.filter((r) => r.seller === seller) : rows;
  const sellers = rows.map((r) => r.seller);
  const thisMonth = today.slice(0, 7);
  return (
    <>
      <section aria-label="조회 조건" className="mb-3 rounded-xl border border-line bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="이전 달" className={`${field} px-3 font-semibold`} onClick={() => p.setMonth(shiftMonth(p.month, -1))}>◀</button>
          <select aria-label="월 선택" value={p.month} onChange={(e) => p.setMonth(e.target.value)} className={`${field} font-bold`}>
            {months.map((m) => (
              <option key={m} value={m}>{monthLabel(m)}</option>
            ))}
          </select>
          <button type="button" aria-label="다음 달" className={`${field} px-3 font-semibold`} onClick={() => p.setMonth(shiftMonth(p.month, 1))}>▶</button>
          {p.month !== thisMonth && (
            <button type="button" className="rounded-full px-3 py-1 text-xs font-semibold text-brand ring-1 ring-brand/40" onClick={() => p.setMonth(thisMonth)}>이번 달</button>
          )}
          <select aria-label="직원 선택" value={seller} onChange={(e) => setSeller(e.target.value)} className={field}>
            <option value="">직원 전체</option>
            {sellers.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>
        {withData.length > 0 && (
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-sub" aria-label="자료가 있는 달">
            자료가 있는 달:
            {withData.map(([m, n]) => (
              <button key={m} type="button" onClick={() => p.setMonth(m)} aria-pressed={p.month === m} className={`rounded-full px-2 py-0.5 font-semibold ring-1 ${p.month === m ? "bg-brand text-white ring-brand" : "bg-white text-ink-sub ring-line hover:ring-brand/50"}`}>
                {monthLabel(m)} {n}건
              </button>
            ))}
          </p>
        )}
      </section>

      {rows.length === 0 ? (
        <EmptyBox text={`${monthLabel(p.month)}에 유선 판매가 없습니다.`} />
      ) : (
        <>
          {/* 모바일: 직원별 카드 (가로 스크롤 없이) */}
          <ul className="space-y-2.5 md:hidden" aria-label={`${monthLabel(p.month)} 직원별 유선 실적 (모바일)`}>
            {[...shown, ...(seller ? [] : [total])].map((r) => (
              <StaffCard key={r.seller} r={r} total={r === total} />
            ))}
          </ul>
          <section aria-label={`${monthLabel(p.month)} 직원별 유선 실적`} className="hidden overflow-x-auto rounded-xl border border-line bg-white md:block">
            <table className="w-full min-w-[980px] text-sm tabular-nums">
              <caption className="border-b border-line px-4 py-3 text-left text-sm font-bold text-ink">
                {monthLabel(p.month)} {seller ? `${seller} ` : ""}직원별 유선 실적
              </caption>
              <thead className="bg-zinc-50 text-xs text-ink-sub">
                <tr>
                  <th scope="col" rowSpan={2} className="sticky left-0 bg-zinc-50 px-3 py-2 text-left font-semibold">직원명</th>
                  <th scope="col" rowSpan={2} className="px-3 py-2 text-right font-semibold">고객 접수</th>
                  <th scope="col" rowSpan={2} className="px-3 py-2 text-right font-semibold">상품 판매</th>
                  <th scope="col" rowSpan={2} className="px-3 py-2 text-right font-semibold">순신규</th>
                  <th scope="col" rowSpan={2} className="px-3 py-2 text-right font-semibold">약정갱신</th>
                  <th scope="colgroup" colSpan={4} className="border-l border-line px-3 py-1.5 text-center font-semibold">상품별 (순신규 / 약정갱신)</th>
                </tr>
                <tr>
                  {WIRED_PRODUCTS.map((x) => (
                    <th key={x} scope="col" className="px-3 py-1.5 text-right font-semibold whitespace-nowrap first:border-l">{x}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map((r) => <Row key={r.seller} r={r} />)}
              </tbody>
              {!seller && (
                <tfoot className="border-t-2 border-line bg-brand-soft/40 font-bold">
                  <Row r={total} foot />
                </tfoot>
              )}
            </table>
          </section>
          {total.legacyUnits > 0 && (
            <p className="mt-2 text-xs text-amber-800">이전 등록(판매구분 없음) 상품 {total.legacyUnits}건은 상품 판매·상품별 합계에만 들어가고 순신규·약정갱신 칸에는 들어가지 않습니다.</p>
          )}
          <p className="mt-3 text-xs leading-relaxed text-ink-muted">
            월 = 고객 접수 월 (판매내역·실적현황과 같은 기준) · 고객 접수 = 접수 1건 1번 (인터넷·TV·GTT 를 함께 판매해도 1건) ·
            상품 판매 = 상품마다 1건 (추가TV 2대 = 2건) · 판매구분은 상품별: 약정갱신 보고의 인터넷·TV 는 약정갱신, GTT 는 순신규 ·
            상품 칸 = 전체 건수 (순신규 / 약정갱신) · 삭제된 판매 제외 · 무선 판매는 포함하지 않음 · 유선 목표가 없어 달성률은 표시하지 않습니다.
          </p>
        </>
      )}
    </>
  );
}

function StaffCard({ r, total }: { r: WiredStaffRow; total: boolean }) {
  return (
    <li className={`rounded-xl border p-3 ${total ? "border-brand/40 bg-brand-soft/40" : "border-line bg-white"}`}>
      <div className="flex items-baseline justify-between gap-2">
        <b className="text-base text-ink">{r.seller}</b>
        <span className="text-sm text-ink-sub tabular-nums">접수 <b className="text-ink">{r.received}건</b> · 상품 <b className="text-ink">{r.units}건</b></span>
      </div>
      <p className="mt-1 text-sm tabular-nums">
        <span className="text-emerald-700">순신규 {r.newUnits}건</span> · <span className="text-sky-700">약정갱신 {r.renewUnits}건</span>
      </p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm tabular-nums">
        {WIRED_PRODUCTS.map((x) => (
          <div key={x} className="flex justify-between gap-2">
            <dt className="text-ink-sub">{x}</dt>
            <dd>
              <b>{r.products[x]}</b>
              <span className="ml-1 text-[11px] text-ink-muted">({r.newProducts[x]} / {r.renewProducts[x]})</span>
            </dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

function Row({ r, foot = false }: { r: WiredStaffRow; foot?: boolean }) {
  return (
    <tr>
      <th scope="row" className={`sticky left-0 px-3 py-2.5 text-left font-semibold whitespace-nowrap text-ink ${foot ? "bg-brand-soft" : "bg-white"}`}>{r.seller}</th>
      <td className="px-3 py-2.5 text-right">{r.received}건</td>
      <td className="px-3 py-2.5 text-right font-semibold">{r.units}건</td>
      <td className="px-3 py-2.5 text-right text-emerald-700">{r.newUnits}건</td>
      <td className="px-3 py-2.5 text-right text-sky-700">{r.renewUnits}건</td>
      {WIRED_PRODUCTS.map((x, i) => (
        <td key={x} className={`px-3 py-2.5 text-right whitespace-nowrap ${i === 0 ? "border-l border-line" : ""}`}>
          <b>{r.products[x]}</b>
          <span className="ml-1 text-[11px] font-normal text-ink-muted">({r.newProducts[x]} / {r.renewProducts[x]})</span>
        </td>
      ))}
    </tr>
  );
}
