"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { copyText } from "@/components/copy-text";
import { newRequestId, registerWiredSales, type RegisterResult } from "@/lib/wired/api";
import { monthLabel, findLikelyDuplicate } from "@/lib/wired/calc";
import { WIRED_REPORT_TEMPLATE, WIRED_EDIT_FIELDS, editedWiredReport, parseWiredReports, type WiredEditValues, type WiredReport } from "@/lib/wired/report";
import { SALE_TYPES, dongpanDisplay, isSaleType, lineSaleType, splitPolicyNames, wiredInputError, type SaleType, type WiredSale } from "@/lib/wired/types";
import { loadWiredSales, putWiredSale, useWiredSales } from "@/components/wired/use-wired-sales";
import { PolicyNames, SaleTypeBadge, lineText, signedWon, won } from "@/components/wired/wired-common";

/*
 * 유선 간편등록: 직원 카톡 유선 판매보고를 붙여넣기 → 분석(저장 안 함) → 미리보기 확인 → 선택한 건만 등록.
 * 카드마다 요청 ID 를 분석할 때 정해 두고 다시 눌러도 같은 ID 로 보낸다 → 두 번 눌러도 1건만 저장.
 * 저장소: 유선 전용 장표(유선판매원장 + 유선상품판매)만. 무선장표·무선 예산에는 쓰지 않는다.
 * 2차: 판매구분(순신규/약정갱신)을 못 읽으면 임의로 정하지 않고 카드에서 고르게 한다.
 *      상품마다 판매번호는 등록할 때 장표에서 매긴다 (판매구분·월별 따로) — 미리보기에는 "등록 때 부여".
 */

interface Card {
  report: WiredReport;
  requestId: string;
  include: boolean;
  seller: string;
  /** 판매구분 ("" = 아직 안 고름) */
  saleType: SaleType | "";
  result?: Omit<RegisterResult, "requestId">;
}

const isUnconfirmed = (card: Card) => card.result?.ok === false && !card.result.notSaved;

