/**
 * KT플라자 유성점 관리 — 유선관리 Apps Script (무선 Apps Script 와 별도 프로젝트, 2026-11-29 1차 · 2차, 11-30 3차 · 4차)
 *
 * 무선장표·무선 Apps Script 와 완전히 분리:
 *   - 스크립트 속성 WIRED_SPREADSHEET_ID 의 "유선 전용" 스프레드시트만 연다 (무선장표 ID 를 넣으면 거부 — 아래 시트 이름 확인).
 *   - 스크립트 속성 API_SECRET 이 요청의 secret 과 같을 때만 처리 (웹앱 서버 환경변수 WIRED_APPS_SCRIPT_API_SECRET).
 * 시트 (없으면 첫 쓰기 때 만들고 1행에 제목, 제목이 다르면 아무것도 쓰지 않음):
 *   "유선판매원장"     — 고객 1명의 접수 1건 = 1행 (예산은 여기서 한 번만). 인터넷+TV 도 1행 (상품 칸에 "인터넷,TV")
 *                        2차: 맨 끝에 "판매구분" 칸 추가 (1차 시트는 첫 등록 때 제목만 덧붙임, 기존 행은 그대로 = 구분 없음)
 *   "유선상품판매"     — 2차: 상품 1개 = 1행 (추가TV 2대 = 2행). 판매ID 로 접수와 연결.
 *                        번호 = 같은 달(접수일)·같은 판매구분 안에서 1부터 (순신규 No.1 ≠ 약정갱신 No.1), 잠금 안에서 매김 → 중복 번호 없음
 *                        4차: 판매구분은 상품별 — 약정갱신 보고의 GTT 는 순신규 번호 (재약정 상품 아님). 접수·예산은 그대로 1건.
 *                        상태 "변경전번호" 행 = 4차 이전 약정갱신 GTT 번호를 순신규로 바꿀 때 남긴 옛 번호 (다시 발급 안 함, 판매로 세지 않음)
 *   "유선충청내역"     — 2차: 점장이 등록한 충청정책 1건 = 1행 (판매ID·충청번호·금액·일괄ID). 취소는 상태만 바꿈 (지우지 않음)
 *   "유선개통이력"     — 개통 완료/해제(상품별)·개통 예정일 변경 1건 = 1행
 *   "유선점장관리이력" — 점장관리 상태 변경 1건 = 1행
 *   "유선예산수정이력" — 예산 수정·되돌리기, 충청 등록·취소 1건 = 1행 (변경 전/후)
 * 접속번호·고객혜택번호·충청번호·날짜는 글자 서식(@)으로 써서 앞자리 0 이 사라지지 않게 한다.
 * 동시 처리: LockService 로 한 번에 하나. 같은 요청ID 재전송은 새로 쓰지 않음(중복 등록 방지).
 * 수정은 화면에서 본 버전(version)과 같을 때만 (다른 곳에서 먼저 바뀌면 거부).
 *
 * 요청: { secret, action: "wired", op, ... }
 *   op "ping"     → { handler, sheets }
 *   op "list"     → { sales: [...], invalidRows }
 *   op "create"   { requestId, sale(saleType·products·plans …), by } → { sale, duplicate }  (접수 1행 + 상품 행)
 *   op "lineOpen" { lineId, version, done: true|false, by } → { sale }   상품 1개 개통 완료/해제
 *   op "open"     { id, version, done: true|false, by } → { sale }       1차 이전 등록(상품 행 없음)만
 *   op "renewConfirm" { id, version, done, by } → { sale }  3차: GTT 없는 약정갱신 접수의 예산 확정/해제 (점장 직접).
 *                        접수 행의 개통완료·일시·처리자 칸에 저장 (상품 행은 그대로 — 신규 개통 완료로 세지 않음), 이력: 유선예산수정이력
 *   op "retypePreview" → { items }  4차: 약정갱신 번호로 남은 GTT 와 예상 순신규 번호 (읽기 전용)
 *   op "lineRetype" { id, lines: [{id, version}], by } → { sale, changes }  4차: 그 접수의 약정갱신 GTT → 순신규 번호 (기존 행 수정)
 *   op "spotAdd"    { batchId, spotNo, amount, targets: [판매ID…], by } → { sales, added, skipped }  충청 일괄등록 (같은 번호 중복 제외)
 *   op "spotCancel" { entryIds: [...] | batchId, by } → { sales, cancelled }  충청 등록 취소(되돌리기)
 *   op "schedule" { id, version, date, by } → { sale }
 *   op "memo"     { id, version, status: "미확인"|"확인"|"처리완료", by } → { sale }
 *   op "budget"   { id, version, kos, otherName, other, benefit, [spotNo, spot], reason?, by } → { sale }  (그외 정책명 여러 개 가능)
 *   op "history"  { id } → { history: [...] }
 * 응답 handler: "ktp-wired"
 */
var KW_HANDLER = "ktp-wired";
var KW_SALES = "유선판매원장";
var KW_OPEN_LOG = "유선개통이력";
var KW_MEMO_LOG = "유선점장관리이력";
var KW_BUDGET_LOG = "유선예산수정이력";
var KW_LINES = "유선상품판매";
var KW_SPOTS = "유선충청내역";
/** 1차 원장 제목 (27칸) — 2차에서 "판매구분" 1칸을 뒤에 붙인다 */
var KW_HEADER_V1 = ["판매ID", "요청ID", "등록일시", "고객명", "접속번호", "판매자", "상품", "접수일", "개통예정일", "요금제", "고객혜택", "고객혜택번호",
  "확보금액(KOS제외)", "그외정책명", "그외금액", "충청번호", "충청금액", "동판", "점장관리", "개통완료", "개통완료일시", "개통처리자",
  "점장관리상태", "점장관리변경일시", "수정일시", "버전", "상태"];
var KW_HEADER = KW_HEADER_V1.concat(["판매구분"]);
var KW_LINE_HEADER = ["상품판매ID", "판매ID", "요청ID", "판매구분", "번호월", "번호", "상품", "요금제", "개통완료", "개통완료일시", "개통처리자", "등록일시", "수정일시", "버전", "상태"];
var KW_SPOT_HEADER = ["충청ID", "판매ID", "충청번호", "금액", "일괄ID", "등록일시", "등록자", "상태", "변경일시", "변경자"];
var KW_SALE_TYPES = ["순신규", "약정갱신"];
var KW_LOG_HEADER = ["일시", "판매ID", "작업", "변경 전", "변경 후", "처리자"];
var KW_COLS = KW_HEADER.length;
var KW_C = {};
var KW_L = {};
var KW_S = {};
(function () {
  for (var i = 0; i < KW_HEADER.length; i++) KW_C[KW_HEADER[i]] = i;
  for (var j = 0; j < KW_LINE_HEADER.length; j++) KW_L[KW_LINE_HEADER[j]] = j;
  for (var k = 0; k < KW_SPOT_HEADER.length; k++) KW_S[KW_SPOT_HEADER[k]] = k;
})();
/** 글자 서식으로 쓸 칸 (앞자리 0·날짜 자동변환 방지) */
var KW_TEXT_COLS = ["판매ID", "요청ID", "등록일시", "고객명", "접속번호", "판매자", "상품", "접수일", "개통예정일", "요금제", "고객혜택번호",
  "그외정책명", "충청번호", "동판", "점장관리", "개통완료", "개통완료일시", "개통처리자", "점장관리상태", "점장관리변경일시", "수정일시", "상태", "판매구분"];
var KW_PRODUCTS = ["인터넷", "TV", "추가TV", "GTT"];
var KW_MEMO_STATUSES = ["미확인", "확인", "처리완료"];
var KW_AMOUNT_MAX = 100000000;
var KW_TZ = "Asia/Seoul";
/** 무선장표의 시트 이름 — 이 시트가 있는 문서는 유선 저장소로 쓰지 않는다 (잘못 연결 방지) */
var KW_WIRELESS_MARKERS = ["무선장표 양식", "기타예산내역", "고불비사용내역"];

