import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { WiredStatsView } from "@/components/wired/wired-stats-view";
import { todayInKorea } from "@/lib/format";

export const metadata: Metadata = { title: "유선 실적현황" };

export default async function WiredStatsPage() {
  // 개통 확인 필요 판단에 쓰는 '오늘'은 접속 시점(한국 시간)
  await connection();
  return (
    <>
      <PageHeader title="유선 실적현황" description="기간별 유선 접수·개통 완료, 상품별·판매자별·동판별 실적입니다." />
      <WiredStatsView today={todayInKorea()} />
    </>
  );
}
