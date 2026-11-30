/* 全局搜索：本地名字 / UID、我的添加、B 站联网结果共用同一个下拉面板。 */
(function () {
  "use strict";

  var SM = window.SM;
  var $ = SM.$;
  var esc = SM.esc;
  var MAX_ROWS = 12;

  var input = $("searchInput");
  var clearBtn = $("searchClear");
  var kbd = $("searchKbd");
  var panel = $("searchPanel");
  var list = $("searchList");
  var foot = $("searchFoot");
  var app = window.GRAPH_APP;

  var index = null;
  var results = [];
  var active = -1;
  var seq = 0;

  function buildIndex() {
    if (index) return;
    var rawNodes = app.allNodes ? app.allNodes() : [];
    var rawLinks = app.allLinks ? app.allLinks() : [];
    var degree = new Map();
    for (var li = 0; li < rawLinks.length; li++) {
      var record = rawLinks[li];
      var left = String(record.source), right = String(record.target);
      if (left === right) continue;
      degree.set(left, (degree.get(left) || 0) + 1);
      degree.set(right, (degree.get(right) || 0) + 1);
    }
    index = rawNodes.map(function (node) {
      return {
        id: String(node.id),
        name: node.name || "",
        lower: (node.name || "").toLowerCase(),
        face: SM.faceUrl(node.face),
        pe: !!node.pe,
        br: !!node.br,
        degree: degree.get(String(node.id)) || 0
      };
    });
  }
  function rankOf(node, q, ql) {
    if (node.id === q) return 0;
    if (node.lower === ql) return 1;
    if (node.id.indexOf(q) === 0) return 2;
    if (node.lower.indexOf(ql) === 0) return 3;
    if (node.id.indexOf(q) >= 0) return 4;
    return 5;
  }
  function runSearch(q) {
    buildIndex();
    var ql = q.toLowerCase(), found = [];
    for (var i = 0; i < index.length; i++) {
      var node = index[i];
      if (node.lower.indexOf(ql) < 0 && node.id.indexOf(q) < 0) continue;
      found.push({ node: node, rank: rankOf(node, q, ql) });
    }
    found.sort(function (a, b) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      if (b.node.degree !== a.node.degree) return b.node.degree - a.node.degree;
      return a.node.name.length - b.node.name.length;
    });
    return found;
  }
  function highlight(name, ql) {
    var at = name.toLowerCase().indexOf(ql);
    if (!ql || at < 0) return esc(name);
    return esc(name.slice(0, at)) + "<em>" + esc(name.slice(at, at + ql.length)) + "</em>" + esc(name.slice(at + ql.length));
  }
  function topicFallback(node) {
    if (node.pe && node.br) return "双分区";
    if (node.pe) return "基岩版";
    if (node.br) return "基岩版";
    return "未收录";
  }
  function setPanel(open) {
    if (!panel) return;
    if (open === !panel.hidden) return;
    panel.hidden = !open;
    input.setAttribute("aria-expanded", open ? "true" : "false");
  }
  function setFoot(text) {
    if (!foot) return;
    foot.hidden = !text;
    foot.textContent = text || "";
  }

  function render() {
    var q = input.value.trim();
    var token = ++seq;
    if (clearBtn) clearBtn.hidden = !q;
    if (kbd) kbd.hidden = !!q || document.activeElement === input;
    var wrap = $("searchWrap");
    if (wrap) wrap.classList.toggle("active", !!q);

    if (window.GRAPH_ONLINE) window.GRAPH_ONLINE.onQuery(q);

    if (q && window.GRAPH_ONLINE && window.GRAPH_ONLINE.onlineActive(q)) {
      var online = window.GRAPH_ONLINE.renderOnline();
      results = []; active = -1;
      list.innerHTML = online.html;
      setFoot(online.foot);
      setPanel(true);
      return;
    }
    if (!q) {
      results = []; active = -1;
      var fav = window.GRAPH_ONLINE ? window.GRAPH_ONLINE.renderFavs() : null;
      if (!fav) { setPanel(false); return; }
      list.innerHTML = fav.html;
      setFoot(fav.foot);
      setPanel(true);
      return;
    }
    if (!index) {
      if (app.isReady()) buildIndex();
      else {
        list.innerHTML = '<div class="empty-state">数据载入中…</div>';
        setFoot("");
        setPanel(true);
        return;
      }
    }
    var found = runSearch(q);
    results = found.slice(0, MAX_ROWS).map(function (row) { return row.node; });
    active = results.length ? 0 : -1;
    if (!results.length) {
      var onlineNow = window.GRAPH_ONLINE && window.GRAPH_ONLINE.isOnline();
      var hint = onlineNow
        ? "可以点「联网搜人」在 B 站按名字搜，或点「B 站搜索」打开浏览器"
        : "点「B 站搜索」在浏览器里搜；想在这里直接搜人，先打开 graph-server.exe";
      list.innerHTML = '<div class="empty-state">本地图谱没有匹配「' + esc(q) + '」的创作者<br><span class="dim">' + hint + "</span></div>";
      setFoot("");
      setPanel(true);
      return;
    }
    var ql = q.toLowerCase(), html = "";
    results.forEach(function (node, i) {
      var added = window.GRAPH_ONLINE && window.GRAPH_ONLINE.isFav(node.id);
      html += '<div class="row-item find-row' + (i === active ? " on" : "") + '" data-i="' + i + '" role="option" aria-selected="' + (i === active) + '">' +
        SM.faceMarkup(node.face, node.name, "face face-xs") +
        '<span class="row-main"><b>' + highlight(node.name, ql) + "</b><span>" + esc(node.id) + " · " + node.degree + " 个合作</span></span>" +
        '<span class="row-tag topic" title="分区读取中…">分区…</span>' +
        '<span class="row-star' + (added ? " on" : "") + '" data-add="' + esc(node.id) + '" title="' + (added ? "已在「我的添加」中" : "加入「我的添加」") + '">' + (added ? "★" : "＋") + "</span></div>";
    });
    list.innerHTML = html;
    results.forEach(function (node, i) {
      var row = list.children[i];
      var tag = row && row.querySelector(".row-tag.topic");
      if (!tag) return;
      if (window.GRAPH_DETAIL && window.GRAPH_DETAIL.topicLabel) {
        window.GRAPH_DETAIL.topicLabel(node.id).then(function (label) {
          if (token !== seq || !document.contains(tag)) return;
          tag.textContent = label;
          tag.title = label;
        });
      } else {
        tag.textContent = topicFallback(node);
        tag.title = topicFallback(node);
      }
    });
    setFoot(found.length <= results.length ? "" : "共 " + SM.nfmt(found.length) + " 个结果，仅显示最匹配的 " + results.length + " 个");
    setPanel(true);
    list.scrollTop = 0;
  }

  function moveActive(step) {
    if (!results.length) return;
    active = (active + step + results.length) % results.length;
    var rows = list.children;
    for (var i = 0; i < rows.length; i++) {
      var on = i === active;
      rows[i].classList.toggle("on", on);
      rows[i].setAttribute("aria-selected", on ? "true" : "false");
    }
    if (rows[active] && rows[active].scrollIntoView) rows[active].scrollIntoView({ block: "nearest" });
  }
  function selectResult(i) {
    var node = results[i];
    if (!node) return;
    setPanel(false);
    input.blur();
    var ok = app.openCreator(node.id);
    if (!ok) { SM.toast("图谱里找不到这个 UID，可能数据已更新", 2600); return; }
    if (window.GRAPH_DETAIL) window.GRAPH_DETAIL.open(node.id);
  }
  function clearAll() {
    input.value = "";
    render();
    input.focus();
  }

  function bind() {
    input.placeholder = "搜索名字 / UID";
    input.addEventListener("input", render);
    input.addEventListener("focus", function () {
      if (kbd) kbd.hidden = true;
      render();
    });
    input.addEventListener("blur", function () {
      if (kbd) kbd.hidden = !!input.value.trim();
    });
    input.addEventListener("keydown", function (ev) {
      var key = ev.key;
      if (key === "ArrowDown") {
        ev.preventDefault();
        if (panel.hidden) render();
        else moveActive(1);
        return;
      }
      if (key === "ArrowUp") { ev.preventDefault(); moveActive(-1); return; }
      if (key === "Enter") {
        ev.preventDefault();
        if (active < 0 && results.length) active = 0;
        selectResult(active);
        return;
      }
      if (key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        if (input.value) clearAll();
        else { setPanel(false); input.blur(); }
      }
    });
    if (clearBtn) clearBtn.addEventListener("click", clearAll);
    if (list) {
      list.addEventListener("pointerdown", function (ev) {
        if (!window.GRAPH_ONLINE) return;
        var star = ev.target.closest(".row-star[data-add]");
        if (star) {
          ev.preventDefault();
          var id = star.dataset.add;
          var node = null;
          for (var i = 0; i < results.length; i++) if (String(results[i].id) === String(id)) node = results[i];
          window.GRAPH_ONLINE.toggleFav(id, node ? { id: id, name: node.name, face: node.face } : null);
          render();
          return;
        }
        window.GRAPH_ONLINE.handleListAction(ev);
      });
      list.addEventListener("click", function (ev) {
        if (ev.target.closest(".row-star, [data-online-add], [data-act], .on-row, .fv-row")) return;
        var row = ev.target.closest(".find-row[data-i]");
        if (!row || row.dataset.i == null) return;
        selectResult(Number(row.dataset.i));
      });
    }
    document.addEventListener("pointerdown", function (ev) {
      var wrap = $("searchWrap");
      if (wrap && !wrap.contains(ev.target) && panel && !panel.contains(ev.target)) setPanel(false);
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key !== "/" || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (SM.topModal()) return;
      var target = ev.target, tag = target && target.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (target && target.isContentEditable)) return;
      ev.preventDefault();
      input.focus();
      input.select();
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key !== "Escape") return;
      if (panel && !panel.hidden && document.activeElement === input) { setPanel(false); input.blur(); }
    });
    window.GRAPH_REFRESH_SEARCH = function () {
      index = null;
      if (!panel.hidden) render();
    };
    window.addEventListener("graph:source", function () {
      index = null;
      if (app.isReady()) buildIndex();
      else app.onReady(buildIndex);
    });
    window.addEventListener("graph:favs", function () {
      index = null;
      if (!panel.hidden) render();
    });
    window.addEventListener("sm:escape", function () {
      if (panel && !panel.hidden) setPanel(false);
    });
  }

  if (app.isReady()) bind();
  else app.onReady(bind);
})();
