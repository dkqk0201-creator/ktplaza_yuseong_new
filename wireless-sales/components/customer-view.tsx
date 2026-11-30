"use client";

import { useMemo, useState } from "react";
import { SaleDetail } from "@/components/sale-detail";
import { useFreshSalesData } from "@/components/sales-data-provider";
import { SalesDataGate } from "@/components/sales-data-status";
import {
  EmptyBox,
  FilterChips,
  StaffSelect,
  SummaryTile,
} from "@/components/work-ui";
import {
  customerBase,
  filterNumbered,
  hasAllianceCard,
  staffCardRows,
  hasInsurance,
  hasPilL,
  hasScho,
  isSchoBase,
  numberCustomers,
  selectFilter,
  summarizeCustomers,
  type CustomerFilter,
  type Tri,
} from "@/lib/customer-filter";
import { cardName } from "@/lib/card-message";
import { maskedCtn, monthDayText } from "@/lib/sale-display";
import type { SheetSale } from "@/lib/sheet-record";

/*
 * 실력지표 (읽기 전용): 선택한 월 시트에서 F열 실력지표제외 = X 인 고객만 대상으로
 * 스초(K)·필L(AI)·보험(AJ)·제휴카드(AE 제카 O, 2026-11-30) 조건을 조합해 찾는다. 장표 값은 절대 바꾸지 않는다.
 * No. 는 장표 B열이 아니라 이 화면 전용 순번 (F=X → 직원 선택 → 번호 확정 → 스초·필L·보험 필터).
 */

const TRI_OPTIONS = (label: string) =>
  [
    { value: "all", label: "전체" },
    { value: "O", label: `${label} O` },
    { value: "X", label: `${label} X` },
  ] as const;

export function CustomerView() {
  useFreshSalesData();
  return (
    <SalesDataGate>
      {(data) => <CustomerList sheet={data.sheet} sales={data.sales} />}
    </SalesDataGate>
  );
}

