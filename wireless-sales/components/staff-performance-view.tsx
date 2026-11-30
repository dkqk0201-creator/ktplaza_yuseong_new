"use client";

import { useState } from "react";
import { useFreshSalesData } from "@/components/sales-data-provider";
import {
  SalesDataGate,
  sheetLabel,
  sheetToYearMonth,
} from "@/components/sales-data-status";
import { EmptyBox } from "@/components/work-ui";
import { StaffBudgetDialog } from "@/components/staff-budget-dialog";
import { formatNumber } from "@/lib/format";
import type { SheetSale } from "@/lib/sheet-record";
import {
  aggregateStaffPerformance,
  daysOfMonth,
  filterByDay,
  staffOrderOf,
  type StaffPerformance,
} from "@/lib/staff-performance";

/* 직원 실적관리: 선택한 월 시트의 판매를 C열 개통일 기준으로 직원별 집계 (조회 전용) */

export function StaffPerformanceView() {
  useFreshSalesData();
  return (
    <SalesDataGate>
      {(data) => (
        // 월이 바뀌면 날짜 선택을 "월 전체" 로 되돌린다
        <StaffPerformanceBody
          key={data.sheet}
          sheet={data.sheet}
          sales={data.sales}
        />
      )}
    </SalesDataGate>
  );
}

const COLUMNS: {
  key: Exclude<keyof StaffPerformance, "staff">;
  label: string;
  money?: boolean;
  hint: string;
}[] = [
  { key: "postpaid", label: "후불", hint: "개통구분 신규·번이·기변 (UMNP 제외)" },
  { key: "portIn", label: "번이", hint: "개통구분 번이" },
  { key: "umnp", label: "UMNP", hint: "개통구분 UMNP" },
  { key: "scho", label: "스초", hint: "요금제에 '스초' 또는 '초스' 포함" },
  { key: "second", label: "2ND", hint: "AD열 O" },
  { key: "jeca", label: "제카", hint: "AE열 O" },
  { key: "dongpan", label: "동판", hint: "AK열 순동·신동·약동으로 시작" },
  { key: "shindong", label: "신동", hint: "AK열 신동으로 시작" },
  { key: "dicho", label: "디초", hint: "판매보고 디초/삼초 : O" },
  { key: "dongpanCheck", label: "동판확인", hint: "동판 오타 의심 (집계 제외, 장표 확인 필요)" },
  { key: "benefitSecured", label: "고혜확보", money: true, hint: "P+Q+R+S+T" },
  { key: "benefitUsed", label: "고혜사용", money: true, hint: "V+W+X+Y" },
  { key: "cash", label: "현금잔여", money: true, hint: "AB열" },
  {
    key: "totalAmount",
    label: "합계금액",
    money: true,
    hint: "고혜확보 − 고혜사용 + 현금잔여",
  },
];

function Cell({ value, money }: { value: number; money?: boolean }) {
  return (
    <span className={value < 0 ? "text-rose-600" : undefined}>
      {formatNumber(value)}
      <span className="ml-0.5 text-xs font-normal text-ink-muted">
        {money ? "원" : "건"}
      </span>
    </span>
  );
}