function doPost(e) {
  var body;
  try {
    body = JSON.parse(e && e.postData ? e.postData.contents : "{}");
  } catch (err) {
    return kwReply_({ ok: false, message: "요청 형식이 올바르지 않습니다." });
  }
  var secret = PropertiesService.getScriptProperties().getProperty("API_SECRET");
  if (!secret || !body || body.secret !== secret) return kwReply_({ ok: false, message: "인증되지 않은 요청입니다." });
  if (body.action !== "wired") return kwReply_({ ok: false, message: "알 수 없는 요청입니다." });
  try {
    return kwReply_(kwHandle_(body));
  } catch (err) {
    // 고객정보는 남기지 않는다
    console.error("[유선] 처리 오류: " + (err && err.message ? String(err.message).slice(0, 200) : "unknown"));
    return kwReply_({ ok: false, message: "유선 처리 중 오류가 발생했습니다. 장표는 바뀌지 않았거나 일부만 바뀌었을 수 있으니 새로고침해 확인해 주세요." });
  }
}

function kwReply_(obj) {
  obj.handler = KW_HANDLER;
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function kwSpreadsheet_() {
  var id = PropertiesService.getScriptProperties().getProperty("WIRED_SPREADSHEET_ID");
  if (!id) throw new Error("WIRED_SPREADSHEET_ID 스크립트 속성이 없습니다.");
  var ss = SpreadsheetApp.openById(id);
  for (var i = 0; i < KW_WIRELESS_MARKERS.length; i++) {
    if (ss.getSheetByName(KW_WIRELESS_MARKERS[i])) throw new Error("무선장표로 보이는 문서입니다. 유선 전용 스프레드시트를 연결해 주세요.");
  }
  return ss;
}

function kwHandle_(body) {
  var op = body.op;
  var ss;
  try {
    ss = kwSpreadsheet_();
  } catch (err) {
    return { ok: false, message: String(err.message || err) };
  }
  if (op === "ping") {
    return { ok: true, message: "", sheets: ss.getSheets().map(function (s) { return s.getName(); }) };
  }
  if (op === "list") return kwList_(ss);
  if (op === "history") return kwHistory_(ss, body);
  if (op === "retypePreview") return kwRetypePreview_(ss);
  if (["create", "open", "lineOpen", "renewConfirm", "schedule", "memo", "budget", "spotAdd", "spotCancel", "lineRetype"].indexOf(op) < 0) return { ok: false, message: "알 수 없는 유선 작업입니다." };

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { ok: false, message: "다른 저장이 진행 중입니다. 잠시 후 다시 시도해 주세요.", busy: true };
  try {
    if (op === "create") return kwCreate_(ss, body);
    if (op === "lineOpen") return kwLineOpen_(ss, body);
    if (op === "spotAdd") return kwSpotAdd_(ss, body);
    if (op === "spotCancel") return kwSpotCancel_(ss, body);
    if (op === "lineRetype") return kwLineRetype_(ss, body);
    return kwChange_(ss, body);
  } finally {
    lock.releaseLock();
  }
}

/* ── 시트 준비 ── */
function kwHeaderProblem_(sheet, header) {
  if (sheet.getLastRow() < 1) return "제목 행이 없습니다.";
  var row = sheet.getRange(1, 1, 1, header.length).getValues()[0];
  for (var i = 0; i < header.length; i++) {
    if (String(row[i]).trim() !== header[i]) return (i + 1) + "번째 칸 제목이 '" + header[i] + "'가 아닙니다.";
  }
  return "";
}

function kwSheet_(ss, name, header, create) {
  var sheet = ss.getSheetByName(name);
  if (!sheet && create) sheet = ss.insertSheet(name);
  if (sheet && create && sheet.getLastRow() === 0) {
    kwEnsureColumns_(sheet, header.length);
    sheet.getRange(1, 1, 1, header.length).setValues([header]);
    sheet.setFrozenRows(1);
    if (name === KW_SALES) {
      for (var i = 0; i < KW_TEXT_COLS.length; i++) {
        sheet.getRange(1, KW_C[KW_TEXT_COLS[i]] + 1, sheet.getMaxRows(), 1).setNumberFormat("@");
      }
    } else {
      sheet.getRange(1, 1, sheet.getMaxRows(), header.length).setNumberFormat("@");
    }
  }
  return sheet;
}

/** 시트 칸 수가 모자라면 오른쪽에 칸을 늘린다 (기존 칸·값은 그대로) */
function kwEnsureColumns_(sheet, n) {
  var max = sheet.getMaxColumns();
  if (max < n) sheet.insertColumnsAfter(max, n - max);
}

/** 원장 제목 확인: 2차 제목(28칸)이면 "", 1차 제목(27칸)이면 "v1", 다르면 문제 설명 */
function kwSalesHeaderState_(sheet) {
  if (sheet.getLastRow() < 1) return "제목 행이 없습니다.";
  var width = Math.min(KW_HEADER.length, sheet.getMaxColumns());
  var row = sheet.getRange(1, 1, 1, width).getValues()[0];
  for (var i = 0; i < KW_HEADER_V1.length; i++) {
    if (String(row[i]).trim() !== KW_HEADER_V1[i]) return (i + 1) + "번째 칸 제목이 '" + KW_HEADER_V1[i] + "'가 아닙니다.";
  }
  var extra = width > KW_HEADER_V1.length ? String(row[KW_HEADER_V1.length]).trim() : "";
  if (extra === "판매구분") return "";
  if (extra === "") return "v1";
  return (KW_HEADER_V1.length + 1) + "번째 칸 제목이 '판매구분'이 아닙니다.";
}

/** 원장 준비 (쓰기용): 없으면 만들고, 1차 제목이면 "판매구분" 칸 제목만 덧붙임. 문제가 있으면 설명 */
function kwSalesForWrite_(ss) {
  var sheet = kwSheet_(ss, KW_SALES, KW_HEADER, true);
  var st = kwSalesHeaderState_(sheet);
  if (st === "v1") {
    kwEnsureColumns_(sheet, KW_HEADER.length);
    var c = KW_C["판매구분"] + 1;
    sheet.getRange(1, c, sheet.getMaxRows(), 1).setNumberFormat("@");
    sheet.getRange(1, c).setValue("판매구분");
    st = kwSalesHeaderState_(sheet);
  }
  if (st) return { sheet: null, problem: "유선판매원장 시트 제목이 달라 저장하지 않았습니다: " + st };
  return { sheet: sheet, problem: "" };
}

/** 원장 행 읽기 — 1차 시트(27칸)도 읽는다 (빈 판매구분으로 채움) */
function kwReadAll_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  var width = Math.min(KW_COLS, sheet.getMaxColumns());
  var rows = sheet.getRange(2, 1, last - 1, width).getValues();
  for (var i = 0; i < rows.length; i++) while (rows[i].length < KW_COLS) rows[i].push("");
  return rows;
}

function kwReadSheet_(ss, name, header) {
  var sheet = ss.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  var hp = kwHeaderProblem_(sheet, header);
  if (hp) throw new Error(name + " 시트 제목이 다릅니다: " + hp);
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, header.length).getValues();
}

/** 편집기에서 한 번 실행: 시트 4개와 제목·글자 서식을 미리 만든다 (선택 — 첫 등록 때도 자동으로 만들어짐) */
function wiredSetup() {
  var ss = kwSpreadsheet_();
  var w = kwSalesForWrite_(ss);
  if (w.problem) throw new Error(w.problem);
  kwSheet_(ss, KW_LINES, KW_LINE_HEADER, true);
  kwSheet_(ss, KW_SPOTS, KW_SPOT_HEADER, true);
  kwSheet_(ss, KW_OPEN_LOG, KW_LOG_HEADER, true);
  kwSheet_(ss, KW_MEMO_LOG, KW_LOG_HEADER, true);
  kwSheet_(ss, KW_BUDGET_LOG, KW_LOG_HEADER, true);
  return ss.getSheets().map(function (s) { return s.getName(); });
}

