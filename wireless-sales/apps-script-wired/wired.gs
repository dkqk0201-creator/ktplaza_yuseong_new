/**
 * KT플라자 유성점 관리 — 유선관리 Apps Script (무선 Apps Script 와 별도 프로젝트, 2026-11-29 1차)
 *
 * 무선장표·무선 Apps Script 와 완전히 분리:
 *   - 스크립트 속성 WIRED_SPREADSHEET_ID 의 "유선 전용" 스프레드시트만 연다 (무선장표 ID 를 넣으면 거부 — 아래 시트 이름 확인).
 *   - 스크립트 속성 API_SECRET 이 요청의 secret 과 같을 때만 처리 (웹앱 서버 환경변수 WIRED_APPS_SCRIPT_API_SECRET).
 * 시트 (없으면 첫 쓰기 때 만들고 1행에 제목, 제목이 다르면 아무것도 쓰지 않음):
 *   "유선판매원장"     — 판매 1건(고객 1명의 접수 1건) = 1행. 인터넷+TV 도 1행 (상품 칸에 "인터넷,TV")
 *   "유선개통이력"     — 개통 완료/해제·개통 예정일 변경 1건 = 1행
 *   "유선점장관리이력" — 점장관리 상태 변경 1건 = 1행
 *   "유선예산수정이력" — 예산 4항목 수정 1건 = 1행 (변경 전/후)
 * 접속번호·고객혜택번호·충청번호·날짜는 글자 서식(@)으로 써서 앞자리 0 이 사라지지 않게 한다.
 * 동시 처리: LockService 로 한 번에 하나. 같은 요청ID 재전송은 새로 쓰지 않음(중복 등록 방지).
 * 수정은 화면에서 본 버전(version)과 같을 때만 (다른 곳에서 먼저 바뀌면 거부).
 *
 * 요청: { secret, action: "wired", op, ... }
 *   op "ping"     → { handler, sheets }
 *   op "list"     → { sales: [...], invalidRows }
 *   op "create"   { requestId, sale, by } → { sale, duplicate }
 *   op "open"     { id, version, done: true|false, by } → { sale }
 *   op "schedule" { id, version, date, by } → { sale }
 *   op "memo"     { id, version, status: "미확인"|"확인"|"처리완료", by } → { sale }
 *   op "budget"   { id, version, kos, otherName, other, spotNo, spot, benefit, by } → { sale }
 *   op "history"  { id } → { history: [...] }
 * 응답 handler: "ktp-wired"
 */
var KW_HANDLER = "ktp-wired";
var KW_SALES = "유선판매원장";
var KW_OPEN_LOG = "유선개통이력";
var KW_MEMO_LOG = "유선점장관리이력";
var KW_BUDGET_LOG = "유선예산수정이력";
var KW_HEADER = ["판매ID", "요청ID", "등록일시", "고객명", "접속번호", "판매자", "상품", "접수일", "개통예정일", "요금제", "고객혜택", "고객혜택번호",
  "확보금액(KOS제외)", "그외정책명", "그외금액", "충청번호", "충청금액", "동판", "점장관리", "개통완료", "개통완료일시", "개통처리자",
  "점장관리상태", "점장관리변경일시", "수정일시", "버전", "상태"];
var KW_LOG_HEADER = ["일시", "판매ID", "작업", "변경 전", "변경 후", "처리자"];
var KW_COLS = KW_HEADER.length;
var KW_C = {};
(function () { for (var i = 0; i < KW_HEADER.length; i++) KW_C[KW_HEADER[i]] = i; })();
/** 글자 서식으로 쓸 칸 (앞자리 0·날짜 자동변환 방지) */
var KW_TEXT_COLS = ["판매ID", "요청ID", "등록일시", "고객명", "접속번호", "판매자", "상품", "접수일", "개통예정일", "요금제", "고객혜택번호",
  "그외정책명", "충청번호", "동판", "점장관리", "개통완료", "개통완료일시", "개통처리자", "점장관리상태", "점장관리변경일시", "수정일시", "상태"];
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
  if (["create", "open", "schedule", "memo", "budget"].indexOf(op) < 0) return { ok: false, message: "알 수 없는 유선 작업입니다." };

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return { ok: false, message: "다른 저장이 진행 중입니다. 잠시 후 다시 시도해 주세요.", busy: true };
  try {
    if (op === "create") return kwCreate_(ss, body);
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

/** 편집기에서 한 번 실행: 시트 4개와 제목·글자 서식을 미리 만든다 (선택 — 첫 등록 때도 자동으로 만들어짐) */
function wiredSetup() {
  var ss = kwSpreadsheet_();
  kwSheet_(ss, KW_SALES, KW_HEADER, true);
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
    version: version
  };
  if (!/^w-[0-9a-f-]{8,40}$/.test(sale.id) || !kwIsDate_(sale.receivedAt) || !kwIsDate_(sale.scheduledAt)) return null;
  return sale;
}

