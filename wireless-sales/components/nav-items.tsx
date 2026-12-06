import type { ReactNode } from "react";

export interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
}

const iconProps = {
  width: 20,
  height: 20,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export const NAV_ITEMS: NavItem[] = [
  {
    href: "/",
    label: "검수관리",
    icon: (
      <svg {...iconProps}>
        <rect x="5" y="3" width="14" height="18" rx="2" />
        <path d="M9 3.5h6M8.5 12l2.5 2.5 4.5-5" />
      </svg>
    ),
  },
  {
    href: "/quick",
    label: "간편등록",
    icon: (
      <svg {...iconProps}>
        <path d="M13 3 5 14h6l-1 7 8-11h-6l1-7z" />
      </svg>
    ),
  },
  {
    href: "/cards",
    label: "카드실적",
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="5" width="18" height="14" rx="2" />
        <path d="M3 10h18M7 15h4" />
      </svg>
    ),
  },
  {
    href: "/budget",
    label: "예산관리",
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="6" width="18" height="13" rx="2" />
        <path d="M3 10h18M16 15h2" />
      </svg>
    ),
  },
  {
    href: "/spot",
    label: "충청관리", // 2026-11 부터 '스팟' → '충청' (lib/spot-term.ts). 주소 /spot 은 그대로
    icon: (
      <svg {...iconProps}>
        <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
        <circle cx="12" cy="12" r="5" />
        <circle cx="12" cy="12" r="1.5" />
      </svg>
    ),
  },
  {
    href: "/customer",
    label: "실력지표",
    icon: (
      <svg {...iconProps}>
        <circle cx="10" cy="8" r="3.5" />
        <path d="M3.5 19.5c.8-3.3 3.3-5 6.5-5 1.2 0 2.3.2 3.2.7" />
        <circle cx="17" cy="16" r="2.8" />
        <path d="m19.1 18.1 2.1 2.1" />
      </svg>
    ),
  },
  {
    href: "/staff",
    label: "직원 실적관리",
    icon: (
      <svg {...iconProps}>
        <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
      </svg>
    ),
  },
  {
    href: "/goals",
    label: "목표관리",
    icon: (
      <svg {...iconProps}>
        <circle cx="12" cy="12" r="9" />
        <circle cx="12" cy="12" r="5" />
        <circle cx="12" cy="12" r="1" />
      </svg>
    ),
  },
  {
    href: "/analysis",
    label: "유입·캠페인",
    icon: (
      <svg {...iconProps}>
        <path d="M3 4h18l-7 8v6l-4 2v-8z" />
      </svg>
    ),
  },
];

/*
 * 유선관리 메뉴 (2026-11-29 1차). 주소는 모두 /wired 아래 — 기존 무선 주소(/, /quick, /budget …)는 그대로.
 */
export const WIRED_NAV_ITEMS: NavItem[] = [
  {
    href: "/wired/quick",
    label: "유선 간편등록",
    icon: (
      <svg {...iconProps}>
        <path d="M13 3 5 14h6l-1 7 8-11h-6l1-7z" />
      </svg>
    ),
  },
  {
    href: "/wired/sales",
    label: "유선 판매내역",
    icon: (
      <svg {...iconProps}>
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 8h8M8 12h8M8 16h5" />
      </svg>
    ),
  },
  {
    href: "/wired/open",
    label: "유선 개통관리",
    icon: (
      <svg {...iconProps}>
        <path d="M4 12a8 8 0 1 0 8-8" />
        <path d="M4 4v4h4M9 12l2 2 4-4" />
      </svg>
    ),
  },
  {
    href: "/wired/memo",
    label: "유선 점장관리",
    icon: (
      <svg {...iconProps}>
        <path d="M5 4h14v12H9l-4 4z" />
        <path d="M9 9h6M9 12h4" />
      </svg>
    ),
  },
  {
    href: "/wired/budget",
    label: "유선 예산관리",
    icon: (
      <svg {...iconProps}>
        <rect x="3" y="6" width="18" height="13" rx="2" />
        <path d="M3 10h18M16 15h2" />
      </svg>
    ),
  },
  {
    href: "/wired/staff",
    label: "유선 직원 실적관리",
    icon: (
      <svg {...iconProps}>
        <circle cx="9" cy="8" r="3" />
        <path d="M3.5 19c.7-3 2.8-4.6 5.5-4.6S13.8 16 14.5 19" />
        <path d="M16 20v-5M19 20V10M22 20h-7" />
      </svg>
    ),
  },
  {
    href: "/wired/stats",
    label: "유선 실적현황",
    icon: (
      <svg {...iconProps}>
        <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
      </svg>
    ),
  },
];

/** 무선관리 메뉴 = 기존 메뉴 그대로 */
export const WIRELESS_NAV_ITEMS: NavItem[] = NAV_ITEMS;

export const INCENTIVE_NAV_ITEMS: NavItem[] = [{
  href: "/incentive",
  label: "인센관리",
  icon: (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
}];

export function isWiredPath(pathname: string): boolean {
  return pathname === "/wired" || pathname.startsWith("/wired/");
}

/** 현재 주소에 해당하는 메뉴인지 판단 (가장 길게 일치하는 메뉴만 활성) */
export function findActiveHref(pathname: string): string | undefined {
  return [...NAV_ITEMS, ...WIRED_NAV_ITEMS, ...INCENTIVE_NAV_ITEMS].map((item) => item.href)
    .filter((href) =>
      href === "/"
        ? pathname === "/"
        : pathname === href || pathname.startsWith(`${href}/`),
    )
    .sort((a, b) => b.length - a.length)[0];
}
