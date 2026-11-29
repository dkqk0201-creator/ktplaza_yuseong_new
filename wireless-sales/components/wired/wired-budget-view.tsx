"use client";

import { useMemo, useState } from "react";
import { BUDGET_SCOPE_LABEL, applyFilter, inScope, isMixedSale, isPartlyOpened, matchesSaleType, noOpenTarget, saleBudget, sumBudget, type BudgetScope } from "@/lib/wired/calc";
import { changeWired } from "@/lib/wired/api";
import type { WiredSale } from "@/lib/wired/types";
import { putWiredSale } from "@/components/wired/use-wired-sales";
import { EmptyBox, FilterChips } from "@/components/work-ui";
import { OpenBadge, PeriodFilter, PolicyNames, SaleDetailDialog, SaleTypeCell, SumTile, UnitList, WiredGate, lineText, md, signedWon, usePeriod, won } from "@/components/wired/wired-common";
import { OtherPolicyTab, SpotPolicyTab } from "@/components/wired/wired-policy-views";

/*
 * 유선 예산관리 (유선 전용 — 무선예산과 합산하지 않음).
 *   유선 잔여예산 = 확보금액(KOS제외) + 그외(스팟제외) + 충청정책(스팟) − 고객혜택
 *   전체 / 예정예산(개통 미완료) / 확정예산(개통 완료) 구분 — 개통 완료 체크를 바꾸면 자동으로 옮겨 감.
 *   금액 칸을 누르면 그 금액이 들어 있는 판매만 아래 목록에.
 *   2차: 예산은 고객 접수 단위로 한 번만 (상품 3개여도 곱하지 않음), 모든 상품 개통 완료 → 확정.
 *        탭: 예산 현황 / 그외 정책 관리 / 충청정책 관리 (새 사이드바 메뉴 없이 이 화면 안에서)
 *   3차: GTT 없는 약정갱신은 [약정갱신 확정]/[확정 해제] 로 점장이 직접 예산 확정 (신규 개통 완료로 세지 않음).
 */
export function WiredBudgetView({ today }: { today: string }) {
  const [tab, setTab] = useState<"budget" | "other" | "spot">("budget");
  return (
    <WiredGate>
      {(sales) => (
        <>
          <div className="mb-3 flex flex-wrap gap-1 rounded-xl border border-line bg-white p-1" role="tablist" aria-label="유선 예산관리 탭">
            {([
              ["budget", "예산 현황"],
              ["other", "그외 정책 관리"],
              ["spot", "충청정책 관리"],
            ] as const).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`flex-1 rounded-lg px-3 py-2 text-sm font-semibold whitespace-nowrap ${tab === k ? "bg-brand text-white" : "text-ink-sub hover:bg-zinc-50"}`}>
                {label}
              </button>
            ))}
          </div>
          {tab === "budget" && <Body sales={sales} today={today} />}
          {tab === "other" && <OtherPolicyTab sales={sales} today={today} />}
          {tab === "spot" && <SpotPolicyTab sales={sales} today={today} />}
        </>
      )}
    </WiredGate>
  );
}

type Focus = "all" | "kos" | "other" | "spot" | "benefit";

