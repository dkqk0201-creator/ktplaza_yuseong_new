"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { SaleDetail } from "@/components/sale-detail";
import {
  useFreshSalesData,
  useSalesData,
} from "@/components/sales-data-provider";
import { SalesDataGate } from "@/components/sales-data-status";
import {
  EmptyBox,
  FilterChips,
  Notice,
  StaffSelect,
  StatusBadge,
  SummaryTile,
} from "@/components/work-ui";
import { maskedCtn, monthDayText } from "@/lib/sale-display";
import { matchesSaleSearch } from "@/lib/sale-search";
import { isO, type SheetSale } from "@/lib/sheet-record";
import {
  inspectionStatus,
  matchFilter,
  type InspectionFilter as Filter,
  type InspectionStatus,
} from "@/lib/inspection-status";

import { isReviewPending, type SaleReview } from "@/lib/inspection-review";
import { DONGPAN_KINDS, dongpanCheckNeeded, dongpanKind, isDongpanKind, type DongpanKind } from "@/lib/dongpan";
import { formatNumber } from "@/lib/format";
import {
  BLANK,
  EMPTY_EXTRA_FILTER,
  POLICY_ITEMS,
  addonKind,
  addonOptions,
  spotAmount,
  type AddonKind,
  isExtraFilterActive,
  matchExtraFilter,
  parseWonInput,
  policySecured,
  textOptions,
  type InspectionExtraFilter,
  type PolicyKind,
  type SecuredPresence,
} from "@/lib/inspection-extra";
import { fetchOtherNames } from "@/lib/policy-edit-api";

export { inspectionStatus, type InspectionStatus }; // 예전 import 경로 유지

/**
 * 목록 필터 (하나만 선택): 검수·수납 상태 + "보완 요청" (보완 요청 중이어도 검수 미완료 집계에 그대로 포함)
 * + 동판 구분 "순동"·"신동"·"약동" (AK열, 조회 전용 — 검수·수납 상태와 상관없이 그 구분의 판매만,
 *   그 글자로 시작하면 포함) + "동판 확인 필요" (약돈 등 오타 의심)
 */
type ListFilter = Filter | "review" | DongpanKind | "dongpanCheck";

function matchListFilter(sale: SheetSale, filter: ListFilter): boolean {
  if (filter === "review") return isReviewPending(sale);
  if (filter === "dongpanCheck") return dongpanCheckNeeded(sale);
  if (isDongpanKind(filter)) return dongpanKind(sale) === filter;
  return matchFilter(inspectionStatus(sale), filter);
}

function ReviewBadge() {
  return (
    <span className="inline-flex items-center rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-amber-800 ring-1 ring-amber-600/20 ring-inset">
      보완 요청
    </span>
  );
}

/*
 * 검수관리: 선택한 월의 판매 전체를 보여주고(기본 "전체"), 검수(G)·수납(H) 상태로 거른다.
 * 고객명·CTN·직원명 검색은 목록에만 적용하고, 상단 요약 숫자는 월(·직원) 전체 기준으로 유지한다.
 * 검수·수납 O 는 점장이 장표에서 직접 입력한다 (판매 상세의 판매 수정으로도 고칠 수 있음).
 */

const STATUS_TEXT: Record<InspectionStatus, string> = {
  done: "완료",
  inspect: "검수 미완료",
  paid: "수납 미완료",
  both: "검수/수납 모두 미완료",
};

/** 개통일(YYYY-MM-DD) 오름차순, 같은 날짜·날짜 없음은 장표 행 순서 */
export function compareByActivatedAt(a: SheetSale, b: SheetSale): number {
  if (a.activatedAt !== b.activatedAt) {
    if (!a.activatedAt) return 1;
    if (!b.activatedAt) return -1;
    return a.activatedAt < b.activatedAt ? -1 : 1;
  }
  return a.row - b.row;
}

export function InspectionView() {
  useFreshSalesData();
  return (
    <SalesDataGate>
      {(data) => (
        // 월이 바뀌면 검수·수납 완료 표시 상태도 새로 시작
        <InspectionList key={data.sheet} sheet={data.sheet} sales={data.sales} />
      )}
    </SalesDataGate>
  );
}

/** 완료 처리한 판매 표시용 키: 행 + CTN 숫자 + 고객 (행만으로 다른 판매에 잘못 붙지 않게) */
function markKey(s: SheetSale): string {
  return `${s.row}|${s.ctn.replace(/\D/g, "")}|${s.customer}`;
}

