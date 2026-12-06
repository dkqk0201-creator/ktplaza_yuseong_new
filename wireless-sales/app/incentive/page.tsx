import type { Metadata } from "next";
import { connection } from "next/server";
import { IncentiveView } from "@/components/incentive-view";
import { PageHeader } from "@/components/page-header";
import { todayInKorea } from "@/lib/format";

export const metadata: Metadata = { title: "인센관리" };

export default async function IncentivePage() {
  await connection();
  return (
    <>
      <PageHeader title="인센관리" description="월별 실적에 공통 포인트를 적용해 예산별 지급액을 계산합니다." />
      <IncentiveView currentMonth={todayInKorea().slice(0, 7)} />
    </>
  );
}