export function WiredQuick({ today, staffNames }: { today: string; staffNames: string[] }) {
  const { sales } = useWiredSales();
  const [text, setText] = useState("");
  const [analyzedText, setAnalyzedText] = useState("");
  const [cards, setCards] = useState<Card[] | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [successCount, setSuccessCount] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [doneMonths, setDoneMonths] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);

  const hasUnconfirmed = cards?.some(isUnconfirmed) ?? false;
  const hasSaved = cards?.some((c) => c.result?.ok) ?? false;
  const sourceLocked = hasUnconfirmed || hasSaved;
  const needsAnalysis = text !== analyzedText;

  useEffect(() => {
    if (!successCount) return;
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.scrollIntoView({ block: "start" });
  }, [successCount]);

  function analyze() {
    setAnalyzedText(text);
    const reports = parseWiredReports(text, today, staffNames);
    // 이미 같은 접속번호·접수일·상품 판매가 있으면 처음에는 선택하지 않는다 (확인 후 직접 선택)
    setCards(
      reports.map((r) => ({
        report: r,
        requestId: newRequestId(),
        include: r.errors.length === 0 && !findLikelyDuplicate(sales ?? [], r.fields.line, r.fields.receivedAt, r.fields.products),
        seller: r.sellerUnknown ? "" : r.fields.seller,
        saleType: r.saleTypeUnknown ? "" : r.fields.saleType,
      })),
    );
    setNotice(null);
    setSuccessCount(0);
  }

  /** 판매자 선택을 반영한 최종 값과 오류 */
  const finalOf = (c: Card) => {
    const fields = { ...c.report.fields, seller: c.seller, saleType: (c.saleType || "순신규") as SaleType };
    const errors = c.report.errors.filter((e) => !(c.report.sellerUnknown && e.startsWith("판매자 ")) && !e.startsWith("판매구분"));
    if (!c.seller) errors.push("판매자를 선택해 주세요.");
    if (!isSaleType(c.saleType)) errors.push("판매구분(순신규·약정갱신)을 선택해 주세요.");
    if (errors.length === 0) {
      const e = wiredInputError(fields);
      if (e) errors.push(e);
    }
    return { fields, errors };
  };

  const ready = (needsAnalysis || editingId ? [] : cards ?? []).filter((c) => c.include && !c.result?.ok && finalOf(c).errors.length === 0);

  async function register() {
    if (!cards || ready.length === 0 || busy) return;
    if (!window.confirm(`유선 판매 ${ready.length}건을 유선 장표에 등록할까요?\n(무선장표·무선예산에는 저장하지 않습니다)`)) return;
    setBusy(true);
    const missing = "등록 응답을 확인하지 못했습니다. 같은 요청으로 다시 시도해 주세요.";
    const r = await registerWiredSales(ready.map((c) => ({ requestId: c.requestId, sale: finalOf(c).fields })))
      .catch(() => ({ ok: false, message: missing, results: [], notSaved: false }));
    const byId = new Map(r.results.map((x) => [x.requestId, x]));
    const attempted = new Set(ready.map((c) => c.requestId));
    const nextCards = cards.map((c) => {
      if (!attempted.has(c.requestId)) return c;
      const response = byId.get(c.requestId) ?? {
        ok: false, message: r.results.length ? missing : r.message || missing,
        notSaved: r.results.length === 0 && r.notSaved,
      };
      // A later rejection cannot establish what happened to an earlier attempt.
      const result = {
        ...response,
        notSaved: response.notSaved && !isUnconfirmed(c),
        message: response.ok || response.notSaved ? response.message : missing,
      };
      if (result.ok && result.sale) putWiredSale(result.sale);
      return { ...c, result };
    });
    setBusy(false);
    void loadWiredSales(true);

    if (ready.every((c) => byId.get(c.requestId)?.ok) && !nextCards.some((c) => c.result && !c.result.ok)) {
      setText("");
      setAnalyzedText("");
      setCards(null);
      setNotice(null);
      setDoneMonths([]);
      setCopied(false);
      setSuccessCount(nextCards.filter((c) => c.result?.ok).length);
      return;
    }

    setCards(nextCards);
    const confirmed = ready.map((c) => byId.get(c.requestId)).filter((x) => x?.ok);
    const months = [...new Set(confirmed.flatMap((x) => x?.sale ? [x.sale.receivedAt.slice(0, 7)] : []))].sort();
    setNotice(r.results.length ? `${confirmed.length}/${ready.length}건 등록 확인. 미확인 또는 실패 건은 카드에서 확인해 주세요.` : (r.notSaved ? r.message : missing));
    setDoneMonths(months);
  }

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-line bg-white p-4" aria-label="카톡 유선 판매보고 붙여넣기">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-bold text-ink">카톡 유선 판매보고 붙여넣기</p>
          <button
            type="button"
            disabled={busy}
            onClick={async () => setCopied(await copyText(WIRED_REPORT_TEMPLATE))}
            className="ml-auto rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-ink-sub hover:border-brand/50"
          >
            {copied ? "✓ 양식 복사됨" : "직원용 유선 보고 양식 복사"}
          </button>
        </div>
        <textarea
          ref={inputRef}
          aria-label="유선 판매보고 내용"
          readOnly={busy || sourceLocked || !!editingId}
          value={text}
          onChange={(e) => { setText(e.target.value); setSuccessCount(0); }}
          rows={12}
          placeholder={WIRED_REPORT_TEMPLATE}
          className="mt-2 w-full rounded-lg border border-line p-3 text-sm leading-relaxed"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button type="button" onClick={analyze} disabled={busy || sourceLocked || !!editingId || !text.trim()} className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
            판매내용 분석하기
          </button>
          <span className="text-xs text-ink-muted">
            {hasUnconfirmed && "저장 여부를 확인하지 못한 건이 있어 원본을 잠갔습니다. 화면을 새로고침하지 말고 미확인 카드를 선택해 다시 등록하면 같은 요청 ID로 전송합니다."}
            {!hasUnconfirmed && hasSaved && "등록 완료 건의 중복을 막기 위해 원본을 잠갔습니다. 미저장이 확인된 건은 해당 카드에서 수정할 수 있습니다."}
            {!sourceLocked && (cards?.some((c) => c.result?.notSaved)
              ? "서버가 저장하지 않았습니다. 원본을 수정한 후 판매내용 분석하기를 다시 눌러 주세요."
              : "분석만으로는 저장되지 않습니다. 여러 보고를 한 번에 붙여넣어도 됩니다. 충청정책은 보고에 적지 않아도 됩니다 (유선 예산관리 > 충청정책 관리).")}
          </span>
        </div>
      </section>

      {successCount > 0 && (
        <div role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-800">
          유선 판매 {successCount}건을 등록했습니다.
        </div>
      )}

      {notice && (
        <div role="status" className="rounded-lg border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink">
          {notice}
          {doneMonths.length > 0 && (
            <span className="mt-1.5 flex flex-wrap gap-2">
              {doneMonths.map((m) => (
                <span key={m} className="flex flex-wrap gap-1.5">
                  <Link href={`/wired/sales?month=${m}`} className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-bold text-emerald-800">
                    {monthLabel(m)} 판매내역 보기 →
                  </Link>
                  <Link href={`/wired/budget?month=${m}`} className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-bold text-emerald-800">
                    {monthLabel(m)} 예산관리 보기 →
                  </Link>
                </span>
              ))}
            </span>
          )}
        </div>
      )}

      {cards && cards.length === 0 && <p className="text-sm text-ink-sub">분석할 보고를 찾지 못했습니다. 양식의 &lsquo;고객명:&rsquo; 줄이 있는지 확인해 주세요.</p>}

      {cards && cards.length > 0 && (
        <fieldset disabled={busy} className="min-w-0 space-y-4">
          {cards.map((c, i) => (
            <PreviewCard
              key={c.requestId}
              card={c}
              final={finalOf(c)}
              staffNames={staffNames}
              existing={sales ?? []}
              onEditing={(editing) => setEditingId(editing ? c.requestId : null)}
              onEdit={!c.result && !needsAnalysis && (!editingId || editingId === c.requestId) ? (values) => {
                const report = editedWiredReport(values, c.report.index, today, staffNames);
                if (report.errors.length) return report.errors.join(" · ");
                const fields = report.fields;
                const protectedSales = cards.filter((other) => other !== c && (other.result?.ok || isUnconfirmed(other))).map((other) => finalOf(other).fields);
                if (findLikelyDuplicate(protectedSales, fields.line, fields.receivedAt, fields.products)) return "이미 등록했거나 저장 여부를 확인 중인 판매와 일치합니다.";
                const duplicate = findLikelyDuplicate(sales ?? [], fields.line, fields.receivedAt, fields.products);
                setCards(cards.map((other) => other === c ? {
                  ...c, report, seller: fields.seller, saleType: fields.saleType,
                  include: !duplicate && (c.include || finalOf(c).errors.length > 0),
                } : other));
                return null;
              } : undefined}
              onCorrect={sourceLocked && c.result?.notSaved && (!editingId || editingId === c.requestId) ? (source) => {
                const [report, extra] = parseWiredReports(source, today, staffNames);
                if (!report || extra) return "실패한 판매 보고 1건을 입력해 주세요.";
                const fields = report.fields;
                const protectedSales = cards.filter((other) => other.result?.ok || isUnconfirmed(other)).map((other) => other.report.fields);
                if (findLikelyDuplicate(protectedSales, fields.line, fields.receivedAt, fields.products)) {
                  return "이미 등록했거나 저장 여부를 확인 중인 판매와 일치합니다.";
                }
                setCards(cards.map((other) => other === c ? {
                  ...c,
                  report: { ...report, index: c.report.index },
                  seller: report.sellerUnknown ? "" : fields.seller,
                  saleType: report.saleTypeUnknown ? "" : fields.saleType,
                } : other));
                return null;
              } : undefined}
              onChange={(next) => setCards(cards.map((x, j) => (j === i ? next : x)))}
            />
          ))}
          <div className="sticky bottom-20 z-10 flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white/95 p-3 shadow-sm md:bottom-4">
            <button type="button" onClick={() => void register()} disabled={busy || ready.length === 0} className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {busy ? "등록 중… (창을 닫지 마세요)" : `선택한 ${ready.length}건 등록`}
            </button>
            <span className="text-xs text-ink-muted">오류가 있는 보고는 등록되지 않습니다. 등록한 카드는 다시 등록되지 않습니다.</span>
          </div>
        </fieldset>
      )}
    </div>
  );
}