/* ── 값 변환 ── */
function kwNow_() {
  return Utilities.formatDate(new Date(), KW_TZ, "yyyy-MM-dd HH:mm:ss");
}
function kwText_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, KW_TZ, "yyyy-MM-dd");
  return String(v === null || v === undefined ? "" : v);
}
function kwStamp_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, KW_TZ, "yyyy-MM-dd HH:mm:ss");
  return String(v === null || v === undefined ? "" : v).trim();
}
function kwAmountCell_(v) {
  if (typeof v === "number") return isFinite(v) && v >= 0 && Math.floor(v) === v ? v : null;
  var t = String(v === null || v === undefined ? "" : v).replace(/[\s,]/g, "").replace(/원$/, "");
  if (t === "" || t === "-") return 0;
  return /^\d+$/.test(t) ? Number(t) : null;
}
function kwIsAmount_(v) {
  return typeof v === "number" && isFinite(v) && v >= 0 && v <= KW_AMOUNT_MAX && Math.floor(v) === v;
}
function kwIsDate_(d) {
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  var p = d.split("-").map(Number);
  var t = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return t.getUTCFullYear() === p[0] && t.getUTCMonth() === p[1] - 1 && t.getUTCDate() === p[2];
}
function kwStr_(v, max) {
  return typeof v === "string" && v.length <= max;
}

/** 원장 1행 → 응답 객체. 읽을 수 없는 행이면 null */
function kwRowToSale_(r) {
  var g = function (h) { return r[KW_C[h]]; };
  var products = kwText_(g("상품")).split(",").map(function (s) { return s.trim(); }).filter(function (s) { return s; });
  var amounts = {};
  var names = { benefit: "고객혜택", kos: "확보금액(KOS제외)", other: "그외금액", spot: "충청금액" };
  for (var k in names) {
    var a = kwAmountCell_(g(names[k]));
    if (a === null) return null;
    amounts[k] = a;
  }
  for (var i = 0; i < products.length; i++) if (KW_PRODUCTS.indexOf(products[i]) < 0) return null;
  var memoStatus = kwText_(g("점장관리상태")).trim() || "미확인";
  if (KW_MEMO_STATUSES.indexOf(memoStatus) < 0) return null;
  var version = Number(g("버전"));
  if (!(version >= 1)) version = 1;
  var sale = {
    id: kwText_(g("판매ID")).trim(),
    createdAt: kwStamp_(g("등록일시")),
    customer: kwText_(g("고객명")).trim(),
    line: kwText_(g("접속번호")).trim(),
    seller: kwText_(g("판매자")).trim(),
    products: products,
    receivedAt: kwText_(g("접수일")).trim(),
    scheduledAt: kwText_(g("개통예정일")).trim(),
    plan: kwText_(g("요금제")),
    benefit: amounts.benefit,
    benefitNo: kwText_(g("고객혜택번호")).trim(),
    kos: amounts.kos,
    otherName: kwText_(g("그외정책명")).trim(),
    other: amounts.other,
    spotNo: kwText_(g("충청번호")).trim(),
    spot: amounts.spot,
    dongpan: kwText_(g("동판")).trim(),
    memo: kwText_(g("점장관리")),
    opened: kwText_(g("개통완료")).trim() === "Y",
    openedAt: kwStamp_(g("개통완료일시")),
    openedBy: kwText_(g("개통처리자")).trim(),
    memoStatus: memoStatus,
    memoUpdatedAt: kwStamp_(g("점장관리변경일시")),
    updatedAt: kwStamp_(g("수정일시")),
    version: version,
    saleType: kwText_(g("판매구분")).trim(),
    lines: [],
    spotEntries: []
  };
  if (sale.saleType !== "" && KW_SALE_TYPES.indexOf(sale.saleType) < 0) return null;
  if (!/^w-[0-9a-f-]{8,40}$/.test(sale.id) || !kwIsDate_(sale.receivedAt) || !kwIsDate_(sale.scheduledAt)) return null;
  return sale;
}

/** 상품 행 1개 → 응답 객체 (못 읽으면 null) */
function kwRowToLine_(r) {
  var g = function (h) { return r[KW_L[h]]; };
  var no = Number(kwText_(g("번호")).trim());
  var version = Number(kwText_(g("버전")).trim());
  var line = {
    id: kwText_(g("상품판매ID")).trim(),
    saleId: kwText_(g("판매ID")).trim(),
    saleType: kwText_(g("판매구분")).trim(),
    month: kwText_(g("번호월")).trim(),
    no: no,
    product: kwText_(g("상품")).trim(),
    plan: kwText_(g("요금제")),
    opened: kwText_(g("개통완료")).trim() === "Y",
    openedAt: kwStamp_(g("개통완료일시")),
    openedBy: kwText_(g("개통처리자")).trim(),
    version: version >= 1 ? version : 1
  };
  if (!/^wl-[0-9a-f-]{8,40}$/.test(line.id) || !/^w-[0-9a-f-]{8,40}$/.test(line.saleId) || KW_SALE_TYPES.indexOf(line.saleType) < 0 ||
    !/^\d{4}-\d{2}$/.test(line.month) || !(no >= 1) || Math.floor(no) !== no || KW_PRODUCTS.indexOf(line.product) < 0) return null;
  return line;
}

/** 충청 행 1개 → 응답 객체 (못 읽으면 null) */
function kwRowToSpot_(r) {
  var g = function (h) { return r[KW_S[h]]; };
  var amount = kwAmountCell_(g("금액"));
  var e = {
    id: kwText_(g("충청ID")).trim(),
    saleId: kwText_(g("판매ID")).trim(),
    spotNo: kwText_(g("충청번호")).trim(),
    amount: amount,
    batchId: kwText_(g("일괄ID")).trim(),
    createdAt: kwStamp_(g("등록일시"))
  };
  if (!/^ws-[0-9a-f-]{8,40}$/.test(e.id) || !/^w-[0-9a-f-]{8,40}$/.test(e.saleId) || !e.spotNo || amount === null) return null;
  return e;
}

/** 판매ID → [상품 행], [충청] 묶음 (사용 중인 것만) + 못 읽은 행 수 */
function kwAttachments_(ss) {
  var out = { lines: {}, spots: {}, invalid: 0 };
  var lrows = kwReadSheet_(ss, KW_LINES, KW_LINE_HEADER);
  for (var i = 0; i < lrows.length; i++) {
    if (kwText_(lrows[i][KW_L["상태"]]).trim() !== "사용") continue;
    var l = kwRowToLine_(lrows[i]);
    if (!l) { out.invalid++; continue; }
    (out.lines[l.saleId] = out.lines[l.saleId] || []).push(l);
  }
  var srows = kwReadSheet_(ss, KW_SPOTS, KW_SPOT_HEADER);
  for (var j = 0; j < srows.length; j++) {
    if (kwText_(srows[j][KW_S["상태"]]).trim() !== "사용") continue;
    var e = kwRowToSpot_(srows[j]);
    if (!e) { out.invalid++; continue; }
    (out.spots[e.saleId] = out.spots[e.saleId] || []).push(e);
  }
  return out;
}

/** 개통관리 대상 (3차): 순신규는 모든 상품, 약정갱신은 GTT 만 (약정갱신 인터넷·TV 는 재약정) */
function kwIsOpenTarget_(saleType, product) {
  return saleType === "순신규" || product === "GTT";
}

/** 상품별 판매구분 (4차): GTT 는 재약정 상품이 아니므로 보고가 약정갱신이어도 순신규. 그 밖의 상품은 보고 판매구분 그대로 */
function kwLineSaleType_(reportType, product) {
  return product === "GTT" ? "순신규" : reportType;
}

/** 그 달·그 판매구분에서 지금까지 쓴 가장 큰 번호 (취소·변경 전 번호 보존 행 포함 — 한 번 쓴 번호는 다시 쓰지 않음) */
function kwMaxNo_(lrows, month, saleType) {
  var maxNo = 0;
  for (var i = 0; i < lrows.length; i++) {
    if (kwText_(lrows[i][KW_L["번호월"]]).trim() !== month || kwText_(lrows[i][KW_L["판매구분"]]).trim() !== saleType) continue;
    var n = Number(kwText_(lrows[i][KW_L["번호"]]).trim());
    if (n > maxNo) maxNo = n;
  }
  return maxNo;
}

