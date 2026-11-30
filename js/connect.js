/* 连接两位创作者：选择两人，计算最短合作路径并展示在路径条上。 */
(function () {
  "use strict";

  var SM = window.SM;
  var $ = SM.$;
  var esc = SM.esc;
  var app = window.GRAPH_APP;

  var picks = { a: null, b: null };
  var activeSlot = null;
  var pickerResults = [];
  var pickerActive = -1;
  var connectModal = $("connectModal");
  var searchModal = $("searchModal");
  var pickerInput = $("pickerInput");
  var pickerList = $("pickerList");
  var pathBar = $("pathBar");

  function nodeOf(id) { return id ? app.nodeById(id) : null; }
  function renderSlots() {
    [
      ["a", $("slotA"), "第一位"],
      ["b", $("slotB"), "第二位"]
    ].forEach(function (pair) {
      var key = pair[0], el = pair[1], label = pair[2];
      if (!el) return;
      var node = nodeOf(picks[key]);
      if (node) {
        el.classList.add("is-filled");
        el.innerHTML = SM.faceMarkup(node.face, node.name, "face face-sm") +
          '<span class="slot-text"><b>' + esc(node.name || ("UID " + node.id)) + "</b><span>UID " + esc(node.id) + " · 点击更换</span></span>";
      } else {
        el.classList.remove("is-filled");
        el.innerHTML = '<span class="slot-plus">＋</span><span class="slot-text"><b>选择' + label + '创作者</b><span>点这里搜索</span></span>';
      }
    });
    var both = !!(picks.a && picks.b);
    var cancel = $("connectCancel");
    if (cancel) cancel.hidden = !both;
    var close = $("connectClose");
    if (close) close.hidden = both;
  }
  function openConnect() {
    SM.openModal(connectModal);
    renderSlots();
  }
  function closeConnect() {
    SM.closeModal(connectModal);
  }
  function resetPicks() {
    picks.a = picks.b = null;
    renderSlots();
  }

  function openPicker(slot) {
    activeSlot = slot;
    closeConnect();
    $("pickerTitle").textContent = slot === "b" ? "选择第二位创作者" : "选择第一位创作者";
    pickerInput.value = "";
    pickerActive = -1;
    var cancel = $("pickerCancel");
    if (cancel) cancel.hidden = false;
    SM.openModal(searchModal);
    renderPicker("");
    setTimeout(function () { pickerInput.focus(); }, 30);
  }
  function closePicker() {
    SM.closeModal(searchModal);
    activeSlot = null;
  }
  function pickerCandidates(query) {
    var needle = String(query || "").trim();
    if (!needle) return [];
    var lowerNeedle = needle.toLowerCase();
    var all = app.allNodes() || [];
    var found = [];
    for (var i = 0; i < all.length; i++) {
      var node = all[i];
      var id = String(node.id), name = node.name || "", lower = name.toLowerCase();
      var rank = id === needle ? 0 : lower === lowerNeedle ? 1 : id.indexOf(needle) === 0 ? 2 : lower.indexOf(lowerNeedle) === 0 ? 3 :
        id.indexOf(needle) >= 0 ? 4 : lower.indexOf(lowerNeedle) >= 0 ? 5 : 99;
      if (rank === 99) continue;
      found.push({ id: id, name: name, face: SM.faceUrl(node.face), rank: rank, degree: 0 });
    }
    found.sort(function (a, b) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.name.length - b.name.length;
    });
    return found.slice(0, 10);
  }
  function renderPicker(query) {
    if (!pickerList) return;
    var list = pickerCandidates(query);
    pickerResults = list;
    pickerActive = list.length ? 0 : -1;
    if (!String(query || "").trim()) {
      pickerList.innerHTML = '<div class="empty-state">输入名字或 UID 开始搜索</div>';
      return;
    }
    if (!list.length) {
      pickerList.innerHTML = '<div class="empty-state">没有匹配的创作者</div>';
      return;
    }
    var other = activeSlot === "a" ? picks.b : picks.a;
    pickerList.innerHTML = list.map(function (node, i) {
      var disabled = other && String(other) === String(node.id);
      return '<div class="row-item' + (disabled ? " disabled" : "") + (i === pickerActive ? " on" : "") + '" data-pick="' + esc(node.id) + '" role="option">' +
        SM.faceMarkup(node.face, node.name, "face face-xs") +
        '<span class="row-main"><b>' + esc(node.name || ("UID " + node.id)) + "</b><span>UID " + esc(node.id) + "</span></span>" +
        (disabled ? '<span class="row-tag">已在另一侧</span>' : "") + "</div>";
    }).join("");
  }
  function choose(id) {
    if (activeSlot === "a" ? picks.b === id : picks.a === id) return;
    picks[activeSlot] = String(id);
    closePicker();
    openConnect();
    if (picks.a && picks.b) finish();
  }
  function finish() {
    if (!picks.a || !picks.b) return;
    var same = picks.a === picks.b;
    var result = app.focusPath(picks.a, picks.b);
    if (!result) return;
    closeConnect();
    if (!same && result.connected && result.hops > 0) showPath(result);
    else hidePath();
  }
  function showPath(result) {
    var ids = result.nodes || [];
    $("pathHops").textContent = Math.max(0, ids.length - 1) + " 跳";
    var html = "";
    ids.forEach(function (id, index) {
      var node = nodeOf(id);
      var name = node ? node.name : id;
      html += (index ? '<span class="path-arrow">→</span>' : "") +
        '<button type="button" data-id="' + esc(id) + '"' + (index === 0 || index === ids.length - 1 ? ' class="end"' : "") + ">" +
        SM.faceMarkup(node && node.face, name, "face face-xs") +
        '<span class="path-name">' + esc(name || id) + "</span></button>";
    });
    $("pathChain").innerHTML = html;
    pathBar.hidden = false;
  }
  function hidePath() { if (pathBar) pathBar.hidden = true; }

  function bind() {
    $("connectBtn").addEventListener("click", function () {
      if (SM.isModalOpen(connectModal)) { closeConnect(); return; }
      resetPicks();
      openConnect();
      var btn = $("connectBtn");
      if (btn) btn.classList.add("on");
    });
    $("slotA").addEventListener("click", function () { openPicker("a"); });
    $("slotB").addEventListener("click", function () { openPicker("b"); });
    $("connectClose").addEventListener("click", function () {
      closeConnect();
      resetPicks();
      app.clearFocus();
    });
    $("connectCancel").addEventListener("click", function () {
      resetPicks();
      renderSlots();
      closeConnect();
    });
    $("pickerClose").addEventListener("click", function () {
      closePicker();
      if (picks.a || picks.b) openConnect();
    });
    $("pickerCancel").addEventListener("click", function () {
      closePicker();
      openConnect();
    });
    pickerInput.addEventListener("input", function () { renderPicker(this.value); });
    pickerInput.addEventListener("keydown", function (ev) {
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        if (!pickerResults.length) return;
        pickerActive = (pickerActive + 1) % pickerResults.length;
        updatePickerActive();
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        if (!pickerResults.length) return;
        pickerActive = (pickerActive - 1 + pickerResults.length) % pickerResults.length;
        updatePickerActive();
      } else if (ev.key === "Enter") {
        ev.preventDefault();
        if (pickerActive >= 0 && pickerResults[pickerActive]) choose(pickerResults[pickerActive].id);
      }
    });
    pickerList.addEventListener("click", function (ev) {
      var row = ev.target.closest("[data-pick]");
      if (!row || row.classList.contains("disabled")) return;
      choose(row.dataset.pick);
    });
    $("pathChain").addEventListener("click", function (ev) {
      var btn = ev.target.closest("button[data-id]");
      if (!btn) return;
      if (app.openCreator(btn.dataset.id) && window.GRAPH_DETAIL) window.GRAPH_DETAIL.open(btn.dataset.id);
    });
    $("pathClose").addEventListener("click", function () {
      app.clearFocus();
      hidePath();
    });
    window.addEventListener("graph:focus", function (ev) {
      var kind = ev.detail && ev.detail.kind;
      var btn = $("connectBtn");
      if (btn) btn.classList.toggle("on", kind === "path");
      if (kind !== "path") hidePath();
      if (!kind) {
        var connectBtn = $("connectBtn");
        if (connectBtn) connectBtn.classList.remove("on");
      }
    });
    window.addEventListener("sm:modalclosed", function (ev) {
      if (ev.detail === connectModal) {
        var btn = $("connectBtn");
        if (btn) btn.classList.remove("on");
      }
    });
    window.addEventListener("sm:escape", function () {
      if (SM.isModalOpen(searchModal)) { closePicker(); return; }
      if (SM.isModalOpen(connectModal)) {
        closeConnect();
        resetPicks();
        app.clearFocus();
        return;
      }
      hidePath();
    });
  }

  function updatePickerActive() {
    var rows = pickerList.children;
    for (var i = 0; i < rows.length; i++) rows[i].classList.toggle("on", i === pickerActive);
    if (rows[pickerActive] && rows[pickerActive].scrollIntoView) rows[pickerActive].scrollIntoView({ block: "nearest" });
  }

  if (app.isReady()) bind();
  else app.onReady(bind);
})();
