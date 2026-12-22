"use client";

import { useMemo, useState } from "react";
import { activeLineNumbers, applyFilter, dataMonths, dongpanTotals, isMixedSale, monthLabel, monthOptions, monthSummary, retypeLines, saleBudget, shiftMonth } from "@/lib/wired/calc";
import { SALE_TYPES, WIRED_PRODUCTS, dongpanDisplay, type SaleType, type WiredProduct, type WiredSale } from "@/lib/wired/types";
import { EmptyBox } from "@/components/work-ui";
import { useWiredSales } from "@/components/wired/use-wired-sales";
import { IncompleteOpsBanner } from "@/components/wired/wired-edit";
import { MemoBadge, OpenBadge, SaleDetailDialog, SaleTypeCell, UnitList, WiredGate, lineText, md, signedWon, usePeriod, won } from "@/components/wired/wired-common";

/*
 * 유선 판매내역 — 월별 판매내역 (2026-11-30 개편).
 *   월 선택(기본 = 이번 달, ◀ ▶, 자료가 있는 달 바로가기) → 그 달 판매만 목록·합계.
 *   판매월 = 접수한 달 (판매번호·예산이 쓰는 기준 그대로 — 내부 계산 기준은 바꾸지 않음).
 *   판매자·순신규/약정갱신·상품 필터, 고객명·접속번호 검색. 합계는 유선 실적현황과 같은 계산(monthSummary = wiredStats).
 *   삭제된 판매는 목록·합계에 없음 (삭제된 판매 보기 버튼은 일반 화면에서 뺐다 — 복구는 관리자 백엔드 기능으로 유지).
 */
export function WiredSalesView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