/**
 * 접수에 상품 행·충청을 붙이고 예산 확정(opened) 판단:
 *   상품 행이 있으면 개통 대상 상품이 모두 개통 완료일 때 확정.
 *   개통 대상이 없는 접수(GTT 없는 약정갱신)는 점장이 직접 확정한 것(접수 행 개통완료 칸 = renewConfirmed)만 확정.
 */
function kwAttach_(sale, att) {
  // 장표에 적힌 순서 그대로 (= 보고에 적은 상품 순서). 4차부터 한 접수에 순신규·약정갱신 번호가 섞일 수 있어 번호로 정렬하지 않음
  var lines = (att.lines[sale.id] || []).slice();
  sale.lines = lines.map(function (l) {
    return { id: l.id, saleType: l.saleType, month: l.month, no: l.no, product: l.product, plan: l.plan, opened: l.opened, openedAt: l.openedAt, openedBy: l.openedBy, version: l.version };
  });
  sale.spotEntries = (att.spots[sale.id] || []).map(function (e) {
    return { id: e.id, spotNo: e.spotNo, amount: e.amount, batchId: e.batchId, createdAt: e.createdAt };
  });
  // 접수 행의 개통완료 칸 (상품 행이 있는 접수에서는 "약정갱신 확정" 표시로만 쓴다)
  sale.renewConfirmed = sale.lines.length > 0 && sale.opened;
  sale.renewConfirmedAt = sale.renewConfirmed ? sale.openedAt : "";
  sale.renewConfirmedBy = sale.renewConfirmed ? sale.openedBy : "";
  if (sale.lines.length > 0) {
    var targets = 0;
    var all = true;
    var lastAt = "";
    var lastBy = "";
    for (var i = 0; i < sale.lines.length; i++) {
      var l = sale.lines[i];
      if (!kwIsOpenTarget_(l.saleType, l.product)) continue;
      targets++;
      if (!l.opened) all = false;
      else if (l.openedAt >= lastAt) { lastAt = l.openedAt; lastBy = l.openedBy; }
    }
    if (targets === 0) {
      sale.opened = sale.renewConfirmed;
      sale.openedAt = sale.renewConfirmedAt;
      sale.openedBy = sale.renewConfirmedBy;
    } else {
      sale.renewConfirmed = false;
      sale.renewConfirmedAt = "";
      sale.renewConfirmedBy = "";
      sale.opened = all;
      sale.openedAt = all ? lastAt : "";
      sale.openedBy = all ? lastBy : "";
    }
  }
  return sale;
}

/** 판매 1건을 상품 행·충청과 함께 다시 읽기 */
function kwLoadSale_(ss, id) {
  var sheet = ss.getSheetByName(KW_SALES);
  if (!sheet) return null;
  var rows = kwReadAll_(sheet);
  var idx = kwFindId_(rows, id);
  if (idx < 0) return null;
  var s = kwRowToSale_(rows[idx]);
  return s ? kwAttach_(s, kwAttachments_(ss)) : null;
}

function kwList_(ss) {
  var sheet = kwSheet_(ss, KW_SALES, KW_HEADER, false);
  if (!sheet) return { ok: true, message: "", sales: [], invalidRows: 0 };
  var problem = kwSalesHeaderState_(sheet);
  if (problem && problem !== "v1") return { ok: false, message: "유선판매원장 시트 제목이 다릅니다: " + problem };
  var att;
  try {
    att = kwAttachments_(ss);
  } catch (err) {
    return { ok: false, message: String(err.message || err) };
  }
  var rows = kwReadAll_(sheet);
  var sales = [];
  var invalid = att.invalid;
  for (var i = 0; i < rows.length; i++) {
    if (kwText_(rows[i][KW_C["상태"]]).trim() !== "사용") continue;
    var s = kwRowToSale_(rows[i]);
    if (s) sales.push(kwAttach_(s, att));
    else invalid++;
  }
  return { ok: true, message: "", sales: sales, invalidRows: invalid };
}

/* ── 등록 ── */
function kwCheckSale_(s) {
  if (!s || typeof s !== "object") return "판매 정보가 없습니다.";
  var strs = { customer: 40, line: 30, seller: 40, receivedAt: 10, scheduledAt: 10, plan: 300, benefitNo: 60, otherName: 300, spotNo: 60, dongpan: 30, memo: 2000 };
  for (var k in strs) if (!kwStr_(s[k], strs[k])) return k + " 값을 확인해 주세요.";
  if (!s.customer.trim() || !s.seller.trim()) return "고객명·판매자를 확인해 주세요.";
  if (!/^[0-9\-\s()]{4,30}$/.test(s.line) || !/\d/.test(s.line)) return "접속번호를 확인해 주세요.";
  if (!kwIsDate_(s.receivedAt) || !kwIsDate_(s.scheduledAt)) return "접수일·개통예정일을 확인해 주세요.";
  if (!(s.products instanceof Array) || s.products.length < 1 || s.products.length > 8) return "상품을 확인해 주세요.";
  for (var i = 0; i < s.products.length; i++) if (KW_PRODUCTS.indexOf(s.products[i]) < 0) return "상품을 확인해 주세요.";
  if (KW_SALE_TYPES.indexOf(s.saleType) < 0) return "판매구분(순신규·약정갱신)을 확인해 주세요.";
  if (!(s.plans instanceof Array) || s.plans.length !== s.products.length) return "상품별 요금제를 확인해 주세요 (상품 수와 같아야 합니다).";
  for (var p = 0; p < s.plans.length; p++) if (!kwStr_(s.plans[p], 100)) return "상품별 요금제를 확인해 주세요.";
  var amts = ["benefit", "kos", "other", "spot"];
  for (var j = 0; j < amts.length; j++) if (!kwIsAmount_(s[amts[j]])) return amts[j] + " 금액을 확인해 주세요.";
  return "";
}

function kwFindRequest_(rows, requestId) {
  for (var i = 0; i < rows.length; i++) if (kwText_(rows[i][KW_C["요청ID"]]).trim() === requestId) return i;
  return -1;
}

