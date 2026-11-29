"use client";

import { useMemo, useState } from "react";
import { changeWired } from "@/lib/wired/api";
import { OPEN_STATE_LABEL, applyFilter, lineLabel, unitOpenState, unitsIn, unitsOf, type OpenState, type WiredFilter, type WiredUnit } from "@/lib/wired/calc";
import type { WiredSale } from "@/lib/wired/types";
import { EmptyBox } from "@/components/work-ui";
import { putWiredSale } from "@/components/wired/use-wired-sales";
import { OpenBadge, PeriodFilter, SaleDetailDialog, SaleTypeBadge, SumTile, WiredGate, daysLate, lineText, md, usePeriod } from "@/components/wired/wired-common";

/*
 * 유선 개통관리 (2차: 상품별). 고객 1명이 인터넷·TV·GTT 를 함께 접수해도 상품마다 개통 날짜가 다를 수 있어
 * 상품별 판매(판매번호)마다 개통 완료를 따로 체크한다.
 *   개통 예정 / 개통 확인 필요(접수의 개통 예정일이 오늘이거나 지났는데 미완료) / 개통 완료
 *   예산: 접수의 모든 상품이 완료되면 확정예산, 하나라도 남으면 예정예산 (상품별 금액 배분 정보가 없어 나누지 않음)
 * 날짜가 지나도 자동으로 완료 처리하지 않는다 — 점장이 확인 후 체크. 해제도 가능, 완료·해제·예정일 변경은 이력에 남는다.
 * 1차에 등록된 접수(상품 행 없음)는 접수 단위로 한 줄 (번호 없음).
 * 3차: 개통관리 대상 = 순신규 모든 상품 + 약정갱신 GTT. 약정갱신 인터넷·TV(·추가TV)는 재약정이라 목록에서 뺀다
 *      (판매번호·상품별 실적·예산·이력은 그대로 — 화면에서만 제외). GTT 없는 약정갱신은 이 목록에 나오지 않는다.
 */
export function WiredOpenView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

type View = "all" | OpenState;

/** 화면 줄: 상품 행 1개 또는 1차 접수 1건 */
interface Row {
  key: string;
  sale: WiredSale;
  units: WiredUnit[];
  state: OpenState;
}

function rowsOf(sales: readonly WiredSale[], today: string, f: Pick<WiredFilter, "saleType">): Row[] {
  const out: Row[] = [];
  for (const s of sales) {
    // 판매구분 필터는 상품별 기준 (약정갱신 보고의 GTT 는 순신규 상품)
    const units = unitsIn(s, f);
    if (units.length > 0 && units[0].line) {
      for (const u of units) if (u.target) out.push({ key: u.key, sale: s, units: [u], state: unitOpenState(u, today) });
    }
    else out.push({ key: s.id, sale: s, units, state: units[0] ? unitOpenState(units[0], today) : s.opened ? "done" : s.scheduledAt <= today ? "check" : "scheduled" });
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
    const u = r.units[0];
    const line = u?.line ?? null;
    const done = !(line ? line.opened : s.opened);
    const what = line ? `${s.customer} · ${lineLabel(line)} ${line.product}` : `${s.customer} (${s.products.join("+")})`;
    const others = line ? unitsOf(s).filter((x) => x.target && x.line && x.line.id !== line.id).map((x) => x.line!) : [];
    const allAfter = line ? done && others.every((l) => l.opened) : done;
    const budgetNote = line
      ? allAfter
        ? "이 고객의 개통 대상 상품이 모두 개통 완료되어 예산이 확정예산으로 바뀝니다."
        : done
          ? `이 고객의 다른 상품 ${others.filter((l) => !l.opened).length}개가 아직 미완료라 예산은 예정예산으로 남습니다.`
          : "이 고객의 예산은 예정예산으로 돌아갑니다."
      : done
        ? "이 판매 예산은 확정예산으로 바뀝니다."
        : "이 판매 예산은 예정예산으로 돌아갑니다.";
    const q = done ? `${what}\n개통 완료로 체크할까요? (개통 예정일 ${s.scheduledAt})\n${budgetNote}` : `${what}\n개통 완료 체크를 해제할까요?\n${budgetNote}`;
    if (!window.confirm(q)) return;
    setBusyKey(r.key);
    const res = line ? await changeWired({ op: "lineOpen", id: s.id, lineId: line.id, version: line.version, done }) : await changeWired({ op: "open", id: s.id, version: s.version, done });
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
        <SumTile label="전체 (상품별)" value={`${counts.all}건`} active={view === "all"} onClick={() => setView("all")} />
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
        <span className="text-xs text-ink-muted">상품마다 따로 체크합니다 (약정갱신은 GTT 만 — 인터넷·TV 재약정은 개통관리 대상 아님). 날짜가 지나도 자동 완료되지 않습니다. 고객의 개통 대상 상품이 모두 완료되면 예산이 확정됩니다.</span>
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
                const u = r.units[0];
                const line = u?.line ?? null;
                const opened = line ? line.opened : s.opened;
                const late = !opened ? daysLate(s.scheduledAt, today) : 0;
                return (
                  <tr key={r.key} className={late > 0 ? "bg-rose-50" : r.state === "check" ? "bg-amber-50/60" : undefined}>
                    <td className="px-3 py-2.5">
                      <label className="flex items-center gap-1.5 text-xs font-semibold">
                        <input type="checkbox" aria-label={`${s.customer} ${line ? `${lineLabel(line)} ${line.product}` : ""} 개통 완료`} checked={opened} disabled={busyKey === r.key} onChange={() => void toggle(r)} className="h-4 w-4" />
                        {opened ? "완료" : "미완료"}
                      </label>
                      {opened && <span className="block text-[10px] text-ink-muted">{(line ? line.openedAt : s.openedAt).slice(5, 16)}</span>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <SaleTypeBadge type={line ? line.saleType : s.saleType} /> <span className="font-semibold">{line ? `No.${line.no}` : <span className="text-xs text-ink-muted">번호 없음</span>}</span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{line ? line.product : s.products.join(", ")}</td>
                    <td className="max-w-[12rem] truncate px-3 py-2.5" title={line ? line.plan : s.plan}>{(line ? line.plan : s.plan) || <span className="text-ink-muted">미입력</span>}</td>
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
                            <button type="button" disabled={busyKey === s.id} onClick={() => void reschedule(s)} className="rounded bg-brand px-2 py-1 text-[11px] font-semibold text-white">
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
