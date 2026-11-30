import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { WiredStaffView } from "@/components/wired/wired-staff-view";
import { todayInKorea } from "@/lib/format";

export const metadata: Metadata = { title: "유선 직원 실적관리" };

export default async function WiredStaffPage() {
  // 기본 월 = 접속 시점(한국 시간)의 이번 달
  await connection();
  return (
    <>
      <PageHeader title="유선 직원 실적관리" description="월별 직원별 유선 고객 접수·상품별 판매(순신규·약정갱신) 실적입니다. 조회 전용." />
      <WiredStaffView today={todayInKorea()} />
    </>
  );
}