function kwReadAll_(sheet) {
  var last = sheet.getLastRow();
  if (last < 2) return [];
  return sheet.getRange(2, 1, last - 1, KW_COLS).getValues();
}

function kwList_(ss) {
  var sheet = kwSheet_(ss, KW_SALES, KW_HEADER, false);
  if (!sheet) return { ok: true, message: "", sales: [], invalidRows: 0 };
  var problem = kwHeaderProblem_(sheet, KW_HEADER);
  if (problem) return { ok: false, message: "유선판매원장 시트 제목이 다릅니다: " + problem };
  var rows = kwReadAll_(sheet);
  var sales = [];
  var invalid = 0;
  for (var i = 0; i < rows.length; i++) {
    if (kwText_(rows[i][KW_C["상태"]]).trim() !== "사용") continue;
    var s = kwRowToSale_(rows[i]);
    if (s) sales.push(s);
    else invalid++;
  }
  return { ok: true, message: "", sales: sales, invalidRows: invalid };
}

/* ── 등록 ── */
function kwCheckSale_(s) {
  if (!s || typeof s !== "object") return "판매 정보가 없습니다.";
  var strs = { customer: 40, line: 30, seller: 40, receivedAt: 10, scheduledAt: 10, plan: 300, benefitNo: 60, otherName: 100, spotNo: 60, dongpan: 30, memo: 2000 };
  for (var k in strs) if (!kwStr_(s[k], strs[k])) return k + " 값을 확인해 주세요.";
  if (!s.customer.trim() || !s.seller.trim()) return "고객명·판매자를 확인해 주세요.";
  if (!/^[0-9\-\s()]{4,30}$/.test(s.line) || !/\d/.test(s.line)) return "접속번호를 확인해 주세요.";
  if (!kwIsDate_(s.receivedAt) || !kwIsDate_(s.scheduledAt)) return "접수일·개통예정일을 확인해 주세요.";
  if (!(s.products instanceof Array) || s.products.length < 1 || s.products.length > 8) return "상품을 확인해 주세요.";
  for (var i = 0; i < s.products.length; i++) if (KW_PRODUCTS.indexOf(s.products[i]) < 0) return "상품을 확인해 주세요.";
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
  var sheet = kwSheet_(ss, KW_SALES, KW_HEADER, true);
  var hp = kwHeaderProblem_(sheet, KW_HEADER);
  if (hp) return { ok: false, message: "유선판매원장 시트 제목이 달라 저장하지 않았습니다: " + hp };
  var rows = kwReadAll_(sheet);
  var dup = kwFindRequest_(rows, requestId);
  if (dup >= 0) return { ok: true, message: "이미 등록된 요청입니다 (다시 저장하지 않음).", duplicate: true, sale: kwRowToSale_(rows[dup]) };
  var now = kwNow_();
  var row = [];
  for (var c = 0; c < KW_COLS; c++) row.push("");
  var set = function (h, v) { row[KW_C[h]] = v; };
  set("판매ID", "w-" + Utilities.getUuid().toLowerCase());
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
  var target = sheet.getLastRow() + 1;
  var range = sheet.getRange(target, 1, 1, KW_COLS);
  for (var t = 0; t < KW_TEXT_COLS.length; t++) sheet.getRange(target, KW_C[KW_TEXT_COLS[t]] + 1).setNumberFormat("@");
  range.setValues([row]);
  var back = sheet.getRange(target, 1, 1, KW_COLS).getValues()[0];
  var saved = kwRowToSale_(back);
  if (!saved || saved.line !== s.line.trim() || kwText_(back[KW_C["요청ID"]]) !== requestId) {
    return { ok: false, message: "저장 후 확인에 실패했습니다. 유선판매원장 " + target + "행을 확인해 주세요." };
  }
  return { ok: true, message: "등록했습니다.", duplicate: false, sale: saved };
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
  sheet.getRange(target, 1, 1, KW_LOG_HEADER.length).setValues([[kwNow_(), id, action, String(before).slice(0, 400), String(after).slice(0, 400), by]]);
}

function kwBudgetText_(o) {
  return "확보(KOS제외) " + o.kos + " · 그외 " + (o.otherName ? "[" + o.otherName + "] " : "") + o.other +
    " · 충청 " + (o.spotNo ? "[" + o.spotNo + "] " : "") + o.spot + " · 고객혜택 " + o.benefit;
}