function kwCreate_(ss, body) {
  var requestId = body.requestId;
  if (typeof requestId !== "string" || !/^req-[0-9a-z-]{6,60}$/.test(requestId)) return { ok: false, message: "요청 ID 가 올바르지 않습니다." };
  var s = body.sale;
  var problem = kwCheckSale_(s);
  if (problem) return { ok: false, message: problem };
  var by = kwStr_(body.by, 40) && body.by ? body.by : "관리자";
  var w = kwSalesForWrite_(ss);
  if (w.problem) return { ok: false, message: w.problem };
  var sheet = w.sheet;
  var lineSheet = kwSheet_(ss, KW_LINES, KW_LINE_HEADER, true);
  var lp = kwHeaderProblem_(lineSheet, KW_LINE_HEADER);
  if (lp) return { ok: false, message: "유선상품판매 시트 제목이 달라 저장하지 않았습니다: " + lp };
  var rows = kwReadAll_(sheet);
  var dup = kwFindRequest_(rows, requestId);
  if (dup >= 0) {
    var existing = kwRowToSale_(rows[dup]);
    return { ok: true, message: "이미 등록된 요청입니다 (다시 저장하지 않음).", duplicate: true, sale: existing ? kwAttach_(existing, kwAttachments_(ss)) : null };
  }
  var now = kwNow_();
  var saleId = "w-" + Utilities.getUuid().toLowerCase();
  var month = s.receivedAt.slice(0, 7);

  // 1) 상품 행 먼저 (번호: 같은 달·같은 "상품별 판매구분"의 가장 큰 번호 + 1 — 취소·변경 전 번호도 다시 쓰지 않음)
  //    4차: 약정갱신 보고의 GTT 는 순신규 번호 (kwLineSaleType_)
  var lrows = lineSheet.getLastRow() >= 2 ? lineSheet.getRange(2, 1, lineSheet.getLastRow() - 1, KW_LINE_HEADER.length).getValues() : [];
  var nextNo = {};
  for (var ti = 0; ti < KW_SALE_TYPES.length; ti++) nextNo[KW_SALE_TYPES[ti]] = kwMaxNo_(lrows, month, KW_SALE_TYPES[ti]);
  var newLines = [];
  for (var k = 0; k < s.products.length; k++) {
    var lineType = kwLineSaleType_(s.saleType, s.products[k]);
    nextNo[lineType] += 1;
    var lr = [];
    for (var c = 0; c < KW_LINE_HEADER.length; c++) lr.push("");
    var setL = function (h, v) { lr[KW_L[h]] = v; };
    setL("상품판매ID", "wl-" + Utilities.getUuid().toLowerCase());
    setL("판매ID", saleId);
    setL("요청ID", requestId);
    setL("판매구분", lineType);
    setL("번호월", month);
    setL("번호", String(nextNo[lineType]));
    setL("상품", s.products[k]);
    setL("요금제", String(s.plans[k]).trim());
    setL("개통완료", "N");
    setL("등록일시", now);
    setL("수정일시", now);
    setL("버전", "1");
    setL("상태", "사용");
    newLines.push(lr);
  }
  var lt = lineSheet.getLastRow() + 1;
  lineSheet.getRange(lt, 1, newLines.length, KW_LINE_HEADER.length).setNumberFormat("@");
  lineSheet.getRange(lt, 1, newLines.length, KW_LINE_HEADER.length).setValues(newLines);

  // 2) 접수 1행 (예산은 여기서 한 번만)
  var row = [];
  for (var c2 = 0; c2 < KW_COLS; c2++) row.push("");
  var set = function (h, v) { row[KW_C[h]] = v; };
  set("판매ID", saleId);
  set("요청ID", requestId);
  set("등록일시", now);
  set("고객명", s.customer.trim());
  set("접속번호", s.line.trim());
  set("판매자", s.seller.trim());
  set("상품", s.products.join(","));
  set("접수일", s.receivedAt);
  set("개통예정일", s.scheduledAt);
  set("요금제", s.plan);
  set("고객혜택", s.benefit);
  set("고객혜택번호", s.benefitNo);
  set("확보금액(KOS제외)", s.kos);
  set("그외정책명", s.otherName);
  set("그외금액", s.other);
  set("충청번호", s.spotNo);
  set("충청금액", s.spot);
  set("동판", s.dongpan);
  set("점장관리", s.memo);
  set("개통완료", "N");
  set("점장관리상태", "미확인");
  set("수정일시", now);
  set("버전", 1);
  set("상태", "사용");
  set("판매구분", s.saleType);
  var target = sheet.getLastRow() + 1;
  for (var t = 0; t < KW_TEXT_COLS.length; t++) sheet.getRange(target, KW_C[KW_TEXT_COLS[t]] + 1).setNumberFormat("@");
  sheet.getRange(target, 1, 1, KW_COLS).setValues([row]);
  var saved = kwLoadSale_(ss, saleId);
  if (!saved || saved.line !== s.line.trim() || saved.lines.length !== s.products.length) {
    return { ok: false, message: "저장 후 확인에 실패했습니다. 유선판매원장 " + target + "행과 유선상품판매를 확인해 주세요." };
  }
  return { ok: true, message: "등록했습니다.", duplicate: false, sale: saved };
}

/* ── 상품 1개 개통 완료/해제 ── */
function kwLineOpen_(ss, body) {
  if (typeof body.lineId !== "string" || !/^wl-[0-9a-f-]{8,40}$/.test(body.lineId)) return { ok: false, message: "상품 판매 ID 가 올바르지 않습니다." };
  if (typeof body.version !== "number" || !(body.version >= 1)) return { ok: false, message: "버전 정보가 없습니다. 새로고침해 주세요." };
  if (typeof body.done !== "boolean") return { ok: false, message: "완료 여부가 없습니다." };
  var by = kwStr_(body.by, 40) && body.by ? body.by : "관리자";
  var sheet = ss.getSheetByName(KW_LINES);
  if (!sheet) return { ok: false, message: "유선상품판매 시트가 없습니다." };
  var hp = kwHeaderProblem_(sheet, KW_LINE_HEADER);
  if (hp) return { ok: false, message: "유선상품판매 시트 제목이 달라 저장하지 않았습니다: " + hp };
  var rows = sheet.getLastRow() >= 2 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, KW_LINE_HEADER.length).getValues() : [];
  var idx = -1;
  for (var i = 0; i < rows.length; i++) if (kwText_(rows[i][KW_L["상품판매ID"]]).trim() === body.lineId) { idx = i; break; }
  if (idx < 0 || kwText_(rows[idx][KW_L["상태"]]).trim() !== "사용") return { ok: false, message: "상품 판매를 찾지 못했습니다. 새로고침해 주세요." };
  var cur = kwRowToLine_(rows[idx]);
  if (!cur) return { ok: false, message: "상품 행을 읽지 못해 바꾸지 않았습니다 (유선상품판매 " + (idx + 2) + "행 확인)." };
  var sale = kwLoadSale_(ss, cur.saleId);
  if (!sale) return { ok: false, message: "연결된 접수를 찾지 못했습니다. 새로고침해 주세요." };
  if (cur.version !== body.version) return { ok: false, conflict: true, message: "다른 곳에서 먼저 바뀌었습니다. 새로고침해 최신 내용을 확인한 뒤 다시 해 주세요.", sale: sale };
  if (cur.opened === body.done) return { ok: false, message: body.done ? "이미 개통 완료입니다." : "이미 미완료 상태입니다." };
  var r = idx + 2;
  var now = kwNow_();
  var put = function (h, v) { var c = sheet.getRange(r, KW_L[h] + 1); c.setNumberFormat("@"); c.setValue(v); };
  put("개통완료", body.done ? "Y" : "N");
  put("개통완료일시", body.done ? now : "");
  put("개통처리자", body.done ? by : "");
  put("수정일시", now);
  put("버전", String(cur.version + 1));
  var label = cur.product + " " + cur.saleType + " No." + cur.no;
  kwLog_(ss, KW_OPEN_LOG, cur.saleId, label + (body.done ? " 개통 완료" : " 개통 완료 해제"),
    cur.opened ? "완료 (" + cur.openedAt + ")" : "미완료", body.done ? "완료" : "미완료", by);
  var saved = kwLoadSale_(ss, cur.saleId);
  var back = null;
  for (var j = 0; saved && j < saved.lines.length; j++) if (saved.lines[j].id === body.lineId) back = saved.lines[j];
  if (!back || back.opened !== body.done || back.version !== cur.version + 1) return { ok: false, message: "저장 후 확인에 실패했습니다. 새로고침해 확인해 주세요." };
  return { ok: true, message: "저장했습니다.", sale: saved };
}

/* ── 4차: 이전에 약정갱신 번호로 저장된 GTT → 순신규 번호로 변경 ── */
/*
 * 기존 상품 행(상품판매ID·판매ID·요금제·개통 완료 상태)은 그대로 두고 판매구분·번호만 바꾼다.
 * 접수 행(고객·예산·개통 예정일·점장관리·충청·그외)은 건드리지 않는다 → 예산은 그대로 접수 1번.
 * 변경 전 번호(약정갱신 No.n)는 상태 "변경전번호" 행으로 남겨 다시 발급되지 않게 하고, 유선개통이력에 변경 전·후를 남긴다.
 * 새 순신규 번호 = 그 달 순신규에서 지금까지 쓴 가장 큰 번호 + 1 (취소·보존 행 포함).
 */
var KW_RETIRED_STATUS = "변경전번호";

function kwLineRows_(sheet) {
  return sheet.getLastRow() >= 2 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, KW_LINE_HEADER.length).getValues() : [];
}

