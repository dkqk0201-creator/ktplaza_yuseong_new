// 테스트 시계 고정: TEST_NOW(기본 2026-10-13T12:00:00+09:00)부터 흐름. 웹앱 서버(오늘 날짜)와 Apps Script(이번 달 시트)가 같은 시계를 쓴다.
const RealDate = Date;
const start = RealDate.parse(process.env.TEST_NOW || "2026-10-13T12:00:00+09:00");
let offset = start - RealDate.now();
// 시험 중 시계 바꾸기 (예: 12월 1일): globalThis.__setTestNow("2026-12-01T10:00:00+09:00"), 인자 없으면 처음 시각으로
globalThis.__setTestNow = (iso) => { offset = RealDate.parse(iso || process.env.TEST_NOW || "2026-10-13T12:00:00+09:00") - RealDate.now(); };
class TestDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(RealDate.now() + offset); else super(...a); }
  static now() { return RealDate.now() + offset; }
}
globalThis.Date = TestDate;
