import { redirect } from "next/navigation";

/* /wired → 유선 간편등록 */
export default function WiredIndexPage() {
  redirect("/wired/quick");
}
