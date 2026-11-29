import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { WiredBudgetView } from "@/components/wired/wired-budget-view";
import { todayInKorea } from "@/lib/format";

export const metadata: Metadata = { title: "유선 예산관리" };

export default async function WiredBudgetPage() {
  // 개통 확인 필요 판단에 쓰는 '오늘'은 접속 시점(한국 시간)
  await connection();
  return (
    <>
      <PageHeader title="유선 예산관리" description="유선 전용 예산입니다 (무선예산과 합산하지 않음). 확보 3가지(+) − 고객혜택(−)." />
      <WiredBudgetView today={todayInKorea()} />
    </>
  );
}