function PreviewCard({
  card,
  final,
  staffNames,
  existing,
  onChange,
  onCorrect,
  onEdit,
  onEditing,
}: {
  card: Card;
  final: { fields: WiredReport["fields"]; errors: string[] };
  staffNames: string[];
  existing: readonly WiredSale[];
  onChange: (c: Card) => void;
  onCorrect?: (source: string) => string | null;
  onEdit?: (values: WiredEditValues) => string | null;
  onEditing: (editing: boolean) => void;
}) {
  const f = final.fields;
  const [draft, setDraft] = useState<WiredEditValues | null>(null);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [correction, setCorrection] = useState<string | null>(null);
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const done = card.result?.ok;
  const fieldsLocked = done || isUnconfirmed(card);
  const dup = !done && f.line && f.receivedAt ? findLikelyDuplicate(existing, f.line, f.receivedAt, f.products) : undefined;
  const secured = f.kos + f.other + f.spot;
  const savedLines = card.result?.sale?.lines ?? [];
  const row = (label: string, value: ReactNode) => (
    <div className="flex gap-2 py-0.5">
      <dt className="w-28 shrink-0 text-ink-sub">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
  const blank = <span className="text-ink-muted">-</span>;
  return (
    <article
      aria-label={`유선 보고 ${card.report.index}`}
      className={`rounded-xl border bg-white p-4 ${done ? "border-emerald-300" : final.errors.length ? "border-rose-300" : "border-line"}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm font-bold text-ink">
          <input type="checkbox" checked={card.include && !done} disabled={!!done || final.errors.length > 0} onChange={(e) => onChange({ ...card, include: e.target.checked })} />
          보고 {card.report.index} · {f.customer || "(고객명 없음)"}
        </label>
        {done && <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200">✓ {card.result!.duplicate ? "이미 등록됨" : "등록 완료"}</span>}
        {done && card.result!.sale && (
          <span className="text-xs font-bold text-ink">
            접수월: {monthLabel(card.result!.sale.receivedAt.slice(0, 7))}{" "}
            <Link href={`/wired/sales?month=${card.result!.sale.receivedAt.slice(0, 7)}`} className="ml-1 font-semibold text-brand underline">판매내역</Link>{" "}
            <Link href={`/wired/budget?month=${card.result!.sale.receivedAt.slice(0, 7)}`} className="ml-1 font-semibold text-brand underline">예산관리</Link>
          </span>
        )}
        {onEdit && !draft && (
          <button type="button" className="ml-auto rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-brand" onClick={() => {
            setDraft({ ...card.report.editValues, ...(card.seller ? { seller: card.seller } : {}), ...(card.saleType ? { saleType: card.saleType } : {}) });
            setDraftError(null);
            onEditing(true);
          }}>분석 내용 수정</button>
        )}
        {card.result && !card.result.ok && <span className="text-xs font-semibold text-rose-600">등록 실패: {card.result.message}</span>}
      </div>
      {draft && onEdit && (
        <section aria-label="분석 내용 수정" className="mt-3 space-y-3 rounded-lg border border-brand/40 p-3">
          <p className="text-xs text-ink-sub">필요한 항목만 고친 뒤 수정 반영을 누르세요. 아직 등록되지 않습니다.</p>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {WIRED_EDIT_FIELDS.map(([key, label]) => (
              <label key={key} className={`min-w-0 text-xs font-semibold text-ink-sub ${key === "memo" ? "sm:col-span-2 lg:col-span-3" : ""}`}>
                {label}
                {key === "memo" ? (
                  <textarea aria-label={label} rows={3} className="mt-1 w-full rounded-lg border border-line p-2 text-sm" value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
                ) : (
                  <input aria-label={label} inputMode={key === "dongpanCount" ? "numeric" : undefined} className="mt-1 h-9 w-full rounded-lg border border-line px-2 text-sm" value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
                )}
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="rounded-lg bg-brand px-3 py-1.5 text-sm font-semibold text-white" onClick={() => {
              const error = onEdit(draft);
              setDraftError(error);
              if (!error) { setDraft(null); onEditing(false); }
            }}>수정 반영</button>
            <button type="button" className="rounded-lg border border-line px-3 py-1.5 text-sm" onClick={() => { setDraft(null); setDraftError(null); onEditing(false); }}>수정 취소</button>
          </div>
          {draftError && <p role="alert" className="text-sm text-rose-600">{draftError}</p>}
        </section>
      )}
      {onCorrect && (
        correction === null ? (
          <button type="button" className="mt-2 text-sm font-semibold text-brand underline" onClick={() => { setCorrection(card.report.source); onEditing(true); }}>
            실패한 보고 수정
          </button>
        ) : (
          <div className="mt-2 space-y-2">
            <textarea aria-label="실패한 유선 판매보고 내용" rows={8} className="w-full rounded-lg border border-line p-3 text-sm" value={correction} onChange={(e) => setCorrection(e.target.value)} />
            <button type="button" className="mr-3 text-sm font-semibold text-brand underline" onClick={() => {
              const error = onCorrect(correction);
              setCorrectionError(error);
              if (!error) { setCorrection(null); onEditing(false); }
            }}>수정한 보고 분석</button>
            <button type="button" className="text-sm underline" onClick={() => { setCorrection(null); setCorrectionError(null); onEditing(false); }}>수정 취소</button>
            {correctionError && <p role="alert" className="text-sm text-rose-600">{correctionError}</p>}
          </div>
        )
      )}
      <div className="mt-2 grid gap-x-6 sm:grid-cols-2">
        <dl className="text-sm">
          {row("고객명", f.customer || blank)}
          {row("접속번호", f.line ? <span className="tabular-nums">{lineText(f.line)}</span> : blank)}
          {row(
            "판매자",
            card.report.sellerUnknown || !card.seller ? (
              <select aria-label="판매자 선택" disabled={fieldsLocked} value={card.seller} onChange={(e) => onChange({ ...card, seller: e.target.value })} className="h-8 rounded-lg border border-rose-300 px-2 text-sm">
                <option value="">선택 ({card.report.fields.seller || "보고에 없음"})</option>
                {staffNames.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            ) : (
              f.seller
            ),
          )}
          {row(
            "판매구분",
            card.report.saleTypeUnknown && !done ? (
              <select aria-label="판매구분 선택" disabled={fieldsLocked} value={card.saleType} onChange={(e) => onChange({ ...card, saleType: e.target.value as SaleType | "" })} className={`h-8 rounded-lg border px-2 text-sm ${card.saleType ? "border-line" : "border-rose-300"}`}>
                <option value="">선택 (보고에서 못 읽음)</option>
                {SALE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            ) : (
              <SaleTypeBadge type={card.saleType} />
            ),
          )}
          {row(
            "상품별 판매",
            f.products.length ? (
              <ul className="space-y-0.5" aria-label="상품별 판매 미리보기">
                {f.products.map((p, i) => {
                  const saved = savedLines[i];
                  return (
                    <li key={i} className="flex flex-wrap items-baseline gap-1.5">
                      <span className="text-xs font-semibold tabular-nums text-ink-sub">{saved ? `${saved.saleType} No.${saved.no}` : isSaleType(card.saleType) ? `${i + 1}. ${lineSaleType(card.saleType, p)}` : `${i + 1}.`}</span>
                      <b>{p}</b>
                      <span className={f.plans[i] ? "" : "text-ink-muted"}>{f.plans[i] || "요금제 없음"}</span>
                    </li>
                  );
                })}
                <li className="text-[11px] text-ink-muted">
                  상품별 실적 {f.products.length}건 · 고객 접수 1건{!done && " · 판매번호는 등록할 때 부여 (판매구분·월별 따로)"}
                  {card.saleType === "약정갱신" && ` · 개통관리 대상: ${f.products.filter((p) => p === "GTT").length ? "GTT 만" : "없음 (재약정)"}`}
                  {card.saleType === "약정갱신" && f.products.includes("GTT") && " · GTT 는 재약정 상품이 아니라 순신규 번호·순신규 실적으로 분리 (고객 접수·예산은 1건)"}
                </li>
              </ul>
            ) : (
              blank
            ),
          )}
          {row("접수일", f.receivedAt ? <span>{f.receivedAt} <span className="text-[11px] font-semibold text-ink-sub">(접수월 {monthLabel(f.receivedAt.slice(0, 7))})</span></span> : blank)}
          {row("개통 예정일", f.scheduledAt || blank)}
          {row("동판", dongpanDisplay(f.dongpan) || blank)}
        </dl>
        <dl className="text-sm">
          {row("확보(KOS제외)", <span className="tabular-nums text-emerald-700">+{won(f.kos)}</span>)}
          {row("그외(스팟제외)", <span className="tabular-nums text-emerald-700">+{won(f.other)} <span className="text-[11px] text-ink-muted">(총금액 1번)</span></span>)}
          {row("그외 정책명", f.otherName || f.other > 0 ? <span className="inline-flex flex-wrap items-center gap-1"><PolicyNames sale={f} />{splitPolicyNames(f.otherName).length > 1 && <span className="text-[11px] text-ink-muted">{splitPolicyNames(f.otherName).length}개</span>}</span> : blank)}
          {f.spot > 0 && row("충청정책(이전 양식)", <span className="tabular-nums text-emerald-700">+{won(f.spot)}{f.spotNo && <span className="ml-1 text-xs text-ink-sub">[{f.spotNo}]</span>}</span>)}
          {row("고객혜택", <span className="tabular-nums text-rose-600">−{won(f.benefit)}</span>)}
          {row("고객혜택번호", f.benefitNo || blank)}
          {row("잔여예산", <b className="tabular-nums">{signedWon(secured - f.benefit)} <span className="text-[11px] font-normal text-ink-muted">(접수 1건 기준, 상품 수만큼 늘지 않음)</span></b>)}
          {row("점장관리", f.memo ? <span className="whitespace-pre-wrap">{f.memo}</span> : blank)}
        </dl>
      </div>
      {final.errors.length > 0 && (
        <ul role="alert" className="mt-2 list-disc space-y-0.5 rounded-lg bg-rose-50 py-2 pr-3 pl-6 text-xs font-semibold text-rose-700">
          {final.errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
      {(card.report.warnings.length > 0 || dup) && (
        <ul className="mt-2 list-disc space-y-0.5 rounded-lg bg-amber-50 py-2 pr-3 pl-6 text-xs text-amber-900">
          {dup && <li className="font-semibold">같은 접속번호·접수일·상품의 유선 판매가 이미 있습니다 ({dup.customer}, {dup.seller}). 중복 등록이 아니면 직접 선택해 주세요 (처음에는 선택 해제).</li>}
          {card.report.warnings.map((w, i) => (
            <li key={i}>{w}</li>
          ))}
        </ul>
      )}
    </article>
  );
}
