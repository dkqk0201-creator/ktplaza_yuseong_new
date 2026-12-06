"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { INCENTIVE_NAV_ITEMS, WIRED_NAV_ITEMS, WIRELESS_NAV_ITEMS, findActiveHref, isWiredPath, type NavItem } from "./nav-items";
import { LogoutButton } from "./logout-button";

function BrandMark() {
  return (
    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand text-sm font-extrabold text-white">
      kt
    </span>
  );
}

/** 웹앱 이름 (화면 표시용 — 내부 코드·데이터 이름은 그대로) */
export const APP_NAME = "KT플라자 유성점 관리";

function SideLinks({ items, activeHref }: { items: NavItem[]; activeHref: string | undefined }) {
  return (
    <>
      {items.map((item) => {
        const active = item.href === activeHref;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-medium transition-colors ${
              active
                ? "bg-brand-soft text-brand"
                : "text-ink-sub hover:bg-zinc-100 hover:text-ink"
            }`}
          >
            {item.icon}
            {item.label}
          </Link>
        );
      })}
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const activeHref = findActiveHref(pathname);
  // 모바일 하단 메뉴는 지금 보고 있는 쪽(무선/유선) 메뉴만
  const wired = isWiredPath(pathname);
  const incentive = activeHref === "/incentive";
  const mobileItems = wired ? WIRED_NAV_ITEMS : incentive ? INCENTIVE_NAV_ITEMS : WIRELESS_NAV_ITEMS;
  // 로그인 화면에는 메뉴를 보이지 않는다
  if (pathname === "/login") {
    return <main className="flex-1 px-4 py-8">{children}</main>;
  }

  return (
    <div className="flex min-h-full flex-1">
      {/* PC: 왼쪽 사이드바 */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-white md:flex">
        <div className="flex h-16 items-center gap-2.5 border-b border-line px-5">
          <BrandMark />
          <span className="text-base font-bold text-ink">{APP_NAME}</span>
        </div>
        <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-3" aria-label="주 메뉴">
          <p className="px-3 pt-1 pb-1 text-[11px] font-bold tracking-wide text-ink-muted">무선관리</p>
          <SideLinks items={WIRELESS_NAV_ITEMS} activeHref={activeHref} />
          <p className="mt-3 border-t border-line px-3 pt-3 pb-1 text-[11px] font-bold tracking-wide text-ink-muted">유선관리</p>
          <SideLinks items={WIRED_NAV_ITEMS} activeHref={activeHref} />
          <div className="mt-3 border-t border-line pt-2">
            <SideLinks items={INCENTIVE_NAV_ITEMS} activeHref={activeHref} />
          </div>
        </nav>
        <div className="border-t border-line px-5 py-4 text-xs text-ink-muted">
          KT플라자 유성점
          <div className="mt-2">
            <LogoutButton />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* 모바일: 상단 바 */}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-1.5 border-b border-line bg-white/95 px-3 backdrop-blur md:hidden">
          <BrandMark />
          {/* 좁은 화면은 짧은 이름 + 버튼 간격·글자 축소 (360px 휴대폰에서도 이름이 잘리지 않게) */}
          <span className="min-w-0 truncate text-sm font-bold text-ink">
            <span className="sm:hidden">유성점 관리</span>
            <span className="hidden sm:inline">{APP_NAME}</span>
          </span>
          {/* 무선 / 유선 전환 */}
          <span className="ml-auto flex shrink-0 rounded-lg border border-line p-0.5 text-xs font-bold" role="group" aria-label="관리 메뉴 전환">
            <Link href="/" aria-current={!wired && !incentive ? "true" : undefined} className={`rounded-md px-1.5 py-1 ${!wired && !incentive ? "bg-brand text-white" : "text-ink-sub"}`}>
              무선
            </Link>
            <Link href="/wired/quick" aria-current={wired ? "true" : undefined} className={`rounded-md px-1.5 py-1 ${wired ? "bg-brand text-white" : "text-ink-sub"}`}>
              유선
            </Link>
            <Link href="/incentive" aria-current={incentive ? "true" : undefined} className={`rounded-md px-1.5 py-1 ${incentive ? "bg-brand text-white" : "text-ink-sub"}`}>
              인센
            </Link>
          </span>
          <span className="shrink-0">
            <LogoutButton compact />
          </span>
        </header>

        <main className="flex-1 px-4 pt-5 pb-24 sm:px-6 md:px-8 md:py-8">
          {children}
        </main>
      </div>

      {/* 모바일: 하단 탭 메뉴 (메뉴가 많으면 옆으로 밀어서 봄) */}
      <nav
        className="fixed inset-x-0 bottom-0 z-20 flex overflow-x-auto border-t border-line bg-white pb-[env(safe-area-inset-bottom)] md:hidden"
        aria-label="주 메뉴"
      >
        {mobileItems.map((item) => {
          const active = item.href === activeHref;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`flex h-16 min-w-[4.25rem] flex-1 shrink-0 flex-col items-center justify-center gap-1 px-0.5 text-center text-[11px] leading-tight font-medium ${
                active ? "text-brand" : "text-ink-muted"
              }`}
            >
              {item.icon}
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