const field = "h-9 rounded-lg border border-line bg-white px-2.5 text-sm text-ink";

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today);
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const { incomplete } = useWiredSales();
  const months = useMemo(() => monthOptions(sales, today, p.month), [sales, today, p.month]);
  const withData = useMemo(() => dataMonths(sales), [sales]);
  const sellers = useMemo(() => [...new Set(sales.map((s) => s.seller).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ko")), [sales]);
  const numbers = useMemo(() => activeLineNumbers(sales), [sales]);
  const rows = useMemo(() => {
    const t = q.trim();
    const digits = t.replace(/\D/g, "");
    return applyFilter(sales, p.filter)
      .filter((s) => !t || s.customer.includes(t) || (digits.length >= 3 && s.line.replace(/\D/g, "").includes(digits)))
      .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.createdAt.localeCompare(b.createdAt));
  }, [sales, p.filter, q]);
  const detail = openId ? sales.find((s) => s.id === openId) : undefined;
  const sum = monthSummary(rows, p.filter.saleType);
  const dong = dongpanTotals(rows);
  const mixedCount = rows.filter(isMixedSale).length;
  const needRetype = sales.filter((s) => retypeLines(s).length > 0);
  const thisMonth = today.slice(0, 7);
  return (
    <>
      <section aria-label="월 선택" className="mb-3 rounded-xl border border-line bg-white p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="이전 달" className={`${field} px-3 font-semibold`} onClick={() => p.setMonth(shiftMonth(p.month, -1))}>◀</button>
          <select aria-label="판매월 선택" value={p.month} onChange={(e) => p.setMonth(e.target.value)} className={`${field} font-bold`}>
            {months.map((m) => (
              <option key={m} value={m}>{monthLabel(m)}</option>
            ))}
          </select>
          <button type="button" aria-label="다음 달" className={`${field} px-3 font-semibold`} onClick={() => p.setMonth(shiftMonth(p.month, 1))}>▶</button>
          {p.month !== thisMonth && (
            <button type="button" className="rounded-full px-3 py-1 text-xs font-semibold text-brand ring-1 ring-brand/40" onClick={() => p.setMonth(thisMonth)}>이번 달</button>
          )}
          <span className="text-xs text-ink-muted">판매월 = 고객 접수 월 · 상품 순번은 삭제·취소 제외</span>
        </div>
        {withData.length > 0 && (
          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-sub" aria-label="자료가 있는 달">
            자료가 있는 달:
            {withData.map(([m, n]) => (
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
          </p>
        )}
      </section>

      <section aria-label={`${monthLabel(p.month)} 판매 합계`} className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
        <Tile label="고객 접수" value={`${sum.received}건`} strong />
        <Tile label="상품 판매" value={`${sum.units}건`} strong />
        <Tile label="순신규" value={`${sum.newUnits}건`} />
        <Tile label="약정갱신" value={`${sum.renewUnits}건`} />
        {WIRED_PRODUCTS.map((x) => (
          <Tile key={x} label={x} value={`${sum.products[x]}건`} />
        ))}
      </section>

      <section aria-label="동판 종류별 건수" className="mb-3 grid grid-cols-3 gap-2">
        {(["순동", "약동", "신동"] as const).map((d) => (
          <div key={d} className="rounded-xl border border-line bg-white px-3 py-2">
            <p className="text-xs text-ink-sub">{d}</p>
            <p className="mt-0.5 text-lg font-bold tabular-nums">{dong[d].count}건</p>
            {dong[d].missing > 0 && <p className="text-xs text-amber-700">건수 미입력 접수 {dong[d].missing}건</p>}
          </div>
        ))}
      </section>

      <div className="mb-3 flex flex-wrap items-center gap-2" role="group" aria-label="필터">
        <select aria-label="판매자 선택" value={p.seller} onChange={(e) => p.setSeller(e.target.value)} className={field}>
          <option value="">판매자 전체</option>
          {sellers.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <select aria-label="판매구분 선택" value={p.saleType} onChange={(e) => p.setSaleType(e.target.value as SaleType | "미지정" | "")} className={field}>
          <option value="">순신규·약정갱신 전체</option>
          {SALE_TYPES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
          {sales.some((s) => s.saleType === "") && <option value="미지정">이전 등록 (구분 없음)</option>}
        </select>
        <select aria-label="상품 선택" value={p.product} onChange={(e) => p.setProduct(e.target.value as WiredProduct | "")} className={field}>
          <option value="">상품 전체</option>
          {WIRED_PRODUCTS.map((x) => (
            <option key={x} value={x}>{x} 포함</option>
          ))}
        </select>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="고객명·접속번호 검색" aria-label="고객명·접속번호 검색" className={`${field} w-56`} />
      </div>

      <IncompleteOpsBanner ops={incomplete} sales={sales} />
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
      {mixedCount > 0 && (
        <p className="mb-2 text-xs text-ink-muted">
          복합 접수 {mixedCount}건 포함 — 상품은 상품별 판매구분으로 세고(약정갱신 보고의 GTT 는 순신규), 고객 접수·예산은 접수 1건으로 한 번만 셉니다.
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyBox text={`${monthLabel(p.month)}에 조건에 맞는 유선 판매가 없습니다.`} />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-white md:block">
            <table className="w-full min-w-[1150px] text-sm">
              <thead className="bg-zinc-50 text-xs text-ink-sub">
                <tr>
                  {["접수일", "개통 예정일", "판매구분", "고객명", "접속번호", "판매자", "상품별 판매 (순번·상품·요금제)", "확보 합계", "고객혜택", "잔여", "동판", "개통", "점장관리"].map((h) => (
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
                      <td className="px-3 py-2.5"><UnitList sale={s} numbers={numbers} showPlan showSaleType /></td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-emerald-700">{won(b.secured)}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap text-rose-600">−{won(b.benefit)}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold">{signedWon(b.remaining)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{dongpanDisplay(s.dongpan) || <span className="text-ink-muted">-</span>}</td>
                      <td className="px-3 py-2.5"><OpenBadge sale={s} today={today} /></td>
                      <td className="px-3 py-2.5">{s.memo.trim() ? <MemoBadge status={s.memoStatus} /> : <span className="text-ink-muted">-</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="space-y-2.5 md:hidden" aria-label="판매 목록">
            {rows.map((s) => {
              const b = saleBudget(s);
              return (
                <li key={s.id}>
                  <button type="button" onClick={() => setOpenId(s.id)} className="w-full rounded-xl border border-line bg-white p-3 text-left active:bg-zinc-50">
                    <div className="flex items-center justify-between gap-2 text-xs text-ink-muted tabular-nums">
                      <span>{md(s.receivedAt)} 접수 · {s.seller}</span>
                      <OpenBadge sale={s} today={today} />
                    </div>
                    <div className="mt-1.5 flex items-baseline justify-between gap-2">
                      <span className="text-base font-semibold text-ink">{s.customer}</span>
                      <span className="text-sm text-ink-sub tabular-nums">{lineText(s.line)}</span>
                    </div>
                    <div className="mt-1.5 text-sm"><UnitList sale={s} numbers={numbers} showSaleType /></div>
                    {s.dongpan && <div className="mt-1.5 text-xs text-ink-sub">동판 {dongpanDisplay(s.dongpan)}</div>}
                    <div className="mt-1.5 text-xs text-ink-sub tabular-nums">잔여 <b className="text-ink">{signedWon(b.remaining)}</b> (확보 {won(b.secured)} − 고객혜택 {won(b.benefit)})</div>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {detail && <SaleDetailDialog sale={detail} numbers={numbers} today={today} onClose={() => setOpenId(null)} />}
    </>
  );
}

function Tile({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`rounded-xl border px-3 py-2 ${strong ? "border-brand/40 bg-brand-soft/40" : "border-line bg-white"}`}>
      <p className="text-xs text-ink-sub">{label}</p>
      <p className={`mt-0.5 tabular-nums ${strong ? "text-lg font-bold text-ink" : "text-base font-semibold text-ink"}`}>{value}</p>
    </div>
  );
}
