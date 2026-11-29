# 유선관리 1차 (2026-11-29) — 구조·TEST·운영 반영 안내

## 원칙
- 무선관리(기존 화면·API·주소·무선장표·무선 Apps Script)는 그대로. 유선은 별도 저장소·별도 Apps Script·별도 API(`/api/wired/*`)·별도 화면(`/wired/*`).
- **무선예산과 유선예산은 합산하지 않는다.** 유선 계산 코드(`lib/wired/calc.ts`)는 무선 판매를 받지 않고, 무선 예산 코드(`lib/budget.ts` 등)는 유선 데이터를 받지 않는다.
- 공통으로 쓰는 것: 관리자 로그인(비밀번호+OTP, 세션 확인은 기존 무선 Apps Script 의 인증 속성), 직원 목록(`lib/data/staff-list.ts`).

## 저장소 (유선 전용 스프레드시트, 시트 4개 — 첫 등록 때 자동 생성, 제목이 다르면 쓰지 않음)
| 시트 | 내용 |
|---|---|
| 유선판매원장 | 판매 1건(고객 1명의 접수 1건) = 1행. 인터넷+TV 도 1행(상품 칸 `인터넷,TV`) → 접수 건수·예산 중복 없음 |
| 유선개통이력 | 개통 완료/해제, 개통 예정일 변경 (일시·판매ID·작업·전·후·처리자) |
| 유선점장관리이력 | 점장관리 상태 변경 |
| 유선예산수정이력 | 예산 4항목 수정 전/후 (고객명·접속번호는 넣지 않음) |

유선판매원장 열: 판매ID · 요청ID · 등록일시 · 고객명 · 접속번호 · 판매자 · 상품 · 접수일 · 개통예정일 · 요금제 · 고객혜택 · 고객혜택번호 · 확보금액(KOS제외) · 그외정책명 · 그외금액 · 충청번호 · 충청금액 · 동판 · 점장관리 · 개통완료 · 개통완료일시 · 개통처리자 · 점장관리상태 · 점장관리변경일시 · 수정일시 · 버전 · 상태

- 접속번호·고객혜택번호·충청번호·날짜는 글자 서식(@) → 앞자리 0·날짜 자동 변환 없음
- 중복 등록 방지: 화면이 카드마다 만든 요청ID 가 이미 있으면 새로 쓰지 않음
- 동시 수정 충돌 방지: 행마다 버전, 화면에서 본 버전과 다르면 거부
- 삭제 없음(상태 칸 "사용"만 조회). 처리완료 점장관리도 그대로 남음

## 계산
- 유선 잔여예산 = 확보금액(KOS제외) + 그외(스팟제외) + 충청정책(스팟) − 고객혜택 (판매 1건당 한 번)
- 예정예산 = 개통 완료 체크 전 / 확정예산 = 개통 완료 체크 (겹치지 않음)
- 개통 상태: 예정(예정일 > 오늘) / 확인 필요(예정일 ≤ 오늘, 미완료) / 완료(체크). 날짜만으로 자동 완료하지 않음
- 실적: 접수 = 판매(고객) 단위 1번, 상품별 = 상품마다, 기간 기준 = 접수일 (`WIRED_PERIOD_BASIS`)

## 웹앱 환경변수 (Vercel)
| 이름 | 값 |
|---|---|
| `WIRED_APPS_SCRIPT_URL` | 유선 Apps Script 웹앱 주소 (무선 `APPS_SCRIPT_URL` 과 같으면 거부) |
| `WIRED_APPS_SCRIPT_API_SECRET` | 유선 Apps Script 스크립트 속성 `API_SECRET` 과 같은 값 |

## TEST (2026-11-29 구축)
- 유선 TEST 스프레드시트: "유선관리 TEST 전용 (KT플라자 유성점 관리 · 가상 고객만)" `1hZvuTwXQuke-1OQWZnWEFng9VHZ2nly9N2fRmPiQJdo`
- 유선 TEST Apps Script: "유선관리_TEST 전용 (KT플라자 유성점 관리)" `1jbsn8a-T3_0KoOCGmJCPDX9wbvzWyshUzGD7HdqjvWX-RzEqGuDwbRZr`
  - 스크립트 속성: `API_SECRET`(TEST 전용 값), `WIRED_SPREADSHEET_ID`(위 TEST 시트)
  - 웹앱: 실행 = 나, 액세스 = 모든 사용자 (비밀값으로 보호)
- Vercel: 위 두 환경변수를 **Preview · feature/wired-v1 브랜치에만** 설정 (Production 에는 없음 → 운영 화면의 유선 메뉴는 "연결 설정 없음" 안내)

## 운영 반영 시 필요한 단계 (별도 승인 후)
1. 운영용 유선 스프레드시트 새로 만들기 (가상 데이터 없이 빈 문서)
2. 운영용 유선 Apps Script 새 프로젝트: `wired.gs` 붙여넣기 → 스크립트 속성 `API_SECRET`(새 무작위 값)·`WIRED_SPREADSHEET_ID`(운영 유선 시트) → 웹앱 배포 → 권한 승인
3. Vercel Production 환경변수 `WIRED_APPS_SCRIPT_URL`·`WIRED_APPS_SCRIPT_API_SECRET` 추가
4. `feature/wired-v1` → main 병합 → Vercel 운영 배포
5. 운영 읽기 전용 확인: 무선 화면·무선 예산 금액 그대로, 유선 메뉴 열림(0건)
- 무선장표·무선 Apps Script(운영 버전 41)는 바꾸지 않는다.

## 운영 (2026-11-29 반영)
- 유선 운영 스프레드시트: "유선장표 운영 (KT플라자 유성점 관리 · 유선 전용)" `1ju9gS8XUkYKdTXqyxh9BKyyUT2MSyKFYEiJzKQVAhYQ` (판매 0건으로 시작, TEST 데이터 복사 안 함)
- 유선 운영 Apps Script: "유선관리_운영 (KT플라자 유성점 관리)" `182-pCJN73K28QsgdtDb1OukMMSK9EGS9XNaz40UkMCTZ5qZVf8-z5lUk` — 웹앱 버전 1 (코드 = TEST 검증본과 동일)
  - 스크립트 속성: `API_SECRET`(운영 전용, TEST 와 다른 값), `WIRED_SPREADSHEET_ID`(위 운영 시트)
- Vercel Production 환경변수: `WIRED_APPS_SCRIPT_URL`, `WIRED_APPS_SCRIPT_API_SECRET`
- 배포 전 백업: 코드 `backup/before-wired-v1-20261129` (main 4c070ba), 무선장표 사본 "무선장표_백업_2026-11-29_유선관리_운영반영전"
- 복구 방법: Vercel 에서 이전 운영 배포(main 4c070ba)를 다시 Promote — 무선장표·무선 Apps Script(v41)는 바뀌지 않았으므로 그대로