function StaffPerformanceBody({
  sheet,
  sales,
}: {
  sheet: string;
  sales: SheetSale[];
}) {
  const [day, setDay] = useState("");
  // 직원 이름 클릭 → 고객별 예산 상세 (지금 고른 월·날짜 그대로)
  const [detailStaff, setDetailStaff] = useState<string | null>(null);
  const yearMonth = sheetToYearMonth(sheet);
  const month = Number(yearMonth.slice(5, 7));
  const { rows, total } = aggregateStaffPerformance(
    filterByDay(sales, day),
    staffOrderOf(sales),
  );
  const title = day
    ? `${month}월 ${Number(day.slice(8, 10))}일`
    : `${sheetLabel(sheet)} 전체`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={day}
          onChange={(e) => setDay(e.target.value)}
          aria-label="날짜 선택"
          className="h-9 rounded-lg border border-line bg-white px-2.5 text-sm font-semibold text-ink"
        >
          <option value="">{month}월 전체</option>
          {daysOfMonth(yearMonth).map((d) => (
            <option key={d} value={d}>
              {month}월 {Number(d.slice(8, 10))}일
            </option>
          ))}
        </select>
        <span className="text-xs text-ink-muted">
          C열 개통일 기준 · 판매 {filterByDay(sales, day).length}건
        </span>
      </div>

      {rows.length === 0 ? (
        <EmptyBox text="이 월 시트에 판매내역이 없습니다." />
      ) : (
        <section
          aria-label={`${title} 직원별 실적`}
          className="overflow-x-auto rounded-xl border border-line bg-white"
        >
          <table className="w-full min-w-[900px] text-sm">
            <caption className="border-b border-line px-4 py-3 text-left text-sm font-bold text-ink">
              {title} 직원별 실적
            </caption>
            <thead className="bg-zinc-50 text-xs text-ink-sub">
              <tr>
                <th
                  scope="col"
                  className="sticky left-0 bg-zinc-50 px-3 py-2.5 text-left font-semibold"
                >
                  직원명
                </th>
                {COLUMNS.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    title={c.hint}
                    className={`px-3 py-2.5 text-right font-semibold whitespace-nowrap ${
                      c.key === "totalAmount" ? "text-ink" : ""
                    }`}
                  >
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {rows.map((row) => (
                <tr key={row.staff}>
                  <th
                    scope="row"
                    className="sticky left-0 bg-white px-3 py-2.5 text-left font-semibold whitespace-nowrap text-ink"
                  >
                    <button
                      type="button"
                      onClick={() => setDetailStaff(row.staff)}
                      aria-label={`${row.staff} 고객별 예산 상세 보기`}
                      className="font-semibold text-brand underline-offset-2 hover:underline"
                    >
                      {row.staff}
                    </button>
                  </th>
                  {COLUMNS.map((c) => (
                    <td
                      key={c.key}
                      className="px-3 py-2.5 text-right whitespace-nowrap text-ink"
                    >
                      <Cell value={row[c.key]} money={c.money} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t-2 border-line bg-brand-soft/40 tabular-nums">
              <tr>
                <th
                  scope="row"
                  className="sticky left-0 bg-brand-soft px-3 py-2.5 text-left font-bold text-ink"
                >
                  전체
                </th>
                {COLUMNS.map((c) => (
                  <td
                    key={c.key}
                    className="px-3 py-2.5 text-right font-bold whitespace-nowrap text-ink"
                  >
                    <Cell value={total[c.key]} money={c.money} />
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </section>
      )}

      {detailStaff && (() => {
        const r = rows.find((x) => x.staff === detailStaff);
        return (
          <StaffBudgetDialog
            sheet={sheet}
            sheetLabel={sheetLabel(sheet)}
            sales={sales}
            staff={detailStaff}
            day={day}
            periodLabel={day ? `${month}월 ${Number(day.slice(8, 10))}일` : `${month}월 전체`}
            expected={{
              benefitSecured: r?.benefitSecured ?? 0,
              benefitUsed: r?.benefitUsed ?? 0,
              cash: r?.cash ?? 0,
              totalAmount: r?.totalAmount ?? 0,
            }}
            onClose={() => setDetailStaff(null)}
          />
        );
      })()}

      <p className="text-xs leading-relaxed text-ink-muted">
        직원 이름을 누르면 그 직원 판매 고객별 확보·사용·현금잔여·잔액과 정책별 금액을 볼 수 있습니다 (지금 고른 월·날짜 기준). ·
        후불 = 신규·번이·기변 (UMNP 는 후불 실적이 아니라 제외, UMNP 칸에 따로) · 스초 = 요금제에 &lsquo;스초&rsquo; 또는 &lsquo;초스&rsquo; 포함 ·
        2ND = AD열 O · 제카 = AE열 O · 동판 = AK열 순동·신동·약동으로 시작 (뒤에 금액·메모가 붙어도 포함, &lsquo;약돈&rsquo; 같은 오타는 동판확인) ·
        디초 = 판매보고 &lsquo;디초/삼초 : O&rsquo; · 고혜확보 =
        P+Q+R+S+T · 고혜사용 = V+W+X+Y (예산관리와 같은 기준) · 현금잔여 =
        AB열 (음수 포함) · 합계금액 = 고혜확보 − 고혜사용 + 현금잔여
      </p>
    </div>
  );
}
