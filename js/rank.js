/* 创作者排行榜：投稿数 / 合作数 / 本地粉丝缓存，支持展开、分页、移除与恢复。 */
(function () {
  "use strict";

  var SM = window.SM;
  var $ = SM.$;
  var esc = SM.esc;
  var app = window.GRAPH_APP;

  var K_UI = "bedrock.rank.v1";
  var K_HIDDEN = "bedrock.rank.hidden";
  var K_ZOOM = "bedrock.rank.size.v1";
  var PAGE = 100;
  var METRICS = { posts: "投稿数", links: "合作数", fans: "粉丝数" };

  var panel, listEl, footEl, hintEl, tabsEl, noteEl;
  var state = {
    metric: "posts", collapsed: true, expanded: false,
    limit: PAGE, rows: [], total: 0
  };
  var index = null;
  var hidden = new Set();

  var ui = SM.readStore(K_UI, null);
  if (ui && METRICS[ui.metric]) state.metric = ui.metric;
  state.collapsed = ui && ui.collapsed != null ? !!ui.collapsed : window.innerWidth < 900;

  (function loadHidden() {
    var raw = SM.readStore(K_HIDDEN, []);
    if (!Array.isArray(raw)) return;
    raw.forEach(function (id) { if (id != null) hidden.add(String(id)); });
  })();
  function saveHidden() { SM.writeStore(K_HIDDEN, Array.from(hidden)); }

  function buildIndex() {
    if (index) return index;
    var all = new Map(), pe = new Map(), br = new Map();
    function bump(map, key) { map.set(key, (map.get(key) || 0) + 1); }
    var rawLinks = app.allLinks() || [];
    for (var li = 0; li < rawLinks.length; li++) {
      var record = rawLinks[li];
      var left = String(record.source), right = String(record.target);
      bump(all, left); bump(all, right);
      if (record.pe) { bump(pe, left); bump(pe, right); }
      if (record.br) { bump(br, left); bump(br, right); }
    }
    index = { all: all, pe: pe, br: br };
    return index;
  }
  function postsOf(node) { return (Number(node.vpe) || 0) + (Number(node.vbr) || 0); }
  function linksOf(id) {
    var map = state.metric === "links" ? buildIndex().all : buildIndex().all;
    return map.get(String(id)) || 0;
  }
  function cachedFans() {
    var map = {};
    function put(id, name, face, fans, archive, isFav) {
      if (!id) return;
      var key = String(id);
      var item = map[key] || (map[key] = { id: key, name: "", face: "", fans: 0, archive: 0, fav: false });
      if (name && !item.name) item.name = name;
      if (face && !item.face) item.face = SM.faceUrl(face);
      if ((Number(fans) || 0) > item.fans) item.fans = Number(fans) || 0;
      if ((Number(archive) || 0) > item.archive) item.archive = Number(archive) || 0;
      if (isFav) item.fav = true;
    }
    var favs = SM.readStore("bedrock.favs.v1", []);
    if (Array.isArray(favs)) favs.forEach(function (f) {
      if (f && f.id) put(f.id, f.name, f.faceData || f.face, f.fans, f.videos, true);
    });
    var cache = SM.readStore("bedrock.vcache.v1", {});
    Object.keys(cache || {}).forEach(function (id) {
      var entry = cache[id] || {};
      if (entry.ts && Date.now() - entry.ts > 6 * 3600 * 1000) return;
      var card = entry.card;
      if (card && card.mid) put(card.mid, card.name, card.face, card.fans, card.archive, false);
    });
    return map;
  }
  function buildRows() {
    buildIndex();
    var rows = [];
    if (state.metric === "fans") {
      var fans = cachedFans();
      var inGraph = {};
      (app.allNodes() || []).forEach(function (n) { inGraph[String(n.id)] = n; });
      Object.keys(fans).forEach(function (id) {
        var item = fans[id];
        if (!(item.fans > 0) || hidden.has(id)) return;
        var node = inGraph[id];
        rows.push({
          id: id,
          name: item.name || (node && node.name) || ("UID " + id),
          face: item.face || (node ? SM.faceUrl(node.face) : ""),
          value: item.fans,
          tag: node ? "" : (item.fav ? "仅本地" : "已缓存"),
          inGraph: !!node
        });
      });
      rows.sort(function (a, b) { return b.value - a.value || a.name.length - b.name.length; });
      return rows;
    }
    var people = app.allNodes() || [];
    for (var cursor = 0; cursor < people.length; cursor++) {
      var person = people[cursor];
      var id = String(person.id);
      if (hidden.has(id)) continue;
      var value = state.metric === "posts" ? postsOf(person) : linksOf(id);
      if (!(value > 0)) continue;
      rows.push({
        id: id, name: person.name || ("UID " + id),
        face: SM.faceUrl(person.face), value: value, tag: "", inGraph: true
      });
    }
    rows.sort(function (a, b) { return b.value - a.value || a.name.length - b.name.length; });
    return rows;
  }
  function avatar(node) {
    if (node.face) return SM.faceMarkup(node.face, node.name, "face face-xs");
    return SM.faceMarkup("", node.name, "face face-xs");
  }
  function rowHtml(row, i) {
    var value = state.metric === "fans" ? SM.wan(row.value) : SM.nfmt(row.value);
    return '<div class="rank-row' + (i < 3 ? " top" + (i + 1) : "") + '" data-id="' + esc(row.id) + '" data-ingraph="' + (row.inGraph ? 1 : 0) + '">' +
      '<span class="rank-no">' + (i + 1) + "</span>" + avatar(row) +
      '<span class="rank-name">' + esc(row.name) + (row.tag ? " <em>" + esc(row.tag) + "</em>" : "") + "</span>" +
      '<span class="rank-val">' + value + "</span>" +
      '<button class="rank-del" type="button" data-del="' + esc(row.id) + '" title="从榜单移除" aria-label="从榜单移除">×</button></div>';
  }
  function restoreHtml() {
    if (!hidden.size) return "";
    return '<div class="rank-restore"><button type="button" id="rankRestore">恢复已移除的 ' + hidden.size + " 人</button></div>";
  }
  function render() {
    if (!listEl) return;
    var rows = buildRows();
    state.rows = rows;
    state.total = rows.length;
    if (noteEl) {
      noteEl.hidden = state.metric !== "fans";
      noteEl.textContent = state.metric === "fans" ? "只统计本机缓存过粉丝数的创作者：用联网搜人添加，或右键看过作品。" : "";
    }
    if (!rows.length) {
      listEl.innerHTML = '<div class="rank-empty">' +
        (state.metric === "fans"
          ? "还没有粉丝数缓存<br>用「联网搜人」添加创作者、或右键看 TA 的作品后，这里就会有数据"
          : "这个分区没有可排的数据") + "</div>";
      footEl.innerHTML = restoreHtml();
      hintEl.textContent = state.collapsed ? "展开" : "收起";
      return;
    }
    var shown = state.expanded ? Math.min(state.limit, rows.length) : Math.min(10, rows.length);
    var html = "";
    for (var i = 0; i < shown; i++) html += rowHtml(rows[i], i);
    listEl.innerHTML = html;
    if (state.expanded) {
      footEl.innerHTML = '<button type="button" id="rankCollapse">收起</button><span class="rank-count"> 已显示 ' +
        SM.nfmt(shown) + " / " + SM.nfmt(rows.length) + "</span>" + restoreHtml();
    } else if (rows.length > 10) {
      footEl.innerHTML = '<button type="button" id="rankExpand">展开全部（' + SM.nfmt(rows.length) + " 人）</button>" + restoreHtml();
    } else {
      footEl.innerHTML = '<span class="rank-count">共 ' + SM.nfmt(rows.length) + " 人</span>" + restoreHtml();
    }
    hintEl.textContent = state.collapsed ? "展开" : "收起";
  }
  function renderChrome() {
    panel.classList.toggle("collapsed", !!state.collapsed);
    var head = $("rankHead");
    if (head) head.setAttribute("aria-expanded", state.collapsed ? "false" : "true");
    Array.prototype.forEach.call(tabsEl.children, function (btn) {
      btn.classList.toggle("on", btn.dataset.metric === state.metric);
    });
    hintEl.textContent = state.collapsed ? "展开" : "收起";
  }
  function removeRow(id) {
    id = String(id);
    hidden.add(id);
    saveHidden();
    if (window.GRAPH_ONLINE && window.GRAPH_ONLINE.dropFav) window.GRAPH_ONLINE.dropFav(id);
    var cache = SM.readStore("bedrock.vcache.v1", {});
    if (cache && cache[id]) { delete cache[id]; SM.writeStore("bedrock.vcache.v1", cache); }
    render();
  }
  function appendMore() {
    if (!state.expanded || state.limit >= state.total) return;
    var start = state.limit;
    state.limit = Math.min(state.total, state.limit + PAGE);
    var html = "";
    for (var i = start; i < state.limit; i++) html += rowHtml(state.rows[i], i);
    listEl.insertAdjacentHTML("beforeend", html);
    var count = footEl.querySelector(".rank-count");
    if (count) count.textContent = " 已显示 " + SM.nfmt(state.limit) + " / " + SM.nfmt(state.total);
  }

  function bindResize() {
    var handle = $("rankResize");
    if (!handle) return;
    var MIN_W = 210, MAX_W = 560, MIN_H = 190;
    var drag = null, suppress = false;
    function limits() {
      return { w: Math.max(MIN_W, Math.min(MAX_W, window.innerWidth - 24)), h: Math.max(MIN_H, window.innerHeight - 120) };
    }
    function applySize(w, h) {
      if (!w || !h) {
        panel.classList.remove("sized");
        panel.style.width = "";
        panel.style.height = "";
        return;
      }
      panel.classList.add("sized");
      panel.style.width = Math.round(w) + "px";
      panel.style.height = Math.round(h) + "px";
    }
    function restoreSize() {
      var saved = SM.readStore(K_ZOOM, null);
      if (!saved || !(saved.w > 0) || !(saved.h > 0)) return;
      var lim = limits();
      applySize(Math.min(saved.w, lim.w), Math.min(saved.h, lim.h));
    }
    restoreSize();
    handle.addEventListener("pointerdown", function (ev) {
      if (ev.button !== 0 || panel.classList.contains("collapsed")) return;
      var rect = panel.getBoundingClientRect();
      drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, w: rect.width, h: rect.height, moved: false };
      panel.classList.add("resizing");
      try { handle.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ }
      ev.preventDefault();
    });
    handle.addEventListener("pointermove", function (ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      var dx = drag.x - ev.clientX, dy = drag.y - ev.clientY;
      if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 4) return;
      drag.moved = true;
      var lim = limits();
      applySize(Math.max(MIN_W, Math.min(lim.w, drag.w + dx)), Math.max(MIN_H, Math.min(lim.h, drag.h + dy)));
    });
    function end(ev) {
      if (!drag || (ev && ev.pointerId !== drag.id)) return;
      var moved = drag.moved;
      drag = null;
      panel.classList.remove("resizing");
      if (ev) { try { handle.releasePointerCapture(ev.pointerId); } catch (e) { /* ignore */ } }
      if (moved) {
        var rect = panel.getBoundingClientRect();
        SM.writeStore(K_ZOOM, { w: Math.round(rect.width), h: Math.round(rect.height) });
        suppress = true;
      }
    }
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("click", function (ev) {
      ev.stopPropagation();
      if (suppress) { suppress = false; return; }
      applySize(0, 0);
      SM.removeStore(K_ZOOM);
    });
    window.addEventListener("resize", function () {
      if (!panel.classList.contains("sized")) return;
      var lim = limits();
      var w = parseFloat(panel.style.width), h = parseFloat(panel.style.height);
      if (w > lim.w || h > lim.h) applySize(Math.min(w, lim.w), Math.min(h, lim.h));
    });
  }

  function bind() {
    panel = $("ranking");
    if (!panel) return;
    listEl = $("rankList");
    footEl = $("rankFoot");
    hintEl = $("rankHint");
    tabsEl = $("rankTabs");
    noteEl = $("rankNote");

    renderChrome();
    bindResize();

    $("rankHead").addEventListener("click", function () {
      state.collapsed = !state.collapsed;
      renderChrome();
      SM.writeStore(K_UI, { collapsed: state.collapsed, metric: state.metric });
      if (!state.collapsed) {
        if (window.innerWidth <= 820 && window.GRAPH_STATS && window.GRAPH_STATS.close) window.GRAPH_STATS.close();
        render();
      }
    });
    tabsEl.addEventListener("click", function (ev) {
      var btn = ev.target.closest("button[data-metric]");
      if (!btn || btn.dataset.metric === state.metric) return;
      state.metric = btn.dataset.metric;
      state.expanded = false;
      state.limit = PAGE;
      SM.writeStore(K_UI, { collapsed: state.collapsed, metric: state.metric });
      renderChrome();
      render();
      listEl.scrollTop = 0;
    });
    footEl.addEventListener("click", function (ev) {
      if (ev.target.closest("#rankExpand")) {
        state.expanded = true;
        state.limit = PAGE;
        render();
        listEl.scrollTop = 0;
      } else if (ev.target.closest("#rankCollapse")) {
        state.expanded = false;
        state.limit = PAGE;
        render();
      } else if (ev.target.closest("#rankRestore")) {
        hidden.clear();
        saveHidden();
        render();
      }
    });
    listEl.addEventListener("click", function (ev) {
      var del = ev.target.closest(".rank-del");
      if (del) { ev.stopPropagation(); removeRow(del.dataset.del); return; }
      var row = ev.target.closest(".rank-row");
      if (!row) return;
      if (row.dataset.ingraph === "1") {
        if (!app.openCreator(row.dataset.id) && window.GRAPH_DETAIL) window.GRAPH_DETAIL.open(row.dataset.id);
      } else if (window.GRAPH_ONLINE) window.GRAPH_ONLINE.openWorks(row.dataset.id);
    });
    listEl.addEventListener("scroll", function () {
      if (!state.expanded) return;
      if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 40) appendMore();
    });
    window.addEventListener("graph:view", function () {
      state.expanded = false;
      state.limit = PAGE;
      if (!state.collapsed) render();
    });
    window.addEventListener("graph:source", function () {
      index = null;
      state.expanded = false;
      state.limit = PAGE;
      if (!state.collapsed) render();
    });
    window.addEventListener("graph:favs", function () { if (!state.collapsed) render(); });

    if (!state.collapsed) render();
    window.GRAPH_RANK = {
      refresh: render,
      metric: function () { return state.metric; },
      setMetric: function (metric) {
        if (!METRICS[metric]) return;
        state.metric = metric;
        renderChrome();
        if (!state.collapsed) render();
      },
      open: function () {
        state.collapsed = false;
        renderChrome();
        render();
      },
      close: function () {
        state.collapsed = true;
        renderChrome();
        SM.writeStore(K_UI, { collapsed: true, metric: state.metric });
      }
    };
  }

  if (app.isReady()) bind();
  else app.onReady(bind);
})();
