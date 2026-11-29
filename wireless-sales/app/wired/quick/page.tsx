import type { Metadata } from "next";
import { connection } from "next/server";
import { PageHeader } from "@/components/page-header";
import { WiredQuick } from "@/components/wired/wired-quick";
import { getStaffNames } from "@/lib/data/staff";
import { todayInKorea } from "@/lib/format";

export const metadata: Metadata = { title: "유선 간편등록" };

export default async function WiredQuickPage() {
  // 접수일·개통일(MM.DD)의 연도를 접속 시점(한국 시간) 기준으로 정한다
  await connection();
  const today = todayInKorea();
  const staffNames = await getStaffNames(today.slice(0, 7));
  return (
    <>
      <PageHeader title="유선 간편등록" description="직원 카톡 유선 판매보고를 붙여넣고 분석한 뒤, 확인한 건만 유선 장표에 등록합니다." />
      <WiredQuick today={today} staffNames={staffNames} />
    </>
  );
}