function kwChange_(ss, body) {
  var op = body.op;
  if (typeof body.id !== "string" || !/^w-[0-9a-f-]{8,40}$/.test(body.id)) return { ok: false, message: "판매 ID 가 올바르지 않습니다." };
  if (typeof body.version !== "number" || !(body.version >= 1)) return { ok: false, message: "버전 정보가 없습니다. 새로고침해 주세요." };
  var by = kwStr_(body.by, 40) && body.by ? body.by : "관리자";
  var sheet = kwSheet_(ss, KW_SALES, KW_HEADER, false);
  if (!sheet) return { ok: false, message: "유선판매원장 시트가 없습니다." };
  var hp = kwHeaderProblem_(sheet, KW_HEADER);
  if (hp) return { ok: false, message: "유선판매원장 시트 제목이 달라 저장하지 않았습니다: " + hp };
  var rows = kwReadAll_(sheet);
  var idx = kwFindId_(rows, body.id);
  if (idx < 0 || kwText_(rows[idx][KW_C["상태"]]).trim() !== "사용") return { ok: false, message: "판매를 찾지 못했습니다. 새로고침해 주세요." };
  var cur = kwRowToSale_(rows[idx]);
  if (!cur) return { ok: false, message: "장표 행을 읽지 못해 바꾸지 않았습니다 (유선판매원장 " + (idx + 2) + "행 확인)." };
  if (cur.version !== body.version) return { ok: false, conflict: true, message: "다른 곳에서 먼저 바뀌었습니다. 새로고침해 최신 내용을 확인한 뒤 다시 해 주세요.", sale: cur };
  var r = idx + 2;
  var now = kwNow_();
  var cell = function (h) { return sheet.getRange(r, KW_C[h] + 1); };
  var setText = function (h, v) { cell(h).setNumberFormat("@"); cell(h).setValue(v); };

  if (op === "open") {
    if (typeof body.done !== "boolean") return { ok: false, message: "완료 여부가 없습니다." };
    if (cur.opened === body.done) return { ok: false, message: body.done ? "이미 개통 완료입니다." : "이미 미완료 상태입니다." };
    setText("개통완료", body.done ? "Y" : "N");
    setText("개통완료일시", body.done ? now : "");
    setText("개통처리자", body.done ? by : "");
    kwLog_(ss, KW_OPEN_LOG, body.id, body.done ? "개통 완료" : "개통 완료 해제",
      cur.opened ? "완료 (" + cur.openedAt + ")" : "미완료", body.done ? "완료" : "미완료", by);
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
    var next = { kos: body.kos, otherName: body.otherName, other: body.other, spotNo: body.spotNo, spot: body.spot, benefit: body.benefit };
    if (!kwIsAmount_(next.kos) || !kwIsAmount_(next.other) || !kwIsAmount_(next.spot) || !kwIsAmount_(next.benefit)) return { ok: false, message: "금액을 확인해 주세요 (0 이상 정수)." };
    if (!kwStr_(next.otherName, 100) || !kwStr_(next.spotNo, 60)) return { ok: false, message: "정책명·번호를 확인해 주세요." };
    if (next.other > 0 && !String(next.otherName).trim()) return { ok: false, message: "그외(스팟제외) 정책명이 없습니다." };
    var before = { kos: cur.kos, otherName: cur.otherName, other: cur.other, spotNo: cur.spotNo, spot: cur.spot, benefit: cur.benefit };
    if (kwBudgetText_(before) === kwBudgetText_(next)) return { ok: false, message: "바뀐 금액이 없습니다." };
    cell("확보금액(KOS제외)").setValue(next.kos);
    setText("그외정책명", String(next.otherName).trim());
    cell("그외금액").setValue(next.other);
    setText("충청번호", String(next.spotNo).trim());
    cell("충청금액").setValue(next.spot);
    cell("고객혜택").setValue(next.benefit);
    kwLog_(ss, KW_BUDGET_LOG, body.id, "예산 수정", kwBudgetText_(before), kwBudgetText_(next), by);
  } else {
    return { ok: false, message: "알 수 없는 유선 작업입니다." };
  }
  setText("수정일시", now);
  cell("버전").setValue(cur.version + 1);
  var saved = kwRowToSale_(sheet.getRange(r, 1, 1, KW_COLS).getValues()[0]);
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
        kind: kinds[k][1] === "개통" && action === "개통 예정일 변경" ? "개통예정일" : kinds[k][1],
        action: action,
        before: kwText_(rows[i][3]),
        after: kwText_(rows[i][4]),
        by: kwText_(rows[i][5])
      });
    }
  }
  out.sort(function (a, b) { return a.at < b.at ? -1 : a.at > b.at ? 1 : 0; });
  return { ok: true, message: "", history: out };
}
