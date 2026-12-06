/**
 * 무선 판매 관리 웹앱 — 기존 판매 수정 (Apps Script 의 update-handler.gs 전체를 이 내용으로 교체)
 *
 * 다른 수정 코드와 섞이지 않도록 전용 이름을 쓴다:
 *   요청 action = "sale-update", 함수 = wsHandleSaleUpdate_, 응답 handler = "ws-sale-update"
 * doPost 맨 위에 아래 한 줄이 있어야 한다:
 *   var saleUpdateResponse = wsHandleSaleUpdate_(e); if (saleUpdateResponse) return saleUpdateResponse;
 *
 * 요청: {
 *   secret, action: "sale-update",
 *   target: { sheet, row, no, activatedAt, customer, ctn },   ← 화면에서 본 판매 건
 *   changes: [{ col, before, value }, ...]                     ← 바꿀 칸만 (col: 0=A … 37=AL)
 *            + [{ col, before, check: true }, ...]               ← 쓰지 않고 현재 값만 확인하는 칸 (선택)
 * }
 * - check: true 칸은 장표에 쓰지 않는다. 지금 값이 before 와 같은지만 확인한다 (예전 화면 호환).
 * - 새 행을 찾지 않는다. target 의 "같은 월 시트 / 같은 행"만 고친다.
 * - B열(No.)·C열(개통일)은 절대 고치지 않는다 (요청에 있으면 거부).
 * - 행 번호만 믿지 않고 No.(B)·개통일(C)·고객(D)·CTN(E) 이 화면에서 본 값과 모두 같을 때만 고친다.
 * - 바꿀 칸마다 지금 장표 값이 화면에서 본 값(before)과 같은지 확인한다
 *   (그사이 다른 사람이 고쳤으면 덮어쓰지 않고 거부).
 * - 수식이 들어 있는 칸은 고치지 않는다 (요청에 있으면 거부).
 * - N·U·AB·AC열은 같은 행 수식(N = SUM(O:T), U = SUM(V:Y), AB = Z−AA, AC = N−U+AB 최종 남은 예산)을 유지한다.
 *   웹앱은 이 4칸을 보내지 않으며, 수정한 행의 4칸 중 아직 숫자(예전 저장분)인 칸은
 *   수정과 함께 그 행의 수식으로 바꾼다 (수식은 save-handler.gs 의 wsRowFormula_ 와 같다).
 *   단 요청에 keepRowFormulas: true 가 있으면 이 변환도 하지 않고 바꿀 칸만 쓴다
 *   (카드실적 "등록완료": AG열 하나만 O 로).
 * - 열 구조(6·7행 제목)가 웹앱과 다르면 아무것도 하지 않는다.
 * - LockService 로 저장·삭제·수정이 한 번에 하나만 처리되게 한다.
 * - 수정 후 B열 판매 No. 를 다시 매긴다 (개통구분을 UMNP ↔ 일반으로 바꾸면 그 아래 번호가 바뀜, save-handler.gs 의
 *   wsRenumberSaleRows_). UMNP 행은 No. 가 빈칸이라 화면에서 본 No. 도 빈칸이어야 한다.
 *   keepRowFormulas: true(카드 등록완료)면 번호도 다시 매기지 않는다.
 * - 고객명(D)·CTN(E)을 바꾸면 판매보고 참고내용(notes.gs 보조 시트)의 연결 키도 새 값으로 옮긴다.
 * - 참고 항목(장표에 없는 값, notes.gs 보조 시트 보관: 정책명·고혜(요금)·2ND 자부담 등)은
 *   changes 안에 항목마다 하나씩 함께 받는다 (바꾼 항목만):
 *     { col: -1, before: null, note: "modelPolicyName", noteBefore: "화면에서 본 값", noteValue: "새 값" }
 *   col: -1 은 예전 update-handler.gs 가 "형식 오류"로 요청 전체를 거부하게 하려는 것이다
 *   (예전 코드가 장표 칸만 고치고 참고 항목은 몰래 빠뜨리는 일이 없다).
 *   참고 항목만 바꾸면 장표 칸은 하나도 쓰지 않는다 (수식 변환·번호 다시 매기기도 안 함).
 *   바꾸지 않은 다른 참고 항목은 그대로 둔다 (notes.gs 의 wsPatchNotes_).
 *   개통일·CTN 이 없거나, 같은 개통일·고객·CTN 판매가 2건 이상이면(다른 판매에 붙을 수 있음) 아무것도 쓰지 않고 거부한다.
 *   지금 보관된 값이 화면에서 본 값(noteBefore)과 하나라도 다르면 아무것도 쓰지 않고 거부한다.
 * - 검수(G열)가 O 로 바뀌면 그 판매의 진행 중 검수 보완 요청(inspection-review.gs 보조 시트)을 "검수완료"로 닫는다
 *   (기록은 이력으로 남김, 응답 reviewClosed: true). 고객명·CTN 을 바꾸면 보완 기록 키도 옮긴다.
 * - action = "inspection-review" 요청은 inspection-review.gs 의 wsHandleInspectionReview_ 로 넘긴다.
 * - action = "gobulbi" 요청(예산관리 고불비사용)은 gobulbi.gs 의 wsHandleGobulbi_ 로 넘긴다.
 * - action = "spot-bulk" 요청(스팟관리 스팟예산 일괄등록)은 spot-bulk.gs 의 wsHandleSpotBulk_ 로 넘긴다.
 * - action = "other-budget" 요청(예산관리 기타 예산)은 other-budget.gs 의 wsHandleOtherBudget_ 로 넘긴다.
 * - action = "policy-edit" 요청(예산관리 정책 확보 관리 — R·S·T 금액 수정)은 policy-edit.gs 의 wsHandlePolicyEdit_ 로 넘긴다.
 * - action = "auth-login" · "auth-check" · "auth-logout"(웹앱 관리자 로그인)은 auth-handler.gs 의 wsHandleAuth_ 로 넘긴다.
 * - action = "sale-link-set"(판매연결: 유입경로·캠페인·리본 등)은 sale-link.gs 의 wsHandleSaleLink_ 로 넘긴다.
 * - action = "config-…"(유입경로 항목·캠페인 목록)은 config-handler.gs 의 wsHandleConfig_ 로 넘긴다.
 * - sale-update 에 link: { saleId, staffId, patches: [{ field, before, value }] } 를 함께 보내면 판매 수정과 판매연결
 *   (유입경로·캠페인·리본)을 한 번에, 같은 잠금 안에서 저장한다 (2026-11-15). 판매연결 확인(판매 ID·ID 중복·확인값·
 *   화면에서 본 값)이 맞지 않으면 장표에 아무것도 쓰지 않고 거부한다. 장표 수정 뒤 판매연결 쓰기만 실패하면
 *   ok: true + linkSaved: false 로 알린다 (웹앱이 "판매연결만 다시 저장"을 안내).
 * 시트 이름은 실제 월 시트 이름 "1월"~"12월" 형식 (예: "10월"). "2026년 10월" 같은 화면 표시용 글자는 받지 않는다.
 * 응답: { ok, handler, sheet, row, no, values: [38칸] } (수정 후 그 행의 값)
 */
