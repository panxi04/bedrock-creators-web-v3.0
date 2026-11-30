/* 申请收录 UP：昵称或 UID 至少填一个，提交到本机 / 反向代理的 /api/apply。 */
(function () {
  "use strict";

  var SM = window.SM;
  var $ = SM.$;
  var modal = $("applyModal");
  var nameEl = $("applyName");
  var idEl = $("applyId");
  var videosEl = $("applyVideos");
  var msg = $("applyMsg");
  var submit = $("applySubmit");
  if (!modal || !$("applyBtn")) return;

  function open() {
    nameEl.value = ""; idEl.value = ""; videosEl.value = "";
    msg.textContent = ""; msg.className = "form-msg";
    SM.openModal(modal);
    setTimeout(function () { nameEl.focus(); }, 30);
  }
  function fail(text) { msg.textContent = text; msg.className = "form-msg err"; }
  function base() {
    try {
      if (window.GRAPH_ONLINE && window.GRAPH_ONLINE.helperBase) return window.GRAPH_ONLINE.helperBase() || "";
    } catch (e) { /* ignore */ }
    return "";
  }
  function candidateBases() {
    var list = [];
    function add(value) {
      var text = value || "";
      if (list.indexOf(text) < 0) list.push(text);
    }
    var host = location.hostname || "";
    var localPage = location.protocol === "file:" || host === "localhost" || host === "127.0.0.1" || host === "[::1]";
    add(location.protocol === "file:" ? base() : "");
    if (localPage) {
      add("http://127.0.0.1:8788");
      add("http://127.0.0.1:8878");
    }
    return list;
  }
  function postOnce(root, payload, timeoutMs) {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, timeoutMs);
    return fetch(root + "/api/apply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      clearTimeout(timer);
      if (!res.ok) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          var error = new Error(body.message || ("HTTP " + res.status));
          error.httpStatus = res.status;
          throw error;
        });
      }
      return res.json().catch(function () { return {}; });
    }, function (err) {
      clearTimeout(timer);
      var error = new Error(err && err.name === "AbortError" ? "请求超时" : "网络不可达");
      error.network = true;
      throw error;
    });
  }
  function send() {
    var name = (nameEl.value || "").trim();
    var uid = (idEl.value || "").trim();
    var videos = (videosEl.value || "").trim();
    if (!name && !uid) { fail("昵称和 ID 至少填写一个"); nameEl.focus(); return; }
    if (videos && !/^\d+$/.test(videos)) { fail("稿件数量请填写非负整数"); videosEl.focus(); return; }
    if (submit.disabled) return;
    submit.disabled = true;
    msg.textContent = "提交中…";
    msg.className = "form-msg";
    var payload = { name: name, id: uid, videos: videos };
    var roots = candidateBases();
    function finish(ok, text) {
      submit.disabled = false;
      if (ok) {
        SM.closeModal(modal);
        SM.toast("申请已提交，感谢反馈", 3200);
      } else fail(text);
    }
    function tryNext(index) {
      if (index >= roots.length) {
        var hint;
        if (location.protocol === "file:") hint = "连不上本地管理器，请先打开 graph-server.exe";
        else if (location.hostname === "localhost" || location.hostname === "127.0.0.1") hint = "连不上管理器（8788 / 8878），请先启动 graph-server.exe";
        else hint = "/api/apply 未连通，请检查 Caddy 反向代理是否指向管理器";
        finish(false, "提交失败：" + hint);
        return;
      }
      var root = roots[index];
      postOnce(root, payload, 6000).then(function () {
        finish(true);
      }, function (error) {
        if (error && error.network) {
          tryNext(index + 1);
          return;
        }
        // 同源返回 404/502 时，本机页面继续试本地端口；线上页面直接给出反代提示。
        if (root === "" && (location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
          tryNext(index + 1);
          return;
        }
        var text = error && error.httpStatus
          ? "HTTP " + error.httpStatus + (error.httpStatus === 502 || error.httpStatus === 504 ? "（反代没连上管理器）" : "")
          : (error && error.message) || "网络异常";
        finish(false, "提交失败：" + text + "，请稍后重试");
      });
    }
    tryNext(0);
  }

  $("applyBtn").addEventListener("click", open);
  SM.bindModal(modal);
  submit.addEventListener("click", send);
  [nameEl, idEl, videosEl].forEach(function (input) {
    input.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); send(); }
    });
  });
})();
