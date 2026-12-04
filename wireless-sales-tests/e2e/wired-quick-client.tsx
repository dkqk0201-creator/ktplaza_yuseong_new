import { createRoot } from "react-dom/client";
import { WiredQuick } from "@/components/wired/wired-quick";

createRoot(document.getElementById("app")!).render(
  <WiredQuick today="2026-11-29" staffNames={["시험직원"]} />,
);
