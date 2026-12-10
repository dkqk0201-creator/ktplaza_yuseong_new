"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useFreshSalesData } from "@/components/sales-data-provider";
import { SalesDataGate, sheetLabel, sheetToYearMonth } from "@/components/sales-data-status";
import { activeStaffNames, staffIdForName } from "@/lib/data/staff-list";
import { formatNumber, todayInKorea } from "@/lib/format";
import {
  achievement,
  PLAN_METRICS, PUBLISH_CHANNELS, splitWeeklyGoal, type GoalMetric,
  goalKey,
  goalMap,
  parseGoalInput,
  type GoalChange,
  type GoalItem,
  type GoalScope,
} from "@/lib/goals";
import { previousMonth } from "@/lib/month-sheet";
import { countMetrics } from "@/lib/product-metrics";
import { addDays, budgetTotals, inRange, monthPeriod, weekStart } from "@/lib/sales-analysis";
import { monthSummary } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";
import type { SheetSale } from "@/lib/sheet-record";

interface Row {
  scope: GoalScope;
  staffId: string;
  name: string;
  sales: SheetSale[];
}

const STORE_ID = "";

export function GoalView() {
  useFreshSalesData();
  return (
    <SalesDataGate>
      {(data) => <GoalBody key={data.sheet} sheet={data.sheet} sales={data.sales} />}
    </SalesDataGate>
  );
}

