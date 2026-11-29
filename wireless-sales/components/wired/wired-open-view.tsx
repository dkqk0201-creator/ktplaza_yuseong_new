"use client";

import { useMemo, useState } from "react";
import { changeWired } from "@/lib/wired/api";
import { OPEN_STATE_LABEL, applyFilter, isOverdue, openState, type OpenState } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";
import { EmptyBox } from "@/components/work-ui";
import { putWiredSale } from "@/components/wired/use-wired-sales";
import { OpenBadge, PeriodFilter, ProductBadges, SaleDetailDialog, SumTile, WiredGate, lineText, md, usePeriod } from "@/components/wired/wired-common";

/*
 * 유선 개통관리: 개통 예정 / 개통 확인 필요(예정일이 오늘이거나 지났는데 완료 체크 안 됨) / 개통 완료.
 * 날짜가 지나도 자동으로 완료 처리하지 않는다 — 점장이 확인 후 체크. 해제도 가능, 완료·해제·예정일 변경은 이력에 남는다.
 */
export function WiredOpenView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

type View = "all" | OpenState;

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today, "all");
  const [view, setView] = useState<View>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const base = useMemo(() => applyFilter(sales, p.filter), [sales, p.filter]);
  const counts = useMemo(() => {
    const c = { all: base.length, scheduled: 0, check: 0, done: 0 };
    for (const s of base) c[openState(s, today)] += 1;
    return c;
  }, [base, today]);
  const rows = useMemo(
    () =>
      base
        .filter((s) => view === "all" || openState(s, today) === view)
        .sort((a, b) => {
          // 확인 필요(오래된 것부터) → 예정 → 완료
          const rank = (s: WiredSale) => ({ check: 0, scheduled: 1, done: 2 })[openState(s, today)];
          return rank(a) - rank(b) || a.scheduledAt.localeCompare(b.scheduledAt) || a.receivedAt.localeCompare(b.receivedAt);
        }),
    [base, view, today],
  );

  async function toggle(s: WiredSale) {
    const done = !s.opened;
    const q = done
      ? `${s.customer} (${s.products.join("+")}) 개통 완료로 체크할까요?\n개통 예정일 ${s.scheduledAt} · 이 판매 예산은 확정예산으로 바뀝니다.`
      : `${s.customer} 개통 완료 체크를 해제할까요?\n(${s.openedAt} 완료 처리) · 이 판매 예산은 예정예산으로 돌아갑니다.`;
    if (!window.confirm(q)) return;
    setBusyId(s.id);
    const r = await changeWired({ op: "open", id: s.id, version: s.version, done });
    setBusyId(null);
    if (r.ok) {
      putWiredSale(r.sale);
      setMsg({ ok: true, text: `${s.customer}: ${done ? "개통 완료" : "개통 완료 해제"}` });
    } else setMsg({ ok: false, text: r.message });
  }

  async function reschedule(s: WiredSale) {
    const date = dates[s.id];
    if (!date || date === s.scheduledAt) return;
    if (!window.confirm(`${s.customer} 개통 예정일을 ${s.scheduledAt} → ${date} 로 바꿀까요?`)) return;
    setBusyId(s.id);
    const r = await changeWired({ op: "schedule", id: s.id, version: s.version, date });
    setBusyId(null);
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
        <SumTile label="전체 접수" value={`${counts.all}건`} active={view === "all"} onClick={() => setView("all")} />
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
        <span className="text-xs text-ink-muted">날짜가 지나도 자동 완료되지 않습니다. 실제 개통을 확인한 뒤 체크해 주세요.</span>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mb-3 rounded-lg px-4 py-2 text-sm font-semibold ${msg.ok ? "border border-emerald-200 bg-emerald-50 text-emerald-800" : "border border-rose-200 bg-rose-50 text-rose-700"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
      {rows.length === 0 ? (
        <EmptyBox text={view === "check" ? "개통 확인이 필요한 고객이 없습니다." : "조건에 맞는 유선 판매가 없습니다."} />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full min-w-[1120px] text-sm">
            <thead className="bg-zinc-50 text-xs text-ink-sub">
              <tr>
                {["개통 완료", "고객명", "접속번호", "판매자", "상품", "접수일", "개통 예정일", "요금제", "진행 상태", "이력"].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2.5 text-left font-semibold whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {rows.map((s) => {
                const overdue = isOverdue(s, today);
                const st = openState(s, today);
                return (
                  <tr key={s.id} className={overdue ? "bg-rose-50" : st === "check" ? "bg-amber-50/60" : undefined}>
                    <td className="px-3 py-2.5">
                      <label className="flex items-center gap-1.5 text-xs font-semibold">
                        <input type="checkbox" aria-label={`${s.customer} 개통 완료`} checked={s.opened} disabled={busyId === s.id} onChange={() => void toggle(s)} className="h-4 w-4" />
                        {s.opened ? "완료" : "미완료"}
                      </label>
                      {s.opened && <span className="block text-[10px] text-ink-muted">{s.openedAt.slice(5, 16)}</span>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{s.customer}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{lineText(s.line)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{s.seller}</td>
                    <td className="px-3 py-2.5"><ProductBadges products={s.products} /></td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{md(s.receivedAt)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={overdue ? "font-bold text-rose-700" : ""}>{s.scheduledAt}</span>
                      {!s.opened && (
                        <span className="mt-1 flex items-center gap-1">
                          <input type="date" aria-label={`${s.customer} 개통 예정일 변경`} min={s.receivedAt} value={dates[s.id] ?? s.scheduledAt} onChange={(e) => setDates({ ...dates, [s.id]: e.target.value })} className="h-7 rounded border border-line px-1 text-xs" />
                          {dates[s.id] && dates[s.id] !== s.scheduledAt && (
                            <button type="button" disabled={busyId === s.id} onClick={() => void reschedule(s)} className="rounded bg-brand px-2 py-1 text-[11px] font-semibold text-white">
                              변경
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                    <td className="max-w-[12rem] truncate px-3 py-2.5" title={s.plan}>{s.plan || <span className="text-ink-muted">미입력</span>}</td>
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
