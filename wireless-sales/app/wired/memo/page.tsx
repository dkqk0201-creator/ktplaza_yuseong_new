import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { WiredMemoView } from "@/components/wired/wired-memo-view";
import { todayInKorea } from "@/lib/format";

export const metadata: Metadata = { title: "유선 점장관리" };

export default async function WiredMemoPage() {
  // 개통 확인 필요 판단에 쓰는 '오늘'은 접속 시점(한국 시간)
  await connection();
  return (
    <>
      <PageHeader title="유선 점장관리" description="카톡 보고의 '점장관리' 요청을 원문 그대로 모아 보고 처리 상태를 관리합니다." />
      <WiredMemoView today={todayInKorea()} />
    </>
  );
}
