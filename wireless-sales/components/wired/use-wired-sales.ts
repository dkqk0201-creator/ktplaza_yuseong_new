"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { fetchWiredSales } from "@/lib/wired/api";
import type { WiredDeletedSale, WiredIncompleteOp, WiredSale } from "@/lib/wired/types";

/*
 * 유선 판매 저장소 (화면 이동 시 유지, 유선 화면 6개 공통). 무선 판매 저장소(SalesDataProvider)와 별개.
 *   - 30초 안 재방문은 다시 부르지 않음, 같은 때 여러 화면이 불러도 요청 1번
 *   - 등록·변경 응답으로 받은 판매로 바로 바꿔 끼움 (다시 조회 없이 화면 갱신)
 */

type Extra = { deleted: WiredDeletedSale[]; incomplete: WiredIncompleteOp[] };
type State =
  | ({ status: "idle" | "loading"; sales: WiredSale[] | null; invalidRows: number; at: number; message?: string } & Extra)
  | ({ status: "error"; sales: WiredSale[] | null; invalidRows: number; at: number; message: string } & Extra);

const FRESH_MS = 30_000;
let state: State = { status: "idle", sales: null, invalidRows: 0, at: 0, deleted: [], incomplete: [] };
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const set = (next: State) => {
  state = next;
  emit();
};

export function loadWiredSales(force = false): Promise<void> {
  if (inflight) return inflight;
  if (!force && state.sales && Date.now() - state.at < FRESH_MS) return Promise.resolve();
  set({ ...state, status: "loading" } as State);
  inflight = fetchWiredSales().then((r) => {
    inflight = null;
    if (r.ok) set({ status: "idle", sales: r.sales, invalidRows: r.invalidRows, at: Date.now(), deleted: r.deleted, incomplete: r.incomplete });
    else set({ status: "error", sales: state.sales, invalidRows: state.invalidRows, at: state.at, message: r.message, deleted: state.deleted, incomplete: state.incomplete });
  });
  return inflight;
}

/** 저장 응답의 판매로 바꿔 끼우기 (없으면 추가) */
export function putWiredSale(sale: WiredSale) {
  const list = state.sales ?? [];
  const i = list.findIndex((s) => s.id === sale.id);
  const next = i >= 0 ? list.map((s) => (s.id === sale.id ? sale : s)) : [...list, sale];
  set({ ...state, sales: next } as State);
}

export function clearWiredSales() {
  state = { status: "idle", sales: null, invalidRows: 0, at: 0, deleted: [], incomplete: [] };
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useWiredSales() {
  const snap = useSyncExternalStore(subscribe, () => state, () => state);
  useEffect(() => {
    void loadWiredSales();
  }, []);
  const reload = useCallback(() => loadWiredSales(true), []);
  return { ...snap, reload };
}
