import type { Metadata } from "next";
import { GoalView } from "@/components/goal-view";
import { PageHeader } from "@/components/page-header";

export const metadata: Metadata = { title: "목표관리" };

export default function GoalsPage() {
  return (
    <>
      <PageHeader
        title="목표관리"
        description="월 목표와 누적 실적을 확인하고, 직원 근무일정에 따라 주간 목표를 세웁니다."
      />
      <GoalView />
    </>
  );
}