var WS_SALE_UPDATE_HANDLER = "ws-sale-update";

function wsHandleSaleUpdate_(e) {
  var body = wsBody_(e);
  // 검수 보완 요청(inspection-review.gs)도 이 입구로 받는다 → doPost 를 고치지 않아도 된다
  if (body && body.action === "inspection-review" && typeof wsHandleInspectionReview_ === "function") {
    return wsHandleInspectionReview_(body);
  }
  // 관리자 로그인 상태 (auth-handler.gs) — 장표에는 접근하지 않는다
  if (body && typeof body.action === "string" && body.action.indexOf("auth-") === 0 && typeof wsHandleAuth_ === "function") {
    return wsHandleAuth_(body);
  }
  // 판매연결 정보 저장(sale-link.gs) — 유입경로·캠페인·굿바이·연동 ID
  if (body && body.action === "sale-link-set" && typeof wsHandleSaleLink_ === "function") {
    return wsHandleSaleLink_(body);
  }
  // 유입경로 항목·캠페인 목록(config-handler.gs)도 이 입구로 받는다 → doPost 를 고치지 않아도 된다
  if (body && typeof body.action === "string" && body.action.indexOf("config-") === 0 && typeof wsHandleConfig_ === "function") {
    return wsHandleConfig_(body);
  }
  // 예산관리 고불비사용(gobulbi.gs)도 이 입구로 받는다 → doPost 를 고치지 않아도 된다
  if (body && body.action === "gobulbi" && typeof wsHandleGobulbi_ === "function") {
    return wsHandleGobulbi_(body);
  }
  if (body && body.action === "incentive" && typeof wsHandleIncentive_ === "function") {
    return wsHandleIncentive_(body);
  }
  // 스팟예산 일괄등록(spot-bulk.gs) — O열 값·메모만, 이력은 별도 시트
  if (body && body.action === "spot-bulk" && typeof wsHandleSpotBulk_ === "function") {
    return wsHandleSpotBulk_(body);
  }
  // 예산관리 기타 예산(other-budget.gs) — 별도 시트에만 저장
  if (body && body.action === "other-budget" && typeof wsHandleOtherBudget_ === "function") {
    return wsHandleOtherBudget_(body);
  }
  // 예산관리 정책 확보 관리(policy-edit.gs) — R·S·T 금액만, 이력은 별도 시트
  if (body && body.action === "policy-edit" && typeof wsHandlePolicyEdit_ === "function") {
    return wsHandlePolicyEdit_(body);
  }
  if (!body || body.action !== "sale-update") return null;
  // 이 handler 의 응답에는 항상 handler 표시를 붙인다 (웹앱이 올바른 코드가 배포됐는지 확인)
  var reply = function (obj) {
    obj.handler = WS_SALE_UPDATE_HANDLER;
    return wsJson_(obj);
  };
  if (!wsAuthorized_(body)) {
    return reply({ ok: false, message: "인증에 실패했습니다." });
  }

  var target = body.target || {};
  var sheetName = String(target.sheet || "").replace(/\s/g, "");
  var rowNumber = Number(target.row);
  if (!wsIsMonthSheetName_(sheetName)) {
    return reply({
      ok: false,
      message:
        "월 시트 이름이 올바르지 않습니다. (받은 값: " +
        String(target.sheet || "") +
        " / 필요한 형식: 1월~12월)",
    });
  }
  if (!(rowNumber >= WS_FIRST_ROW) || Math.floor(rowNumber) !== rowNumber) {
    return reply({ ok: false, message: "행 번호가 올바르지 않습니다." });
  }

  // 바꿀 칸 검사: A, D~AL 만 (B No.·C 개통일 금지), 같은 칸 두 번 금지
  var rawChanges = body.changes;
  // 판매연결만 고치는 요청(link 만 있음)은 장표 칸 변경이 비어 있어도 된다
  if (Array.isArray(rawChanges) && rawChanges.length === 0 && body.link && typeof body.link === "object") rawChanges = [];
  else if (
    !Array.isArray(rawChanges) ||
    rawChanges.length === 0 ||
    rawChanges.length > WS_COLUMN_COUNT + 20
  ) {
    return reply({ ok: false, message: "수정할 항목이 없습니다." });
  }
  // 참고 항목(참고내용)은 장표 칸과 따로 뺀다 (항목마다 한 번만)
  var changes = [];
  var notePatches = [];
  var noteSeen = {};
  for (var r = 0; r < rawChanges.length; r++) {
    var item = rawChanges[r] || {};
    if (typeof item.note === "string") {
      if (
        noteSeen[item.note] ||
        !Object.prototype.hasOwnProperty.call(WS_EDITABLE_NOTE_FIELDS, item.note) ||
        typeof item.noteBefore !== "string" ||
        typeof item.noteValue !== "string" ||
        item.noteValue.length > 500 ||
        body.keepRowFormulas === true
      ) {
        return reply({ ok: false, message: "수정할 항목 형식이 올바르지 않습니다." });
      }
      noteSeen[item.note] = true;
      notePatches.push({
        field: item.note,
        before: item.noteBefore.trim(),
        value: item.noteValue.trim(),
      });
      continue;
    }
    changes.push(item);
  }
  var notePatch = notePatches.length > 0;
  if (changes.length > WS_COLUMN_COUNT) {
    return reply({ ok: false, message: "수정할 항목이 없습니다." });
  }
  var seen = {};
  var writes = 0;
  for (var i = 0; i < changes.length; i++) {
    var ch = changes[i] || {};
    var col = Number(ch.col);
    var checkOnly = ch.check === true;
    if (
      Math.floor(col) !== col ||
      col < 0 ||
      col >= WS_COLUMN_COUNT ||
      col === WS_B_INDEX ||
      col === 2 ||
      seen[col] ||
      (!checkOnly && typeof ch.value !== "string" && typeof ch.value !== "number") ||
      typeof ch.before !== "string"
    ) {
      return reply({ ok: false, message: "수정할 항목 형식이 올바르지 않습니다." });
    }
    seen[col] = true;
    if (!checkOnly) writes++;
  }
  // 판매연결 (유입경로·캠페인·리본) — 형식만 먼저 확인 (사용 중 항목·캠페인은 잠금 안에서)
  var linkPatch = body.link !== undefined && body.link !== null;
  if (linkPatch) {
    if (typeof wsLinkPrepare_ !== "function" || typeof body.link !== "object" || body.link.relink === true) {
      return reply({ ok: false, message: "판매연결 항목 형식이 올바르지 않습니다." });
    }
    var linkFormat = wsLinkRequestError_(body.link, null);
    if (linkFormat) return reply({ ok: false, message: "판매연결: " + linkFormat });
  }
  if (writes === 0 && !notePatch && !linkPatch) {
    return reply({ ok: false, message: "수정할 항목이 없습니다." });
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    return reply({
      ok: false,
      message: "다른 작업이 진행 중입니다. 잠시 후 다시 시도해 주세요.",
    });
  }

  try {
    var ss = wsSpreadsheet_();
    var tz = ss.getSpreadsheetTimeZone();
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      return reply({ ok: false, message: sheetName + " 시트를 찾을 수 없습니다." });
    }
    var problem = wsLayoutProblem_(sheet);
    if (problem) {
      return reply({
        ok: false,
        message:
          sheetName +
          " 시트의 열 구조가 웹앱과 다릅니다 (" +
          problem +
          ") 잘못된 칸에 저장되지 않도록 작업을 멈췄습니다.",
      });
    }
    if (rowNumber > sheet.getLastRow()) {
      return reply({ ok: false, message: "해당 행이 장표에 없습니다." });
    }

    var range = sheet.getRange(rowNumber, 1, 1, WS_COLUMN_COUNT);
    var current = range.getValues()[0];
    var formulas = range.getFormulas()[0];
    var text = function (v) {
      return wsText_(v, tz);
    };
    var digits = function (v) {
      return text(v).replace(/\D/g, "");
    };

    if (wsIsEmptySale_(current)) {
      return reply({
        ok: false,
        message: "판매 내용이 없는 행입니다. 화면을 새로고침해 주세요.",
      });
    }
    var mismatches = [];
    if (text(current[WS_B_INDEX]) !== text(target.no)) mismatches.push("No.");
    if (text(current[2]) !== text(target.activatedAt)) mismatches.push("개통일");
    if (text(current[3]) !== text(target.customer)) mismatches.push("고객");
    if (digits(current[4]) !== digits(target.ctn)) mismatches.push("CTN");
    for (var k = 0; k < changes.length; k++) {
      var c = Number(changes[k].col);
      if (changes[k].check !== true && formulas[c] !== "") {
        return reply({
          ok: false,
          message: wsColumnLetter_(c + 1) + "열은 수식 칸이라 수정할 수 없습니다.",
        });
      }
      if (wsComparable_(current[c], tz) !== wsComparable_(changes[k].before, tz)) {
        mismatches.push(wsColumnLetter_(c + 1) + "열");
      }
    }
    if (mismatches.length > 0) {
      return reply({
        ok: false,
        message:
          "장표 내용이 화면과 달라 수정하지 않았습니다 (" +
          mismatches.join(", ") +
          "). 화면을 새로고침한 뒤 다시 확인해 주세요.",
      });
    }

    // 참고 항목: 장표에 아무것도 쓰기 전에 연결 키·현재 값 확인 (실패하면 아무것도 쓰지 않음)
    if (notePatch) {
      var preview = current.slice();
      for (var p = 0; p < changes.length; p++) {
        if (changes[p].check === true) continue;
        var pv = changes[p].value;
        preview[Number(changes[p].col)] =
          typeof pv === "string" ? pv.replace(/^'/, "") : pv;
      }
      var fromKey = wsNoteKey_(sheetName, current, tz);
      var toKey = wsNoteKey_(sheetName, preview, tz);
      if (!fromKey || !toKey) {
        return reply({
          ok: false,
          message: "개통일·CTN 이 없는 판매라 참고 항목(정책명 등)을 저장할 수 없습니다. 수정하지 않았습니다.",
        });
      }
      if (
        wsCountNoteKey_(sheet, tz, fromKey) !== 1 ||
        (toKey !== fromKey && wsCountNoteKey_(sheet, tz, toKey) !== 0)
      ) {
        return reply({
          ok: false,
          message:
            "같은 개통일·고객·CTN 판매가 장표에 2건 이상 있어 참고 항목(정책명 등)이 다른 판매에 붙을 수 있습니다. 수정하지 않았습니다.",
        });
      }
      for (var np = 0; np < notePatches.length; np++) {
        if (wsNoteValue_(ss, fromKey, notePatches[np].field) !== notePatches[np].before) {
          return reply({
            ok: false,
            message:
              "보관된 참고 항목이 화면과 달라 수정하지 않았습니다. 화면을 새로고침한 뒤 다시 확인해 주세요.",
          });
        }
      }
    }

    // 판매연결: 장표에 아무것도 쓰기 전에 판매 ID·확인값·화면에서 본 값 확인 (실패하면 아무것도 쓰지 않음)
    var linkPrep = null;
    if (linkPatch) {
      var linkCfgError = wsLinkRequestError_(body.link, wsLinkConfig_(ss));
      if (linkCfgError) return reply({ ok: false, message: "판매연결: " + linkCfgError + " 수정하지 않았습니다." });
      linkPrep = wsLinkPrepare_(ss, sheet, sheetName, rowNumber, current, tz, body.link);
      if (linkPrep.error) {
        return reply({ ok: false, code: linkPrep.code, message: "판매연결: " + linkPrep.error + " (판매 수정도 저장하지 않았습니다)" });
      }
    }

    // 바뀐 칸만 그 칸에 쓴다 (B·C 열과 다른 칸, 확인만 하는 칸은 그대로)
    for (var w = 0; w < changes.length; w++) {
      if (changes[w].check === true) continue;
      sheet.getRange(rowNumber, Number(changes[w].col) + 1).setValue(changes[w].value);
    }
    // N·U·AB·AC 가 숫자로 고정돼 있으면 같은 행 수식으로 (이미 수식이면 그대로)
    // keepRowFormulas: true 면 바꿀 칸 외에는 아무것도 쓰지 않는다
    for (var s = 0; body.keepRowFormulas !== true && writes > 0 && s < WS_ROW_FORMULA_COLUMNS.length; s++) {
      var fc = WS_ROW_FORMULA_COLUMNS[s];
      if (formulas[fc] === "") {
        sheet.getRange(rowNumber, fc + 1).setFormula(wsRowFormula_(fc, rowNumber));
      }
    }
    SpreadsheetApp.flush();
    // B열 판매 No. 다시 매기기 (개통구분 UMNP ↔ 일반 변경 반영). 실패해도 수정은 그대로 (다음 저장 때 다시 매김)
    if (body.keepRowFormulas !== true && writes > 0) {
      try {
        wsRenumberSaleRows_(sheet, tz, rowNumber - WS_FIRST_ROW);
        SpreadsheetApp.flush();
      } catch (err) {
        // 번호만의 문제
      }
    }

    var after = sheet.getRange(rowNumber, 1, 1, WS_COLUMN_COUNT).getValues()[0];
    try {
      wsMoveNoteForRow_(ss, sheetName, current, after, tz);
    } catch (err) {
      // 참고내용 키 이동에 실패해도 판매 수정은 그대로
    }
    // 판매연결(sale-link.gs): CTN 이 바뀌면 그 판매 기록의 확인값도 새 값으로 (실패해도 수정은 그대로 — 조회 시 확인 필요로 표시)
    if (typeof wsRefreshLinkCheck_ === "function") {
      try {
        wsRefreshLinkCheck_(ss, sheet, rowNumber, current, after, tz);
      } catch (err) {
        // 확인값 갱신 실패
      }
    }
    // 검수 보완 요청: 고객명·CTN 변경 시 키 이동, G열이 O 가 되면 진행 중 요청을 검수완료로 닫기 (실패해도 수정은 그대로)
    var reviewClosed = false;
    if (typeof wsMoveReviewsForRow_ === "function") {
      try {
        wsMoveReviewsForRow_(ss, sheetName, current, after, tz);
        if (
          text(after[6]).toUpperCase() === "O" &&
          text(current[6]).toUpperCase() !== "O"
        ) {
          reviewClosed = wsCloseReviewForRow_(ss, sheetName, after, tz);
        }
      } catch (err) {
        // 보완 기록 정리에 실패해도 판매 수정은 그대로
      }
    }
    // 참고 항목: 수정 후 값(고객명·CTN 이 바뀌었으면 새 키)에 바꾼 항목만 저장 (다른 참고 항목은 그대로)
    var savedNotes = null;
    var notePatched = false;
    if (notePatch) {
      try {
        savedNotes = wsPatchNotes_(ss, wsNoteInfo_(sheetName, after, tz), notePatches);
        notePatched = true;
      } catch (err) {
        // 장표 칸 수정은 그대로. 웹앱이 notePatched 가 없으면 정책명 미저장을 알린다
      }
    }
    // 판매연결: 수정 후 행(개통일·CTN 이 바뀌었으면 새 확인값)으로 저장. 실패해도 장표 수정은 그대로 (linkSaved: false)
    var linkSaved = null;
    var linkResult = null;
    if (linkPrep) {
      try {
        linkResult = wsLinkCommit_(ss, sheet, sheetName, rowNumber, after, tz, linkPrep, body.link);
        SpreadsheetApp.flush();
        linkSaved = true;
      } catch (err) {
        linkSaved = false;
      }
    }
    var result = {
      ok: true,
      sheet: sheetName,
      row: rowNumber,
      no: text(after[WS_B_INDEX]),
      values: after.map(function (v) {
        return v instanceof Date ? Utilities.formatDate(v, tz, "yyyy-MM-dd") : v;
      }),
      message: writes > 0 ? "판매내역이 수정되었습니다." : notePatch ? "참고내용이 수정되었습니다." : "판매연결이 수정되었습니다.",
    };
    if (linkSaved !== null) {
      result.linkSaved = linkSaved;
      if (linkResult) {
        result.saleId = linkResult.saleId;
        result.link = linkResult.link;
      }
    }
    if (reviewClosed) result.reviewClosed = true;
    if (notePatch) {
      result.notePatched = notePatched;
      if (savedNotes) result.notes = savedNotes;
    }
    return reply(result);
  } finally {
    lock.releaseLock();
  }
}

/** 비교용 값: 앞뒤 공백·"-"·쉼표·"원" 차이는 같은 값으로 본다 */
function wsComparable_(v, tz) {
  var t = wsText_(v, tz);
  if (t === "-") return "";
  var n = t.replace(/,/g, "").replace(/원$/, "");
  if (/^-?\d+(\.\d+)?$/.test(n)) return String(Number(n));
  return t;
}