/** 바꿀 대상 (읽기 전용 미리보기): 사용 중인 약정갱신 GTT 상품 행 → 예상 새 번호 */
function kwRetypePreview_(ss) {
  var lineSheet = ss.getSheetByName(KW_LINES);
  if (!lineSheet) return { ok: true, message: "", items: [] };
  var hp = kwHeaderProblem_(lineSheet, KW_LINE_HEADER);
  if (hp) return { ok: false, message: "유선상품판매 시트 제목이 다릅니다: " + hp };
  var lrows = kwLineRows_(lineSheet);
  var next = {};
  var items = [];
  for (var i = 0; i < lrows.length; i++) {
    if (kwText_(lrows[i][KW_L["상태"]]).trim() !== "사용") continue;
    var l = kwRowToLine_(lrows[i]);
    if (!l || l.product !== "GTT" || l.saleType !== "약정갱신") continue;
    if (next[l.month] === undefined) next[l.month] = kwMaxNo_(lrows, l.month, "순신규");
    next[l.month] += 1;
    items.push({ saleId: l.saleId, lineId: l.id, version: l.version, month: l.month, product: l.product, plan: l.plan, opened: l.opened, from: { saleType: "약정갱신", no: l.no }, to: { saleType: "순신규", no: next[l.month] }, row: i + 2 });
  }
  return { ok: true, message: "", items: items };
}

function kwLineRetype_(ss, body) {
  if (typeof body.id !== "string" || !/^w-[0-9a-f-]{8,40}$/.test(body.id)) return { ok: false, message: "판매 ID 가 올바르지 않습니다." };
  if (!(body.lines instanceof Array) || body.lines.length < 1 || body.lines.length > 8) return { ok: false, message: "바꿀 GTT 상품 정보가 없습니다. 새로고침해 주세요." };
  var by = kwStr_(body.by, 40) && body.by ? body.by : "관리자";
  var lineSheet = ss.getSheetByName(KW_LINES);
  if (!lineSheet) return { ok: false, message: "유선상품판매 시트가 없습니다." };
  var hp = kwHeaderProblem_(lineSheet, KW_LINE_HEADER);
  if (hp) return { ok: false, message: "유선상품판매 시트 제목이 달라 바꾸지 않았습니다: " + hp };
  var sale = kwLoadSale_(ss, body.id);
  if (!sale) return { ok: false, message: "접수를 찾지 못했습니다. 새로고침해 주세요." };
  var lrows = kwLineRows_(lineSheet);
  // 지금 바꿔야 하는 행 (이 접수의 사용 중 약정갱신 GTT) — 화면이 본 것과 정확히 같아야 진행
  var targets = [];
  for (var i = 0; i < lrows.length; i++) {
    if (kwText_(lrows[i][KW_L["상태"]]).trim() !== "사용") continue;
    var l = kwRowToLine_(lrows[i]);
    if (!l || l.saleId !== body.id || l.product !== "GTT" || l.saleType !== "약정갱신") continue;
    targets.push({ idx: i, line: l });
  }
  if (targets.length === 0) return { ok: false, message: "이미 순신규로 바뀌었거나 바꿀 GTT 가 없습니다. 새로고침해 주세요.", sale: sale };
  if (targets.length !== body.lines.length) return { ok: false, conflict: true, message: "다른 곳에서 먼저 바뀌었습니다. 새로고침해 다시 확인해 주세요.", sale: sale };
  for (var t = 0; t < targets.length; t++) {
    var want = null;
    for (var b = 0; b < body.lines.length; b++) if (body.lines[b] && body.lines[b].id === targets[t].line.id) want = body.lines[b];
    if (!want || want.version !== targets[t].line.version) return { ok: false, conflict: true, message: "다른 곳에서 먼저 바뀌었습니다. 새로고침해 다시 확인해 주세요.", sale: sale };
  }
  var now = kwNow_();
  var nextNo = {};
  var retired = [];
  var changes = [];
  for (var k = 0; k < targets.length; k++) {
    var cur = targets[k].line;
    if (nextNo[cur.month] === undefined) nextNo[cur.month] = kwMaxNo_(lrows, cur.month, "순신규");
    nextNo[cur.month] += 1;
    var newNo = nextNo[cur.month];
    var r = targets[k].idx + 2;
    var put = function (h, v) { var c = lineSheet.getRange(r, KW_L[h] + 1); c.setNumberFormat("@"); c.setValue(v); };
    put("판매구분", "순신규");
    put("번호", String(newNo));
    put("수정일시", now);
    put("버전", String(cur.version + 1));
    // 변경 전 번호 보존 행 (사용 안 함 — 번호 재발급 방지·기록용)
    var keep = [];
    for (var c2 = 0; c2 < KW_LINE_HEADER.length; c2++) keep.push("");
    keep[KW_L["상품판매ID"]] = "wl-" + Utilities.getUuid().toLowerCase();
    keep[KW_L["판매ID"]] = body.id;
    keep[KW_L["요청ID"]] = "retype:" + cur.id;
    keep[KW_L["판매구분"]] = "약정갱신";
    keep[KW_L["번호월"]] = cur.month;
    keep[KW_L["번호"]] = String(cur.no);
    keep[KW_L["상품"]] = cur.product;
    keep[KW_L["요금제"]] = cur.plan;
    keep[KW_L["등록일시"]] = now;
    keep[KW_L["수정일시"]] = now;
    keep[KW_L["버전"]] = "1";
    keep[KW_L["상태"]] = KW_RETIRED_STATUS;
    retired.push(keep);
    changes.push({ lineId: cur.id, product: cur.product, month: cur.month, from: "약정갱신 No." + cur.no, to: "순신규 No." + newNo });
  }
  var at = lineSheet.getLastRow() + 1;
  lineSheet.getRange(at, 1, retired.length, KW_LINE_HEADER.length).setNumberFormat("@");
  lineSheet.getRange(at, 1, retired.length, KW_LINE_HEADER.length).setValues(retired);
  for (var g = 0; g < changes.length; g++) {
    kwLog_(ss, KW_OPEN_LOG, body.id, "판매번호 변경 (GTT 순신규 분리)",
      changes[g].product + " " + changes[g].month + " " + changes[g].from, changes[g].product + " " + changes[g].month + " " + changes[g].to, by);
  }
  var saved = kwLoadSale_(ss, body.id);
  var okBack = !!saved && saved.version === sale.version && saved.lines.length === sale.lines.length;
  for (var v = 0; okBack && v < changes.length; v++) {
    var found = false;
    for (var w = 0; w < saved.lines.length; w++) if (saved.lines[w].id === changes[v].lineId && saved.lines[w].saleType === "순신규") found = true;
    if (!found) okBack = false;
  }
  if (!okBack) return { ok: false, message: "저장 후 확인에 실패했습니다. 유선상품판매를 확인해 주세요." };
  return { ok: true, message: "GTT " + changes.length + "건을 순신규 번호로 바꿨습니다 (" + changes.map(function (x) { return x.from + " → " + x.to; }).join(", ") + ").", changes: changes, sale: saved };
}

