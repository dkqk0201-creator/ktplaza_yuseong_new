/** 월별 인센 설정만 저장한다. 무선·유선 장표에는 쓰지 않는다. */
function wsHandleIncentive_(body) {
  if (!wsAuthorized_(body)) return wsJson_({ ok: false, message: "인증에 실패했습니다." });
  var month = body.month;
  if (typeof month !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    return wsJson_({ ok: false, message: "정산월을 확인해 주세요." });
  }
  var prefix = "WS_INCENTIVE_MONTH_";
  var key = prefix + month;
  var store = PropertiesService.getScriptProperties();
  if (body.op === "get") {
    var properties = store.getProperties();
    var source = Object.keys(properties).filter(function (name) {
      return name.indexOf(prefix) === 0 && name <= key;
    }).sort().pop();
    return wsJson_({
      ok: true, handler: "ws-incentive", current: properties[key] ? JSON.parse(properties[key]) : null,
      previousPoints: source && source !== key ? JSON.parse(properties[source]).settings.points : null,
    });
  }
  if (body.op !== "save" || !body.settings) return wsJson_({ ok: false, message: "요청을 확인해 주세요." });
  var settings = {
    points: wsIncentiveValues_(body.settings.points, ["postpaid", "portIn", "doubleScho", "second", "newWired", "dongpan", "shindong", "card"], 100000),
    budgets: wsIncentiveValues_(body.settings.budgets, ["wireless", "cash", "wired"], 1000000000),
  };
  if (!settings.points || !settings.budgets) return wsJson_({ ok: false, message: "포인트와 예산 입력값을 확인해 주세요." });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return wsJson_({ ok: false, message: "잠시 후 다시 시도해 주세요." });
  try {
    var raw = store.getProperty(key);
    var current = raw ? JSON.parse(raw) : null;
    if ((current ? current.revision : null) !== body.revision) {
      return wsJson_({ ok: false, handler: "ws-incentive", message: "다른 곳에서 설정을 저장했습니다. 다시 조회해 주세요." });
    }
    var next = { revision: Utilities.getUuid(), settings: settings };
    store.setProperty(key, JSON.stringify(next));
    return wsJson_({ ok: true, handler: "ws-incentive", current: next });
  } finally {
    lock.releaseLock();
  }
}

function wsIncentiveValues_(value, keys, max) {
  if (!value || typeof value !== "object") return null;
  var result = {};
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var amount = value[key];
    if (amount !== null && (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0 || amount > max)) return null;
    result[key] = amount;
  }
  return result;
}
