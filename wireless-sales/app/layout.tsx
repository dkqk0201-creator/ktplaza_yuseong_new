import type { Metadata, Viewport } from "next";
import { AppShell } from "@/components/app-shell";
import { AuthGuard } from "@/components/auth-guard";
import { SalesDataProvider } from "@/components/sales-data-provider";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "KT플라자 유성점 관리",
    template: "%s | KT플라자 유성점 관리",
  },
  description: "KT플라자 유성점 무선·유선 판매 관리",
  applicationName: "KT플라자 유성점 관리",
  // 휴대폰 홈 화면에 추가했을 때 표시 이름
  appleWebApp: { capable: true, title: "KT플라자 유성점 관리", statusBarStyle: "default" },
  // 관리자 전용 — 검색엔진에 노출하지 않는다
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#ffffff",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        {/* 로그인 유지·자동 로그아웃: 로그인이 끝나면 아래 화면(판매 데이터 저장소 포함)을 통째로 지운다 */}
        <AuthGuard>
          {/* 대시보드·판매 현황이 함께 쓰는 판매 데이터 저장소 (화면 이동 시에도 유지) */}
          <SalesDataProvider>
            <AppShell>{children}</AppShell>
          </SalesDataProvider>
        </AuthGuard>
      </body>
    </html>
  );
}
