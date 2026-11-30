import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { WiredSalesView } from "@/components/wired/wired-sales-view";
import { todayInKorea } from "@/lib/format";

export const metadata: Metadata = { title: "유선 판매내역" };

export default async function WiredSalesPage() {
  // 개통 확인 필요 판단에 쓰는 '오늘'은 접속 시점(한국 시간)
  await connection();
  return (
    <>
      <PageHeader title="유선 판매내역" description="월별 유선 판매내역입니다. 고객을 누르면 상품별 판매·예산 구성·변경 이력을 볼 수 있습니다." />
      <WiredSalesView today={todayInKorea()} />
    </>
  );
}
