"use client";

import { useMemo, useState } from "react";
import { changeWired, newRequestId } from "@/lib/wired/api";
import { OPEN_STATE_LABEL, applyFilter, lineLabel, unitActivationDate, unitsIn, unitsOf, type OpenState, type WiredFilter, type WiredUnit } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";
import { EmptyBox } from "@/components/work-ui";
import { putWiredSale } from "@/components/wired/use-wired-sales";
import { OpenBadge, PeriodFilter, SaleDetailDialog, SaleTypeBadge, SumTile, WiredGate, daysLate, lineText, md, usePeriod } from "@/components/wired/wired-common";

export function WiredOpenView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

type View = "all" | OpenState;

/** 같은 접수 안에서 개통 체크를 공유하는 상품 묶음. */
interface Row {
  key: string;
  sale: WiredSale;
  units: WiredUnit[];
  state: OpenState;
  group: "standard" | "gtt" | "legacy";
}

function rowsOf(sales: readonly WiredSale[], today: string, f: Pick<WiredFilter, "saleType">): Row[] {
  const out: Row[] = [];
  for (const s of sales) {
    const visible = unitsIn(s, f);
    const targets = unitsOf(s).filter((unit) => unit.target);
    if (s.lines.length === 0) {
      if (f.saleType && visible.length === 0) continue;
      out.push({ key: s.id, sale: s, units: visible, group: "legacy",
        state: s.opened ? "done" : s.scheduledAt <= today ? "check" : "scheduled" });
      continue;
    }
    for (const group of ["standard", "gtt"] as const) {
      const units = targets.filter((unit) => (unit.product === "GTT") === (group === "gtt"));
      if (!units.some((unit) => visible.some((shown) => shown.key === unit.key))) continue;
      const state = units.every((unit) => unit.opened) ? "done" : s.scheduledAt <= today ? "check" : "scheduled";
      out.push({ key: s.id + ":" + group, sale: s, units, state, group });
    }
  }
  return out;
}

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today, "all");
  const [view, setView] = useState<View>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const base = useMemo(() => rowsOf(applyFilter(sales, p.filter), today, p.filter).filter((r) => !p.filter.product || r.units.some((u) => u.product === p.filter.product)), [sales, p.filter, today]);
  const counts = useMemo(() => {
    const c = { all: base.length, scheduled: 0, check: 0, done: 0 };
    for (const r of base) c[r.state] += 1;
    return c;
  }, [base]);
  const rows = useMemo(
    () =>
      base
        .filter((r) => view === "all" || r.state === view)
        .sort((a, b) => {
          // 확인 필요(오래된 것부터) → 예정 → 완료, 같은 고객의 상품은 번호 순
          const rank = (r: Row) => ({ check: 0, scheduled: 1, done: 2 })[r.state];
          return (
            rank(a) - rank(b) ||
            a.sale.scheduledAt.localeCompare(b.sale.scheduledAt) ||
            a.sale.receivedAt.localeCompare(b.sale.receivedAt) ||
            a.sale.id.localeCompare(b.sale.id) ||
            (a.units[0]?.line?.no ?? 0) - (b.units[0]?.line?.no ?? 0)
          );
        }),
    [base, view],
  );

  async function toggle(r: Row) {
    const s = r.sale;
    const done = r.state !== "done";
    const products = (r.group === "legacy" ? s.products : r.units.map((unit) => unit.product)).join(" · ");
    const what = `${s.customer} · ${products}`;
    const selected = new Set(r.units.map((unit) => unit.key));
    const allAfter = done && unitsOf(s).every((unit) => !unit.target || selected.has(unit.key) || unit.opened);
    const budgetNote = allAfter ? "개통 대상 상품이 모두 완료되어 예산이 확정됩니다." : "예산은 예정예산 상태입니다.";
    const q = done ? `${what}\n개통예정일 ${s.scheduledAt}에 개통 완료로 체크할까요?\n${budgetNote}`
      : `${what}\n개통 완료 체크를 해제할까요?\n${budgetNote}`;
    if (!window.confirm(q)) return;
    setBusyKey(r.key);
    const res = r.group === "legacy"
      ? await changeWired({ op: "open", id: s.id, version: s.version, done })
      : await changeWired({ op: "groupOpen", id: s.id, version: s.version, requestId: newRequestId(), group: r.group, done,
          lines: r.units.flatMap(({ line }) => line ? [{ id: line.id, version: line.version }] : []),
        });
    setBusyKey(null);
    if (res.ok) {
      putWiredSale(res.sale);
      setMsg({ ok: true, text: `${what}: ${done ? "개통 완료" : "개통 완료 해제"}` });
    } else setMsg({ ok: false, text: res.message });
  }

  async function reschedule(s: WiredSale) {
    const date = dates[s.id];
    if (!date || date === s.scheduledAt) return;
    if (!window.confirm(`${s.customer} 개통 예정일을 ${s.scheduledAt} → ${date} 로 바꿀까요?\n(이 고객의 모든 상품에 적용)`)) return;
    setBusyKey(s.id);
    const r = await changeWired({ op: "schedule", id: s.id, version: s.version, date });
    setBusyKey(null);
    if (r.ok) {
      putWiredSale(r.sale);
      setDates((cur) => {
        const next = { ...cur };
        delete next[s.id];
        return next;
      });
      setMsg({ ok: true, text: `${s.customer}: 개통 예정일 ${date}` });
    } else setMsg({ ok: false, text: r.message });
  }

  const detail = openId ? sales.find((s) => s.id === openId) : undefined;
  return (
    <>
      <PeriodFilter p={p} sales={sales} />
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <SumTile label="전체 (개통 체크 단위)" value={`${counts.all}건`} active={view === "all"} onClick={() => setView("all")} />
        <SumTile label={OPEN_STATE_LABEL.scheduled} value={`${counts.scheduled}건`} active={view === "scheduled"} onClick={() => setView("scheduled")} />
        <SumTile label={OPEN_STATE_LABEL.check} value={`${counts.check}건`} tone={counts.check ? "warn" : "default"} active={view === "check"} onClick={() => setView("check")} note="예정일이 오늘이거나 지났는데 미완료" />
        <SumTile label={OPEN_STATE_LABEL.done} value={`${counts.done}건`} tone="plus" active={view === "done"} onClick={() => setView("done")} />
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setView("check")} className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-sm font-semibold text-rose-700">
          개통 확인 필요만 조회 ({counts.check})
        </button>
        {view !== "all" && (
          <button type="button" onClick={() => setView("all")} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink-sub">
            전체 보기
          </button>
        )}
        <span className="text-xs text-ink-muted">같은 접수의 인터넷·TV·추가TV는 함께 체크하고 GTT는 따로 체크합니다. 완료를 확인하면 개통예정일을 개통일로 기록합니다. 개통 대상 상품이 모두 완료되면 예산이 확정됩니다.</span>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mb-3 rounded-lg px-4 py-2 text-sm font-semibold ${msg.ok ? "border border-emerald-200 bg-emerald-50 text-emerald-800" : "border border-rose-200 bg-rose-50 text-rose-700"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
      {rows.length === 0 ? (
        <EmptyBox text={view === "check" ? "개통 확인이 필요한 상품이 없습니다." : "조건에 맞는 유선 판매가 없습니다."} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full min-w-[1180px] text-sm">
            <thead className="bg-zinc-50 text-xs text-ink-sub">
              <tr>
                {["개통 완료", "판매번호", "상품", "요금제", "고객명", "접속번호", "판매자", "접수일", "개통 예정일", "고객 진행", "이력"].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {rows.map((r) => {
                const s = r.sale;
                const lines = r.units.flatMap(({ line }) => line ? [line] : []);
                const products = r.group === "legacy" ? s.products : r.units.map((unit) => unit.product);
                const plans = lines.length ? lines.map((line) => line.plan).filter(Boolean).join(" · ") : s.plan;
                const opened = r.state === "done";
                const openedDates = [...new Set(r.units.map(unitActivationDate))].join(" · ") || s.scheduledAt;
                const partial = !opened && r.units.some((unit) => unit.opened);
                const late = !opened ? daysLate(s.scheduledAt, today) : 0;
                return (
                  <tr key={r.key} className={late > 0 ? "bg-rose-50" : r.state === "check" ? "bg-amber-50/60" : undefined}>
                    <td className="px-3 py-2.5">
                      <label className="flex items-center gap-1.5 text-xs font-semibold">
                        <input type="checkbox" aria-label={`${s.customer} ${products.join(" · ")} 개통 완료`} checked={opened} disabled={busyKey !== null} onChange={() => void toggle(r)} className="h-4 w-4" />
                        {opened ? "완료" : partial ? "일부 완료" : "미완료"}
                      </label>
                      {opened && <span className="block text-[10px] text-ink-muted">{openedDates}</span>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {lines.length ? lines.map((line) => <span key={line.id} className="block">{lineLabel(line)}</span>)
                        : <><SaleTypeBadge type={s.saleType} /> <span className="text-xs text-ink-muted">번호 없음</span></>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{products.join(" · ")}</td>
                    <td className="max-w-[12rem] truncate px-3 py-2.5" title={plans}>{plans || <span className="text-ink-muted">미입력</span>}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{s.customer}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{lineText(s.line)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{s.seller}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{md(s.receivedAt)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={late > 0 ? "font-bold text-rose-700" : ""}>{s.scheduledAt}</span>
                      {late > 0 && <span className="ml-1 text-[11px] font-bold text-rose-700">{late}일 지남</span>}
                      {!s.opened && (
                        <span className="mt-1 flex items-center gap-1">
                          <input type="date" aria-label={`${s.customer} 개통 예정일 변경`} min={s.receivedAt} value={dates[s.id] ?? s.scheduledAt} onChange={(e) => setDates({ ...dates, [s.id]: e.target.value })} className="h-7 rounded border border-line px-1 text-xs" />
                          {dates[s.id] && dates[s.id] !== s.scheduledAt && (
                            <button type="button" disabled={busyKey !== null} onClick={() => void reschedule(s)} className="rounded bg-brand px-2 py-1 text-[11px] font-semibold text-white">
                              변경
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5"><OpenBadge sale={s} today={today} /></td>
                    <td className="px-3 py-2.5">
                      <button type="button" onClick={() => setOpenId(s.id)} className="rounded border border-line px-2 py-1 text-xs font-semibold text-ink-sub">보기</button>
                    </td>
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