function GoalBody({ sheet, sales }: { sheet: string; sales: SheetSale[] }) {
  const month = sheetToYearMonth(sheet);
  const prevMonth = previousMonth(month);
  const [wired, setWired] = useState<WiredSale[] | null>(null);
  const [wiredError, setWiredError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/wired/sales", { cache: "no-store", signal: controller.signal })
      .then((response) => response.json())
      .then((body) => {
        if (!body.ok || !Array.isArray(body.sales)) throw new Error("wired");
        setWired(body.sales);
      })
      .catch(() => { if (!controller.signal.aborted) setWiredError(true); });
    return () => controller.abort();
  }, []);
  const period = monthPeriod(month);
  const weeks: string[][] = [];
  for (let start = weekStart(period.start); start <= period.end; start = addDays(start, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, day) => addDays(start, day))
      .filter((date) => date >= period.start && date <= period.end));
  }
  const [goals, setGoals] = useState<GoalItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const r = await fetch(`/api/goals/board?month=${month}`, { cache: "no-store" });
      const body = (await r.json()) as { ok?: boolean; goals?: GoalItem[]; message?: string };
      if (body.ok && Array.isArray(body.goals)) {
        setGoals(body.goals);
      } else {
        setLoadError(body.message || "목표를 불러오지 못했습니다.");
      }
    } catch {
      setLoadError("서버와 통신하지 못했습니다.");
    }
  }, [month]);
  useEffect(() => {
    void load();
  }, [load]);

  // 행: 매장 + 그 달 근무 직원(목록) + 장표에 나오는 직원 (예전 직원 실적도 그대로 보임)
  const rows: Row[] = useMemo(() => {
    const names = new Set<string>(activeStaffNames(month));
    for (const s of sales) if (s.staff) names.add(s.staff);
    const staffRows = [...names]
      .sort((a, b) => a.localeCompare(b, "ko"))
      .map((name) => ({ scope: "staff" as const, staffId: staffIdForName(name) ?? "", name, sales: sales.filter((s) => s.staff === name) }));
    return [{ scope: "store", staffId: STORE_ID, name: "매장 전체", sales }, ...staffRows];
  }, [sales, month]);

  const map = useMemo(() => goalMap(goals ?? []), [goals]);
  const goalOf = (row: Row, metric: GoalMetric) => map.get(goalKey(row.scope, row.staffId, metric)) ?? null;
  const draftKey = (row: Row, metric: GoalMetric) => goalKey(row.scope, row.staffId, metric);

  const manualMetrics = PLAN_METRICS.slice(3);
  const weekKey = (index: number, key: string): GoalMetric => `week${index + 1}_${key}`;
  const planFields = rows.flatMap((row) => {
    if (row.scope === "staff" && !row.staffId) return [];
    const fields: { row: Row; key: GoalMetric; label: string; max?: number }[] =
      PLAN_METRICS.map(([key, label]) => ({ row, key, label }));
    weeks.forEach((_, index) => {
      if (row.scope === "store") {
        PUBLISH_CHANNELS.forEach(([key, label]) => fields.push({ row, key: weekKey(index, key), label }));
      } else {
        fields.push({ row, key: weekKey(index, "work"), label: "근무일정", max: 63 });
        manualMetrics.forEach(([key, label]) => fields.push({ row, key: weekKey(index, key), label }));
      }
    });
    return fields;
  });

  function startEdit(source: Map<string, number> = map) {
    const next: Record<string, string> = {};
    for (const { row, key } of planFields) {
      const id = draftKey(row, key);
      const value = (key.startsWith("week") ? map : source).get(id);
      next[id] = value === undefined ? "" : String(value);
    }
    setDraft(next);
    setEditing(true);
    setNotice(null);
  }

  async function copyPrevious() {
    try {
      const r = await fetch(`/api/goals/board?month=${prevMonth}`, { cache: "no-store" });
      const body = (await r.json()) as { ok?: boolean; goals?: GoalItem[]; message?: string };
      if (!body.ok || !Array.isArray(body.goals)) {
        setNotice({ tone: "error", text: body.message || "전월 목표를 불러오지 못했습니다." });
        return;
      }
      if (body.goals.length === 0) {
        setNotice({ tone: "error", text: `${prevMonth} 에 저장된 목표가 없습니다.` });
        return;
      }
      startEdit(goalMap(body.goals));
      setNotice({ tone: "ok", text: `${prevMonth} 목표를 입력칸에 불러왔습니다. 확인 후 저장해야 반영됩니다.` });
    } catch {
      setNotice({ tone: "error", text: "서버와 통신하지 못했습니다." });
    }
  }

  const problems: string[] = [];
  const changes: GoalChange[] = [];
  if (editing) {
    for (const { row, key, label, max } of planFields) {
      const parsed = parseGoalInput(draft[draftKey(row, key)] ?? "");
      if (parsed === undefined || (max !== undefined && parsed !== null && parsed > max)) {
        problems.push(`${row.name} ${label} 입력값을 확인해 주세요.`);
        continue;
      }
      const before = goalOf(row, key);
      if (parsed !== before) changes.push({ scope: row.scope, staffId: row.staffId, staffName: row.scope === "staff" ? row.name : "", metric: key, before, value: parsed });
    }
  }

  async function save() {
    if (problems.length || changes.length === 0) return;
    setSaving(true);
    setNotice(null);
    try {
      const r = await fetch("/api/goals/board", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month, items: changes }),
      });
      const body = (await r.json()) as { ok?: boolean; goals?: GoalItem[]; message?: string };
      if (body.ok && Array.isArray(body.goals)) {
        setGoals(body.goals);
        setEditing(false);
        setNotice({ tone: "ok", text: `목표 ${changes.length}건을 저장했습니다.` });
        void load();
      } else {
        setNotice({ tone: "error", text: body.message || "목표를 저장하지 못했습니다." });
      }
    } catch {
      setNotice({ tone: "error", text: "서버와 통신하지 못했습니다. 저장되었는지 새로고침해 확인해 주세요." });
    }
    setSaving(false);
  }

  const store = rows[0];
  const staffRows = rows.slice(1);
  const [selectedStaff, setSelectedStaff] = useState("");
  const [selectedWeek, setSelectedWeek] = useState(() => Math.max(0, weeks.findIndex((days) => days.includes(todayInKorea()))));
  const row = rows.find((item) => item.name === selectedStaff) ?? store;
  const week = weeks[selectedWeek] ?? [];
  const start = week[0] ?? period.end;
  const end = week.at(-1) ?? period.end;
  const valueOf = (subject: Row, key: GoalMetric) =>
    editing ? parseGoalInput(draft[draftKey(subject, key)] ?? "") ?? null : goalOf(subject, key);
  const count = (subject: Row, key: (typeof PLAN_METRICS)[number][0], index?: number): number | null => {
    if (key === "postpaid" || key === "dongpan") {
      return countMetrics(index === undefined ? subject.sales : inRange(subject.sales, start, end))[key];
    }
    if (key === "wired") {
      if (!wired) return null;
      const from = index === undefined ? period.start : start;
      const to = index === undefined ? period.end : end;
      return monthSummary(wired.filter((sale) => sale.receivedAt >= from && sale.receivedAt <= to &&
        (subject.scope === "store" || sale.seller === subject.name))).units;
    }
    const subjects = subject.scope === "store" ? staffRows : [subject];
    const indexes = index === undefined ? weeks.map((_, i) => i) : [index];
    const entered = subjects.flatMap((person) => indexes.map((i) => valueOf(person, weekKey(i, key)))).filter((n) => n !== null);
    return entered.length ? entered.reduce((sum, n) => sum + n, 0) : null;
  };
  const scheduleRows = (row.scope === "store" ? staffRows : [row]).filter((person) => person.staffId);
  const weights = weeks.map((dates, index) => {
    const workDates = dates.filter((date) => weekStart(addDays(date, 1)) === weekStart(date));
    if (workDates.length === 0) return 0;
    const masks = scheduleRows.map((person) => valueOf(person, weekKey(index, "work")));
    if (masks.some((mask) => mask === null)) return null;
    return masks.reduce<number>((sum, mask) => sum + dates.filter((_, day) => ((mask ?? 0) & (1 << day)) !== 0).length, 0);
  });
  const scheduleComplete = weights.every((weight) => weight !== null);
  const show = (n: number | null) => n === null ? "—" : `${formatNumber(n)}건`;
  const input = (subject: Row, key: GoalMetric, label: string) => (
    <input aria-label={label} inputMode="numeric" value={draft[draftKey(subject, key)] ?? ""}
      placeholder="미입력" disabled={saving || (subject.scope === "staff" && !subject.staffId)}
      onChange={(e) => setDraft((d) => ({ ...d, [draftKey(subject, key)]: e.target.value }))}
      className="w-20 rounded border border-line px-2 py-1 text-right" />
  );

  return (
    <div className="space-y-6">
      {loadError && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">{loadError}</p>}
      {notice && (
        <p role={notice.tone === "error" ? "alert" : "status"} className={`rounded-lg px-3 py-2 text-sm font-semibold ${notice.tone === "error" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-800"}`}>
          {notice.text}
        </p>
      )}

      <section aria-label="목표 대비 실적" className="overflow-x-auto rounded-xl border border-line bg-white">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
          <h2 className="text-sm font-bold text-ink">{sheetLabel(sheet)} 목표 대비 실적</h2>
          <span className="text-xs text-ink-muted">월 목표 · 누적 달성 · 잔여 건수</span>
          <div className="ml-auto flex gap-2">
            {!editing ? (
              <>
                <button type="button" disabled={goals === null} onClick={() => startEdit()} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">
                  목표 입력·수정
                </button>
                <button type="button" disabled={goals === null} onClick={() => void copyPrevious()} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink disabled:opacity-50">
                  전월 목표 불러오기
                </button>
              </>
            ) : (
              <>
                <button type="button" disabled={saving || problems.length > 0 || changes.length === 0} onClick={() => void save()} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-bold text-white disabled:opacity-50">
                  {saving ? "저장 중…" : `저장 (${changes.length}건 변경)`}
                </button>
                <button type="button" disabled={saving} onClick={() => setEditing(false)} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink">
                  취소
                </button>
              </>
            )}
          </div>
        </div>
        {editing && (
          <p className="border-b border-line bg-amber-50 px-4 py-2 text-xs text-amber-800">
            빈칸은 미입력, 0은 0건입니다. 매장 후불 목표는 예산관리 화면의 월 목표와 같은 값입니다.
            {problems.length > 0 && <span className="mt-1 block font-semibold text-rose-700">{problems.slice(0, 3).join(" / ")}</span>}
          </p>
        )}
        <div className="p-4">
          {wiredError && <p role="alert" className="mb-3 text-sm text-rose-700">유선 실적을 불러오지 못했습니다.</p>}
          {row.scope === "store" ? (
            <div className="overflow-x-auto rounded-lg border border-line">
              <table aria-label="매장·직원별 월 목표와 실적" className="w-full min-w-[740px] text-sm tabular-nums">
                <thead className="bg-zinc-50">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left">조회 대상</th>
                    {PLAN_METRICS.map(([key, label]) => <th key={key} scope="col" className="px-2 py-2 text-left">{label}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((person) => (
                    <tr key={person.name} className={person.scope === "store" ? "bg-zinc-50" : undefined}>
                      <th scope="row" className="px-3 py-2 text-left whitespace-nowrap">
                        {person.scope === "store" ? person.name : (
                          <button type="button" className="rounded px-1 py-2 font-bold text-brand underline underline-offset-2"
                            onClick={() => setSelectedStaff(person.name)}>{person.name}</button>
                        )}
                      </th>
                      {PLAN_METRICS.map(([key, label]) => {
                        const actual = count(person, key);
                        const goal = valueOf(person, key);
                        return <td key={key} className="px-2 py-2">
                          <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-2 gap-y-0.5 whitespace-nowrap text-xs">
                            <dt className="text-ink-sub">목표</dt>
                            <dd className="font-semibold">{editing && person.scope === "store" ? input(person, key, `${person.name} ${label} 월 목표`) : show(goal)}</dd>
                            <dt className="text-ink-sub">달성</dt><dd>{show(actual)}</dd>
                            <dt className="font-semibold text-brand">잔여</dt>
                            <dd className="font-bold text-brand">{show(actual === null ? null : achievement(goal, actual).remaining)}</dd>
                          </dl>
                        </td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className="rounded border border-line px-3 py-2 text-sm font-semibold"
                  onClick={() => setSelectedStaff("")}>← 전체 직원</button>
                <h3 className="font-bold">{row.name} 월 누적</h3>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {PLAN_METRICS.map(([key, label]) => {
                  const actual = count(row, key);
                  const goal = valueOf(row, key);
                  const remaining = actual === null ? null : achievement(goal, actual).remaining;
                  return <article key={key} className="rounded-lg border border-line p-4">
                    <h3 className="font-bold">{label}</h3>
                    <dl className="mt-2 grid grid-cols-3 gap-1 text-sm">
                      <div><dt>월 목표</dt><dd className="mt-1 font-bold">{editing ? input(row, key, `${row.name} ${label} 월 목표`) : show(goal)}</dd></div>
                      <div><dt>누적 달성</dt><dd className="mt-1 text-lg font-bold">{show(actual)}</dd></div>
                      <div><dt>잔여</dt><dd className="mt-1 text-lg font-bold text-brand">{show(remaining)}</dd></div>
                    </dl>
                  </article>;
                })}
              </div>
            </>
          )}
          <p className="mt-3 text-xs text-ink-sub">후불·동판은 개통일, 유선은 접수일 기준 상품 건수입니다. 가망고객·단골·리뷰 등록 실적은 주간 입력을 합산합니다.</p>
        </div>
      </section>

      <section className="rounded-xl border border-line bg-white p-4" aria-label="주간 목표">
        <h2 className="font-bold">주간 목표 · {row.name}</h2>
        <p className="mt-1 text-sm text-ink-sub">월 목표를 주차별 근무일수에 비례해 배분합니다. 월 목표를 모두 배분하려면 한 달 근무일정을 입력하세요.</p>
        <div className="my-3 flex flex-wrap gap-2">
          {weeks.map((days, index) => <button key={index} type="button" aria-pressed={selectedWeek === index}
            className={`rounded border px-3 py-2 text-sm ${selectedWeek === index ? "border-brand font-bold text-brand" : "border-line"}`}
            onClick={() => setSelectedWeek(index)}>{index + 1}주차{days.length > 0 && ` · ${days[0].slice(5)}~${days.at(-1)!.slice(5)}`}</button>)}
        </div>
        <div className="space-y-2">
          {scheduleRows.map((person) => {
            const key = weekKey(selectedWeek, "work");
            const id = draftKey(person, key);
            const savedMask = valueOf(person, key);
            const mask = savedMask ?? 0;
            return <fieldset key={person.name} className="flex flex-wrap gap-3 rounded border border-line px-3 py-2">
              <legend className="px-1 text-sm font-semibold">{person.name}</legend>
              {week.map((date, day) => weekStart(addDays(date, 1)) !== weekStart(date) ? null : <label key={date} className="flex items-center gap-1 text-sm">
                <input type="checkbox" checked={Boolean(mask & (1 << day))} disabled={!editing || saving || !person.staffId}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    const nextMask = checked ? mask | (1 << day) : mask & ~(1 << day);
                    setDraft((d) => ({ ...d, [id]: nextMask ? String(nextMask) : "" }));
                  }} />{date.slice(5)}
              </label>)}
              {week.some((date) => weekStart(addDays(date, 1)) === weekStart(date)) && (
                <label className="flex items-center gap-1 text-sm">
                  <input type="checkbox" checked={savedMask === 0} disabled={!editing || saving || mask !== 0}
                    onChange={(e) => {
                      const value = e.target.checked ? "0" : "";
                      setDraft((d) => ({ ...d, [id]: value }));
                    }} />근무 없음
                </label>
              )}
            </fieldset>;
          })}
        </div>
        <p className="my-3 text-sm font-semibold">선택 주 근무일 합계 {weights[selectedWeek] === null ? "미입력" : `${weights[selectedWeek]}일`}</p>
        {!scheduleComplete && <p className="mb-3 text-sm text-amber-800">한 달의 근무일정을 모두 입력하면 주간 목표가 표시됩니다. 출근일이 없는 주는 ‘근무 없음’을 체크하세요.</p>}
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {PLAN_METRICS.map(([key, label]) => <div key={key} className="rounded border border-line p-3 text-sm">
            <h3 className="font-bold">{label}</h3>
            <p className="mt-1">주간 목표 <b>{show(splitWeeklyGoal(valueOf(row, key), weights, selectedWeek))}</b></p>
            <div className="mt-1">주간 달성 {editing && row.scope === "staff" && manualMetrics.some(([metric]) => metric === key)
              ? input(row, weekKey(selectedWeek, key), `${row.name} ${label} 주간 달성`) : <b>{show(count(row, key, selectedWeek))}</b>}</div>
          </div>)}
        </div>
        {editing && row.scope === "store" && <p className="mt-2 text-xs text-ink-sub">직원 이름을 누르면 해당 직원의 등록 실적을 입력할 수 있어요.</p>}
      </section>

      <section className="rounded-xl border border-line bg-white p-4" aria-label="점장 발행 실적">
        <h2 className="font-bold">점장 발행 실적</h2>
        <p className="mt-1 text-sm text-ink-sub">월·수·금 블로그·스레드 글 발행 · 화·목 인스타·네이버 클립 숏폼 제작 및 발행</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {PUBLISH_CHANNELS.map(([key, label]) => {
            const recorded = weeks.map((_, index) => valueOf(store, weekKey(index, key))).filter((n) => n !== null);
            return <div key={key} className="rounded border border-line p-3 text-sm">
              <h3 className="font-bold">{label}</h3>
              <p className="mt-1">월 누적 <b className="text-lg">{show(recorded.length ? recorded.reduce((sum, n) => sum + n, 0) : null)}</b></p>
              <div className="mt-1">{selectedWeek + 1}주차 발행 {editing
                ? input(store, weekKey(selectedWeek, key), `${label} 주간 발행 건수`)
                : show(valueOf(store, weekKey(selectedWeek, key)))}</div>
            </div>;
          })}
        </div>
      </section>

      <section aria-label="직원별 예산" className="overflow-x-auto rounded-xl border border-line bg-white">
        <h2 className="border-b border-line px-4 py-3 text-sm font-bold text-ink">{sheetLabel(sheet)} 직원별 예산 (직원 실적관리와 같은 기준)</h2>
        <table className="w-full min-w-[640px] text-sm tabular-nums">
          <thead className="bg-zinc-50 text-xs text-ink-sub">
            <tr>
              <th scope="col" className="px-3 py-2.5 text-left font-semibold">대상</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">확보 (고혜확보)</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">사용 (고혜사용)</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">현금잔여 (AB)</th>
              <th scope="col" className="px-3 py-2.5 text-right font-semibold">최종 잔여</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((row) => {
              const b = budgetTotals(row.sales);
              return (
                <tr key={`b-${row.name}`}>
                  <th scope="row" className="px-3 py-2.5 text-left font-semibold text-ink">{row.name}</th>
                  <td className="px-3 py-2.5 text-right">{formatNumber(b.secured)}원</td>
                  <td className="px-3 py-2.5 text-right">{formatNumber(b.used)}원</td>
                  <td className={`px-3 py-2.5 text-right ${b.cash < 0 ? "text-rose-600" : ""}`}>{formatNumber(b.cash)}원</td>
                  <td className={`px-3 py-2.5 text-right font-semibold ${b.remaining < 0 ? "text-rose-600" : "text-ink"}`}>{formatNumber(b.remaining)}원</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