/* ── 충청정책 (점장 등록) ── */
function kwSpotAdd_(ss, body) {
  var by = kwStr_(body.by, 40) && body.by ? body.by : "관리자";
  if (typeof body.batchId !== "string" || !/^wb-[0-9a-z-]{6,60}$/.test(body.batchId)) return { ok: false, message: "일괄 ID 가 올바르지 않습니다." };
  var spotNo = typeof body.spotNo === "string" ? body.spotNo.trim() : "";
  if (!spotNo || spotNo.length > 30) return { ok: false, message: "충청번호를 확인해 주세요." };
  if (!kwIsAmount_(body.amount) || body.amount < 1) return { ok: false, message: "충청 확보금액을 확인해 주세요 (1원 이상)." };
  var targets = body.targets;
  if (!(targets instanceof Array) || targets.length < 1 || targets.length > 100) return { ok: false, message: "대상 판매를 1~100건 선택해 주세요." };
  var seen = {};
  for (var i = 0; i < targets.length; i++) {
    if (typeof targets[i] !== "string" || !/^w-[0-9a-f-]{8,40}$/.test(targets[i]) || seen[targets[i]]) return { ok: false, message: "대상 판매 ID 가 올바르지 않거나 겹칩니다." };
    seen[targets[i]] = true;
  }
  var sheet = kwSheet_(ss, KW_SPOTS, KW_SPOT_HEADER, true);
  var hp = kwHeaderProblem_(sheet, KW_SPOT_HEADER);
  if (hp) return { ok: false, message: "유선충청내역 시트 제목이 달라 저장하지 않았습니다: " + hp };
  var srows = sheet.getLastRow() >= 2 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, KW_SPOT_HEADER.length).getValues() : [];
  for (var b = 0; b < srows.length; b++) {
    if (kwText_(srows[b][KW_S["일괄ID"]]).trim() === body.batchId) return { ok: true, message: "이미 처리된 일괄등록입니다 (다시 저장하지 않음).", duplicate: true, added: 0, skipped: [], sales: kwSalesOf_(ss, targets) };
  }
  var salesSheet = ss.getSheetByName(KW_SALES);
  if (!salesSheet) return { ok: false, message: "유선판매원장 시트가 없습니다." };
  var rows = kwReadAll_(salesSheet);
  var att = kwAttachments_(ss);
  var add = [];
  var skipped = [];
  var now = kwNow_();
  for (var t = 0; t < targets.length; t++) {
    var idx = kwFindId_(rows, targets[t]);
    var sale = idx >= 0 && kwText_(rows[idx][KW_C["상태"]]).trim() === "사용" ? kwRowToSale_(rows[idx]) : null;
    if (!sale) { skipped.push({ id: targets[t], reason: "판매를 찾지 못함" }); continue; }
    kwAttach_(sale, att);
    var dupNo = sale.spotNo.trim() === spotNo;
    for (var e = 0; e < sale.spotEntries.length; e++) if (sale.spotEntries[e].spotNo === spotNo) dupNo = true;
    if (dupNo) { skipped.push({ id: targets[t], reason: "같은 충청번호(" + spotNo + ")가 이미 등록됨" }); continue; }
    var row = [];
    for (var c = 0; c < KW_SPOT_HEADER.length; c++) row.push("");
    row[KW_S["충청ID"]] = "ws-" + Utilities.getUuid().toLowerCase();
    row[KW_S["판매ID"]] = targets[t];
    row[KW_S["충청번호"]] = spotNo;
    row[KW_S["금액"]] = String(body.amount);
    row[KW_S["일괄ID"]] = body.batchId;
    row[KW_S["등록일시"]] = now;
    row[KW_S["등록자"]] = by;
    row[KW_S["상태"]] = "사용";
    add.push(row);
  }
  if (add.length > 0) {
    var target = sheet.getLastRow() + 1;
    sheet.getRange(target, 1, add.length, KW_SPOT_HEADER.length).setNumberFormat("@");
    sheet.getRange(target, 1, add.length, KW_SPOT_HEADER.length).setValues(add);
    for (var a = 0; a < add.length; a++) kwLog_(ss, KW_BUDGET_LOG, add[a][KW_S["판매ID"]], "충청 등록", "-", spotNo + " " + body.amount, by);
  }
  return { ok: true, message: add.length + "건 등록" + (skipped.length ? ", " + skipped.length + "건 제외" : ""), added: add.length, skipped: skipped, sales: kwSalesOf_(ss, targets) };
}

function kwSpotCancel_(ss, body) {
  var by = kwStr_(body.by, 40) && body.by ? body.by : "관리자";
  var ids = body.entryIds;
  var batchId = body.batchId;
  if (ids !== undefined && (!(ids instanceof Array) || ids.length < 1 || ids.length > 200)) return { ok: false, message: "취소할 충청 등록을 확인해 주세요." };
  if (ids === undefined && (typeof batchId !== "string" || !/^wb-[0-9a-z-]{6,60}$/.test(batchId))) return { ok: false, message: "취소할 충청 등록을 확인해 주세요." };
  var sheet = ss.getSheetByName(KW_SPOTS);
  if (!sheet) return { ok: false, message: "유선충청내역 시트가 없습니다." };
  var hp = kwHeaderProblem_(sheet, KW_SPOT_HEADER);
  if (hp) return { ok: false, message: "유선충청내역 시트 제목이 달라 바꾸지 않았습니다: " + hp };
  var rows = sheet.getLastRow() >= 2 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, KW_SPOT_HEADER.length).getValues() : [];
  var now = kwNow_();
  var touched = [];
  var count = 0;
  for (var i = 0; i < rows.length; i++) {
    var id = kwText_(rows[i][KW_S["충청ID"]]).trim();
    var hit = ids !== undefined ? ids.indexOf(id) >= 0 : kwText_(rows[i][KW_S["일괄ID"]]).trim() === batchId;
    if (!hit || kwText_(rows[i][KW_S["상태"]]).trim() !== "사용") continue;
    var r = i + 2;
    var put = function (h, v) { var c = sheet.getRange(r, KW_S[h] + 1); c.setNumberFormat("@"); c.setValue(v); };
    put("상태", "취소");
    put("변경일시", now);
    put("변경자", by);
    var saleId = kwText_(rows[i][KW_S["판매ID"]]).trim();
    kwLog_(ss, KW_BUDGET_LOG, saleId, "충청 취소", kwText_(rows[i][KW_S["충청번호"]]).trim() + " " + kwText_(rows[i][KW_S["금액"]]).trim(), "-", by);
    if (touched.indexOf(saleId) < 0) touched.push(saleId);
    count++;
  }
  if (count === 0) return { ok: false, message: "취소할 충청 등록이 없습니다 (이미 취소됨). 새로고침해 주세요." };
  return { ok: true, message: count + "건 취소", cancelled: count, sales: kwSalesOf_(ss, touched) };
}

/** 여러 판매를 상품 행·충청과 함께 다시 읽기 */
function kwSalesOf_(ss, ids) {
  var sheet = ss.getSheetByName(KW_SALES);
  if (!sheet) return [];
  var rows = kwReadAll_(sheet);
  var att = kwAttachments_(ss);
  var out = [];
  for (var i = 0; i < ids.length; i++) {
    var idx = kwFindId_(rows, ids[i]);
    if (idx < 0) continue;
    var s = kwRowToSale_(rows[idx]);
    if (s) out.push(kwAttach_(s, att));
  }
  return out;
}

/* ── 변경 (개통·예정일·점장관리·예산) ── */
function kwFindId_(rows, id) {
  for (var i = 0; i < rows.length; i++) if (kwText_(rows[i][KW_C["판매ID"]]).trim() === id) return i;
  return -1;
}

function kwLog_(ss, name, id, action, before, after, by) {
  var sheet = kwSheet_(ss, name, KW_LOG_HEADER, true);
  var hp = kwHeaderProblem_(sheet, KW_LOG_HEADER);
  if (hp) throw new Error(name + " 시트 제목이 다릅니다: " + hp);
  var target = sheet.getLastRow() + 1;
  sheet.getRange(target, 1, 1, KW_LOG_HEADER.length).setNumberFormat("@");
  sheet.getRange(target, 1, 1, KW_LOG_HEADER.length).setValues([[kwNow_(), id, action, String(before).slice(0, 1000), String(after).slice(0, 1000), by]]);
}

