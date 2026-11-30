/* 人物详情卡：选中节点后显示资料、圈子、常合作对象与操作。 */
(function () {
  "use strict";

  var SM = window.SM;
  var $ = SM.$;
  var esc = SM.esc;
  var app = window.GRAPH_APP;

  var box = null;
  var curId = null;
  var curInfo = null;
  var lastOpenAt = 0;
  var uidTopics = null;
  var topicsLoading = null;
  var TOPIC = { b: "基岩版", j: "Java版", c: "机械动力" };

  function loadUidTopics() {
    if (uidTopics) return Promise.resolve(uidTopics);
    if (topicsLoading) return topicsLoading;
    topicsLoading = new Promise(function (resolve) {
      if (location.protocol !== "file:") {
        fetch("data/uid_topics.json").then(function (res) { return res.ok ? res.json() : null; })
          .then(function (data) { uidTopics = data || {}; resolve(uidTopics); })
          .catch(function () { uidTopics = {}; resolve(uidTopics); });
      } else {
        var script = document.createElement("script");
        script.src = "data/uid_topics.bundle.js";
        script.onload = function () {
          uidTopics = window.UID_TOPICS || {};
          if (script.parentNode) script.parentNode.removeChild(script);
          resolve(uidTopics);
        };
        script.onerror = function () {
          uidTopics = {};
          if (script.parentNode) script.parentNode.removeChild(script);
          resolve(uidTopics);
        };
        document.head.appendChild(script);
      }
    });
    return topicsLoading;
  }
  function topicLabel(id) {
    return loadUidTopics().then(function (map) {
      var flags = map[String(id)] || "";
      var names = [];
      for (var i = 0; i < flags.length; i++) if (TOPIC[flags[i]]) names.push(TOPIC[flags[i]]);
      return names.length ? names.join(" · ") : "未收录";
    });
  }

  function fill(info) {
    var faceEl = $("profileFace");
    faceEl.innerHTML = info.face
      ? '<img src="' + esc(info.face) + '" referrerpolicy="no-referrer" alt="">'
      : esc(SM.firstChar(info.name));
    $("profileName").textContent = info.name || ("UID " + info.id);
    $("profileUid").textContent = "UID " + info.id;
    var topicEl = $("profileTopics");
    topicEl.textContent = "分区读取中…";
    var token = String(info.id);
    topicLabel(info.id).then(function (text) {
      if (curId === token && topicEl) topicEl.textContent = text;
    });

    var posts = info.era === "pe" ? info.vpe : (info.era === "br" ? info.vbr : info.vpe + info.vbr);
    $("profilePosts").textContent = SM.nfmt(posts);
    $("profileLinks").textContent = SM.nfmt(info.degree);

    var groupSec = $("profileGroupSec");
    var group = app.groupInfo(info.id);
    if (group && group.size > 1) {
      groupSec.hidden = false;
      var btn = $("profileGroup");
      btn.dataset.g = group.g;
      btn.classList.remove("on");
      btn.textContent = "簇 #" + group.g + " · " + SM.nfmt(group.size) + " 人" + (group.core ? " · 核心 " + group.core.name : "");
    } else {
      groupSec.hidden = true;
    }

    var neighbors = app.neighbors(info.id, 5);
    var boxEl = $("profileNeighbors");
    if (!neighbors.length) {
      boxEl.innerHTML = '<p class="profile-empty">还没有合作关系</p>';
    } else {
      boxEl.innerHTML = neighbors.map(function (item) {
        return '<button class="neighbor-row" type="button" data-id="' + esc(item.id) + '">' +
          SM.faceMarkup(item.face, item.name, "face face-xs") +
          '<span class="neighbor-name">' + esc(item.name) + '</span><span class="neighbor-num">' + SM.nfmt(item.j) + " 次</span></button>";
      }).join("");
    }
    syncFav();
  }
  function syncFav() {
    if (!curInfo) return;
    var on = !!(window.GRAPH_ONLINE && window.GRAPH_ONLINE.isFav(curInfo.id));
    var btn = $("profileFav");
    btn.classList.toggle("on", on);
    btn.textContent = on ? "已加入我的添加" : "加入我的添加";
  }
  function open(id) {
    if (!app || !app.info) return;
    var info = app.info(id);
    if (!info) { close(); return; }
    curId = String(info.id);
    curInfo = info;
    lastOpenAt = Date.now();
    fill(info);
    box.hidden = false;
    box.scrollTop = 0;
    if (window.GRAPH_STATS && window.GRAPH_STATS.close) window.GRAPH_STATS.close();
    else {
      var insight = $("insight");
      if (insight) insight.classList.add("collapsed");
    }
  }
  function close() {
    if (!box || box.hidden) return;
    box.hidden = true;
    curId = null;
    curInfo = null;
  }

  function bind() {
    box = $("profile");
    if (!box) return;
    $("profileClose").addEventListener("click", close);
    $("profileWorks").addEventListener("click", function () {
      if (!curId) return;
      if (window.GRAPH_ONLINE) window.GRAPH_ONLINE.openWorks(curId);
      else SM.toast("联网模块还没加载好", 2600);
    });
    $("profileFav").addEventListener("click", function () {
      if (!curInfo || !window.GRAPH_ONLINE) return;
      window.GRAPH_ONLINE.toggleFav(curInfo.id, { id: curInfo.id, name: curInfo.name, face: curInfo.face });
      syncFav();
    });
    $("profileFocus").addEventListener("click", function () {
      if (!curId) return;
      if (!app.openCreator(curId)) SM.toast("图谱里找不到这个 UID", 2400);
    });
    $("profileCopy").addEventListener("click", function () {
      if (!curId) return;
      var text = String(curId);
      SM.copyText(text).then(function (ok) { SM.toast(ok ? "已复制 UID：" + text : "复制失败：" + text, 2200); });
    });
    $("profileNeighbors").addEventListener("click", function (ev) {
      var btn = ev.target.closest("button[data-id]");
      if (!btn) return;
      if (app.openCreator(btn.dataset.id)) open(btn.dataset.id);
      else SM.toast("图谱里找不到这个 UID", 2400);
    });
    $("profileGroup").addEventListener("click", function () {
      var g = Number(this.dataset.g);
      if (!isFinite(g)) return;
      if (app.focusGroup(g)) {
        this.classList.add("on");
        SM.toast("已高亮簇 #" + g, 1800);
      } else SM.toast("请先切换到「社区」布局", 2200);
    });

    window.addEventListener("graph:pick", function (ev) {
      var id = ev.detail && ev.detail.id;
      if (!id) { close(); return; }
      if (id === curId && box && !box.hidden) {
        if (Date.now() - lastOpenAt > 450) close();
        return;
      }
      open(id);
    });
    window.addEventListener("graph:view", close);
    window.addEventListener("graph:source", close);
    window.addEventListener("graph:favs", syncFav);
    window.addEventListener("sm:escape", close);
  }

  if (app.isReady()) bind();
  else app.onReady(bind);

  window.GRAPH_DETAIL = { open: open, close: close, topicLabel: topicLabel };
})();