function Body({ sales, today }: { sales: WiredSale[]; today: string }) {
  const p = usePeriod(today);
  const [scope, setScope] = useState<BudgetScope>("all");
  const [focus, setFocus] = useState<Focus>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const [renewOnly, setRenewOnly] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // 예산은 접수 1건에 한 번 — 판매구분 필터는 접수(보고) 판매구분 기준 (복합 접수가 순신규·약정갱신 양쪽에 중복 합산되지 않게)
  const inPeriod = useMemo(() => applyFilter(sales, p.filter, "receipt"), [sales, p.filter]);
  const mixedIn = inPeriod.filter(isMixedSale).length;
  // 판매구분 필터 때문에 이 화면에서 빠졌지만 그 구분 상품을 가진 복합 접수 (예: 순신규 필터 — 약정갱신 접수의 GTT)
  const mixedElsewhere = p.filter.saleType ? applyFilter(sales, { ...p.filter, saleType: "" }, "receipt").filter((s) => isMixedSale(s) && !matchesSaleType(s, p.filter.saleType, "receipt") && matchesSaleType(s, p.filter.saleType, "line")) : [];
  const scoped = useMemo(() => inPeriod.filter((s) => inScope(s, scope)), [inPeriod, scope]);
  const t = sumBudget(scoped);
  const planned = sumBudget(inPeriod.filter((s) => !s.opened));
  const confirmed = sumBudget(inPeriod.filter((s) => s.opened));
  const partly = inPeriod.filter(isPartlyOpened).length;
  const renewAll = inPeriod.filter(noOpenTarget);
  const renewWaiting = renewAll.filter((s) => !s.renewConfirmed);
  const rows = useMemo(
    () =>
      scoped
        .filter((s) => (focus === "all" || saleBudget(s)[focus] > 0) && (!renewOnly || noOpenTarget(s)))
        .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.createdAt.localeCompare(b.createdAt)),
    [scoped, focus, renewOnly],
  );

  /** GTT 없는 약정갱신 예산 확정 / 해제 (점장 직접 — 신규 개통 완료로 세지 않음, 이력: 유선예산수정이력) */
  async function renewConfirm(s: WiredSale, done: boolean) {
    const b = saleBudget(s);
    const q = done
      ? `${s.customer} (약정갱신 ${s.products.join("·")})\n예산을 확정할까요?\n잔여 ${signedWon(b.remaining)} 이 예정예산 → 확정예산으로 이동합니다.\n(예산 확정용 — 신규 개통 완료로 세지 않습니다. 해제할 수 있고 이력에 남습니다.)`
      : `${s.customer} 약정갱신 확정을 해제할까요?\n잔여 ${signedWon(b.remaining)} 이 확정예산 → 예정예산으로 돌아갑니다.`;
    if (!window.confirm(q)) return;
    setBusyId(s.id);
    const r = await changeWired({ op: "renewConfirm", id: s.id, version: s.version, done });
    setBusyId(null);
    if (r.ok) {
      putWiredSale(r.sale);
      setMsg({ ok: true, text: `${s.customer}: ${done ? "약정갱신 확정 (확정예산)" : "약정갱신 확정 해제 (예정예산)"}` });
    } else setMsg({ ok: false, text: r.message });
  }
  const rowSum = sumBudget(rows);
  const detail = openId ? sales.find((s) => s.id === openId) : undefined;
  const pick = (f: Focus) => setFocus(focus === f ? "all" : f);
  return (
    <>
      <PeriodFilter p={p} sales={sales} />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <FilterChips
          label="예산 구분"
          value={scope}
          onChange={(v) => setScope(v)}
          options={[
            { value: "all", label: "전체", count: inPeriod.length },
            { value: "planned", label: "예정예산", count: planned.count },
            { value: "confirmed", label: "확정예산", count: confirmed.count },
          ]}
        />
        <span className="text-xs text-ink-muted">
          예정 = 개통 완료 전 · 확정 = 고객의 개통 대상 상품 모두 개통 완료 또는 약정갱신 직접 확정 (서로 겹치지 않음, 약정갱신은 GTT 만 개통 대상){partly > 0 && ` · 일부 상품만 개통된 ${partly}건은 예정에 포함`}
        </span>
      </div>
      {(mixedIn > 0 || mixedElsewhere.length > 0) && (
        <p role="note" className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
          <b>복합 접수 기준</b> — 약정갱신 인터넷·TV + 순신규 GTT 처럼 한 고객 접수에 두 판매구분 상품이 있어도 예산은 <b>접수 1건으로 한 번만</b> 계산하고, 상품별로 나누지 않습니다. 예산의 판매구분 필터는 <b>접수(보고) 판매구분</b> 기준입니다.
          {mixedIn > 0 && ` 이 목록의 복합 접수 ${mixedIn}건.`}
          {mixedElsewhere.length > 0 && ` ${p.filter.saleType} 상품이 있지만 접수 판매구분이 달라 이 예산에 넣지 않은 복합 접수 ${mixedElsewhere.length}건 (${mixedElsewhere.map((s) => s.customer).join(", ")}) — 그 예산은 해당 접수 판매구분 쪽에 한 번만 들어 있습니다.`}
        </p>
      )}
      {renewAll.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-xs text-violet-900">
          <b>GTT 없는 약정갱신 {renewAll.length}건</b> — 개통관리 대상이 없어 점장이 [약정갱신 확정]으로 직접 확정합니다 (확정 전 = 예정예산).
          <span>확정 대기 <b>{renewWaiting.length}건</b> · 확정 {renewAll.length - renewWaiting.length}건</span>
          <button type="button" aria-pressed={renewOnly} onClick={() => setRenewOnly(!renewOnly)} className={`rounded-full px-2.5 py-0.5 font-semibold ring-1 ${renewOnly ? "bg-violet-700 text-white ring-violet-700" : "bg-white text-violet-800 ring-violet-300"}`}>
            {renewOnly ? "전체 보기" : "약정갱신 확정 대상만 보기"}
          </button>
        </div>
      )}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`mb-3 rounded-lg px-4 py-2 text-sm font-semibold ${msg.ok ? "border border-emerald-200 bg-emerald-50 text-emerald-800" : "border border-rose-200 bg-rose-50 text-rose-700"}`}>{msg.ok ? "✓ " : ""}{msg.text}</p>}

      <section aria-label="유선 예산 합계" className="mb-4">
        <div className="rounded-xl border border-brand/30 bg-white p-4">
          <p className="text-sm font-semibold text-ink-sub">유선 잔여예산 · {BUDGET_SCOPE_LABEL[scope]} · {t.count}건</p>
          <p className={`mt-1 text-3xl font-bold tabular-nums ${t.remaining < 0 ? "text-rose-600" : "text-brand"}`}>{signedWon(t.remaining)}</p>
          <p className="mt-1 text-xs text-ink-muted">
            = 확보금액(KOS제외) {won(t.kos)} + 그외(스팟제외) {won(t.other)} + 충청정책(스팟) {won(t.spot)} − 고객혜택 {won(t.benefit)} · 무선예산과 합산하지 않음
          </p>
          {scope === "all" && (
            <p className="mt-1 text-xs text-ink-sub">
              예정예산 {signedWon(planned.remaining)} ({planned.count}건) + 확정예산 {signedWon(confirmed.remaining)} ({confirmed.count}건) = {signedWon(planned.remaining + confirmed.remaining)}
            </p>
          )}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <SumTile label="확보금액(KOS제외) 합계" value={won(t.kos)} tone="plus" active={focus === "kos"} onClick={() => pick("kos")} />
          <SumTile label="그외(스팟제외) 합계" value={won(t.other)} tone="plus" active={focus === "other"} onClick={() => pick("other")} />
          <SumTile label="충청정책(스팟) 합계" value={won(t.spot)} tone="plus" active={focus === "spot"} onClick={() => pick("spot")} />
          <SumTile label="전체 확보예산 합계" value={won(t.secured)} tone="plus" active={focus === "all"} onClick={() => setFocus("all")} />
          <SumTile label="고객혜택 지급예정액 합계" value={`−${won(t.benefit)}`} tone="minus" active={focus === "benefit"} onClick={() => pick("benefit")} />
          <SumTile label="유선 잔여예산" value={signedWon(t.remaining)} tone="brand" active={focus === "all"} onClick={() => setFocus("all")} />
        </div>
      </section>

      <p className="mb-2 text-sm font-bold text-ink">
        판매별 예산 구성 {focus !== "all" && <span className="text-xs font-semibold text-brand">({{ kos: "확보금액(KOS제외)", other: "그외(스팟제외)", spot: "충청정책(스팟)", benefit: "고객혜택" }[focus]} 있는 판매만)</span>} · {rows.length}건
      </p>
      {rows.length === 0 ? (
        <EmptyBox text="조건에 맞는 유선 판매가 없습니다." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full min-w-[1150px] text-sm tabular-nums">
            <thead className="bg-zinc-50 text-xs text-ink-sub">
              <tr>
                {["접수일", "판매구분", "고객명", "접속번호", "판매자", "상품별 판매", "확보(KOS제외)", "그외(스팟제외)", "충청정책(스팟)", "고객혜택", "잔여", "구분", ""].map((h, i) => (
                  <th key={i} scope="col" className={`px-3 py-2.5 font-semibold whitespace-nowrap ${i >= 6 && i <= 10 ? "text-right" : "text-left"}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((s) => {
                const b = saleBudget(s);
                return (
                  <tr key={s.id}>
                    <td className="px-3 py-2.5 whitespace-nowrap">{md(s.receivedAt)}</td>
                    <td className="px-3 py-2.5"><SaleTypeCell sale={s} /></td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-semibold">{s.customer}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{lineText(s.line)}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{s.seller}</td>
                    <td className="px-3 py-2.5"><UnitList sale={s} /></td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">{won(s.kos)}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">{won(s.other)}<span className="mt-0.5 block"><PolicyNames sale={s} /></span></td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">{won(b.spot)}{(s.spotNo || s.spotEntries.length > 0) && <span className="block text-[10px] text-ink-muted">{[s.spotNo, ...s.spotEntries.map((e) => e.spotNo)].filter(Boolean).join(", ")}</span>}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap text-rose-600">−{won(s.benefit)}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap font-semibold">{signedWon(b.remaining)}</td>
                    <td className="px-3 py-2.5"><OpenBadge sale={s} today={today} /></td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {noOpenTarget(s) &&
                        (s.renewConfirmed ? (
                          <button type="button" disabled={busyId === s.id} onClick={() => void renewConfirm(s, false)} className="mr-1 rounded border border-violet-300 px-2 py-1 text-xs font-semibold text-violet-800">
                            확정 해제
                          </button>
                        ) : (
                          <button type="button" disabled={busyId === s.id} onClick={() => void renewConfirm(s, true)} className="mr-1 rounded bg-violet-700 px-2 py-1 text-xs font-semibold text-white">
                            약정갱신 확정
                          </button>
                        ))}
                      <button type="button" onClick={() => setOpenId(s.id)} className="rounded border border-line px-2 py-1 text-xs font-semibold text-ink-sub whitespace-nowrap">
                        구성·수정
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t-2 border-line bg-zinc-50 font-bold">
              <tr>
                <td className="px-3 py-2.5" colSpan={6}>목록 합계 (고객 접수 {rowSum.count}건)</td>
                <td className="px-3 py-2.5 text-right">{won(rowSum.kos)}</td>
                <td className="px-3 py-2.5 text-right">{won(rowSum.other)}</td>
                <td className="px-3 py-2.5 text-right">{won(rowSum.spot)}</td>
                <td className="px-3 py-2.5 text-right text-rose-600">−{won(rowSum.benefit)}</td>
                <td className="px-3 py-2.5 text-right">{signedWon(rowSum.remaining)}</td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
      {detail && <SaleDetailDialog sale={detail} today={today} onClose={() => setOpenId(null)} />}
    </>
  );
}