function InspectionList({
  sheet,
  sales: listedSales,
}: {
  sheet: string;
  sales: SheetSale[];
}) {
  const { invalidate } = useSalesData();
  const [filter, setFilter] = useState<ListFilter>("all");
  const [search, setSearch] = useState("");
  const [staff, setStaff] = useState("");
  // 모델명·요금제·정책 확보금액 필터 (조회 전용 — 검수·수납 상태 필터와 함께 모두 만족하는 판매만)
  const [extra, setExtra] = useState<InspectionExtraFilter>(EMPTY_EXTRA_FILTER);
  const [minText, setMinText] = useState("");
  const [maxText, setMaxText] = useState("");
  // 정책 확보금액 세부 펼침 (PC 표) · 그외 정책명 (처음 펼칠 때 한 번만 읽기 전용 조회)
  const [openRows, setOpenRows] = useState<ReadonlySet<number>>(new Set());
  const [otherNames, setOtherNames] = useState<ReadonlyMap<number, string> | null>(null);
  const [namesState, setNamesState] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const loadNames = () => {
    if (namesState !== "idle") return;
    setNamesState("loading");
    void fetchOtherNames([sheet]).then((r) => {
      if (r.ok) {
        setOtherNames(new Map((r.names ?? []).filter((x) => x.sheet === sheet).map((x) => [x.row, x.name])));
        setNamesState("ok");
      } else setNamesState("error");
    });
  };
  const toggleRow = (row: number) => {
    loadNames();
    setOpenRows((prev) => {
      const next = new Set(prev);
      if (next.has(row)) next.delete(row);
      else next.add(row);
      return next;
    });
  };
  const [selectedRow, setSelectedRow] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // 검수완료·수납완료로 장표 저장이 확인된 판매 (다시 읽기 전에도 목록·상단 숫자에 바로 반영)
  const [marked, setMarked] = useState<ReadonlyMap<string, SheetSale>>(new Map());
  // 보완 요청 저장·취소 직후 값 (장표·보조 시트를 다시 읽으면 그 값으로 대체)
  const [reviewed, setReviewed] = useState<ReadonlyMap<string, SaleReview | null>>(new Map());
  useEffect(() => {
    setReviewed(new Map());
  }, [listedSales]);

  const sales = useMemo(
    () =>
      listedSales.map((input) => {
        const key = markKey(input);
        let s = input;
        if (reviewed.has(key)) {
          const { review: _old, ...rest } = input;
          const review = reviewed.get(key);
          s = review ? { ...rest, review } : rest;
        }
        const m = marked.get(key);
        if (!m) return s;
        // 장표 저장 후 값의 검수·수납만 덮어씀 (다시 읽은 값이 이미 O 면 그대로)
        return { ...s, inspected: isO(s.inspected) ? s.inspected : m.inspected, paid: isO(s.paid) ? s.paid : m.paid };
      }),
    [listedSales, marked, reviewed],
  );
  const staffNames = useMemo(
    () => [...new Set(sales.map((s) => s.staff).filter(Boolean))].sort(),
    [sales],
  );
  // 모델명·요금제 선택지: 선택한 월의 실제 판매 데이터
  const modelOptions = useMemo(() => textOptions(sales, "model"), [sales]);
  const planOptions = useMemo(() => textOptions(sales, "plan"), [sales]);
  const addonOpts = useMemo(() => addonOptions(sales), [sales]);
  const minValue = parseWonInput(minText);
  const maxValue = parseWonInput(maxText);
  const rangeError =
    minValue === undefined || maxValue === undefined
      ? "금액은 숫자로 입력해 주세요 (예: 100000 또는 10만)."
      : minValue !== null && maxValue !== null && minValue > maxValue
        ? "최소금액이 최대금액보다 큽니다."
        : "";
  const appliedExtra: InspectionExtraFilter = {
    ...extra,
    min: rangeError ? null : (minValue ?? null),
    max: rangeError ? null : (maxValue ?? null),
  };
  const extraActive = isExtraFilterActive(appliedExtra);
  const resetExtra = () => {
    setExtra(EMPTY_EXTRA_FILTER);
    setMinText("");
    setMaxText("");
  };
  // 상단 요약 숫자: 선택한 월(·직원)의 판매 전체 기준. 검색·상태 필터와 상관없이 유지
  const byStaff = sales.filter((s) => !staff || s.staff === staff);
  const statuses = byStaff.map((s) => inspectionStatus(s));
  const count = (f: Filter) =>
    statuses.filter((st) => matchFilter(st, f)).length;
  const reviewCount = byStaff.filter((s) => isReviewPending(s)).length;
  // 목록·필터 칩 숫자: 검색어·모델명·요금제·정책 확보금액 조건까지 적용
  const searched = byStaff.filter((s) => matchesSaleSearch(s, search) && matchExtraFilter(s, appliedExtra));
  const searchedStatuses = searched.map((s) => inspectionStatus(s));
  const chipCount = (f: ListFilter) =>
    f === "review"
      ? searched.filter((s) => isReviewPending(s)).length
      : isDongpanKind(f) || f === "dongpanCheck"
        ? searched.filter((s) => matchListFilter(s, f)).length // 목록과 같은 조건으로 센다
        : searchedStatuses.filter((st) => matchFilter(st, f)).length;
  // 장표와 같은 순서: C열 개통일 오름차순, 같은 날짜는 장표 행 순서
  const rows = searched
    .filter((s) => matchListFilter(s, filter))
    .sort((a, b) => compareByActivatedAt(a, b));
  const selected = sales.find((s) => s.row === selectedRow) ?? null;
  const rowsSecured = rows.reduce((t, s) => t + policySecured(s).total, 0);
  // 충청/스팟(O열)은 정책 확보금액과 따로 합계 (서로 더하지 않음)
  const rowsSpot = rows.reduce((t, s) => t + spotAmount(s), 0);

  return (
    <>
      {notice && <Notice message={notice} onClose={() => setNotice(null)} />}

      <section
        aria-label="검수 요약"
        className="grid grid-cols-2 gap-3 lg:grid-cols-5"
      >
        <SummaryTile
          label="전체 판매건"
          value={`${byStaff.length}건`}
          active={filter === "all"}
          onClick={() => setFilter("all")}
        />
        <SummaryTile
          label="검수 미완료"
          value={`${count("inspect")}건`}
          tone={count("inspect") ? "warn" : "default"}
          active={filter === "inspect"}
          onClick={() => setFilter("inspect")}
        />
        <SummaryTile
          label="수납 미완료"
          value={`${count("paid")}건`}
          tone={count("paid") ? "warn" : "default"}
          active={filter === "paid"}
          onClick={() => setFilter("paid")}
        />
        <SummaryTile
          label="보완 요청"
          value={`${reviewCount}건`}
          tone={reviewCount ? "warn" : "default"}
          active={filter === "review"}
          onClick={() => setFilter("review")}
        />
        <SummaryTile
          label="모두 완료"
          value={`${count("done")}건`}
          tone="good"
          active={filter === "done"}
          onClick={() => setFilter("done")}
        />
      </section>

      <div className="mt-5">
        <label htmlFor="inspection-search" className="sr-only">
          고객명·CTN·직원명 검색
        </label>
        <div className="relative">
          <input
            id="inspection-search"
            type="text"
            enterKeyHint="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="고객명 · CTN · 직원명 검색 (일부만 입력해도 됩니다)"
            autoComplete="off"
            className="h-11 w-full rounded-lg border border-line bg-white pr-10 pl-3 text-base outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              aria-label="검색어 지우기"
              className="absolute top-1/2 right-2 h-7 w-7 -translate-y-1/2 rounded-full text-ink-muted hover:bg-zinc-100"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      <div className="mt-3 mb-3 flex flex-wrap items-center gap-2">
        <FilterChips
          label="검수 상태"
          value={filter}
          onChange={setFilter}
          options={[
            {
              value: "pending",
              label: "미처리 전체",
              count: chipCount("pending"),
            },
            { value: "all", label: "전체", count: chipCount("all") },
            {
              value: "inspect",
              label: "검수 미완료",
              count: chipCount("inspect"),
            },
            { value: "paid", label: "수납 미완료", count: chipCount("paid") },
            { value: "both", label: "둘 다 미완료", count: chipCount("both") },
            { value: "review", label: "보완 요청", count: chipCount("review") },
            { value: "done", label: "완료", count: chipCount("done") },
            ...DONGPAN_KINDS.map((kind) => ({ value: kind, label: kind, count: chipCount(kind) })),
            // 오타 의심이 있을 때만 보임 (예: 약돈-…) — 장표 값은 고치지 않음
            ...(chipCount("dongpanCheck") > 0
              ? [{ value: "dongpanCheck" as const, label: "동판 확인 필요", count: chipCount("dongpanCheck") }]
              : []),
          ]}
        />
        <div className="ml-auto">
          <StaffSelect staff={staffNames} value={staff} onChange={setStaff} />
        </div>
      </div>

      <ExtraFilterPanel
        extra={extra}
        setExtra={setExtra}
        modelOptions={modelOptions}
        planOptions={planOptions}
        addonOptions={addonOpts}
        minText={minText}
        maxText={maxText}
        setMinText={setMinText}
        setMaxText={setMaxText}
        rangeError={rangeError}
        active={extraActive}
        onReset={resetExtra}
      />

      <p className="mb-3 text-sm text-ink-sub" role="status">
        조건에 맞는 판매 <b className="text-ink tabular-nums">{rows.length}건</b> · 정책 확보금액 합계{" "}
        <b className={`tabular-nums ${rowsSecured < 0 ? "text-rose-600" : "text-ink"}`}>{formatNumber(rowsSecured)}원</b>
        <span className="text-ink-muted"> (P+Q+R+S+T)</span> · 충청/스팟{" "}
        <b className={`tabular-nums ${rowsSpot < 0 ? "text-rose-600" : "text-ink"}`}>{formatNumber(rowsSpot)}원</b>
        <span className="text-ink-muted"> (O열, 따로 표시 · 합산 안 함)</span>
      </p>

      {rows.length === 0 ? (
        <EmptyBox
          text={
            sales.length === 0
              ? `${sheet} 시트에 등록된 판매가 없습니다.`
              : search.trim()
                ? `"${search.trim()}" 검색 결과가 없습니다.`
                : "조건에 맞는 판매가 없습니다."
          }
        />
      ) : (
        <>
          {/* PC: 표 */}
          <div className="hidden overflow-x-auto rounded-xl border border-line bg-white md:block">
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="border-b border-line bg-zinc-50 text-xs text-ink-sub">
                <tr>
                  {[
                    "No.",
                    "개통일",
                    "직원명",
                    "고객",
                    "CTN",
                    "개통구분",
                    "모델명",
                    "요금제",
                    "정책 확보",
                    "충청/스팟",
                    "부가",
                    "검수",
                    "수납",
                    "상태",
                  ].map((h) => (
                    <th
                      key={h}
                      className={`px-1.5 py-3 font-semibold whitespace-nowrap ${h === "정책 확보" || h === "충청/스팟" ? "text-right" : "text-left"}`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((sale) => {
                  const status = inspectionStatus(sale);
                  const policy = policySecured(sale);
                  const open = openRows.has(sale.row);
                  return (
                    <Fragment key={sale.row}>
                    <tr
                      onClick={() => setSelectedRow(sale.row)}
                      className="cursor-pointer hover:bg-zinc-50"
                    >
                      <td className="px-1.5 py-3 text-ink-muted tabular-nums">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedRow(sale.row);
                          }}
                          aria-label={`No.${sale.no || "없음"} ${sale.customer} 상세 보기`}
                          className="font-medium text-ink-sub hover:underline"
                        >
                          {sale.no || "-"}
                        </button>
                      </td>
                      <td className="px-1.5 py-3 whitespace-nowrap text-ink-sub tabular-nums">
                        {monthDayText(sale.activatedAt)}
                      </td>
                      <td className="px-1.5 py-3 whitespace-nowrap text-ink">
                        {sale.staff || "-"}
                      </td>
                      <td className="px-1.5 py-3 font-medium whitespace-nowrap text-ink">
                        {sale.customer || "-"}
                      </td>
                      <td className="px-1.5 py-3 whitespace-nowrap text-ink-sub tabular-nums">
                        {sale.ctn ? maskedCtn(sale.ctn) : "-"}
                      </td>
                      <td className="px-1.5 py-3 whitespace-nowrap text-ink-sub">
                        {sale.category || "-"}
                      </td>
                      <td className="max-w-[140px] truncate px-1.5 py-3 whitespace-nowrap text-ink" title={sale.model}>
                        {sale.model || "-"}
                      </td>
                      <td className="max-w-[120px] truncate px-1.5 py-3 whitespace-nowrap text-ink-sub" title={sale.plan}>
                        {sale.plan || "-"}
                      </td>
                      <td className="px-1.5 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleRow(sale.row);
                          }}
                          aria-expanded={open}
                          aria-label={`${sale.customer || "고객"} 정책 확보금액 ${formatNumber(policy.total)}원 세부 ${open ? "접기" : "보기"}`}
                          className="rounded-md px-1.5 py-0.5 font-semibold tabular-nums hover:bg-zinc-100"
                        >
                          <Money value={policy.total} /> <span className="text-xs text-ink-muted">{open ? "▴" : "▾"}</span>
                        </button>
                      </td>
                      <td className="px-1.5 py-3 text-right font-semibold whitespace-nowrap">
                        <Money value={spotAmount(sale)} />
                      </td>
                      <td className="px-1.5 py-3 whitespace-nowrap">
                        <AddonMark sale={sale} />
                      </td>
                      <td className="px-1.5 py-3">
                        <OXMark value={sale.inspected} />
                      </td>
                      <td className="px-1.5 py-3">
                        <OXMark value={sale.paid} />
                      </td>
                      <td className="px-1.5 py-3">
                        <span className="flex flex-wrap gap-1">
                          <StatusBadge tone={status === "done" ? "good" : "warn"}>
                            {STATUS_TEXT[status]}
                          </StatusBadge>
                          {isReviewPending(sale) && <ReviewBadge />}
                        </span>
                      </td>
                    </tr>
                    {open && (
                      <tr className="bg-zinc-50/70">
                        <td colSpan={14} className="px-4 py-3">
                          <PolicyBreakdown sale={sale} names={otherNames?.get(sale.row) ?? ""} namesState={namesState} />
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* 모바일: 카드 */}
          <ul className="space-y-2.5 md:hidden">
            {rows.map((sale) => {
              const status = inspectionStatus(sale);
              const policy = policySecured(sale);
              return (
                <li key={sale.row} className="overflow-hidden rounded-xl border border-line bg-white">
                  <button
                    type="button"
                    onClick={() => setSelectedRow(sale.row)}
                    className="w-full p-4 pb-3 text-left active:bg-zinc-50"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-ink-muted tabular-nums">
                        No.{sale.no || "-"} · {monthDayText(sale.activatedAt)}
                      </span>
                      <span className="flex flex-wrap justify-end gap-1">
                        {isReviewPending(sale) && <ReviewBadge />}
                        <StatusBadge tone={status === "done" ? "good" : "warn"}>
                          {STATUS_TEXT[status]}
                        </StatusBadge>
                      </span>
                    </div>
                    <div className="mt-2 flex items-baseline justify-between gap-2">
                      <span className="text-base font-semibold text-ink">
                        {sale.customer || "-"}
                      </span>
                      <span className="text-sm text-ink-sub">
                        {sale.staff || "-"}
                      </span>
                    </div>
                    <div className="mt-1.5 truncate text-sm text-ink-sub">
                      {sale.model || "모델명 없음"} · {sale.plan || "요금제 없음"}
                    </div>
                    <div className="mt-1.5 flex items-center gap-3 text-sm text-ink-sub">
                      <span>
                        부가 <AddonMark sale={sale} />
                      </span>
                      <span className="ml-auto">
                        충청/스팟 <b className="font-semibold"><Money value={spotAmount(sale)} /></b>
                      </span>
                    </div>
                    <div className="mt-2 flex gap-4 text-sm text-ink-sub">
                      <span>
                        검수 <OXMark value={sale.inspected} />
                      </span>
                      <span>
                        수납 <OXMark value={sale.paid} />
                      </span>
                      <span className="ml-auto tabular-nums">
                        {sale.ctn ? maskedCtn(sale.ctn) : ""}
                      </span>
                    </div>
                  </button>
                  <details
                    className="border-t border-line px-4 py-2.5"
                    onToggle={(e) => {
                      if ((e.currentTarget as HTMLDetailsElement).open) loadNames();
                    }}
                  >
                    <summary className="flex cursor-pointer items-center justify-between text-sm text-ink-sub">
                      <span>정책 확보</span>
                      <span className="font-semibold">
                        <Money value={policy.total} /> <span className="text-xs text-ink-muted">세부 ▾</span>
                      </span>
                    </summary>
                    <div className="mt-2">
                      <PolicyBreakdown sale={sale} names={otherNames?.get(sale.row) ?? ""} namesState={namesState} />
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {selected && (
        <SaleDetail
          sheet={sheet}
          sale={selected}
          onClose={() => setSelectedRow(null)}
          onDeleted={(message) => {
            setSelectedRow(null);
            setNotice(message);
            void invalidate();
          }}
          onUpdated={(message) => {
            // 상세창은 열어 둔 채 목록·상단 건수를 장표에서 다시 읽는다
            setNotice(message);
            void invalidate();
          }}
          onReviewChanged={(next, message) => {
            // 상세창은 열어 둔 채 목록·보완 요청 건수를 바로 바꾸고, 다시 읽는다
            setReviewed((prev) => new Map(prev).set(markKey(next), next.review ?? null));
            setNotice(message);
            void invalidate();
          }}
          onMarked={(next, _field, message) => {
            // 상세창은 열어 둔 채 목록·상단 건수를 바로 바꾸고, 장표에서도 다시 읽는다
            setMarked((prev) => new Map(prev).set(markKey(next), next));
            setNotice(message);
            void invalidate();
          }}
        />
      )}
    </>
  );
}

export function OXMark({ value }: { value: string }) {
  const o = isO(value);
  return (
    <span
      className={`font-bold ${o ? "text-emerald-600" : "text-rose-600"}`}
      aria-label={o ? "O" : value || "빈칸"}
    >
      {o ? "O" : value || "·"}
    </span>
  );
}

function Money({ value }: { value: number }) {
  return (
    <span className={`tabular-nums ${value < 0 ? "text-rose-600" : value === 0 ? "text-ink-muted" : "text-ink"}`}>
      {formatNumber(value)}원
    </span>
  );
}

/** 판매 1건 정책 확보 세부 (P~T 열별 금액, 그외 정책명, O열은 참고로 따로) — 조회 전용 */
function PolicyBreakdown({
  sale,
  names,
  namesState,
}: {
  sale: SheetSale;
  names: string;
  namesState: "idle" | "loading" | "ok" | "error";
}) {
  const p = policySecured(sale);
  return (
    <div className="text-sm">
      <ul className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
        {p.items.map((it) => (
          <li key={it.key} className="flex justify-between gap-3">
            <span className="text-ink-sub">
              {it.label} <span className="text-xs text-ink-muted">({it.letter})</span>
              {it.key === "modelPolicy" && names && <span className="block text-xs text-ink-muted">{names}</span>}
              {it.key === "modelPolicy" && !names && namesState === "loading" && (
                <span className="block text-xs text-ink-muted">정책명 불러오는 중…</span>
              )}
            </span>
            <Money value={it.amount} />
          </li>
        ))}
        <li className="flex justify-between gap-3 border-t border-line pt-1 font-semibold sm:col-span-2 lg:col-span-3">
          <span>정책 확보금액 합계 (P+Q+R+S+T)</span>
          <Money value={p.total} />
        </li>
      </ul>
      <p className="mt-1.5 text-xs text-ink-muted">
        충청/스팟 (O열) {formatNumber(p.spot)}원 — 목록에 따로 표시, 정책 확보금액에 합산하지 않음 · 고객혜택 사용·추가지원금·현금잔여·최종 잔액은 포함하지
        않습니다.
        {namesState === "error" && " · 그외 정책명을 불러오지 못했습니다 (금액은 그대로)."}
      </p>
    </div>
  );
}

const SECURED_OPTIONS: { value: SecuredPresence; label: string }[] = [
  { value: "all", label: "확보금액 전체" },
  { value: "has", label: "확보금액 있음" },
  { value: "none", label: "확보금액 없음 (0원)" },
];

function ExtraFilterPanel({
  extra,
  setExtra,
  modelOptions,
  planOptions,
  addonOptions,
  minText,
  maxText,
  setMinText,
  setMaxText,
  rangeError,
  active,
  onReset,
}: {
  extra: InspectionExtraFilter;
  setExtra: (f: InspectionExtraFilter) => void;
  modelOptions: { value: string; label: string; count: number }[];
  planOptions: { value: string; label: string; count: number }[];
  addonOptions: { value: string; label: string; count: number }[];
  minText: string;
  maxText: string;
  setMinText: (v: string) => void;
  setMaxText: (v: string) => void;
  rangeError: string;
  active: boolean;
  onReset: () => void;
}) {
  const sel = "h-9 w-full rounded-lg border border-line bg-white px-2.5 text-sm font-semibold text-ink";
  const inp =
    "h-9 w-full min-w-0 rounded-lg border border-line bg-white px-2.5 text-sm tabular-nums outline-none focus:border-brand focus:ring-2 focus:ring-brand/15";
  const keep = (list: { value: string }[], v: string) => !v || list.some((o) => o.value === v);
  return (
    <section aria-label="모델명·요금제·정책 확보금액 필터" className="mb-3 rounded-xl border border-line bg-white p-3">
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto]">
        <select aria-label="모델명 선택" value={extra.model} onChange={(e) => setExtra({ ...extra, model: e.target.value })} className={sel}>
          <option value="">모델명 전체</option>
          {!keep(modelOptions, extra.model) && <option value={extra.model}>{extra.model === BLANK ? "(모델명 없음)" : extra.model} (0)</option>}
          {modelOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label} ({o.count})
            </option>
          ))}
        </select>
        <select aria-label="요금제 선택" value={extra.plan} onChange={(e) => setExtra({ ...extra, plan: e.target.value })} className={sel}>
          <option value="">요금제 전체</option>
          {!keep(planOptions, extra.plan) && <option value={extra.plan}>{extra.plan === BLANK ? "(요금제 없음)" : extra.plan} (0)</option>}
          {planOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label} ({o.count})
            </option>
          ))}
        </select>
        <select
          aria-label="정책 확보금액 유무"
          value={extra.secured}
          onChange={(e) => setExtra({ ...extra, secured: e.target.value as SecuredPresence })}
          className={sel}
        >
          {SECURED_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <select
          aria-label="정책 종류별 확보 유무"
          value={extra.kind}
          onChange={(e) => setExtra({ ...extra, kind: e.target.value as PolicyKind })}
          className={sel}
        >
          <option value="">정책 종류 전체</option>
          {POLICY_ITEMS.map((it) => (
            <option key={it.key} value={it.key}>
              {it.label} ({it.letter}) 확보 있음
            </option>
          ))}
          <option value="spot">충청/스팟 (O열) 있음 · 0원 초과</option>
        </select>
        <select
          aria-label="부가서비스 선택"
          value={extra.addon}
          onChange={(e) => setExtra({ ...extra, addon: e.target.value as "" | AddonKind })}
          className={`${sel} col-span-2 lg:col-span-1`}
        >
          <option value="">부가 전체</option>
          {addonOptions.map((o) => (
            <option key={o.value} value={o.value}>
              부가 {o.label} ({o.count})
            </option>
          ))}
        </select>
        <div className="col-span-2 flex items-center gap-1.5 lg:col-span-5">
          <span className="shrink-0 text-sm text-ink-sub">확보금액</span>
          <input
            aria-label="정책 확보금액 최소"
            inputMode="numeric"
            placeholder="최소 (예: 100000)"
            value={minText}
            onChange={(e) => setMinText(e.target.value)}
            className={inp}
          />
          <span className="text-ink-muted">~</span>
          <input
            aria-label="정책 확보금액 최대"
            inputMode="numeric"
            placeholder="최대"
            value={maxText}
            onChange={(e) => setMaxText(e.target.value)}
            className={inp}
          />
          <span className="shrink-0 text-sm text-ink-sub">원</span>
        </div>
        <button
          type="button"
          onClick={onReset}
          disabled={!active && !minText && !maxText}
          className="col-span-2 h-9 rounded-lg border border-line px-3 text-sm font-semibold text-ink-sub hover:bg-zinc-50 disabled:opacity-40 lg:col-span-1 lg:row-start-1 lg:col-start-6"
        >
          조건 초기화
        </button>
      </div>
      {rangeError && (
        <p role="alert" className="mt-2 text-sm text-rose-600">
          {rangeError} 금액 범위는 적용하지 않았습니다.
        </p>
      )}
    </section>
  );
}

/** 부가(AI열): 필L / 필S / X (그 밖의 글자는 원래 글자 그대로) */
function AddonMark({ sale }: { sale: SheetSale }) {
  const k = addonKind(sale);
  if (k === "X") return <span className="font-semibold text-ink-muted">X</span>;
  if (k === "기타") return <span className="font-semibold text-amber-700">{sale.addon}</span>;
  return <span className={`font-semibold ${k === "필L" ? "text-brand" : "text-ink"}`}>{k}</span>;
}
