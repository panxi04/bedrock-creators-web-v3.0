/* 数据洞察：投稿分布、合作分布、关系类型、社区地图。 */
(function () {
  "use strict";

  var SM = window.SM;
  var $ = SM.$;
  var esc = SM.esc;
  var app = window.GRAPH_APP;

  var panel, head, tabs, note, chart, sourceLabel;
  var tab = "posts";
  var commCache = {};
  var commLoading = null;
  var scheduleTimer = 0;
  var retryToken = 0;

  function sourceKey() {
    var select = $("sourceSelect");
    var value = select ? select.value : (app.source ? app.source() : "bedrock.json");
    return String(value || "bedrock.json").replace(/\.json$/, "");
  }
  function sourceName() {
    return { bedrock: "基岩版", java: "Java版", create: "机械动力" }[sourceKey()] || sourceKey();
  }
  function closePanel() {
    if (!panel || panel.classList.contains("collapsed")) return;
    panel.classList.add("collapsed");
    head.setAttribute("aria-expanded", "false");
  }
  function schedule() {
    clearTimeout(scheduleTimer);
    scheduleTimer = setTimeout(function () {
      if (panel && !panel.classList.contains("collapsed")) render();
    }, 220);
  }
  function bars(rows, max) {
    var W = 280, H = Math.max(96, rows.length * 26 + 12), x0 = 84, bw = W - x0 - 44;
    var svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="分档统计">';
    rows.forEach(function (row, i) {
      var y = 6 + i * 26;
      var w = max > 0 ? Math.max(1, Math.round(bw * row.v / max)) : 1;
      svg += '<text class="bar-label" x="' + (x0 - 6) + '" y="' + (y + 9) + '" text-anchor="end">' + esc(row.k) + "</text>";
      svg += '<rect x="' + x0 + '" y="' + y + '" width="' + w + '" height="13" rx="3" fill="var(--accent)" opacity="' +
        (0.55 + 0.45 * row.v / (max || 1)).toFixed(2) + '"/>';
      svg += '<text class="bar-value" x="' + (x0 + w + 5) + '" y="' + (y + 10) + '">' + SM.nfmt(row.v) + "</text>";
    });
    return svg + "</svg>";
  }
  function chartPosts(data) {
    var buckets = [
      { k: "1 条", lo: 1, hi: 1 }, { k: "2-5 条", lo: 2, hi: 5 }, { k: "6-20 条", lo: 6, hi: 20 },
      { k: "21-100 条", lo: 21, hi: 100 }, { k: "100+ 条", lo: 101, hi: Infinity }
    ];
    var counts = buckets.map(function () { return 0; });
    data.nodes.forEach(function (node) {
      var value = (Number(node.vpe) || 0) + (Number(node.vbr) || 0);
      for (var i = 0; i < buckets.length; i++) {
        if (value >= buckets[i].lo && value <= buckets[i].hi) { counts[i]++; break; }
      }
    });
    var rows = buckets.map(function (b, i) { return { k: b.k, v: counts[i] }; });
    note.textContent = "共 " + SM.nfmt(data.nodes.length) + " 位创作者，按投稿数分档；投稿数为命中主题的统计，非空间全量。";
    chart.innerHTML = bars(rows, Math.max.apply(null, counts.concat([1])));
  }
  function chartDegree(data) {
    var degree = {};
    var ids = {};
    data.nodes.forEach(function (node) { ids[String(node.id)] = 1; });
    var edgeRecords = data.links;
    for (var ei = 0; ei < edgeRecords.length; ei++) {
      var record = edgeRecords[ei];
      var left = String(record.source), right = String(record.target);
      if (ids[left]) degree[left] = (degree[left] || 0) + 1;
      if (ids[right]) degree[right] = (degree[right] || 0) + 1;
    }
    var buckets = [
      { k: "0 合作", lo: 0, hi: 0 }, { k: "1 合作", lo: 1, hi: 1 }, { k: "2-5", lo: 2, hi: 5 },
      { k: "6-20", lo: 6, hi: 20 }, { k: "20+", lo: 21, hi: Infinity }
    ];
    var counts = buckets.map(function () { return 0; });
    data.nodes.forEach(function (node) {
      var value = degree[String(node.id)] || 0;
      for (var i = 0; i < buckets.length; i++) {
        if (value >= buckets[i].lo && value <= buckets[i].hi) { counts[i]++; break; }
      }
    });
    var rows = buckets.map(function (b, i) { return { k: b.k, v: counts[i] }; });
    var linked = data.nodes.length - counts[0];
    note.textContent = SM.nfmt(linked) + " 位有合作关系（占 " +
      (data.nodes.length ? Math.round(linked / data.nodes.length * 100) : 0) + "%）；按每人的合作边数分档。";
    chart.innerHTML = bars(rows, Math.max.apply(null, counts.concat([1])));
  }
  function chartLink(data) {
    var direct = 0, mention = 0;
    data.links.forEach(function (link) { if (link.j) direct++; else mention++; });
    var total = data.links.length || 1;
    var p1 = Math.round(direct / total * 100);
    var directW = Math.round(240 * direct / total);
    var mentionW = Math.round(240 * mention / total);
    var svg = '<svg viewBox="0 0 280 120" role="img" aria-label="关系类型">' +
      '<rect x="20" y="30" width="' + directW + '" height="30" rx="4" fill="var(--accent)"/>' +
      '<rect x="' + (20 + directW) + '" y="30" width="' + mentionW + '" height="30" rx="4" fill="var(--gold)" opacity=".72"/>' +
      '<text class="bar-value" x="20" y="22">联投 ' + SM.nfmt(direct) + " 条 (" + p1 + "%)</text>" +
      '<text class="bar-value" x="20" y="80">@提及 ' + SM.nfmt(mention) + " 条 (" + (100 - p1) + "%)</text>" +
      '<text class="bar-label" x="20" y="102">联投 = 共同投稿；@提及 = 简介里互相点名</text></svg>';
    chart.innerHTML = svg;
    note.textContent = "共 " + SM.nfmt(data.links.length) + " 条合作关系；联投代表更深的协作。";
  }
  function loadComm(callback) {
    var key = sourceKey();
    if (commCache[key]) { callback(commCache[key]); return; }
    if (commLoading && commLoading.key === key) { commLoading.waiters.push(callback); return; }
    commLoading = { key: key, waiters: [callback] };
    function finish(groups) {
      var waiters = commLoading && commLoading.key === key ? commLoading.waiters : [callback];
      commCache[key] = groups || null;
      commLoading = null;
      waiters.forEach(function (fn) { try { fn(commCache[key]); } catch (e) { console.error(e); } });
    }
    var jsonPath = "data/layouts_" + key + "/all_comm.json";
    var bundlePath = "data/layouts_" + key + "/all_comm.bundle.js";
    function viaBundle() {
      var script = document.createElement("script");
      script.src = bundlePath;
      script.onload = function () {
        var groups = window.__GRAPH_LAYOUT && window.__GRAPH_LAYOUT.group;
        try { window.__GRAPH_LAYOUT = undefined; } catch (e) { /* ignore */ }
        if (script.parentNode) script.parentNode.removeChild(script);
        finish(groups || null);
      };
      script.onerror = function () {
        if (script.parentNode) script.parentNode.removeChild(script);
        finish(null);
      };
      document.head.appendChild(script);
    }
    if (location.protocol !== "file:") {
      fetch(jsonPath, { cache: "no-cache" }).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      }).then(function (data) { finish(data && data.group); }).catch(viaBundle);
    } else viaBundle();
  }
  function chartComm(data) {
    note.textContent = "正在读取社区分组…";
    chart.innerHTML = "";
    loadComm(function (groups) {
      if (panel.classList.contains("collapsed")) return;
      if (!groups || groups.length !== app.allNodes().length) {
        note.textContent = "社区布局缺失或与当前图谱不匹配，无法绘制社区地图。";
        return;
      }
      var all = app.allNodes();
      var counts = {};
      var ignored = 0;
      for (var i = 0; i < all.length; i++) {
        var g = groups[i];
        if (g == null || g < 0) { ignored++; continue; }
        counts[g] = (counts[g] || 0) + 1;
      }
      var list = Object.keys(counts).map(function (key) { return { g: Number(key), n: counts[key] }; });
      list.sort(function (a, b) { return b.n - a.n; });
      var top = list.slice(0, 18);
      if (!top.length) {
        note.textContent = "当前图谱没有社区分组。";
        return;
      }
      var max = top[0].n;
      var cols = 6, W = 280, H = Math.ceil(top.length / cols) * 40 + 8;
      var svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="社区地图">';
      top.forEach(function (group, index) {
        var x = 22 + (index % cols) * 46, y = 20 + Math.floor(index / cols) * 40;
        var r = Math.max(6, Math.round(14 * Math.sqrt(group.n / max)));
        svg += '<g class="bubble" data-g="' + group.g + '">' +
          "<title>社区 " + esc(group.g) + " · " + SM.nfmt(group.n) + " 人（点击高亮）</title>" +
          '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="var(--accent)" opacity="' + (0.4 + 0.5 * group.n / max).toFixed(2) + '"/>' +
          '<text class="bar-value" x="' + x + '" y="' + (y + 3) + '" text-anchor="middle">' + group.n + "</text></g>";
      });
      chart.innerHTML = svg + "</svg>";
      note.textContent = "共 " + SM.nfmt(list.length) + " 个社区，显示人数最多的 " + top.length +
        " 个；气泡大小 = 人数，点击自动切社区布局并高亮该簇。" + (ignored ? "（未归入社区的孤立点 " + SM.nfmt(ignored) + " 人已略过）" : "");
      Array.prototype.forEach.call(chart.querySelectorAll(".bubble"), function (bubble) {
        bubble.addEventListener("click", function () { focusGroup(Number(bubble.dataset.g)); });
      });
    });
  }
  function focusGroup(g) {
    if (!isFinite(g)) return;
    if (app.focusGroup(g)) return;
    var select = $("layoutSelect");
    if (select) {
      select.value = "comm";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    var token = ++retryToken;
    var tries = 0;
    function retry() {
      if (token !== retryToken) return;
      if (app.focusGroup(g)) return;
      if (++tries < 40) setTimeout(retry, 120);
    }
    setTimeout(retry, 60);
  }
  function dataNow() {
    var nodes = app.allNodes() || [];
    var links = app.allLinks() || [];
    return { nodes: nodes, links: links };
  }
  function render() {
    if (!panel || panel.classList.contains("collapsed")) return;
    if (!app || !app.isReady()) return;
    var data = dataNow();
    if (!data.nodes.length) {
      note.textContent = "当前视图没有数据";
      chart.innerHTML = "";
      return;
    }
    sourceLabel.textContent = sourceName();
    if (tab === "posts") chartPosts(data);
    else if (tab === "degree") chartDegree(data);
    else if (tab === "link") chartLink(data);
    else chartComm(data);
  }
  function bind() {
    panel = $("insight");
    if (!panel) return;
    head = $("insightHead");
    tabs = $("insightTabs");
    note = $("insightNote");
    chart = $("insightChart");
    sourceLabel = $("insightSource");
    head.addEventListener("click", function () {
      var opening = panel.classList.contains("collapsed");
      panel.classList.toggle("collapsed");
      head.setAttribute("aria-expanded", opening ? "true" : "false");
      if (opening) {
        if (window.GRAPH_DETAIL && window.GRAPH_DETAIL.close) window.GRAPH_DETAIL.close();
        if (window.innerWidth <= 820 && window.GRAPH_RANK && window.GRAPH_RANK.close) window.GRAPH_RANK.close();
        render();
      }
    });
    tabs.addEventListener("click", function (ev) {
      var btn = ev.target.closest("button[data-tab]");
      if (!btn || !btn.dataset.tab) return;
      tab = btn.dataset.tab;
      Array.prototype.forEach.call(tabs.children, function (child) { child.classList.toggle("on", child === btn); });
      render();
    });
    window.addEventListener("graph:view", schedule);
    window.addEventListener("graph:source", function () {
      commCache = {};
      commLoading = null;
      retryToken++;
      schedule();
    });
    window.addEventListener("graph:ready", schedule);
    window.GRAPH_STATS = {
      render: render,
      close: closePanel,
      tab: function (next) {
        tab = next;
        Array.prototype.forEach.call(tabs.children, function (child) { child.classList.toggle("on", child.dataset.tab === tab); });
        render();
      }
    };
    render();
  }

  if (app.isReady()) bind();
  else app.onReady(bind);
})();
