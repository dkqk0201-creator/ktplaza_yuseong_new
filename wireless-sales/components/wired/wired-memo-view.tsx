"use client";

import { useMemo, useState } from "react";
import { changeWired } from "@/lib/wired/api";
import { applyFilter } from "@/lib/wired/calc";
import { MEMO_STATUSES, type MemoStatus, type WiredSale } from "@/lib/wired/types";
import { EmptyBox, FilterChips } from "@/components/work-ui";
import { putWiredSale } from "@/components/wired/use-wired-sales";
import { MemoBadge, OpenBadge, PeriodFilter, ProductBadges, SaleDetailDialog, SaleTypeBadge, WiredGate, lineText, usePeriod } from "@/components/wired/wired-common";

/*
 * 유선 점장관리: 카톡 보고의 '점장관리'에 내용이 있는 판매만 자동으로 모아 보여 준다 (원문 그대로).
 * 상태: 미확인 → 확인 → 처리완료 (되돌리기 가능). 처리완료도 지우지 않고 남는다. 개통 완료와는 따로 관리.
 */
export function WiredMemoView({ today }: { today: string }) {
  return <WiredGate>{(sales) => <Body sales={sales} today={today} />}</WiredGate>;
}

type View = "all" | MemoStatus;

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today, "all");
  const [view, setView] = useState<View>("미확인");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const withMemo = useMemo(() => applyFilter(sales, p.filter).filter((s) => s.memo.trim() !== ""), [sales, p.filter]);
  const count = (v: View) => (v === "all" ? withMemo.length : withMemo.filter((s) => s.memoStatus === v).length);
  const rows = useMemo(
    () => withMemo.filter((s) => view === "all" || s.memoStatus === view).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.createdAt.localeCompare(a.createdAt)),
    [withMemo, view],
  );

  async function setStatus(s: WiredSale, status: MemoStatus) {
    setBusyId(s.id);
    const r = await changeWired({ op: "memo", id: s.id, version: s.version, status });
    setBusyId(null);
    if (r.ok) {
      putWiredSale(r.sale);
      setMsg({ ok: true, text: `${s.customer}: 점장관리 ${s.memoStatus} → ${status}` });
    } else setMsg({ ok: false, text: r.message });
  }

  const detail = openId ? sales.find((s) => s.id === openId) : undefined;
  return (
    <>
      <PeriodFilter p={p} sales={sales} />
      <div className="mb-3">
        <FilterChips
          label="점장관리 상태"
          value={view}
          onChange={setView}
          options={[
            { value: "미확인", label: "미확인만", count: count("미확인") },
            { value: "확인", label: "확인", count: count("확인") },
            { value: "처리완료", label: "처리 완료(이력)", count: count("처리완료") },
            { value: "all", label: "전체", count: count("all") },
          ]}
        />
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mb-3 rounded-lg px-4 py-2 text-sm font-semibold ${msg.ok ? "border border-emerald-200 bg-emerald-50 text-emerald-800" : "border border-rose-200 bg-rose-50 text-rose-700"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
      {rows.length === 0 ? (
        <EmptyBox text={view === "미확인" ? "미확인 점장관리 요청이 없습니다." : "조건에 맞는 점장관리 요청이 없습니다."} />
      ) : (
        <ul className="space-y-3">
          {rows.map((s) => (
            <li key={s.id} aria-label={`${s.customer} 점장관리`} className={`rounded-xl border bg-white p-4 ${s.memoStatus === "미확인" ? "border-amber-300" : "border-line"}`}>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <MemoBadge status={s.memoStatus} />
                <SaleTypeBadge type={s.saleType} />
                <b>{s.customer}</b>
                <span className="tabular-nums text-ink-sub">{lineText(s.line)}</span>
                <span className="text-ink-sub">{s.seller}</span>
                <ProductBadges products={s.products} />
                <OpenBadge sale={s} today={today} />
              </div>
              <p className="mt-1 text-xs text-ink-muted">
                접수 {s.receivedAt} · 개통 예정 {s.scheduledAt}
                {s.memoUpdatedAt && ` · 상태 변경 ${s.memoUpdatedAt}`}
              </p>
              <p className="mt-2 rounded-lg bg-zinc-50 p-3 text-sm whitespace-pre-wrap text-ink">{s.memo}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {MEMO_STATUSES.filter((st) => st !== s.memoStatus).map((st) => (
                  <button
                    key={st}
                    type="button"
                    disabled={busyId === s.id}
                    onClick={() => void setStatus(s, st)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${st === "처리완료" ? "bg-brand text-white" : "border border-line text-ink-sub"}`}
                  >
                    {st === "미확인" ? "미확인으로 되돌리기" : st === "확인" ? "확인" : "처리 완료"}
                  </button>
                ))}
                <button type="button" onClick={() => setOpenId(s.id)} className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-ink-sub">
                  판매 상세·이력
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {detail && <SaleDetailDialog sale={detail} today={today} onClose={() => setOpenId(null)} />}
    </>
  );
}
