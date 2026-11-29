"use client";

import { useMemo, useState } from "react";
import { changeWiredSpot, newBatchId } from "@/lib/wired/api";
import { applyFilter, hasSpotNo, spotGroups, spotTotal } from "@/lib/wired/calc";
import { parseWiredAmount } from "@/lib/wired/report";
import { splitPolicyNames, type WiredSale } from "@/lib/wired/types";
import { EmptyBox, FilterChips } from "@/components/work-ui";
import { putWiredSale } from "@/components/wired/use-wired-sales";
import { BudgetEditor, PeriodFilter, PolicyNames, SaleDetailDialog, SaleTypeCell, SumTile, UnitList, lineText, md, usePeriod, won } from "@/components/wired/wired-common";

/*
 * 유선 예산관리 안의 정책 관리 탭 (유선 전용 — 무선예산·무선 충청관리와 무관).
 *
 * 그외 정책 관리: 접수마다 그외 총금액 1개 + 정책명 여러 개. 정책명이 여러 개여도 금액은 한 번만 합산.
 *   기간·판매구분·상품·판매자로 조회, 정책명 추가·수정, 총금액 수정(전후 비교), 이력·되돌리기(판매 상세).
 * 충청정책 관리: 직원 보고가 아니라 점장이 등록. 조회 → 대상 선택 → 충청번호·금액 → 미리보기 → 일괄등록.
 *   같은 판매에 같은 충청번호는 다시 등록되지 않음(미리보기에서 제외 표시, 서버에서도 막음).
 *   충청번호별 합계, 번호를 누르면 그 판매 목록, 등록 취소(건별·일괄 되돌리기).
 */

