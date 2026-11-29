import type { MetadataRoute } from "next";

/* 휴대폰 홈 화면에 추가할 때의 이름 (2026-11-29 'KT플라자 유성점 관리'로 변경) */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "KT플라자 유성점 관리",
    short_name: "유성점 관리",
    start_url: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    icons: [{ src: "/favicon.ico", sizes: "any", type: "image/x-icon" }],
  };
}
