import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { WiredOpenView } from "@/components/wired/wired-open-view";
import { todayInKorea } from "@/lib/format";

export const metadata: Metadata = { title: "유선 개통관리" };

export default async function WiredOpenPage() {
  // 개통 확인 필요 판단에 쓰는 '오늘'은 접속 시점(한국 시간)
  await connection();
  return (
    <>
      <PageHeader title="유선 개통관리" description="개통 예정 · 개통 확인 필요 · 개통 완료를 관리합니다. 실제 개통을 확인한 뒤 완료 체크해 주세요." />
      <WiredOpenView today={todayInKorea()} />
    </>
  );
}