/* ── 그외 정책 관리 ── */
export function OtherPolicyTab({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today);
  const [show, setShow] = useState<"with" | "missing" | "all">("with");
  const [editId, setEditId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const inPeriod = useMemo(() => applyFilter(sales, p.filter, "receipt"), [sales, p.filter]);
  const withOther = inPeriod.filter((s) => s.other > 0 || s.otherName.trim());
  const missing = withOther.filter((s) => s.other > 0 && !s.otherName.trim());
  const rows = useMemo(() => {
    const base = show === "with" ? withOther : show === "missing" ? missing : inPeriod;
    const t = q.trim();
    return base
      .filter((s) => !t || s.customer.includes(t) || s.otherName.includes(t))
      .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.createdAt.localeCompare(b.createdAt));
  }, [show, withOther, missing, inPeriod, q]);
  const total = rows.reduce((a, s) => a + s.other, 0);
  // 정책명별 건수 (금액은 정책명마다 나누지 않으므로 건수만)
  const nameCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of withOther) for (const n of splitPolicyNames(s.otherName)) m.set(n, (m.get(n) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [withOther]);
  const detail = openId ? sales.find((s) => s.id === openId) : undefined;
  return (
    <>
      <PeriodFilter p={p} sales={sales} />
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <SumTile label="그외 정책 확보 총금액" value={won(withOther.reduce((a, s) => a + s.other, 0))} tone="plus" note="접수마다 총금액 1번 (정책명 수와 무관)" />
        <SumTile label="그외 정책 있는 접수" value={`${withOther.length}건`} active={show === "with"} onClick={() => setShow("with")} />
        <SumTile label="정책명 확인 필요" value={`${missing.length}건`} tone={missing.length ? "warn" : "default"} active={show === "missing"} onClick={() => setShow("missing")} note="금액은 있는데 정책명 없음" />
        <SumTile label="기간 전체 접수" value={`${inPeriod.length}건`} active={show === "all"} onClick={() => setShow("all")} note="그외 정책을 새로 넣을 때" />
      </div>
      {nameCounts.length > 0 && (
        <p className="mb-3 flex flex-wrap items-center gap-1 text-xs text-ink-sub">
          정책명별 접수 건수:
          {nameCounts.map(([n, c]) => (
            <button key={n} type="button" onClick={() => setQ(q === n ? "" : n)} className={`rounded px-1.5 py-0.5 font-semibold ring-1 ${q === n ? "bg-brand text-white ring-brand" : "bg-emerald-50 text-emerald-800 ring-emerald-200"}`}>
              {n} {c}
            </button>
          ))}
        </p>
      )}
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="고객명·정책명 검색" aria-label="그외 정책 검색" className="h-9 w-56 rounded-lg border border-line px-3 text-sm" />
        <span className="text-sm text-ink-sub">
          {rows.length}건 · 목록 합계 <b className="text-ink">{won(total)}</b>
        </span>
      </div>
      {rows.length === 0 ? (
        <EmptyBox text="조건에 맞는 접수가 없습니다." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full min-w-[1000px] text-sm tabular-nums">
            <thead className="bg-zinc-50 text-xs text-ink-sub">
              <tr>
                {["접수일", "판매구분", "고객명", "판매자", "상품별 판매", "그외 정책명", "그외 총금액", ""].map((h, i) => (
                  <th key={i} scope="col" className={`px-3 py-2.5 font-semibold whitespace-nowrap ${i === 6 ? "text-right" : "text-left"}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((s) => (
                <tr key={s.id} className={s.other > 0 && !s.otherName.trim() ? "bg-amber-50/60" : undefined}>
                  <td className="px-3 py-2.5 whitespace-nowrap">{md(s.receivedAt)}</td>
                  <td className="px-3 py-2.5"><SaleTypeCell sale={s} /></td>
                  <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{s.customer}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">{s.seller}</td>
                  <td className="px-3 py-2.5"><UnitList sale={s} /></td>
                  <td className="px-3 py-2.5">
                    {editId === s.id ? (
                      <BudgetEditor sale={s} reason="other" startOpen onSaved={() => setEditId(null)} />
                    ) : (
                      <PolicyNames sale={s} />
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold text-emerald-700">{won(s.other)}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <button type="button" onClick={() => setEditId(editId === s.id ? null : s.id)} className="rounded border border-line px-2 py-1 text-xs font-semibold text-ink-sub">
                      {editId === s.id ? "닫기" : "수정"}
                    </button>{" "}
                    <button type="button" onClick={() => setOpenId(s.id)} className="rounded border border-line px-2 py-1 text-xs font-semibold text-ink-sub">
                      이력·되돌리기
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {detail && <SaleDetailDialog sale={detail} today={today} onClose={() => setOpenId(null)} />}
    </>
  );
}

/* ── 충청정책 관리 ── */
export function SpotPolicyTab({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [spotNo, setSpotNo] = useState("");
  const [amountText, setAmountText] = useState("");
  const [preview, setPreview] = useState<{ batchId: string; spotNo: string; amount: number; add: WiredSale[]; skip: WiredSale[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [lastBatch, setLastBatch] = useState<{ batchId: string; spotNo: string; count: number } | null>(null);
  const [groupKey, setGroupKey] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [view, setView] = useState<"pick" | "groups">("pick");

  const rows = useMemo(() => applyFilter(sales, p.filter, "receipt").sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.createdAt.localeCompare(b.createdAt)), [sales, p.filter]);
  const groups = useMemo(() => spotGroups(applyFilter(sales, p.filter, "receipt")), [sales, p.filter]);
  const amount = parseWiredAmount(amountText);
  const allPicked = rows.length > 0 && rows.every((s) => picked.has(s.id));

  function makePreview() {
    const no = spotNo.trim();
    if (!no) return setMsg({ ok: false, text: "충청번호를 입력해 주세요 (예: 충청3)." });
    if (amount === null || amount < 1) return setMsg({ ok: false, text: "충청 확보금액을 확인해 주세요 (예: 50000 · 5만)." });
    const targets = rows.filter((s) => picked.has(s.id));
    if (targets.length === 0) return setMsg({ ok: false, text: "대상 판매를 선택해 주세요." });
    if (targets.length > 100) return setMsg({ ok: false, text: "한 번에 100건까지 등록할 수 있습니다." });
    setMsg(null);
    setPreview({ batchId: newBatchId(), spotNo: no, amount, add: targets.filter((s) => !hasSpotNo(s, no)), skip: targets.filter((s) => hasSpotNo(s, no)) });
  }

  async function register() {
    if (!preview || busy || preview.add.length === 0) return;
    if (!window.confirm(`충청 ${preview.spotNo} · ${won(preview.amount)} 을(를) ${preview.add.length}건에 등록할까요?\n합계 +${won(preview.amount * preview.add.length)} (유선 예산만, 무선예산과 합산하지 않음)${preview.skip.length ? `\n같은 번호가 이미 있는 ${preview.skip.length}건은 제외합니다.` : ""}`)) return;
    setBusy(true);
    const r = await changeWiredSpot({ op: "spotAdd", batchId: preview.batchId, spotNo: preview.spotNo, amount: preview.amount, targets: preview.add.map((s) => s.id) });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    r.sales.forEach(putWiredSale);
    setMsg({ ok: true, text: `충청 ${preview.spotNo}: ${r.duplicate ? "이미 처리된 등록입니다 (다시 저장하지 않음)" : `${r.added}건 등록${r.skipped.length ? `, ${r.skipped.length}건 제외 (${r.skipped[0].reason})` : ""}`}` });
    if (r.added > 0) setLastBatch({ batchId: preview.batchId, spotNo: preview.spotNo, count: r.added });
    setPreview(null);
    setPicked(new Set());
  }

  async function cancel(req: { entryIds: string[] } | { batchId: string }, label: string) {
    if (busy) return;
    if (!window.confirm(`${label}\n등록을 취소할까요? (장표에서 지우지 않고 '취소'로 남습니다. 유선 예산에서 빠집니다.)`)) return;
    setBusy(true);
    const r = await changeWiredSpot({ op: "spotCancel", ...req });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.message });
    r.sales.forEach(putWiredSale);
    setMsg({ ok: true, text: `${label}: ${r.cancelled}건 취소` });
    if ("batchId" in req) setLastBatch(null);
  }

  const group = groupKey ? groups.find((g) => g.spotNo === groupKey) : undefined;
  const detail = openId ? sales.find((s) => s.id === openId) : undefined;
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
    setPreview(null);
  };
  return (
    <>
      <PeriodFilter p={p} sales={sales} />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <FilterChips
          label="충청 보기"
          value={view}
          onChange={setView}
          options={[
            { value: "pick", label: "판매 선택·일괄등록" },
            { value: "groups", label: "충청번호별 집계", count: groups.length },
          ]}
        />
        <span className="text-xs text-ink-muted">충청정책은 직원 보고에 적지 않고 점장이 여기서 등록합니다.</span>
      </div>
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mb-3 rounded-lg px-4 py-2 text-sm font-semibold ${msg.ok ? "border border-emerald-200 bg-emerald-50 text-emerald-800" : "border border-rose-200 bg-rose-50 text-rose-700"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}
      {lastBatch && (
        <p className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white px-4 py-2 text-sm">
          방금 등록: 충청 {lastBatch.spotNo} · {lastBatch.count}건
          <button type="button" disabled={busy} onClick={() => void cancel({ batchId: lastBatch.batchId }, `충청 ${lastBatch.spotNo} 일괄등록 ${lastBatch.count}건`)} className="rounded border border-rose-300 px-2 py-1 text-xs font-semibold text-rose-700">
            이번 일괄등록 되돌리기
          </button>
        </p>
      )}

      {view === "pick" && (
        <>
          <section aria-label="충청 일괄등록" className="mb-3 rounded-xl border border-brand/30 bg-white p-3">
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs font-semibold text-ink-sub">
                충청번호
                <input aria-label="충청번호" value={spotNo} onChange={(e) => { setSpotNo(e.target.value); setPreview(null); }} placeholder="충청3" className="mt-0.5 block h-9 w-32 rounded-lg border border-line px-2 text-sm" />
              </label>
              <label className="text-xs font-semibold text-ink-sub">
                충청 확보금액 (판매 1건당)
                <input aria-label="충청 확보금액" value={amountText} onChange={(e) => { setAmountText(e.target.value); setPreview(null); }} placeholder="50000 · 5만" className="mt-0.5 block h-9 w-40 rounded-lg border border-line px-2 text-sm tabular-nums" />
              </label>
              <button type="button" onClick={makePreview} className="h-9 rounded-lg border border-brand px-3 text-sm font-semibold text-brand">
                선택 {picked.size}건 미리보기
              </button>
              {amount !== null && amount > 0 && <span className="text-xs text-ink-sub">{won(amount)} × 선택 건수</span>}
            </div>
            {preview && (
              <div className="mt-3 rounded-lg bg-zinc-50 p-3 text-sm" aria-label="충청 등록 미리보기">
                <p className="font-bold">
                  충청 {preview.spotNo} · {won(preview.amount)} → 등록 {preview.add.length}건 (합계 +{won(preview.amount * preview.add.length)})
                  {preview.skip.length > 0 && <span className="ml-2 text-amber-700">같은 번호 이미 있음 {preview.skip.length}건 제외</span>}
                </p>
                <ul className="mt-1 space-y-0.5 text-xs">
                  {preview.add.map((s) => (
                    <li key={s.id}>✓ {md(s.receivedAt)} {s.customer} ({s.seller}) · {s.products.join(", ")}</li>
                  ))}
                  {preview.skip.map((s) => (
                    <li key={s.id} className="text-amber-700">✗ {md(s.receivedAt)} {s.customer} — 충청 {preview.spotNo} 이미 등록됨 (중복 등록 안 함)</li>
                  ))}
                </ul>
                <div className="mt-2 flex gap-2">
                  <button type="button" disabled={busy || preview.add.length === 0} onClick={() => void register()} className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
                    {busy ? "등록 중…" : `${preview.add.length}건 등록`}
                  </button>
                  <button type="button" onClick={() => setPreview(null)} className="rounded-lg border border-line px-3 py-1.5 text-sm font-semibold text-ink-sub">
                    취소
                  </button>
                </div>
              </div>
            )}
          </section>
          {rows.length === 0 ? (
            <EmptyBox text="조건에 맞는 유선 판매가 없습니다." />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-line bg-white">
              <table className="w-full min-w-[1000px] text-sm tabular-nums">
                <thead className="bg-zinc-50 text-xs text-ink-sub">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 text-left">
                      <input
                        type="checkbox"
                        aria-label="목록 전체 선택"
                        checked={allPicked}
                        onChange={() => {
                          setPicked(allPicked ? new Set() : new Set(rows.map((s) => s.id)));
                          setPreview(null);
                        }}
                      />
                    </th>
                    {["접수일", "판매구분", "고객명", "접속번호", "판매자", "상품별 판매", "등록된 충청", "충청 합계", ""].map((h, i) => (
                      <th key={i} scope="col" className={`px-3 py-2.5 font-semibold whitespace-nowrap ${i === 7 ? "text-right" : "text-left"}`}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {rows.map((s) => (
                    <tr key={s.id} className={picked.has(s.id) ? "bg-brand-soft/30" : undefined}>
                      <td className="px-3 py-2.5">
                        <input type="checkbox" aria-label={`${s.customer} 선택`} checked={picked.has(s.id)} onChange={() => toggle(s.id)} />
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{md(s.receivedAt)}</td>
                      <td className="px-3 py-2.5"><SaleTypeCell sale={s} /></td>
                      <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{s.customer}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{lineText(s.line)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{s.seller}</td>
                      <td className="px-3 py-2.5"><UnitList sale={s} /></td>
                      <td className="px-3 py-2.5 text-xs">
                        {s.spot > 0 && <span className="mr-1 text-ink-muted">[보고 {s.spotNo || "번호 없음"} {won(s.spot)}]</span>}
                        {s.spotEntries.map((e) => (
                          <span key={e.id} className="mr-1 inline-flex items-center gap-1 rounded bg-emerald-50 px-1.5 py-0.5 font-semibold text-emerald-800 ring-1 ring-emerald-200">
                            {e.spotNo} {won(e.amount)}
                            <button type="button" aria-label={`${s.customer} ${e.spotNo} 취소`} disabled={busy} onClick={() => void cancel({ entryIds: [e.id] }, `${s.customer} 충청 ${e.spotNo} ${won(e.amount)}`)} className="text-rose-600">
                              ×
                            </button>
                          </span>
                        ))}
                        {s.spot === 0 && s.spotEntries.length === 0 && <span className="text-ink-muted">-</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold text-emerald-700">{won(spotTotal(s))}</td>
                      <td className="px-3 py-2.5">
                        <button type="button" onClick={() => setOpenId(s.id)} className="rounded border border-line px-2 py-1 text-xs font-semibold text-ink-sub whitespace-nowrap">이력</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {view === "groups" && (
        <>
          {groups.length === 0 ? (
            <EmptyBox text="이 기간에 등록된 충청정책이 없습니다." />
          ) : (
            <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {groups.map((g) => (
                <SumTile key={g.spotNo} label={`충청 ${g.spotNo}`} value={won(g.amount)} tone="plus" note={`${g.sales.length}건 · 누르면 판매 목록`} active={groupKey === g.spotNo} onClick={() => setGroupKey(groupKey === g.spotNo ? null : g.spotNo)} />
              ))}
            </div>
          )}
          {group && (
            <section aria-label={`충청 ${group.spotNo} 판매 목록`} className="overflow-x-auto rounded-xl border border-line bg-white">
              <p className="border-b border-line px-3 py-2 text-sm font-bold">
                충청 {group.spotNo} · {group.sales.length}건 · 합계 {won(group.amount)}
              </p>
              <table className="w-full min-w-[760px] text-sm tabular-nums">
                <tbody className="divide-y divide-line">
                  {group.sales.map((x) => (
                    <tr key={x.sale.id}>
                      <td className="px-3 py-2 whitespace-nowrap">{md(x.sale.receivedAt)}</td>
                      <td className="px-3 py-2"><SaleTypeCell sale={x.sale} /></td>
                      <td className="px-3 py-2 font-semibold whitespace-nowrap">{x.sale.customer}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{x.sale.seller}</td>
                      <td className="px-3 py-2">{x.sale.products.join(", ")}</td>
                      <td className="px-3 py-2 text-right font-semibold text-emerald-700">{won(x.amount)}</td>
                      <td className="px-3 py-2 text-xs">
                        {x.entryIds.length > 0 ? (
                          <button type="button" disabled={busy} onClick={() => void cancel({ entryIds: x.entryIds }, `${x.sale.customer} 충청 ${group.spotNo}`)} className="rounded border border-rose-300 px-2 py-0.5 font-semibold text-rose-700">
                            등록 취소
                          </button>
                        ) : (
                          <span className="text-ink-muted">직원 보고분 (이전 양식)</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
      {detail && <SaleDetailDialog sale={detail} today={today} onClose={() => setOpenId(null)} />}
    </>
  );
}