function kwChange_(ss, body) {
  var op = body.op;
  if (typeof body.id !== "string" || !/^w-[0-9a-f-]{8,40}$/.test(body.id)) return { ok: false, message: "판매 ID 가 올바르지 않습니다." };
  if (typeof body.version !== "number" || !(body.version >= 1)) return { ok: false, message: "버전 정보가 없습니다. 새로고침해 주세요." };
  var by = kwStr_(body.by, 40) && body.by ? body.by : "관리자";
  if (!ss.getSheetByName(KW_SALES)) return { ok: false, message: "유선판매원장 시트가 없습니다." };
  var w = kwSalesForWrite_(ss);
  if (w.problem) return { ok: false, message: w.problem };
  var sheet = w.sheet;
  var rows = kwReadAll_(sheet);
  var idx = kwFindId_(rows, body.id);
  if (idx < 0 || kwText_(rows[idx][KW_C["상태"]]).trim() !== "사용") return { ok: false, message: "판매를 찾지 못했습니다. 새로고침해 주세요." };
  var cur = kwRowToSale_(rows[idx]);
  if (!cur) return { ok: false, message: "장표 행을 읽지 못해 바꾸지 않았습니다 (유선판매원장 " + (idx + 2) + "행 확인)." };
  kwAttach_(cur, kwAttachments_(ss));
  if (cur.version !== body.version) return { ok: false, conflict: true, message: "다른 곳에서 먼저 바뀌었습니다. 새로고침해 최신 내용을 확인한 뒤 다시 해 주세요.", sale: cur };
  var r = idx + 2;
  var now = kwNow_();
  var cell = function (h) { return sheet.getRange(r, KW_C[h] + 1); };
  var setText = function (h, v) { cell(h).setNumberFormat("@"); cell(h).setValue(v); };

  if (op === "open") {
    if (typeof body.done !== "boolean") return { ok: false, message: "완료 여부가 없습니다." };
    if (cur.lines.length > 0) return { ok: false, message: "상품별 판매가 있는 접수입니다. 상품마다 개통 완료를 체크해 주세요." };
    if (cur.opened === body.done) return { ok: false, message: body.done ? "이미 개통 완료입니다." : "이미 미완료 상태입니다." };
    setText("개통완료", body.done ? "Y" : "N");
    setText("개통완료일시", body.done ? now : "");
    setText("개통처리자", body.done ? by : "");
    kwLog_(ss, KW_OPEN_LOG, body.id, body.done ? "개통 완료" : "개통 완료 해제",
      cur.opened ? "완료 (" + cur.openedAt + ")" : "미완료", body.done ? "완료" : "미완료", by);
  } else if (op === "renewConfirm") {
    if (typeof body.done !== "boolean") return { ok: false, message: "확정 여부가 없습니다." };
    var hasTarget = false;
    for (var t = 0; t < cur.lines.length; t++) if (kwIsOpenTarget_(cur.lines[t].saleType, cur.lines[t].product)) hasTarget = true;
    if (cur.saleType !== "약정갱신" || cur.lines.length === 0 || hasTarget) return { ok: false, message: "GTT 없는 약정갱신 접수만 직접 확정할 수 있습니다 (그 외는 개통관리에서 개통 완료로 확정)." };
    if (cur.renewConfirmed === body.done) return { ok: false, message: body.done ? "이미 확정된 약정갱신입니다." : "이미 확정 전(예정) 상태입니다." };
    setText("개통완료", body.done ? "Y" : "N");
    setText("개통완료일시", body.done ? now : "");
    setText("개통처리자", body.done ? by : "");
    kwLog_(ss, KW_BUDGET_LOG, body.id, body.done ? "약정갱신 확정" : "약정갱신 확정 해제",
      cur.renewConfirmed ? "확정 (" + cur.renewConfirmedAt + ")" : "예정", body.done ? "확정" : "예정", by);
  } else if (op === "schedule") {
    if (!kwIsDate_(body.date)) return { ok: false, message: "개통 예정일을 확인해 주세요." };
    if (body.date < cur.receivedAt) return { ok: false, message: "개통 예정일이 접수일보다 앞섭니다." };
    if (body.date === cur.scheduledAt) return { ok: false, message: "개통 예정일이 같습니다." };
    setText("개통예정일", body.date);
    kwLog_(ss, KW_OPEN_LOG, body.id, "개통 예정일 변경", cur.scheduledAt, body.date, by);
  } else if (op === "memo") {
    if (KW_MEMO_STATUSES.indexOf(body.status) < 0) return { ok: false, message: "점장관리 상태를 확인해 주세요." };
    if (body.status === cur.memoStatus) return { ok: false, message: "점장관리 상태가 같습니다." };
    setText("점장관리상태", body.status);
    setText("점장관리변경일시", now);
    kwLog_(ss, KW_MEMO_LOG, body.id, "상태 변경", cur.memoStatus, body.status, by);
  } else if (op === "budget") {
    var keepSpot = body.spot === undefined && body.spotNo === undefined;
    var next = { kos: body.kos, otherName: body.otherName, other: body.other, spotNo: keepSpot ? cur.spotNo : body.spotNo, spot: keepSpot ? cur.spot : body.spot, benefit: body.benefit };
    if (!kwIsAmount_(next.kos) || !kwIsAmount_(next.other) || !kwIsAmount_(next.spot) || !kwIsAmount_(next.benefit)) return { ok: false, message: "금액을 확인해 주세요 (0 이상 정수)." };
    if (!kwStr_(next.otherName, 300) || !kwStr_(next.spotNo, 60)) return { ok: false, message: "정책명·번호를 확인해 주세요." };
    next.otherName = String(next.otherName).trim();
    next.spotNo = String(next.spotNo).trim();
    var before = { kos: cur.kos, otherName: cur.otherName, other: cur.other, spotNo: cur.spotNo, spot: cur.spot, benefit: cur.benefit };
    if (JSON.stringify(before) === JSON.stringify(next)) return { ok: false, message: "바뀐 금액·정책명이 없습니다." };
    cell("확보금액(KOS제외)").setValue(next.kos);
    setText("그외정책명", next.otherName);
    cell("그외금액").setValue(next.other);
    setText("충청번호", next.spotNo);
    cell("충청금액").setValue(next.spot);
    cell("고객혜택").setValue(next.benefit);
    // 변경 전/후는 되돌리기에 쓰도록 값 그대로(JSON) 남김 — 고객명·접속번호는 넣지 않음
    var action = body.reason === "revert" ? "예산 되돌리기" : body.reason === "other" ? "그외 정책 수정" : "예산 수정";
    kwLog_(ss, KW_BUDGET_LOG, body.id, action, JSON.stringify(before), JSON.stringify(next), by);
  } else {
    return { ok: false, message: "알 수 없는 유선 작업입니다." };
  }
  setText("수정일시", now);
  cell("버전").setValue(cur.version + 1);
  var saved = kwLoadSale_(ss, body.id);
  if (!saved || saved.id !== body.id || saved.version !== cur.version + 1) return { ok: false, message: "저장 후 확인에 실패했습니다. 새로고침해 확인해 주세요." };
  return { ok: true, message: "저장했습니다.", sale: saved };
}

/* ── 이력 ── */
function kwHistory_(ss, body) {
  if (typeof body.id !== "string" || !/^w-[0-9a-f-]{8,40}$/.test(body.id)) return { ok: false, message: "판매 ID 가 올바르지 않습니다." };
  var out = [];
  var kinds = [[KW_OPEN_LOG, "개통"], [KW_MEMO_LOG, "점장관리"], [KW_BUDGET_LOG, "예산"]];
  for (var k = 0; k < kinds.length; k++) {
    var sheet = ss.getSheetByName(kinds[k][0]);
    if (!sheet || sheet.getLastRow() < 2) continue;
    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, KW_LOG_HEADER.length).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (kwText_(rows[i][1]).trim() !== body.id) continue;
      var action = kwText_(rows[i][2]);
      out.push({
        at: kwStamp_(rows[i][0]),
        id: body.id,
        kind: kinds[k][1] === "개통" && action === "개통 예정일 변경" ? "개통예정일" : kinds[k][1] === "개통" && action.indexOf("판매번호") === 0 ? "판매번호" : kinds[k][1] === "예산" && action.indexOf("충청") === 0 ? "충청" : kinds[k][1] === "예산" && action.indexOf("약정갱신") === 0 ? "예산확정" : kinds[k][1],
        action: action,
        before: kwText_(rows[i][3]).slice(0, 1000),
        after: kwText_(rows[i][4]).slice(0, 1000),
        by: kwText_(rows[i][5])
      });
    }
  }
  out.sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
  return { ok: true, message: "", history: out };
}