function CustomerList({ sheet, sales }: { sheet: string; sales: SheetSale[] }) {
  const [filter, setFilter] = useState<CustomerFilter>({
    scho: "all",
    pilL: "all",
    insurance: "all",
    card: "all",
  });
  const [staff, setStaff] = useState("");
  const [selectedRow, setSelectedRow] = useState<number | null>(null);

  // 기본 모수: 실력지표제외 = X 고객만 (이 화면의 모든 숫자와 결과의 바탕)
  const base = useMemo(() => customerBase(sales), [sales]);
  const staffNames = useMemo(
    () => [...new Set(base.map((s) => s.staff).filter(Boolean))].sort(),
    [base],
  );
  const byStaff = base.filter((s) => !staff || s.staff === staff);
  const summary = summarizeCustomers(byStaff);
  const cardTable = staffCardRows(byStaff);
  // 실력지표 No.: 직원 선택까지 적용한 고객에게 먼저 번호를 확정하고, 그다음 스초·필L·보험 필터
  const numbered = useMemo(() => numberCustomers(sales, staff), [sales, staff]);
  const rows = filterNumbered(numbered, filter);
  const selected = base.find((s) => s.row === selectedRow) ?? null;

  // 스초·필L·보험 중 한 종류만 활성 (O/X 를 고르면 나머지는 전체로), 직원 선택은 그대로
  const set = (key: keyof CustomerFilter, value: Tri) =>
    setFilter((prev) => selectFilter(prev, key, value));
  const tile = (
    label: string,
    value: number,
    key: keyof CustomerFilter,
    tri: Tri,
  ) => (
    <SummaryTile
      label={label}
      value={`${value}명`}
      active={filter[key] === tri}
      onClick={() => set(key, filter[key] === tri ? "all" : tri)}
    />
  );

  return (
    <>
      <section
        aria-label="실력지표 요약"
        className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-9"
      >
        <SummaryTile
          label="기본 모수 (실력지표제외 X)"
          value={`${summary.base}명`}
          active={
            filter.scho === "all" &&
            filter.pilL === "all" &&
            filter.insurance === "all" &&
            (filter.card ?? "all") === "all"
          }
          onClick={() =>
            setFilter({ scho: "all", pilL: "all", insurance: "all", card: "all" })
          }
        />
        {tile("스초 O", summary.schoO, "scho", "O")}
        {tile("스초 X", summary.schoX, "scho", "X")}
        {tile("필L O", summary.pilLO, "pilL", "O")}
        {tile("필L X", summary.pilLX, "pilL", "X")}
        {tile("보험 O", summary.insuranceO, "insurance", "O")}
        {tile("보험 X", summary.insuranceX, "insurance", "X")}
        <SummaryTile
          label="제휴카드 신청"
          value={`${summary.cardO}건 · ${summary.cardPeople}명`}
          active={filter.card === "O"}
          onClick={() => set("card", filter.card === "O" ? "all" : "O")}
        />
        {tile("제휴카드 미신청", summary.cardX, "card", "X")}
      </section>

      <div className="mt-5 mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <FilterChips
          label="스초"
          value={filter.scho}
          onChange={(v) => set("scho", v)}
          options={TRI_OPTIONS("스초")}
        />
        <FilterChips
          label="필L"
          value={filter.pilL}
          onChange={(v) => set("pilL", v)}
          options={TRI_OPTIONS("필L")}
        />
        <FilterChips
          label="보험"
          value={filter.insurance}
          onChange={(v) => set("insurance", v)}
          options={TRI_OPTIONS("보험")}
        />
        <FilterChips
          label="제휴카드"
          value={filter.card ?? "all"}
          onChange={(v) => set("card", v)}
          options={[
            { value: "all", label: "전체" },
            { value: "O", label: "신청" },
            { value: "X", label: "미신청" },
          ]}
        />
        <div className="ml-auto">
          <StaffSelect staff={staffNames} value={staff} onChange={setStaff} />
        </div>
      </div>
      <p className="mb-3 text-sm text-ink-sub">
        조회 결과 <span className="font-bold text-ink">{rows.length}명</span>
        <span className="ml-2 text-xs text-ink-muted">
          ({sheet} · 실력지표제외 X 고객 {byStaff.length}명 중
          {filter.scho !== "all" &&
            ` · 스초는 S·F·AIP 모델 ${summary.schoBase}명 중`}
          )
        </span>
      </p>

      {rows.length === 0 ? (
        <EmptyBox
          text={
            base.length === 0
              ? `${sheet} 시트에 실력지표제외가 X 인 고객이 없습니다.`
              : "조건에 맞는 고객이 없습니다."
          }
        />
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-white md:block">
            <table className="w-full min-w-[960px] text-sm">
              <thead className="border-b border-line bg-zinc-50 text-xs text-ink-sub">
                <tr>
                  {[
                    "No.",
                    "개통일",
                    "직원명",
                    "고객명",
                    "CTN",
                    "요금제",
                    "부가",
                    "보험",
                    "제휴카드",
                  ].map((h) => (
                    <th
                      key={h}
                      className="px-3 py-3 text-left font-semibold whitespace-nowrap"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map(({ seq, sale }) => (
                  <tr
                    key={sale.row}
                    onClick={() => setSelectedRow(sale.row)}
                    className="cursor-pointer hover:bg-zinc-50"
                  >
                    <td className="px-3 py-3 text-ink-muted tabular-nums">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedRow(sale.row);
                        }}
                        aria-label={`No.${seq} ${sale.customer} 고객 상세 보기`}
                        className="font-medium text-ink-sub hover:underline"
                      >
                        {seq}
                      </button>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-ink-sub tabular-nums">
                      {monthDayText(sale.activatedAt)}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-ink">
                      {sale.staff || "-"}
                    </td>
                    <td className="px-3 py-3 font-medium whitespace-nowrap text-ink">
                      {sale.customer || "-"}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-ink-sub tabular-nums">
                      {sale.ctn ? maskedCtn(sale.ctn) : "-"}
                    </td>
                    <td className="px-3 py-3 text-ink">
                      <Mark on={hasScho(sale)} outside={!isSchoBase(sale)} />
                      {sale.plan || "-"}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-ink">
                      <Mark on={hasPilL(sale)} />
                      {sale.addon || "-"}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-ink">
                      <Mark on={hasInsurance(sale)} />
                      {sale.insurance || "-"}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-ink">
                      <CardMark sale={sale} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="space-y-2.5 md:hidden">
            {rows.map(({ seq, sale }) => (
              <li key={sale.row}>
                <button
                  type="button"
                  onClick={() => setSelectedRow(sale.row)}
                  className="w-full rounded-xl border border-line bg-white p-4 text-left active:bg-zinc-50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-ink-muted tabular-nums">
                      No.{seq} · {monthDayText(sale.activatedAt)}
                    </span>
                    <span className="text-sm text-ink-sub">
                      {sale.staff || "-"}
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <span className="text-base font-semibold text-ink">
                      {sale.customer || "-"}
                    </span>
                    <span className="text-sm text-ink-sub tabular-nums">
                      {sale.ctn ? maskedCtn(sale.ctn) : ""}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-ink-sub sm:grid-cols-4">
                    <span>
                      <Mark on={hasScho(sale)} outside={!isSchoBase(sale)} />
                      {sale.plan || "-"}
                    </span>
                    <span>
                      <Mark on={hasPilL(sale)} />
                      부가 {sale.addon || "-"}
                    </span>
                    <span>
                      <Mark on={hasInsurance(sale)} />
                      보험 {sale.insurance || "-"}
                    </span>
                    <span>
                      <CardMark sale={sale} prefix />
                    </span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      <section
        aria-label="직원별 제휴카드 신청 실적"
        className="mt-6 overflow-x-auto rounded-xl border border-line bg-white"
      >
        <table className="w-full text-sm">
          <caption className="border-b border-line px-4 py-3 text-left text-sm font-bold text-ink">
            {sheet} 직원별 제휴카드 신청 실적
            <span className="ml-2 text-xs font-normal text-ink-muted">
              실력지표제외 X 판매 중 제카(AE) O
            </span>
          </caption>
          <thead className="bg-zinc-50 text-xs text-ink-sub">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-left font-semibold">직원명</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">신청 건수</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">신청 인원</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">모수(판매)</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">신청률</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line tabular-nums">
            {cardTable.rows.map((r) => (
              <tr key={r.staff}>
                <th scope="row" className="px-3 py-2.5 text-left font-semibold whitespace-nowrap text-ink">
                  {r.staff}
                </th>
                <td className="px-3 py-2.5 text-right text-ink">{r.card}건</td>
                <td className="px-3 py-2.5 text-right text-ink">{r.people}명</td>
                <td className="px-3 py-2.5 text-right text-ink-sub">{r.base}건</td>
                <td className="px-3 py-2.5 text-right text-ink-sub">{rate(r.card, r.base)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-line bg-brand-soft/40 font-bold tabular-nums">
            <tr>
              <th scope="row" className="px-3 py-2.5 text-left text-ink">
                {staff ? `${staff} 합계` : "전체"}
              </th>
              <td className="px-3 py-2.5 text-right text-ink">{cardTable.total.card}건</td>
              <td className="px-3 py-2.5 text-right text-ink">{cardTable.total.people}명</td>
              <td className="px-3 py-2.5 text-right text-ink-sub">{cardTable.total.base}건</td>
              <td className="px-3 py-2.5 text-right text-ink-sub">{rate(cardTable.total.card, cardTable.total.base)}</td>
            </tr>
          </tfoot>
        </table>
      </section>

      <p className="mt-3 text-xs text-ink-muted">
        제휴카드 = 실력지표제외 X 판매 중 제카(AE열)가 O 인 판매 (판매보고 &lsquo;제카 : 카드사&rsquo;, 카드실적 메뉴와 같은 기준).
        신청 건수는 판매 행 기준, 신청 인원은 같은 고객(고객명+CTN)을 한 번만 셉니다. 카드실적 검수(AG열 등록)는
        신청 이후 확인 상태라 집계에 쓰지 않고 목록에 상태만 표시합니다.
      </p>
      <p className="mt-3 text-xs text-ink-muted">
        실력지표는 장표를 읽기만 합니다. 실력지표제외(F열)가 X 인 고객만
        대상이며, 스초는 그중 모델명이 S·F·AIP 로 시작하는 고객(스초 모수{" "}
        {summary.schoBase}명)만 O/X 로 셉니다 (SM- 정식 모델코드 제외, 빈
        테두리 점 = 스초 모수 밖). 필L·보험은 기본 모수 전체 기준입니다. No.는 이 화면에서만 쓰는 순번입니다 (직원을 선택하면 그
        직원 기준 1번부터, 스초·필L·보험 필터를 걸어도 번호는 그대로).
      </p>

      {selected && (
        <SaleDetail
          sheet={sheet}
          sale={selected}
          readOnly
          onClose={() => setSelectedRow(null)}
        />
      )}
    </>
  );
}

function rate(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : "-";
}

/** 제휴카드: 신청이면 카드 종류(AF)와 카드실적 검수(AG) 상태 */
function CardMark({ sale, prefix = false }: { sale: SheetSale; prefix?: boolean }) {
  const on = hasAllianceCard(sale);
  const checked = sale.cardChecked.trim().toUpperCase() === "O";
  return (
    <>
      <Mark on={on} />
      {prefix && "제휴카드 "}
      {on ? (
        <>
          {cardName(sale)}
          <span className="ml-1 text-xs text-ink-muted">
            ({checked ? "검수완료" : "검수전"})
          </span>
        </>
      ) : (
        "미신청"
      )}
    </>
  );
}

/** 조건에 해당하면 초록 점 (outside: 스초 모수 밖 → 빈 테두리 점) */
function Mark({ on, outside = false }: { on: boolean; outside?: boolean }) {
  return (
    <span
      aria-hidden
      className={`mr-1.5 inline-block h-2 w-2 rounded-full align-middle ${
        outside
          ? "border border-zinc-300 bg-transparent"
          : on
            ? "bg-emerald-500"
            : "bg-zinc-300"
      }`}
    />
  );
}
