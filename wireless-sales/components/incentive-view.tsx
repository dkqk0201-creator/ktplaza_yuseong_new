"use client";

import styles from "./incentive-view.module.css";
import { Fragment, useEffect, useState } from "react";
import { formatNumber } from "@/lib/format";
import { previousMonth } from "@/lib/month-sheet";
import {
  INCENTIVE_BUDGETS, INCENTIVE_METRICS, incentiveExclusionError, incentiveManagerRate, incentivePayouts, wirelessExclusionLimit,
  type IncentiveRow, type IncentiveSettings,
} from "@/lib/incentive";

type LoadedMonth = {
  settings: IncentiveSettings;
  revision: string | null;
  rows: IncentiveRow[];
  unmatched: number;
  invalidWired: number;
};
const field = "mt-1 block w-full rounded-lg border border-line bg-white px-3 py-2 tabular-nums";

function sumEntered(amounts: (number | null)[]): number | null {
  return amounts.some((amount) => amount !== null)
    ? amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0)
    : null;
}

function payoutText(amount: number | null): string {
  return amount === null ? "—" : `${formatNumber(amount)}원`;
}

export function IncentiveView({ currentMonth }: { currentMonth: string }) {
  const [month, setMonth] = useState(currentMonth);
  const months = [currentMonth];
  for (let i = 1; i < 12; i++) months.push(previousMonth(months[i - 1]));
  return (
    <div className="space-y-4">
      <label className="block max-w-48 text-sm font-semibold">
        정산월
        <select className={field} value={month} onChange={(e) => setMonth(e.target.value)}>
          {months.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </label>
      <IncentiveMonth key={month} month={month} />
    </div>
  );
}

function IncentiveMonth({ month }: { month: string }) {
  const [data, setData] = useState<LoadedMonth | null>(null);
  const [settings, setSettings] = useState<IncentiveSettings | null>(null);
  const [message, setMessage] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/incentive?month=${month}`, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.message || "인센 데이터를 불러오지 못했습니다.");
        if (!controller.signal.aborted) {
          setData(result);
          setSettings(result.settings);
        }
      } catch (error) {
        if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "조회에 실패했습니다.");
      }
    }
    void load();
    return () => controller.abort();
  }, [month, reload]);

  function refresh() {
    setEditing(false);
    setMessage("");
    setData(null);
    setSettings(null);
    setReload((value) => value + 1);
  }

  if (!data || !settings) {
    return message
      ? <p role="alert">{message} <button type="button" className="underline" onClick={refresh}>다시 조회</button></p>
      : <p role="status">월별 실적과 설정을 불러오는 중입니다.</p>;
  }

  const { scores, staffScore, payouts } = incentivePayouts(data.rows, settings);
  const incomplete = data.unmatched > 0 || data.invalidWired > 0;
  const canEdit = data.revision === null || editing;
  const budgetTotals = payouts.map((payout) =>
    incomplete || !payout ? null : payout.amounts.reduce((sum, amount) => sum + amount, 0),
  );
  const rate = incentiveManagerRate(settings.budgets);
  const additionTotal = Object.values(settings.additions).reduce((sum, entry) => sum + entry.amount, 0);
  const exclusionError = incentiveExclusionError(settings);
  const changed = JSON.stringify(data.settings) !== JSON.stringify(settings);

  async function save() {
    if (!data || !settings || !canEdit || saving || exclusionError || (!changed && data.revision !== null)) return;
    setSaving(true);
    setMessage("");
    try {
      const response = await fetch("/api/incentive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ month, revision: data.revision, settings }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.message || "저장하지 못했습니다.");
      setData({ ...data, revision: result.revision, settings: result.settings });
      setSettings(result.settings);
      setEditing(false);
      setMessage(`${month} 포인트와 예산을 저장했습니다.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "저장에 실패했습니다.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <form id="incentive-settings" className="space-y-4 rounded-xl border border-line bg-white p-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <fieldset disabled={saving} className="grid gap-3 sm:grid-cols-3">
          <legend className="mb-2 font-bold">지급 예산</legend>
          {INCENTIVE_BUDGETS.map(([key, label]) => (
            <label key={key} className="text-sm">
              {label} (원)
              <input className={field} type="number" min="0" max="1000000000" step="1"
                readOnly={!canEdit}
                value={settings.budgets[key] ?? ""}
                onChange={(e) => {
                  const value = e.target.value === "" ? null : e.target.valueAsNumber;
                  setSettings({ ...settings, budgets: { ...settings.budgets, [key]: value } });
                }} />
            </label>
          ))}
          <label className="text-sm">
            무선 제외금액 (원)
            <input className={field} type="number" min="0" max={wirelessExclusionLimit(settings.budgets)} step="1"
              readOnly={!canEdit} value={settings.wirelessExcluded || ""}
              onChange={(e) => setSettings({ ...settings, wirelessExcluded: e.target.value === "" ? 0 : e.target.valueAsNumber })} />
          </label>
          <p className="self-end text-sm text-ink-sub sm:col-span-2">
            점장 {rate}% · 무선 직원 포인트 배분액 {payoutText(settings.budgets.wireless === null || exclusionError ? null : wirelessExclusionLimit(settings.budgets) - settings.wirelessExcluded)}
          </p>
        </fieldset>
        {settings.wirelessExcluded > 0 && !exclusionError && (
          <p className="text-xs text-ink-sub">
            무선 제외금액 {formatNumber(settings.wirelessExcluded)}원 · 추가금액 {formatNumber(additionTotal)}원 · 미지정 {formatNumber(settings.wirelessExcluded - additionTotal)}원
          </p>
        )}
        {exclusionError && <p role="alert" className="text-sm font-medium text-rose-700">{exclusionError}</p>}
        <fieldset disabled={saving} className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <legend className="mb-2 font-bold">건당 포인트</legend>
          {INCENTIVE_METRICS.map(([key, label]) => (
            <label key={key} className="text-sm">
              {label} (P)
              <input className={field} type="number" min="0" max="1000" step="0.01"
                readOnly={!canEdit}
                value={settings.points[key] === null ? "" : settings.points[key] / 100}
                onChange={(e) => {
                  const value = e.target.value === "" ? null : Math.round(e.target.valueAsNumber * 100);
                  setSettings({ ...settings, points: { ...settings.points, [key]: value } });
                }} />
            </label>
          ))}
        </fieldset>
        <p className="text-xs text-ink-sub">포인트를 모두 입력하면 지급액이 계산됩니다. 적용하지 않는 항목은 0을 입력하세요. 새 월에는 이전에 저장한 포인트를 불러옵니다.</p>
        <div className="flex flex-wrap items-center gap-3">
          {canEdit ? (
            <>
              <button type="submit" disabled={saving || !!exclusionError || (!changed && data.revision !== null)} className="rounded-lg bg-brand px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                {saving ? "저장 중…" : "월 설정 저장"}
              </button>
              {editing && (
                <button type="button" disabled={saving} onClick={() => {
                  setSettings(data.settings);
                  setEditing(false);
                  setMessage("");
                }} className="rounded-lg border border-line px-4 py-2 text-sm">수정 취소</button>
              )}
            </>
          ) : (
            <button type="button" onClick={() => {
              setEditing(true);
              setMessage("");
            }} className="rounded-lg bg-brand px-4 py-2 text-sm font-bold text-white">월 설정 수정</button>
          )}
          <button type="button" disabled={saving} onClick={() => {
            if (!changed || window.confirm("저장하지 않은 입력을 버리고 다시 조회할까요?")) refresh();
          }} className="rounded-lg border border-line px-4 py-2 text-sm">실적 다시 조회</button>
          {message && <p role="status" className="text-sm">{message}</p>}
        </div>
      </form>

      {incomplete && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm">
        직원명 미확인 {data.unmatched}건, 읽을 수 없는 유선 내역 {data.invalidWired}건이 있습니다. 원본을 확인한 뒤 실적을 다시 조회하세요.
      </p>}
      <div className={`${styles.results} rounded-xl border border-line bg-white`}>
        <table className={`${styles.table} w-full text-right text-sm tabular-nums`}>
          <caption className="p-4 text-left font-bold">
            직원별 실적 및 지급 예상액
            {!incomplete && budgetTotals.some((amount) => amount !== null) && INCENTIVE_BUDGETS.some(([key]) => settings.budgets[key] === null) && (
              <span className="mt-1 block text-xs font-normal text-ink-sub">지급 합계에는 입력한 예산에서 배분한 금액과 추가금액이 포함됩니다.</span>
            )}
          </caption>
          <colgroup>
            <col className={styles.staffColumn} />
            <col span={INCENTIVE_METRICS.length} className={styles.metricColumn} />
            <col className={styles.pointsColumn} />
            <col span={INCENTIVE_BUDGETS.length + 2} />
          </colgroup>
          <thead className="bg-zinc-50">
            <tr>
              <th scope="col" className="text-left">직원</th>
              {INCENTIVE_METRICS.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
              <th scope="col">배분 포인트</th>
              {INCENTIVE_BUDGETS.map(([key, label]) => (
                <Fragment key={key}>
                  <th scope="col">{label}</th>
                  {key === "wireless" && <th scope="col">추가금액</th>}
                </Fragment>
              ))}
              <th scope="col">지급 합계</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row, index) => {
              const amounts = payouts.map((payout) => incomplete ? null : payout?.amounts[index] ?? null);
              const addition = settings.additions[row.id] ?? { amount: 0, policy: "" };
              const total = incomplete || exclusionError ? null : sumEntered([...amounts, addition.amount || null]);
              function setAddition(next: typeof addition) {
                if (!settings) return;
                const additions = { ...settings.additions };
                if (next.amount || next.policy) additions[row.id] = next;
                else delete additions[row.id];
                setSettings({ ...settings, additions });
              }
              return (
                <tr key={row.id} className="border-t border-line">
                  <th scope="row" className="text-left">{row.name}{row.manager ? ` (점장 ${rate}%)` : ""}</th>
                  {INCENTIVE_METRICS.map(([key, label]) => <td key={key} data-label={label}>{formatNumber(row.counts[key])}</td>)}
                  <td data-label="배분 포인트">{row.manager ? "—" : formatNumber(scores[index] / 100)}</td>
                  {amounts.map((amount, i) => {
                    const key = INCENTIVE_BUDGETS[i][0];
                    return (
                      <Fragment key={key}>
                        <td data-label={INCENTIVE_BUDGETS[i][1]}>{payoutText(amount)}</td>
                        {key === "wireless" && (
                          <td data-label="추가금액">
                            <div className={styles.addition}>
                              <input form="incentive-settings" type="number" min="0" max={settings.wirelessExcluded} step="1"
                                aria-label={`${row.name} 추가금액`} readOnly={!canEdit || saving}
                                className="rounded border border-line px-2 py-1 text-right"
                                style={{ display: "block", boxSizing: "border-box", width: "100%" }}
                                value={addition.amount || ""} placeholder="0"
                                onChange={(e) => setAddition({ ...addition, amount: e.target.value === "" ? 0 : e.target.valueAsNumber })} />
                              <input form="incentive-settings" aria-label={`${row.name} 정책명`} maxLength={100}
                                readOnly={!canEdit || saving} placeholder="정책명"
                                className="rounded border border-line px-2 py-1 text-xs"
                                style={{ display: "block", boxSizing: "border-box", width: "100%", marginTop: 4 }}
                                value={addition.policy}
                                onChange={(e) => setAddition({ ...addition, policy: e.target.value })} />
                            </div>
                          </td>
                        )}
                      </Fragment>
                    );
                  })}
                  <td className="font-semibold" data-label="지급 합계">{payoutText(total)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t border-line bg-zinc-50">
            {!incomplete && payouts.some((payout) => payout && payout.unallocated > 0) && (
              <tr>
                <th scope="row" colSpan={10} className="text-left">직원 포인트 0점으로 미배분</th>
                {payouts.map((payout, i) => (
                  <Fragment key={INCENTIVE_BUDGETS[i][0]}>
                    <td data-label={INCENTIVE_BUDGETS[i][1]}>{payoutText(payout?.unallocated ?? null)}</td>
                    {INCENTIVE_BUDGETS[i][0] === "wireless" && <td />}
                  </Fragment>
                ))}
                <td />
              </tr>
            )}
            <tr className="border-t border-line font-bold">
              <th scope="row" className="text-left">전체 합계</th>
              {INCENTIVE_METRICS.map(([key, label]) => (
                <td key={key} data-label={label}>{formatNumber(data.rows.reduce((sum, row) => sum + row.counts[key], 0))}</td>
              ))}
              <td data-label="배분 포인트">{formatNumber(staffScore / 100)}</td>
              {budgetTotals.map((amount, i) => (
                <Fragment key={INCENTIVE_BUDGETS[i][0]}>
                  <td data-label={INCENTIVE_BUDGETS[i][1]}>{payoutText(amount)}</td>
                  {INCENTIVE_BUDGETS[i][0] === "wireless" && <td data-label="추가금액">{payoutText(incomplete || exclusionError ? null : additionTotal || null)}</td>}
                </Fragment>
              ))}
              <td data-label="지급 합계">{payoutText(incomplete || exclusionError ? null : sumEntered([...budgetTotals, additionTotal || null]))}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}
