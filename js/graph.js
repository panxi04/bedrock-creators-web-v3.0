/* 图谱引擎：数据加载、布局、渲染、手势、聚焦、分享与导出。
 * 三层画布：底图（节点与连边）/ 头像 / 交互高亮，互不阻塞。
 */
(function () {
  "use strict";

  var SM = window.SM;
  var $ = SM.$;
  var esc = SM.esc;

  var DATA_DIR = "data/";
  var FILE_MODE = location.protocol === "file:";
  var SOURCES = {
    "bedrock.json": { dir: "data/layouts_bedrock/", label: "基岩版", sub: "Bilibili Minecraft · 基岩版" },
    "java.json": { dir: "data/layouts_java/", label: "Java版", sub: "Bilibili Minecraft · Java版" },
    "create.json": { dir: "data/layouts_create/", label: "机械动力", sub: "Bilibili Minecraft · 机械动力" }
  };
  var LAYOUT_LABEL = { flat: "星野", hierarchy: "年轮", hub: "恒星", comm: "群岛" };
  var MIN_ZOOM = 0.012, MAX_ZOOM = 5, DPR_CAP = 2;
  var PERF = /[?&]perf=1/.test(location.search);
  var perfLog = [];
  if (PERF) window.GRAPH_PERF_LOG = perfLog;

  var stage = $("stage");
  var scene = $("scene");
  var avatarCanvas = $("avatars");
  var effectCanvas = $("effects");
  var sctx = scene.getContext("2d", { alpha: false });
  var actx = avatarCanvas.getContext("2d");
  var ectx = effectCanvas.getContext("2d");
  var tip = $("tip");
  var boot = $("bootScreen");
  var bootText = $("bootText");

  var sourceName = "bedrock.json";
  var layoutName = "flat";
  var raw = null;
  var nodes = [];
  var links = [];
  var adjacency = [];
  var indexById = new Map();
  var rawById = new Map();
  var groups = null;
  var groupColors = [];
  var grid = new Map();
  var gridCell = 140;
  var gridReady = false;
  var bounds = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  var view = { x: 0, y: 0, k: 1 };
  var fitK = 1;
  var width = 1, height = 1, dpr = 1;
  var ready = false;
  var pendingId = null;
  var readyHooks = [];
  var layoutCache = {};
  var loadToken = 0;
  var favorites = new Set();
  var theme = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  var atlas = null;
  var atlasTiers = [];
  var atlasTierTimer = 0;
  var atlasTierLimit = false;
  var ATLAS_LEVELS = [1.25, 1.5625, 1.953];
  var ATLAS_MAX_SIDE = 2400;
  var raf = 0;
  var resizeRaf = 0;
  var lastDrawMs = 0;
  var exportMode = false;

  var focus = null;
  var focusAmount = 0;
  var focusAnim = 0;
  var hover = -1;
  var hoverAmount = 0;
  var hoverAnim = 0;
  var hoverSet = null;
  var hoverEdges = null;
  var hoverAnchor = -1;
  var hoverTimer = 0;
  var hoverPoint = { x: 0, y: 0 };
  var tipIndex = -1;
  var tapStamp = { t: 0, x: 0, y: 0 };
  var lastPick = null;

  var activePoints = new Map();
  var panState = null;
  var pinchStart = null;
  var tapGesture = null;
  var glide = { x: 0, y: 0, t: 0 };
  var glideFrame = 0;
  var tweenFrame = 0;
  var interacting = false;
  var interactionTimer = 0;

  var sprites = new Map();
  var failedFaces = new Set();
  var avatarQueue = [];
  var avatarActive = 0;
  var avatarTimer = 0;
  var avatarDrawn = 0;

  /* ---------------- 基础工具 ---------------- */
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function fnvHash(ids) {
    var hash = 0x811c9dc5;
    var text = ids.join(",");
    for (var i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash.toString(16).padStart(8, "0");
  }
  function setBoot(text) { if (bootText) bootText.textContent = text; }
  function hideBoot() { if (boot) boot.classList.add("hide"); }
  function showBoot(text) { if (boot) { boot.classList.remove("hide"); setBoot(text); } }

  function loadScript(url, key) {
    return new Promise(function (resolve, reject) {
      var el = document.createElement("script");
      el.src = url;
      el.onload = function () {
        var value = window[key];
        try { window[key] = undefined; } catch (e) { /* ignore */ }
        if (el.parentNode) el.parentNode.removeChild(el);
        if (!value) reject(new Error("数据文件为空"));
        else resolve(value);
      };
      el.onerror = function () {
        if (el.parentNode) el.parentNode.removeChild(el);
        reject(new Error("无法加载 " + url));
      };
      document.head.appendChild(el);
    });
  }
  function loadJsonOrBundle(jsonUrl, bundleUrl, key) {
    if (!FILE_MODE) {
      return fetch(jsonUrl, { cache: "no-cache" }).then(function (res) {
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json();
      }).catch(function () {
        return loadScript(bundleUrl, key);
      });
    }
    return loadScript(bundleUrl, key);
  }
  function loadSourceData(name) {
    var bundle = name.replace(/\.json$/, ".bundle.js");
    return loadJsonOrBundle(DATA_DIR + name, DATA_DIR + bundle, "GRAPH_SOURCE");
  }
  function loadLayoutData(name) {
    var base = SOURCES[sourceName].dir;
    var file = "all_" + name;
    return loadJsonOrBundle(base + file + ".json", base + file + ".bundle.js", "__GRAPH_LAYOUT");
  }

  /* ---------------- 主题 ---------------- */
  function palette() {
    if (theme === "light") {
      return {
        bg: "#f4f1e9", edge: "126,120,108", edgeAlpha: 0.19,
        nodeLow: "#b7ad9d", nodeMid: "#8b9bb0", nodeHigh: "#356fa8",
        veil: "244,241,233", veilAlpha: 0.62, text: "#2b2b2b", ring: "#1f4f7a"
      };
    }
    return {
      bg: "#080c14", edge: "132,152,182", edgeAlpha: 0.2,
      nodeLow: "#7f8fa8", nodeMid: "#a9c2e4", nodeHigh: "#dcebff",
      veil: "8,12,20", veilAlpha: 0.58, text: "#e9eef9", ring: "#cfe4ff"
    };
  }
  function groupColor(g) {
    var hue = (g * 137.508) % 360;
    return theme === "light"
      ? "hsl(" + hue.toFixed(1) + ", 30%, 47%)"
      : "hsl(" + hue.toFixed(1) + ", 42%, 64%)";
  }
  function rebuildGroupColors() {
    groupColors = [];
    if (!groups) return;
    var max = 0;
    for (var i = 0; i < groups.length; i++) if (groups[i] > max) max = groups[i];
    for (var g = 0; g <= max; g++) groupColors[g] = groupColor(g);
  }
  function nodeColor(i) {
    if (nodes[i].degree === 0) {
      return theme === "light" ? "rgba(150,143,128,.5)" : "rgba(120,136,158,.5)";
    }
    if (layoutName === "comm" && groups && groups[i] < 0) {
      return theme === "light" ? "rgba(160,150,132,.55)" : "rgba(126,142,164,.5)";
    }
    if (layoutName === "comm" && groups && groups[i] >= 0 && groupColors[groups[i]]) return groupColors[groups[i]];
    var p = palette(), d = nodes[i].degree;
    if (d >= 12) return p.nodeHigh;
    if (d >= 4) return p.nodeMid;
    return p.nodeLow;
  }
  function applyTheme(name, persist) {
    theme = name === "light" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", theme);
    if (persist) { try { localStorage.setItem("bedrock.theme.v1", theme); } catch (e) { /* ignore */ } }
    var label = $("themeLabel");
    if (label) label.textContent = theme === "light" ? "深色" : "白色";
    rebuildGroupColors();
    invalidateAtlas();
    draw();
  }

  /* ---------------- 数据模型 ---------------- */
  function rebuildModel(data) {
    raw = data;
    nodes = (data.nodes || []).map(function (record, index) {
      var id = String(record.id);
      return {
        id: id, name: record.name || "", face: SM.faceUrl(record.face),
        vpe: Number(record.vpe) || 0, vbr: Number(record.vbr) || 0,
        pe: !!record.pe, br: !!record.br,
        x: 0, y: 0, r: 3, degree: 0, raw: record, index: index,
        sprite: null, avatarState: 0
      };
    });
    indexById = new Map();
    rawById = new Map();
    nodes.forEach(function (n, i) { indexById.set(n.id, i); rawById.set(n.id, n.raw); });
    links = [];
    adjacency = nodes.map(function () { return []; });
    var records = data.links || [];
    for (var li = 0; li < records.length; li++) {
      var record = records[li];
      var from = indexById.get(String(record.source));
      var to = indexById.get(String(record.target));
      if (from === undefined || to === undefined || from === to) continue;
      var idx = links.length;
      links.push({ a: from, b: to, j: Number(record.j) || 0, pe: !!record.pe, br: !!record.br });
      adjacency[from].push(idx);
      adjacency[to].push(idx);
      nodes[from].degree++;
      nodes[to].degree++;
    }
    nodes.forEach(function (n) { n.r = n.degree ? 3.8 + Math.min(9, Math.sqrt(n.degree) * 1.9) : 2.2; });
    favorites.forEach(function (id) {
      var i = indexById.get(String(id));
      if (i !== undefined) nodes[i].favorite = true;
    });
  }
  function buildGrid() {
    grid.clear();
    gridReady = false;
    gridCell = 140;
    for (var i = 0; i < nodes.length; i++) {
      var key = Math.floor(nodes[i].x / gridCell) + ":" + Math.floor(nodes[i].y / gridCell);
      var list = grid.get(key);
      if (!list) { list = []; grid.set(key, list); }
      list.push(i);
    }
    gridReady = true;
  }
  function computeBounds() {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (!isFinite(n.x) || !isFinite(n.y)) continue;
      minX = n.x < minX ? n.x : minX;
      maxX = n.x > maxX ? n.x : maxX;
      minY = n.y < minY ? n.y : minY;
      maxY = n.y > maxY ? n.y : maxY;
    }
    if (!isFinite(minX)) { minX = -1; maxX = 1; minY = -1; maxY = 1; }
    bounds = { minX: minX, maxX: maxX, minY: minY, maxY: maxY };
  }
  function refreshRadii() {
    // Use a stable reference instead of the fit scale: after spreading the
    // unconnected halo, fitK can become very small, which used to make every
    // node balloon into a huge overlapping circle as soon as the user zoomed.
    var k = Math.max(fitK, 0.12);
    nodes.forEach(function (n) {
      var screen = n.degree === 0 ? 0.55 : 0.75 + Math.min(2.7, Math.sqrt(n.degree) * 0.58);
      n.r = screen / k;
    });
  }

  function applyLayout(layout, name, first) {
    if (!layout || !Array.isArray(layout.x) || !Array.isArray(layout.y)) throw new Error("布局数据格式错误");
    if (layout.x.length !== nodes.length || layout.y.length !== nodes.length) throw new Error("布局与数据数量不一致");
    if (layout.count !== nodes.length || layout.hash !== fnvHash(nodes.map(function (n) { return n.id; }))) {
      throw new Error("布局与数据版本不匹配");
    }
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].x = Number(layout.x[i]) || 0;
      nodes[i].y = Number(layout.y[i]) || 0;
    }
    groups = Array.isArray(layout.group) ? layout.group : null;
    if (groups) {
      for (var g = 0; g < groups.length; g++) {
        if (typeof groups[g] !== "number" || !isFinite(groups[g])) groups[g] = -1;
      }
    }
    rebuildGroupColors();
    gridReady = false;
    setTimeout(function () { if (nodes.length) buildGrid(); }, 30);
    computeBounds();
    layoutName = name;
    var sel = $("layoutSelect");
    if (sel) sel.value = name;
    if (window.SM && SM.syncSelects) SM.syncSelects();
    fitView(false);
    refreshRadii();
    ready = true;
    invalidateAtlas();
    drawSoon();
    var st = $("brandSub");
    if (st) st.textContent = SOURCES[sourceName].sub;
    document.title = SOURCES[sourceName].sub;
    emit("graph:view", { era: "all", layout: name, nodes: nodes.length, edges: links.length, source: sourceName });
    var hooks = readyHooks.slice();
    readyHooks.length = 0;
    hooks.forEach(function (fn) { try { fn(); } catch (e) { console.error(e); } });
    if (first) hideBoot();
  }

  /* ---------------- 视图 ---------------- */
  function fitView(animate) {
    var pad = Math.max(28, Math.min(90, Math.min(width, height) * 0.075));
    var spanX = Math.max(1, bounds.maxX - bounds.minX);
    var spanY = Math.max(1, bounds.maxY - bounds.minY);
    var k = clamp(Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY), MIN_ZOOM, 1.5);
    var x = width / 2 - (bounds.minX + bounds.maxX) / 2 * k;
    var y = height / 2 - (bounds.minY + bounds.maxY) / 2 * k;
    fitK = k;
    if (animate) animateView(k, x, y, 280); else { view.k = k; view.x = x; view.y = y; }
  }
  function zoomFloor() { return Math.max(MIN_ZOOM, fitK * 0.55); }
  function setView(k, x, y) {
    view.k = clamp(k, zoomFloor(), MAX_ZOOM);
    view.x = x;
    view.y = y;
  }
  function animateView(toK, toX, toY, ms) {
    stopMotion();
    var from = { k: view.k, x: view.x, y: view.y };
    var start = performance.now();
    beginInteract();
    function step(now) {
      var t = clamp((now - start) / (ms || 240), 0, 1);
      var e = t * t * (3 - 2 * t);
      view.k = from.k + (toK - from.k) * e;
      view.x = from.x + (toX - from.x) * e;
      view.y = from.y + (toY - from.y) * e;
      drawSoon();
      if (t < 1) tweenFrame = requestAnimationFrame(step);
      else { tweenFrame = 0; settleSoon(); }
    }
    tweenFrame = requestAnimationFrame(step);
  }
  function stopMotion() {
    if (tweenFrame) cancelAnimationFrame(tweenFrame);
    if (glideFrame) cancelAnimationFrame(glideFrame);
    tweenFrame = glideFrame = 0;
  }
  function beginInteract() {
    interacting = true;
    if (atlasTierTimer) { clearTimeout(atlasTierTimer); atlasTierTimer = 0; }
    clearTimeout(interactionTimer);
    interactionTimer = 0;
  }
  function finishInteraction() {
    interacting = false;
    if (atlas && !atlasTierLimit && atlasTiers.length < ATLAS_LEVELS.length) scheduleAtlasTiers();
    drawSoon();
  }
  function settleSoon() {
    if (interactionTimer) clearTimeout(interactionTimer);
    interactionTimer = window.setTimeout(finishInteraction, 200);
  }
  function frameIndices(indices) {
    if (!indices || !indices.length) return;
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var q = 0; q < indices.length; q++) {
      var node = nodes[indices[q]];
      if (!node) continue;
      minX = node.x < minX ? node.x : minX;
      maxX = node.x > maxX ? node.x : maxX;
      minY = node.y < minY ? node.y : minY;
      maxY = node.y > maxY ? node.y : maxY;
    }
    if (!isFinite(minX)) return;
    var pad = 90;
    var k = clamp(Math.min((width - pad * 2) / Math.max(1, maxX - minX), (height - pad * 2) / Math.max(1, maxY - minY)), zoomFloor(), view.k);
    animateView(k, width / 2 - (minX + maxX) / 2 * k, height / 2 - (minY + maxY) / 2 * k, 300);
  }

  /* ---------------- 画布尺寸 ---------------- */
  function resize() {
    var rect = stage.getBoundingClientRect();
    var nextW = Math.max(1, Math.round(rect.width));
    var nextH = Math.max(1, Math.round(rect.height));
    var nextDpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    if (nextW === width && nextH === height && nextDpr === dpr) return;
    var oldW = width, oldH = height;
    width = nextW; height = nextH; dpr = nextDpr;
    [scene, avatarCanvas, effectCanvas].forEach(function (cv) {
      cv.width = Math.round(width * dpr);
      cv.height = Math.round(height * dpr);
    });
    if (ready && oldW > 1 && oldH > 1) {
      view.x += (width - oldW) / 2;
      view.y += (height - oldH) / 2;
    } else if (ready) {
      fitView(false);
    }
    invalidateAtlas();
    drawSoon();
  }

  /* ---------------- 底图 / 缩放级位图 ---------------- */
  function invalidateAtlas() {
    atlas = null;
    atlasTiers = [];
    atlasTierLimit = false;
    if (atlasTierTimer) { clearTimeout(atlasTierTimer); atlasTierTimer = 0; }
  }
  function buildAtlasAt(scale, maxSide) {
    var pad = 60;
    var spanX = Math.max(1, bounds.maxX - bounds.minX) + pad * 2;
    var spanY = Math.max(1, bounds.maxY - bounds.minY) + pad * 2;
    var w = Math.max(2, Math.ceil(spanX * scale));
    var h = Math.max(2, Math.ceil(spanY * scale));
    if (w > maxSide || h > maxSide) return null;
    var cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    var g = cv.getContext("2d", { alpha: false });
    var p = palette();
    g.fillStyle = p.bg;
    g.fillRect(0, 0, w, h);
    g.setTransform(scale, 0, 0, scale, (pad - bounds.minX) * scale, (pad - bounds.minY) * scale);
    paintBase(g, scale, w, h, pad - bounds.minX, pad - bounds.minY);
    return {
      canvas: cv, scale: scale, w: w, h: h,
      originX: bounds.minX - pad, originY: bounds.minY - pad
    };
  }
  function scheduleAtlasTiers() {
    if (atlasTierTimer) clearTimeout(atlasTierTimer);
    atlasTierTimer = window.setTimeout(function () {
      atlasTierTimer = 0;
      if (!ready || !atlas || atlasTierLimit || atlasTiers.length >= ATLAS_LEVELS.length) return;
      if (interacting) { scheduleAtlasTiers(); return; }
      var level = ATLAS_LEVELS[atlasTiers.length];
      var meta = buildAtlasAt(atlas.scale * level, ATLAS_MAX_SIDE);
      if (!meta) { atlasTierLimit = true; return; }
      atlasTiers.push(meta);
      if (atlasTiers.length < ATLAS_LEVELS.length) scheduleAtlasTiers();
      drawSoon();
    }, 420);
  }
  function buildAtlas() {
    if (!ready || !nodes.length || width < 2) return null;
    var maxSide = width > 1000 ? 1400 : 1100;
    var pad = 60;
    var spanX = Math.max(1, bounds.maxX - bounds.minX) + pad * 2;
    var spanY = Math.max(1, bounds.maxY - bounds.minY) + pad * 2;
    var scale = Math.max(0.01, Math.min(fitK * 1.2, maxSide / spanX, maxSide / spanY));
    atlas = buildAtlasAt(scale, maxSide);
    atlasTiers = [];
    scheduleAtlasTiers();
    return atlas;
  }
  function atlasForView() {
    if (!atlas) return null;
    var chosen = atlas;
    for (var i = 0; i < atlasTiers.length; i++) {
      var tier = atlasTiers[i];
      if (tier.scale <= view.k * 1.55) chosen = tier;
      else break;
    }
    return chosen;
  }
  function paintBase(g, scale, w, h, offsetX, offsetY) {
    var p = palette();
    var i;
    g.lineWidth = Math.max(0.35, 0.8 / scale);
    if (layoutName === "comm" && groups) {
      var intra = new Path2D(), inter = new Path2D();
      for (i = 0; i < links.length; i++) {
        var edge = links[i];
        var path = groups[edge.a] >= 0 && groups[edge.a] === groups[edge.b] ? intra : inter;
        path.moveTo(nodes[edge.a].x, nodes[edge.a].y);
        path.lineTo(nodes[edge.b].x, nodes[edge.b].y);
      }
      g.strokeStyle = "rgba(" + p.edge + ",0.3)";
      g.stroke(intra);
      g.strokeStyle = "rgba(" + p.edge + ",0.045)";
      g.stroke(inter);
    } else {
      g.strokeStyle = "rgba(" + p.edge + "," + p.edgeAlpha + ")";
      g.beginPath();
      for (i = 0; i < links.length; i++) {
        g.moveTo(nodes[links[i].a].x, nodes[links[i].a].y);
        g.lineTo(nodes[links[i].b].x, nodes[links[i].b].y);
      }
      g.stroke();
    }
    var buckets = {};
    for (i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var color = nodeColor(i);
      var list = buckets[color];
      if (!list) { list = []; buckets[color] = list; }
      list.push(i);
    }
    Object.keys(buckets).forEach(function (color) {
      var list = buckets[color];
      g.fillStyle = color;
      g.beginPath();
      for (var q = 0; q < list.length; q++) {
        var node = nodes[list[q]];
        var r = Math.max(node.r, 1.05 / scale);
        if (r * scale < 3.2) g.rect(node.x - r, node.y - r, r * 2, r * 2);
        else { g.moveTo(node.x + r, node.y); g.arc(node.x, node.y, r, 0, Math.PI * 2); }
      }
      g.fill();
    });
  }
  function drawAtlasLayer(ctx, meta) {
    meta = meta || atlas;
    if (!meta) return;
    var rect = visibleRect(2);
    var sx = Math.max(0, Math.floor((rect.minX - meta.originX) * meta.scale) - 1);
    var sy = Math.max(0, Math.floor((rect.minY - meta.originY) * meta.scale) - 1);
    var sw = Math.min(meta.w - sx, Math.ceil((rect.maxX - rect.minX) * meta.scale) + 3);
    var sh = Math.min(meta.h - sy, Math.ceil((rect.maxY - rect.minY) * meta.scale) + 3);
    if (sw <= 0 || sh <= 0) return;
    var dx = view.x + (meta.originX + sx / meta.scale) * view.k;
    var dy = view.y + (meta.originY + sy / meta.scale) * view.k;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(meta.canvas, sx, sy, sw, sh, dx, dy,
      sw / meta.scale * view.k, sh / meta.scale * view.k);
  }

  function visibleRect(padPx) {
    var pad = (padPx || 0) / view.k;
    return {
      minX: -view.x / view.k - pad,
      maxX: (width - view.x) / view.k + pad,
      minY: -view.y / view.k - pad,
      maxY: (height - view.y) / view.k + pad
    };
  }
  function drawVector(ctx) {
    if (!gridReady) buildGrid();
    var p = palette();
    var rect = visibleRect(30);
    var i;
    ctx.lineWidth = Math.max(0.5, 0.85 / view.k);
    if (layoutName === "comm" && groups) {
      for (var pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (i = 0; i < links.length; i++) {
          var link = links[i];
          var inside = groups[link.a] >= 0 && groups[link.a] === groups[link.b];
          if ((pass === 0) !== inside) continue;
          var la = nodes[link.a], lb = nodes[link.b];
          if (Math.max(la.x, lb.x) < rect.minX || Math.min(la.x, lb.x) > rect.maxX) continue;
          if (Math.max(la.y, lb.y) < rect.minY || Math.min(la.y, lb.y) > rect.maxY) continue;
          ctx.moveTo(la.x * view.k + view.x, la.y * view.k + view.y);
          ctx.lineTo(lb.x * view.k + view.x, lb.y * view.k + view.y);
        }
        ctx.strokeStyle = "rgba(" + p.edge + "," + (pass === 0 ? 0.28 : 0.045) + ")";
        ctx.stroke();
      }
    } else {
      ctx.strokeStyle = "rgba(" + p.edge + "," + (p.edgeAlpha + 0.03) + ")";
      ctx.beginPath();
      for (i = 0; i < links.length; i++) {
        var a = nodes[links[i].a], b = nodes[links[i].b];
        if (Math.max(a.x, b.x) < rect.minX || Math.min(a.x, b.x) > rect.maxX) continue;
        if (Math.max(a.y, b.y) < rect.minY || Math.min(a.y, b.y) > rect.maxY) continue;
        ctx.moveTo(a.x * view.k + view.x, a.y * view.k + view.y);
        ctx.lineTo(b.x * view.k + view.x, b.y * view.k + view.y);
      }
      ctx.stroke();
    }

    var c0 = Math.floor(rect.minX / gridCell), c1 = Math.floor(rect.maxX / gridCell);
    var r0 = Math.floor(rect.minY / gridCell), r1 = Math.floor(rect.maxY / gridCell);
    var buckets = {};
    // In dense communities many node circles overlap. Draw focus/hover first,
    // then keep only circles that do not sit on an already drawn one. Avoid a
    // per-frame object array + sort: with 10k+ visible nodes that caused GC
    // pauses, which looked like zoom jank.
    var nodeCell = 14;
    var nodeOccupied = new Map();
    var placed = new Set();
    function nodeSpotFree(x, y, r) {
      if (r < 2.2) return true;
      var gx = Math.floor(x / nodeCell), gy = Math.floor(y / nodeCell);
      for (var ox = -1; ox <= 1; ox++) {
        for (var oy = -1; oy <= 1; oy++) {
          var bucket = nodeOccupied.get((gx + ox) + ":" + (gy + oy));
          if (!bucket) continue;
          for (var q = 0; q < bucket.length; q += 3) {
            var gap = r + bucket[q + 2] + 0.8;
            var ddx = x - bucket[q], ddy = y - bucket[q + 1];
            if (ddx * ddx + ddy * ddy < gap * gap) return false;
          }
        }
      }
      return true;
    }
    function placeNode(idx, sx, sy, sr) {
      if (placed.has(idx)) return;
      if (!nodeSpotFree(sx, sy, sr)) return;
      placed.add(idx);
      if (sr >= 2.2) {
        var key = Math.floor(sx / nodeCell) + ":" + Math.floor(sy / nodeCell);
        var occupied = nodeOccupied.get(key);
        if (!occupied) { occupied = []; nodeOccupied.set(key, occupied); }
        occupied.push(sx, sy, sr);
      }
      var color = nodeColor(idx);
      var b = buckets[color];
      if (!b) { b = []; buckets[color] = b; }
      b.push(idx, sx, sy, sr);
    }
    if (hoverAnchor >= 0) {
      var hn = nodes[hoverAnchor];
      if (hn) placeNode(hoverAnchor, hn.x * view.k + view.x, hn.y * view.k + view.y,
        Math.max(1.05, Math.min(8, hn.r * view.k)));
    }
    if (focus && focus.nodes) {
      focus.nodes.forEach(function (idx) {
        var n = nodes[idx];
        if (!n) return;
        var sx = n.x * view.k + view.x, sy = n.y * view.k + view.y;
        var sr = Math.max(1.05, Math.min(8, n.r * view.k));
        if (sx < -sr || sy < -sr || sx > width + sr || sy > height + sr) return;
        placeNode(idx, sx, sy, sr);
      });
    }
    for (var cx = c0; cx <= c1; cx++) {
      for (var cy = r0; cy <= r1; cy++) {
        var cell = grid.get(cx + ":" + cy);
        if (!cell) continue;
        for (i = 0; i < cell.length; i++) {
          var idx = cell[i], n = nodes[idx];
          var sx = n.x * view.k + view.x, sy = n.y * view.k + view.y;
          var sr = Math.max(1.05, Math.min(8, n.r * view.k));
          if (sx < -sr || sy < -sr || sx > width + sr || sy > height + sr) continue;
          placeNode(idx, sx, sy, sr);
        }
      }
    }
    Object.keys(buckets).forEach(function (color) {
      var arr = buckets[color];
      ctx.fillStyle = color;
      ctx.beginPath();
      for (var q = 0; q < arr.length; q += 4) {
        var x = arr[q + 1], y = arr[q + 2], r = arr[q + 3];
        if (r < 1.8) ctx.rect(x - r, y - r, r * 2, r * 2);
        else { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, Math.PI * 2); }
      }
      ctx.fill();
    });
    // Initials are a cheap fallback while avatars are still loading or blocked.
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = theme === "light" ? "rgba(40,52,68,.72)" : "rgba(230,237,248,.8)";
    var initials = 0;
    var initialFont = getComputedStyle(document.body).fontFamily;
    Object.keys(buckets).forEach(function (color) {
      var arr = buckets[color];
      for (var q = 0; q < arr.length && initials < 420; q += 4) {
        var r = arr[q + 3];
        if (r < 7) continue;
        var n = nodes[arr[q]];
        var letter = (n.name || "?").trim().charAt(0) || "?";
        ctx.font = Math.min(18, Math.max(7, r * 0.92)) + "px " + initialFont;
        ctx.fillText(letter, arr[q + 1], arr[q + 2] + 0.5);
        initials++;
      }
    });
  }

  function draw() {
    raf = 0;
    if (width < 2) resize();
    var t0 = PERF ? performance.now() : 0;
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sctx.globalAlpha = 1;
    sctx.fillStyle = palette().bg;
    sctx.fillRect(0, 0, width, height);
    if (ready && nodes.length) {
      var meta = atlas || buildAtlas();
      var layer = atlasForView() || meta;
      if (layer && view.k <= layer.scale * 1.55) drawAtlasLayer(sctx, layer);
      else drawVector(sctx);
      drawAvatars();
      drawEffects();
    } else {
      clearCanvas(avatarCanvas, actx);
      clearCanvas(effectCanvas, ectx);
    }
    if (PERF) {
      lastDrawMs = performance.now() - t0;
      perfLog.push(lastDrawMs);
      if (perfLog.length > 240) perfLog.shift();
      window.__SM_LAST_DRAW__ = lastDrawMs;
    }
  }
  function drawSoon() {
    if (!raf) raf = requestAnimationFrame(draw);
  }
  function clearCanvas(cv, ctx) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cv.width, cv.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /* ---------------- 头像层 ---------------- */
  function avatarCandidateLimit() { return exportMode ? 600 : ($("allAvatars") && $("allAvatars").checked ? 360 : 150); }
  function drawAvatars() {
    clearCanvas(avatarCanvas, actx);
    avatarDrawn = 0;
    if (!ready || !gridReady) return;
    var all = $("allAvatars") && $("allAvatars").checked;
    var minPx = all ? 2.8 : 6.0;
    if (12 * view.k < minPx) return;
    var rect = visibleRect(20);
    var c0 = Math.floor(rect.minX / gridCell), c1 = Math.floor(rect.maxX / gridCell);
    var r0 = Math.floor(rect.minY / gridCell), r1 = Math.floor(rect.maxY / gridCell);
    var candidates = [];
    for (var cx = c0; cx <= c1; cx++) {
      for (var cy = r0; cy <= r1; cy++) {
        var cell = grid.get(cx + ":" + cy);
        if (!cell) continue;
        for (var i = 0; i < cell.length; i++) {
          var n = nodes[cell[i]];
          if (n.degree === 0 && !(focus && focus.nodes && focus.nodes.has(cell[i])) && cell[i] !== hoverAnchor) continue;
          if (!n.face || failedFaces.has(n.face)) continue;
          var sr = Math.max(1.05, Math.min(16, n.r * view.k));
          if (sr < minPx) continue;
          var sx = n.x * view.k + view.x, sy = n.y * view.k + view.y;
          if (sx < -sr || sy < -sr || sx > width + sr || sy > height + sr) continue;
          candidates.push({ n: n, x: sx, y: sy, r: sr, idx: cell[i] });
        }
      }
    }
    var limit = avatarCandidateLimit();
    var centerX = width / 2, centerY = height / 2;
    candidates.sort(function (a, b) {
      var af = focus && (a.idx === focus.anchor || (focus.endpoints && focus.endpoints.has(a.idx))) ? 1 : 0;
      var bf = focus && (b.idx === focus.anchor || (focus.endpoints && focus.endpoints.has(b.idx))) ? 1 : 0;
      if (af !== bf) return bf - af;
      if (b.r !== a.r) return b.r - a.r;
      return ((a.x - centerX) * (a.x - centerX) + (a.y - centerY) * (a.y - centerY)) -
             ((b.x - centerX) * (b.x - centerX) + (b.y - centerY) * (b.y - centerY));
    });

    // Screen-space occupancy: do not paint two avatars on top of each other.
    // This is both the visual fix and the main throttle for zoomed-in views.
    var occupied = new Map();
    var cellSize = 48;
    function spotFree(item) {
      var gx = Math.floor(item.x / cellSize), gy = Math.floor(item.y / cellSize);
      for (var ox = -1; ox <= 1; ox++) {
        for (var oy = -1; oy <= 1; oy++) {
          var bucket = occupied.get((gx + ox) + ":" + (gy + oy));
          if (!bucket) continue;
          for (var q = 0; q < bucket.length; q++) {
            var other = bucket[q];
            var minGap = (item.r + other.r) * 1.02;
            var dx = item.x - other.x, dy = item.y - other.y;
            if (dx * dx + dy * dy < minGap * minGap) return false;
          }
        }
      }
      return true;
    }
    var queued = 0;
    for (var q = 0; q < candidates.length && avatarDrawn < limit; q++) {
      var item = candidates[q];
      if (!spotFree(item)) continue;
      var sprite = sprites.get(item.n.id);
      if (!sprite) {
        if (queued < 48) { queueAvatar(item.n); queued++; }
        continue;
      }
      var key = Math.floor(item.x / cellSize) + ":" + Math.floor(item.y / cellSize);
      var bucket = occupied.get(key);
      if (!bucket) { bucket = []; occupied.set(key, bucket); }
      bucket.push(item);
      actx.drawImage(sprite, item.x - item.r, item.y - item.r, item.r * 2, item.r * 2);
      avatarDrawn++;
    }
  }
  function queueAvatar(node) {
    if (node.avatarState || failedFaces.has(node.face)) return;
    node.avatarState = 1;
    avatarQueue.push(node);
    pumpAvatars();
  }
  function pumpAvatars() {
    while (avatarActive < 6 && avatarQueue.length) {
      (function (node) {
        avatarActive++;
        var img = new Image();
        img.referrerPolicy = "no-referrer";
        img.decoding = "async";
        img.onload = function () {
          try {
            var size = 64;
            var cv = document.createElement("canvas");
            cv.width = cv.height = size;
            var g = cv.getContext("2d");
            var w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
            var side = Math.min(w, h);
            g.beginPath();
            g.arc(size / 2, size / 2, size / 2, 0, 6.28318530718);
            g.clip();
            g.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
            sprites.set(node.id, cv);
            node.sprite = cv;
            node.avatarState = 2;
            if (sprites.size > 2600) {
              var firstKey = sprites.keys().next().value;
              if (firstKey !== undefined) sprites.delete(firstKey);
            }
            scheduleAvatarDraw();
          } catch (e) {
            node.avatarState = 3;
            failedFaces.add(node.face);
          }
          avatarActive--;
          pumpAvatars();
        };
        img.onerror = function () {
          node.avatarState = 3;
          failedFaces.add(node.face);
          avatarActive--;
          pumpAvatars();
        };
        img.src = node.face;
      })(avatarQueue.shift());
    }
  }
  function scheduleAvatarDraw() {
    if (avatarTimer) return;
    avatarTimer = setTimeout(function () {
      avatarTimer = 0;
      if (!interacting) drawSoon();
    }, 160);
  }

  /* ---------------- 高亮层 ---------------- */
  function drawEffects() {
    clearCanvas(effectCanvas, ectx);
    var amount = 0, nodeSet = null, edgeSet = null, anchor = -1, endpoints = null, kind = "";
    if (focus && focusAmount > 0.005) {
      amount = focusAmount; nodeSet = focus.nodes; edgeSet = focus.edges;
      anchor = focus.anchor; endpoints = focus.endpoints; kind = focus.kind;
    } else if (hoverAmount > 0.005 && hoverSet) {
      amount = hoverAmount; nodeSet = hoverSet; edgeSet = hoverEdges;
      anchor = hoverAnchor; kind = "hover";
    }
    if (!nodeSet || amount <= 0.005) return;
    var p = palette();
    ectx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ectx.fillStyle = "rgba(" + p.veil + "," + (p.veilAlpha * amount).toFixed(3) + ")";
    ectx.fillRect(0, 0, width, height);

    if (edgeSet && edgeSet.size) {
      ectx.beginPath();
      edgeSet.forEach(function (ei) {
        var e = links[ei];
        if (!e) return;
        var a = nodes[e.a], b = nodes[e.b];
        ectx.moveTo(a.x * view.k + view.x, a.y * view.k + view.y);
        ectx.lineTo(b.x * view.k + view.x, b.y * view.k + view.y);
      });
      ectx.lineWidth = 1.7;
      ectx.strokeStyle = theme === "light" ? "rgba(47,111,168," + (0.82 * amount).toFixed(2) + ")" : "rgba(127,178,255," + (0.86 * amount).toFixed(2) + ")";
      ectx.stroke();
    }

    nodeSet.forEach(function (idx) {
      var n = nodes[idx];
      if (!n) return;
      var x = n.x * view.k + view.x, y = n.y * view.k + view.y;
      var r = Math.max(1.3, Math.min(8, n.r * view.k));
      if (x < -r * 2 || y < -r * 2 || x > width + r * 2 || y > height + r * 2) return;
      var sprite = sprites.get(n.id);
      ectx.beginPath();
      ectx.arc(x, y, r, 0, Math.PI * 2);
      ectx.fillStyle = nodeColor(idx);
      ectx.fill();
      if (sprite && r >= 4) ectx.drawImage(sprite, x - r, y - r, r * 2, r * 2);
      var isAnchor = idx === anchor || (endpoints && endpoints.has(idx));
      ectx.beginPath();
      ectx.arc(x, y, r + (isAnchor ? 3 : 1.6), 0, Math.PI * 2);
      ectx.lineWidth = isAnchor ? 2.4 : 1.5;
      ectx.strokeStyle = isAnchor
        ? (theme === "light" ? "#9a6a12" : "#f0cf8b")
        : (theme === "light" ? "rgba(31,79,122,.85)" : "rgba(190,218,255,.85)");
      ectx.stroke();
    });

    favorites.forEach(function (id) {
      var idx = indexById.get(String(id));
      if (idx === undefined) return;
      var n = nodes[idx];
      var x = n.x * view.k + view.x, y = n.y * view.k + view.y;
      var r = Math.max(3, Math.min(8, n.r * view.k));
      if (x < -r || y < -r || x > width + r || y > height + r) return;
      ectx.beginPath();
      ectx.arc(x, y, r + 4.2, 0, Math.PI * 2);
      ectx.lineWidth = 1.3;
      ectx.strokeStyle = "rgba(230,192,123,.9)";
      ectx.stroke();
    });
  }
  function animateHover(goal) {
    if (hoverAnim) cancelAnimationFrame(hoverAnim);
    var from = hoverAmount, start = performance.now();
    function step(now) {
      var t = clamp((now - start) / 150, 0, 1);
      hoverAmount = from + (goal - from) * (t * t * (3 - 2 * t));
      drawEffects();
      if (t < 1) hoverAnim = requestAnimationFrame(step);
      else { hoverAnim = 0; if (goal === 0) hover = -1; }
    }
    hoverAnim = requestAnimationFrame(step);
  }
  function animateFocus(goal, done) {
    if (focusAnim) cancelAnimationFrame(focusAnim);
    var from = focusAmount, start = performance.now();
    function step(now) {
      var t = clamp((now - start) / 210, 0, 1);
      focusAmount = from + (goal - from) * (t * t * (3 - 2 * t));
      drawEffects();
      if (t < 1) focusAnim = requestAnimationFrame(step);
      else { focusAnim = 0; if (done) done(); }
    }
    focusAnim = requestAnimationFrame(step);
  }

  /* ---------------- 命中 ---------------- */
  function hitTest(sx, sy, slop) {
    if (!ready) return null;
    if (!gridReady) buildGrid();
    var wx = (sx - view.x) / view.k;
    var wy = (sy - view.y) / view.k;
    var reach = (16 + (slop || 0)) / view.k;
    var c0 = Math.floor((wx - reach) / gridCell), c1 = Math.floor((wx + reach) / gridCell);
    var r0 = Math.floor((wy - reach) / gridCell), r1 = Math.floor((wy + reach) / gridCell);
    var best = null, bestD = Infinity;
    for (var cx = c0; cx <= c1; cx++) {
      for (var cy = r0; cy <= r1; cy++) {
        var cell = grid.get(cx + ":" + cy);
        if (!cell) continue;
        for (var i = 0; i < cell.length; i++) {
          var n = nodes[cell[i]];
          var px = n.x * view.k + view.x, py = n.y * view.k + view.y;
          var r = Math.max(3.2, Math.min(24, n.r * view.k)) + (slop || 0);
          var d = Math.hypot(sx - px, sy - py);
          if (d <= r && d < bestD) { bestD = d; best = { index: cell[i], dist: d }; }
        }
      }
    }
    return best;
  }
  function pointSegDist(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    var t = len ? clamp(((px - ax) * dx + (py - ay) * dy) / len, 0, 1) : 0;
    return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
  }
  function nearestEdge(x, y, around, slop) {
    if (around < 0) return null;
    var best = null, bestD = slop || 8;
    adjacency[around].forEach(function (ei) {
      var e = links[ei], other = nodes[e.a === around ? e.b : e.a];
      var a = nodes[around];
      var d = pointSegDist(x, y, a.x * view.k + view.x, a.y * view.k + view.y,
        other.x * view.k + view.x, other.y * view.k + view.y);
      if (d < bestD) { bestD = d; best = { index: ei, dist: d }; }
    });
    return best;
  }

  /* ---------------- 悬停提示 ---------------- */
  function showTip(index, clientX, clientY) {
    var n = nodes[index];
    if (!n) return;
    if (tipIndex !== index) {
      tipIndex = index;
      tip.innerHTML = '<div class="tip-row">' + SM.faceMarkup(n.face, n.name, "face face-sm") +
        '<div class="tip-line"><b>' + esc(n.name || ("UID " + n.id)) + "</b><span>UID " + esc(n.id) + " · " + n.degree + " 位合作对象</span></div></div>";
    }
    tip.style.display = "block";
    placeTip(clientX, clientY);
  }
  function placeTip(x, y) {
    var rect = tip.getBoundingClientRect();
    var gap = 14;
    var left = x + gap, top = y - rect.height - gap;
    if (top < 8) top = y + gap + 10;
    if (left + rect.width > width - 8) left = x - rect.width - gap;
    tip.style.left = Math.max(8, Math.min(left, width - rect.width - 8)) + "px";
    tip.style.top = Math.max(8, Math.min(top, height - rect.height - 8)) + "px";
  }
  function hideTip() {
    tip.style.display = "none";
    tipIndex = -1;
    clearTimeout(hoverTimer);
    if (hoverAmount > 0.005) animateHover(0);
    hover = -1;
  }
  function setHover(index, clientX, clientY, instant) {
    if (index === hover) {
      if (index >= 0) { hoverPoint.x = clientX; hoverPoint.y = clientY; showTip(index, clientX, clientY); }
      return;
    }
    clearTimeout(hoverTimer);
    if (index < 0) {
      if (hoverAmount > 0.005 || hover >= 0) { animateHover(0); tip.style.display = "none"; }
      hover = -1;
      return;
    }
    var n = nodes[index];
    if (!n) return;
    hoverPoint.x = clientX; hoverPoint.y = clientY;
    var set = new Set([index]), edges = new Set();
    adjacency[index].forEach(function (ei) {
      edges.add(ei);
      var e = links[ei];
      set.add(e.a === index ? e.b : e.a);
    });
    hover = index; hoverAnchor = index; hoverSet = set; hoverEdges = edges;
    if (instant) { hoverAmount = 1; showTip(index, clientX, clientY); drawEffects(); return; }
    hoverTimer = setTimeout(function () {
      if (hover !== index) return;
      animateHover(1);
      showTip(index, hoverPoint.x, hoverPoint.y);
    }, 110);
  }

  /* ---------------- 聚焦 ---------------- */
  function updateModeBar() {
    var bar = $("modeBar"), text = $("modeText"), faces = $("modeFaces");
    if (!bar || !text || !faces) return;
    if (!focus) { bar.hidden = true; return; }
    faces.innerHTML = "";
    if (focus.kind === "path") {
      var ids = focus.pathIds || [];
      var a = nodes[ids[0]], b = nodes[ids[ids.length - 1]];
      faces.innerHTML = SM.faceMarkup(a && a.face, a && a.name, "face face-xs") +
        SM.faceMarkup(b && b.face, b && b.name, "face face-xs");
      if (focus.connected === false) {
        text.innerHTML = "<b>" + esc(a ? a.name : "") + "</b> ↔ <b>" + esc(b ? b.name : "") + "</b><span> · 他们现在连不上</span>";
      } else if (ids.length <= 1 || (a && b && a === b)) {
        text.innerHTML = "<b>" + esc(a ? a.name : "") + "</b><span> · 这是同一个人呀</span>";
      } else {
        text.innerHTML = "<b>" + esc(a ? a.name : "") + "</b> ↔ <b>" + esc(b ? b.name : "") + "</b><span> · " +
          Math.max(0, ids.length - 1) + " 跳 · 可直接点下方路径条</span>";
      }
    } else if (focus.kind === "group") {
      var members = focus.nodes.size;
      faces.innerHTML = "";
      text.innerHTML = "<b>簇 #" + esc(focus.group) + "</b><span> · " + SM.nfmt(members) + " 人 · 已高亮整簇</span>";
    } else {
      var n = nodes[focus.anchor];
      faces.innerHTML = SM.faceMarkup(n && n.face, n && n.name, "face face-xs");
      text.innerHTML = "<b>" + esc(n ? n.name : "") + "</b><span> · 已高亮 " + SM.nfmt(focus.nodes.size - 1) + " 位一跳合作者</span>";
    }
    bar.hidden = false;
  }
  function beginFocus(next) {
    focus = next;
    focusAmount = 0;
    animateFocus(1);
    updateModeBar();
    emit("graph:focus", { kind: next && next.kind, id: next && next.anchorId || null });
  }
  function clearFocus() {
    if (!focus) return;
    focus = null;
    var bar = $("modeBar");
    if (bar) bar.hidden = true;
    animateFocus(0);
    emit("graph:focus", { kind: null, id: null });
  }
  function focusNeighborhood(id, opts) {
    var index = indexById.get(String(id));
    if (index === undefined) return false;
    var set = new Set([index]), edges = new Set();
    adjacency[index].forEach(function (ei) {
      edges.add(ei);
      var e = links[ei];
      set.add(e.a === index ? e.b : e.a);
    });
    beginFocus({ kind: "neighbor", nodes: set, edges: edges, anchor: index, anchorId: nodes[index].id });
    if (!opts || opts.zoom !== false) focusNodeView(index, true);
    return true;
  }
  function focusNodeView(index, zoom) {
    var n = nodes[index];
    if (!n) return;
    var k = view.k;
    if (zoom) k = Math.max(0.8, Math.min(2.4, view.k * 1.8));
    var x = n.x * k + view.x, y = n.y * k + view.y;
    if (zoom || Math.abs(x - width / 2) > width * 0.28 || Math.abs(y - height / 2) > height * 0.28) {
      animateView(k, width / 2 - n.x * k, height / 2 - n.y * k, 320);
    }
  }
  function pathBetween(from, to) {
    if (from === to) return { nodes: [from], edges: [] };
    var prev = new Int32Array(nodes.length).fill(-1);
    var prevEdge = new Int32Array(nodes.length).fill(-1);
    prev[from] = from;
    var queue = [from];
    for (var qi = 0; qi < queue.length; qi++) {
      var cur = queue[qi];
      var list = adjacency[cur];
      for (var li = 0; li < list.length; li++) {
        var ei = list[li], e = links[ei];
        var next = e.a === cur ? e.b : e.a;
        if (prev[next] !== -1) continue;
        prev[next] = cur;
        prevEdge[next] = ei;
        if (next === to) {
          var chain = [to], edgeChain = [];
          var at = to;
          while (at !== from) { edgeChain.push(prevEdge[at]); at = prev[at]; chain.push(at); }
          chain.reverse(); edgeChain.reverse();
          return { nodes: chain, edges: edgeChain };
        }
        queue.push(next);
      }
    }
    return null;
  }
  function focusPath(aId, bId) {
    var a = indexById.get(String(aId)), b = indexById.get(String(bId));
    if (a === undefined || b === undefined) return null;
    var path = pathBetween(a, b);
    if (!path) {
      beginFocus({
        kind: "path", nodes: new Set([a, b]), edges: new Set(),
        anchor: a, anchorId: nodes[a].id, endpoints: new Set([a, b]),
        pathIds: [a, b], connected: false
      });
      return { connected: false, nodes: [a, b], edges: [], hops: 0 };
    }
    beginFocus({
      kind: "path", nodes: new Set(path.nodes), edges: new Set(path.edges),
      anchor: a, anchorId: nodes[a].id, endpoints: new Set([a, b]),
      pathIds: path.nodes, connected: true
    });
    frameIndices(path.nodes);
    return { connected: true, nodes: path.nodes, edges: path.edges, hops: Math.max(0, path.nodes.length - 1) };
  }
  function focusGroup(g) {
    if (layoutName !== "comm" || !groups) return false;
    var set = new Set(), edges = new Set();
    for (var i = 0; i < groups.length; i++) if (groups[i] === g) set.add(i);
    if (!set.size) return false;
    for (var e = 0; e < links.length; e++) {
      if (set.has(links[e].a) && set.has(links[e].b)) edges.add(e);
    }
    var best = -1;
    set.forEach(function (idx) { if (best < 0 || nodes[idx].degree > nodes[best].degree) best = idx; });
    beginFocus({ kind: "group", nodes: set, edges: edges, anchor: best, anchorId: nodes[best].id, group: g });
    focusNodeView(best, false);
    frameIndices(Array.from(set));
    return true;
  }

  /* ---------------- 对外接口 ---------------- */
  function info(id) {
    var i = indexById.get(String(id));
    if (i === undefined) return null;
    var n = nodes[i];
    return {
      id: n.id, name: n.name, face: n.face, degree: n.degree,
      vpe: n.vpe, vbr: n.vbr, pe: n.pe, br: n.br, era: "all"
    };
  }
  function neighbors(id, limit) {
    var i = indexById.get(String(id));
    if (i === undefined) return [];
    var out = adjacency[i].map(function (ei) {
      var e = links[ei], other = nodes[e.a === i ? e.b : e.a];
      return { id: other.id, name: other.name, face: other.face, j: e.j || 1 };
    });
    out.sort(function (a, b) { return b.j - a.j; });
    return limit ? out.slice(0, limit) : out;
  }
  function groupInfo(id) {
    if (layoutName !== "comm" || !groups) return null;
    var i = indexById.get(String(id));
    if (i === undefined) return null;
    var g = groups[i];
    if (g < 0) return null;
    var size = 0, best = -1;
    for (var k = 0; k < groups.length; k++) {
      if (groups[k] !== g) continue;
      size++;
      if (best < 0 || nodes[k].degree > nodes[best].degree) best = k;
    }
    var core = best >= 0 ? nodes[best] : null;
    return {
      g: g, size: size,
      core: core ? { id: core.id, name: core.name, face: core.face } : null,
      color: groupColors[g] || null
    };
  }
  function emit(name, detail) {
    window.dispatchEvent(new CustomEvent(name, { detail: detail || {} }));
  }
  function openCreator(id) {
    var key = String(id);
    var i = indexById.get(key);
    if (i !== undefined) {
      focusNeighborhood(key, { zoom: true });
      pickNode(key);
      return true;
    }
    if (rawById.has(key)) { pendingId = key; return true; }
    return false;
  }
  function pickNode(id) {
    lastPick = id == null ? null : String(id);
    emit("graph:pick", { id: lastPick });
  }

  /* ---------------- 手势 ---------------- */
  function localPoint(ev) {
    var rect = scene.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }
  scene.addEventListener("wheel", function (ev) {
    ev.preventDefault();
    stopMotion();
    var p = localPoint(ev);
    var factor = Math.exp(-ev.deltaY * 0.00115);
    var next = clamp(view.k * factor, zoomFloor(), MAX_ZOOM);
    var wx = (p.x - view.x) / view.k, wy = (p.y - view.y) / view.k;
    view.k = next;
    view.x = p.x - wx * next;
    view.y = p.y - wy * next;
    beginInteract();
    hideTip();
    drawSoon();
    settleSoon();
  }, { passive: false });

  scene.addEventListener("pointerdown", function (ev) {
    if (ev.button !== undefined && ev.button > 0) return;
    stopMotion();
    scene.setPointerCapture(ev.pointerId);
    var p = localPoint(ev);
    activePoints.set(ev.pointerId, p);
    beginInteract();
    if (activePoints.size === 1) {
      panState = { point: p, moved: 0, type: ev.pointerType || "mouse", started: performance.now() };
      glide.x = glide.y = 0;
      glide.t = performance.now();
      scene.classList.add("dragging");
      hideTip();
    } else if (activePoints.size === 2) {
      var pts = Array.from(activePoints.values());
      pinchStart = {
        dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
        cx: (pts[0].x + pts[1].x) / 2, cy: (pts[0].y + pts[1].y) / 2,
        k: view.k, x: view.x, y: view.y
      };
      panState = null; tapGesture = null;
    }
  });

  scene.addEventListener("pointermove", function (ev) {
    var p = localPoint(ev);
    if (!activePoints.has(ev.pointerId)) {
      if (ev.pointerType === "touch") return;
      var hit = hitTest(p.x, p.y, 2);
      setHover(hit ? hit.index : -1, ev.clientX, ev.clientY, false);
      return;
    }
    activePoints.set(ev.pointerId, p);
    if (activePoints.size === 2 && pinchStart) {
      var pts = Array.from(activePoints.values());
      var dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      var nextK = clamp(pinchStart.k * dist / Math.max(1, pinchStart.dist), zoomFloor(), MAX_ZOOM);
      var cx = (pts[0].x + pts[1].x) / 2, cy = (pts[0].y + pts[1].y) / 2;
      var wx = (pinchStart.cx - pinchStart.x) / pinchStart.k, wy = (pinchStart.cy - pinchStart.y) / pinchStart.k;
      view.k = nextK;
      view.x = cx - wx * nextK;
      view.y = cy - wy * nextK;
      beginInteract();
      drawSoon();
      return;
    }
    if (panState) {
      var dx = p.x - panState.point.x, dy = p.y - panState.point.y;
      panState.moved += Math.abs(dx) + Math.abs(dy);
      panState.point = p;
      var now = performance.now(), gap = Math.max(1, now - glide.t);
      glide.t = now;
      glide.x = glide.x * 0.7 + (dx / gap) * 0.3;
      glide.y = glide.y * 0.7 + (dy / gap) * 0.3;
      view.x += dx;
      view.y += dy;
      beginInteract();
      if (panState.moved > 3) hideTip();
      drawSoon();
      settleSoon();
    }
  });

  function endPointer(ev) {
    if (!activePoints.has(ev.pointerId)) return;
    activePoints.delete(ev.pointerId);
    if (activePoints.size < 2) pinchStart = null;
    if (activePoints.size === 1) {
      var rest = Array.from(activePoints.values())[0];
      panState = { point: rest, moved: 10, type: "touch", started: performance.now() };
      glide.x = glide.y = 0;
      glide.t = performance.now();
      return;
    }
    scene.classList.remove("dragging");
    var g = tapGesture;
    var d = panState;
    panState = null;
    if (!d) { settleSoon(); return; }
    if (d.moved < 9 && performance.now() - d.started < 700) {
      var p = localPoint(ev);
      var now = performance.now();
      var doubleTap = now - tapStamp.t < 330 && Math.hypot(p.x - tapStamp.x, p.y - tapStamp.y) < 44;
      tapStamp = { t: now, x: p.x, y: p.y };
      var hit = hitTest(p.x, p.y, 4);
      if (hit) {
        var node = nodes[hit.index];
        if (focus && !(focus.kind === "neighbor" && focus.anchor === hit.index)) clearFocus();
        pickNode(node.id);
      } else {
        pickNode(null);
        clearFocus();
        if (doubleTap) {
          if (view.k > fitK * 1.55) fitView(true);
          else {
            var k = clamp(view.k * 2.2, zoomFloor(), MAX_ZOOM);
            animateView(k, p.x - (p.x - view.x) / view.k * k, p.y - (p.y - view.y) / view.k * k, 240);
          }
        }
      }
      settleSoon();
      return;
    }
    if (d.type === "touch") {
      var speed = Math.hypot(glide.x, glide.y);
      if (speed > 0.06) startInertia();
      else settleSoon();
    } else {
      settleSoon();
    }
  }
  scene.addEventListener("pointerup", function (ev) { tapGesture = panState; endPointer(ev); });
  scene.addEventListener("pointercancel", function (ev) { if (panState) panState.moved = 1e6; tapGesture = panState; endPointer(ev); });
  scene.addEventListener("pointerleave", function (ev) {
    if (ev.pointerType !== "touch" && activePoints.size === 0) {
      setHover(-1, 0, 0, false);
      tip.style.display = "none";
    }
  });
  scene.addEventListener("contextmenu", function (ev) {
    var p = localPoint(ev);
    var hit = hitTest(p.x, p.y, 8);
    if (!hit) return;
    ev.preventDefault();
    var n = nodes[hit.index];
    emit("graph:nodecontext", { id: n.id, name: n.name, face: n.face, x: ev.clientX, y: ev.clientY, from: "canvas" });
  });
  function startInertia() {
    if (glideFrame) cancelAnimationFrame(glideFrame);
    // glide is px/ms. Do NOT multiply it by 16 again: the old code applied a
    // 16x factor and a slow 0.92 damping, so a short flick kept sliding for
    // hundreds of pixels. Cap the speed and decay faster for touch.
    var vx = clamp(glide.x, -1.4, 1.4);
    var vy = clamp(glide.y, -1.4, 1.4);
    if (Math.hypot(vx, vy) < 0.04) { settleSoon(); return; }
    var prev = performance.now();
    function step(now) {
      var dt = Math.min(32, now - prev);
      prev = now;
      view.x += vx * dt;
      view.y += vy * dt;
      vx *= Math.pow(0.88, dt / 16);
      vy *= Math.pow(0.88, dt / 16);
      drawSoon();
      if (Math.hypot(vx, vy) > 0.04) glideFrame = requestAnimationFrame(step);
      else { glideFrame = 0; settleSoon(); }
    }
    glideFrame = requestAnimationFrame(step);
  }

  /* ---------------- 分享 ---------------- */
  function parseHash() {
    var text = (location.hash || "").replace(/^#/, "");
    if (!text) return {};
    var out = {};
    text.split("&").forEach(function (part) {
      if (!part) return;
      var at = part.indexOf("=");
      var key = at < 0 ? part : part.slice(0, at);
      var value = at < 0 ? "" : part.slice(at + 1);
      try { out[decodeURIComponent(key)] = decodeURIComponent(value); } catch (e) { out[key] = value; }
    });
    return out;
  }
  function buildHash() {
    var parts = [];
    if (layoutName !== "flat") parts.push("layout=" + layoutName);
    var id = focus && focus.anchorId ? focus.anchorId : lastPick;
    if (id && indexById.has(String(id))) parts.push("id=" + encodeURIComponent(id));
    return parts.length ? "#" + parts.join("&") : "";
  }
  function showShareFallback(url) {
    var pop = $("sharePop"), input = $("shareUrl");
    if (!pop || !input) return;
    input.value = url;
    pop.hidden = false;
    setTimeout(function () { input.focus(); input.select(); }, 30);
  }
  function share() {
    var hash = buildHash();
    var url = location.href.split("#")[0] + hash;
    try { history.replaceState(null, "", hash || location.href.split("#")[0]); } catch (e) { /* ignore */ }
    SM.copyText(url).then(function (ok) {
      if (ok) {
        var pop = $("sharePop"); if (pop) pop.hidden = true;
        SM.toast("链接已复制\n" + url, 4800);
      } else showShareFallback(url);
    });
  }

  /* ---------------- 导出 ---------------- */
  var cleanCache = new Map();
  var cleanFail = new Set();
  var exporting = false;
  function helperBase() {
    try {
      if (window.GRAPH_ONLINE && window.GRAPH_ONLINE.helperBase) return window.GRAPH_ONLINE.helperBase() || "";
    } catch (e) { /* ignore */ }
    return "";
  }
  function helperUsable() {
    if (!window.GRAPH_ONLINE || !window.GRAPH_ONLINE.isOnline || !window.GRAPH_ONLINE.isOnline()) return false;
    return location.protocol !== "file:" || !!helperBase();
  }
  function canExportFaces() {
    // http(s) always has the same-origin /img route; don't wait for the
    // optional /ping probe (it can still be "checking" when export is clicked).
    if (location.protocol !== "file:") return true;
    return helperUsable();
  }
  function cleanAvatar(face) {
    if (!face || cleanFail.has(face)) return Promise.resolve(null);
    if (cleanCache.has(face)) return Promise.resolve(cleanCache.get(face));
    var base = helperBase();
    if (!base && location.protocol === "file:") return Promise.resolve(null);
    return fetch(base + "/img?u=" + encodeURIComponent(face), { cache: "force-cache" })
      .then(function (res) { if (!res.ok) throw new Error("img"); return res.blob(); })
      .then(function (blob) {
        if (window.createImageBitmap) return createImageBitmap(blob);
        return new Promise(function (resolve, reject) {
          var url = URL.createObjectURL(blob), img = new Image();
          img.onload = function () { resolve(img); setTimeout(function () { URL.revokeObjectURL(url); }, 0); };
          img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("decode")); };
          img.src = url;
        });
      })
      .then(function (img) {
        var w = img.width || img.naturalWidth || 0, h = img.height || img.naturalHeight || 0;
        if (!w || !h) return null;
        var cv = document.createElement("canvas");
        cv.width = cv.height = 72;
        var g = cv.getContext("2d");
        var side = Math.min(w, h);
        g.beginPath(); g.arc(36, 36, 36, 0, Math.PI * 2); g.clip();
        g.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 72, 72);
        if (img.close) { try { img.close(); } catch (e) { /* ignore */ } }
        if (cleanCache.size > 700) cleanCache.clear();
        cleanCache.set(face, cv);
        return cv;
      })
      .catch(function () { if (cleanFail.size < 4000) cleanFail.add(face); return null; });
  }
  function prefetchClean(faces, deadline) {
    var list = faces.slice(0, 460);
    if (!list.length || !canExportFaces()) return Promise.resolve();
    return new Promise(function (resolve) {
      var index = 0, active = 0, done = false;
      var timer = setTimeout(function () { done = true; resolve(); }, deadline);
      function step() {
        if (done) return;
        if (index >= list.length && !active) { done = true; clearTimeout(timer); resolve(); return; }
        while (active < 12 && index < list.length) {
          active++;
          cleanAvatar(list[index++]).then(function () { active--; step(); });
        }
      }
      step();
    });
  }
  function subsetForExport() {
    if (focus) {
      var ids = Array.from(focus.nodes);
      var edgeList = Array.from(focus.edges || []);
      var title = "", sub = "", file = "", note = "";
      if (focus.kind === "neighbor") {
        var core = nodes[focus.anchor];
        var count = ids.length - 1;
        title = count ? "与「" + (core.name || core.id) + "」合作的 " + count + " 位创作者" : "「" + (core.name || core.id) + "」暂无合作关系";
        sub = "UID " + core.id + " · " + LAYOUT_LABEL[layoutName] + " · " + SOURCES[sourceName].label;
        file = "creator-" + core.id + "-" + new Date().toISOString().slice(0, 10) + ".png";
        note = count ? "已导出与「" + (core.name || core.id) + "」相关的 " + count + " 位创作者" : "已导出该创作者";
      } else if (focus.kind === "path") {
        var pa = nodes[focus.pathIds[0]], pb = nodes[focus.pathIds[focus.pathIds.length - 1]];
        title = (pa ? pa.name : "?") + " ↔ " + (pb ? pb.name : "?") + (focus.connected === false ? " · 未找到连接路径" : " · " + (focus.pathIds.length - 1) + " 跳");
        sub = "合作路径 · " + LAYOUT_LABEL[layoutName] + " · " + SOURCES[sourceName].label;
        file = "creator-path-" + (pa ? pa.id : "") + "-" + (pb ? pb.id : "") + "-" + new Date().toISOString().slice(0, 10) + ".png";
        note = focus.connected === false ? "已导出两位创作者（当前分区没有连接路径）" : "已导出连接路径（" + (focus.pathIds.length - 1) + " 跳）";
      } else {
        title = "簇 #" + focus.group + " · " + ids.length + " 人";
        sub = "社区布局 · " + SOURCES[sourceName].label;
        file = "creator-group-" + focus.group + "-" + new Date().toISOString().slice(0, 10) + ".png";
        note = "已导出整簇（" + ids.length + " 人）";
      }
      return { kind: "subset", ids: ids, edges: edgeList, title: title, sub: sub, file: file, note: note };
    }
    return {
      kind: "full", ids: null, edges: null, title: "", sub: "",
      file: "creator-map-" + new Date().toISOString().slice(0, 10) + ".png",
      note: "已导出当前画面"
    };
  }
  function exportBounds(ids) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (var q = 0; q < ids.length; q++) {
      var node = nodes[ids[q]];
      var px = node.x, py = node.y;
      minX = px < minX ? px : minX;
      maxX = px > maxX ? px : maxX;
      minY = py < minY ? py : minY;
      maxY = py > maxY ? py : maxY;
    }
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  }
  function paintExport(g, plan, W, H, viewScale, ox, oy, useAvatars, pixelRatio) {
    var p = palette();
    var ratio = pixelRatio || 1;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.fillStyle = p.bg;
    g.fillRect(0, 0, W, H);
    var ids = plan.ids || nodes.map(function (_, i) { return i; });
    var minScreen = plan.kind === "subset" ? (ids.length <= 10 ? 12 : 7) : 1.5;
    var maxScreen = plan.kind === "subset" ? 15 : 48;
    var minWorld = minScreen / viewScale;
    var maxWorld = maxScreen / viewScale;
    // Focus exports can contain authors whose layout nodes are extremely close.
    // Relax those few screen positions just for export, so circles and avatars
    // stay readable instead of piling on top of each other.
    var posMap = null;
    if (plan.kind === "subset" && ids.length <= 400) {
      posMap = {};
      var pts = ids.map(function (idx) {
        var n = nodes[idx];
        return { idx: idx, x: n.x * viewScale + ox, y: n.y * viewScale + oy,
          r: Math.max(minScreen, Math.min(maxScreen, n.r * viewScale)) };
      });
      for (var pass = 0; pass < 300; pass++) {
        var moved = false;
        for (var pi = 0; pi < pts.length; pi++) {
          for (var pj = pi + 1; pj < pts.length; pj++) {
            var a = pts[pi], b = pts[pj];
            var dx = b.x - a.x, dy = b.y - a.y;
            var need = a.r + b.r + 8;
            var dist = Math.sqrt(dx * dx + dy * dy);
            if (dist >= need) continue;
            if (dist < 0.01) { dx = 0.5 + (pi % 3) * 0.1; dy = 0.5 + (pj % 3) * 0.1; dist = Math.hypot(dx, dy); }
            var shift = (need - dist) / 2;
            var ux = dx / dist, uy = dy / dist;
            a.x -= ux * shift; a.y -= uy * shift;
            b.x += ux * shift; b.y += uy * shift;
            moved = true;
          }
        }
        if (!moved) break;
      }
      pts.forEach(function (item) {
        posMap[item.idx] = { x: (item.x - ox) / viewScale, y: (item.y - oy) / viewScale };
      });
    }
    function exportPoint(idx) {
      return posMap && posMap[idx] ? posMap[idx] : nodes[idx];
    }
    g.setTransform(ratio * viewScale, 0, 0, ratio * viewScale, ratio * ox, ratio * oy);
    if (plan.edges && plan.edges.length) {
      g.beginPath();
      plan.edges.forEach(function (ei) {
        var e = links[ei];
        if (!e) return;
        var ea = exportPoint(e.a), eb = exportPoint(e.b);
        g.moveTo(ea.x, ea.y);
        g.lineTo(eb.x, eb.y);
      });
      g.lineWidth = Math.max(0.8, 1.25 / viewScale);
      g.strokeStyle = "rgba(" + p.edge + "," + (p.edgeAlpha + 0.08) + ")";
      g.stroke();
    }
    var fontFamily = getComputedStyle(document.body).fontFamily;
    g.textAlign = "center";
    g.textBaseline = "middle";
    function exportRadius(n, idx) {
      return Math.max(minWorld, Math.min(maxWorld, n.r));
    }
    // Focus exports can contain two authors whose layout nodes are very close.
    // Keep their circles/letters, but only paint avatars that have enough room.
    var avatarAllowed = null;
    if (useAvatars && plan.kind === "subset") {
      avatarAllowed = new Set();
      var order = ids.slice().sort(function (a, b) {
        var af = focus && (a === focus.anchor || (focus.endpoints && focus.endpoints.has(a))) ? 1 : 0;
        var bf = focus && (b === focus.anchor || (focus.endpoints && focus.endpoints.has(b))) ? 1 : 0;
        if (af !== bf) return bf - af;
        return (nodes[b].degree || 0) - (nodes[a].degree || 0);
      });
      var cell = 48, occupied = new Map();
      function freeSpot(x, y, r) {
        var gx = Math.floor(x / cell), gy = Math.floor(y / cell);
        for (var oxx = -1; oxx <= 1; oxx++) {
          for (var oyy = -1; oyy <= 1; oyy++) {
            var bucket = occupied.get((gx + oxx) + ":" + (gy + oyy));
            if (!bucket) continue;
            for (var q = 0; q < bucket.length; q += 3) {
              var gap = r + bucket[q + 2] + 1;
              var dx = x - bucket[q], dy = y - bucket[q + 1];
              if (dx * dx + dy * dy < gap * gap) return false;
            }
          }
        }
        return true;
      }
      order.forEach(function (idx) {
        var n = nodes[idx];
        if (!n || !cleanCache.get(n.face)) return;
        var r = exportRadius(n, idx) * viewScale;
        var p = exportPoint(idx);
        var sx = p.x * viewScale + ox, sy = p.y * viewScale + oy;
        if (!freeSpot(sx, sy, r)) return;
        avatarAllowed.add(idx);
        var key = Math.floor(sx / cell) + ":" + Math.floor(sy / cell);
        var bucket = occupied.get(key);
        if (!bucket) { bucket = []; occupied.set(key, bucket); }
        bucket.push(sx, sy, r);
      });
    }
    ids.forEach(function (idx) {
      var n = nodes[idx];
      var p = exportPoint(idx);
      var r = exportRadius(n, idx);
      g.beginPath();
      g.arc(p.x, p.y, r, 0, Math.PI * 2);
      g.fillStyle = nodeColor(idx);
      g.fill();
      var sprite = useAvatars ? cleanCache.get(n.face) : null;
      if (sprite && (!avatarAllowed || avatarAllowed.has(idx))) g.drawImage(sprite, p.x - r, p.y - r, r * 2, r * 2);
      else if (r * viewScale >= 7) {
        g.fillStyle = theme === "light" ? "rgba(38,50,66,.8)" : "rgba(230,237,248,.84)";
        var fontPx = Math.min(26, Math.max(7, r * viewScale)) / viewScale;
        g.font = fontPx + "px " + fontFamily;
        g.fillText(SM.firstChar(n.name), p.x, p.y + 0.5);
      }
      if (r * viewScale >= 5 || focus && focus.nodes && focus.nodes.has(idx)) {
        g.beginPath();
        g.arc(p.x, p.y, r + 1.6 / viewScale, 0, Math.PI * 2);
        g.lineWidth = 1.4 / viewScale;
        g.strokeStyle = focus && focus.nodes && focus.nodes.has(idx) ? "#e6c07b" : "rgba(180,200,230,.55)";
        g.stroke();
      }
    });
    if (plan.title) {
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.textAlign = "left";
      g.textBaseline = "alphabetic";
      g.fillStyle = theme === "light" ? "rgba(34,37,45,.9)" : "rgba(233,238,249,.94)";
      g.font = "600 16px " + fontFamily;
      g.fillText(plan.title, 30, H - 44);
      g.fillStyle = theme === "light" ? "rgba(90,96,106,.72)" : "rgba(154,169,194,.72)";
      g.font = "12px " + fontFamily;
      g.fillText(plan.sub, 30, H - 24);
      g.fillStyle = theme === "light" ? "#356fa8" : "#7fb2ff";
      g.fillRect(30, H - 62, 24, 2);
    }
  }
  function runExport(plan) {
    cleanFail.clear();
    var W = Math.max(1, Math.round(width)), H = Math.max(1, Math.round(height));
    var scale = 2;
    while (scale > 1 && W * H * scale * scale > 16e6) scale -= 0.25;
    var out = document.createElement("canvas");
    out.width = Math.round(W * scale);
    out.height = Math.round(H * scale);
    var g = out.getContext("2d", { alpha: false });
    var sx = view.x, sy = view.y;
    var k = view.k;
    if (plan.kind === "subset") {
      var b = exportBounds(plan.ids);
      var pad = 70;
      k = clamp(Math.min((W - pad * 2) / Math.max(1, b.maxX - b.minX), (H - 120 - pad * 2) / Math.max(1, b.maxY - b.minY), 6), MIN_ZOOM, 6);
      sx = W / 2 - (b.minX + b.maxX) / 2 * k;
      sy = (H - 90) / 2 - (b.minY + b.maxY) / 2 * k + 10;
    }
    var faces = [];
    if (canExportFaces()) {
      var seen = {};
      (plan.ids || nodes.map(function (_, i) { return i; })).forEach(function (i) {
        var n = nodes[i];
        if (i === undefined || !n || !n.face || seen[n.face]) return;
        // Focus exports must try every relevant face, even when the selected
        // authors are far apart and the fit scale makes nodes tiny.
        if (plan.kind !== "subset" && n.r * k < 5) return;
        seen[n.face] = 1;
        faces.push(n.face);
      });
    }
    var deadline = plan.kind === "subset"
      ? Math.max(10000, Math.min(20000, faces.length * 400))
      : (faces.length > 80 ? 5000 : 3000);
    var pre = faces.length ? prefetchClean(faces, deadline) : Promise.resolve();
    return pre.then(function () {
      paintExport(g, plan, W, H, k, sx, sy, true, scale);
      var tainted = false;
      try { g.getImageData(0, 0, 1, 1); } catch (e) { tainted = true; }
      if (tainted) paintExport(g, plan, W, H, k, sx, sy, false, scale);
      return new Promise(function (resolve) {
        function done(blob) {
          try {
            var url = blob ? URL.createObjectURL(blob) : out.toDataURL("image/png");
            var a = document.createElement("a");
            a.href = url;
            a.download = plan.file;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            if (blob) setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
            resolve(true);
          } catch (e) { resolve(false); }
        }
        if (out.toBlob) out.toBlob(done, "image/png"); else done(null);
      });
    });
  }

  /* ---------------- 数据切换 ---------------- */
  function loadLayout(name, first) {
    var token = ++loadToken;
    var cacheKey = sourceName + "|" + name;
    var data = layoutCache[cacheKey];
    var p = data ? Promise.resolve(data) : loadLayoutData(name).then(function (d) { layoutCache[cacheKey] = d; return d; });
    return p.then(function (d) {
      if (token !== loadToken) return;
      applyLayout(d, name, first);
    });
  }
  function bootGraph(data, first) {
    rebuildModel(data);
    ready = false;
    return loadLayout(layoutName, first).then(function () {
      if (first) {
        var hash = parseHash();
        if (hash.id) {
          pendingId = String(hash.id);
          var pid = pendingId;
          pendingId = null;
          if (openCreator(pid) && window.GRAPH_DETAIL) window.GRAPH_DETAIL.open(pid);
        }
      }
      emit("graph:ready", { source: sourceName, nodes: nodes.length, edges: links.length });
    });
  }
  function setSource(name) {
    if (!SOURCES[name]) return Promise.reject(new Error("未知数据分区"));
    var token = ++loadToken;
    sourceName = name;
    ready = false;
    focus = null;
    focusAmount = 0;
    hideTip();
    showBoot("正在读取 " + SOURCES[name].label + " 数据…");
    return loadSourceData(name).then(function (data) {
      if (token !== loadToken) return;
      if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.links)) throw new Error("数据结构无效");
      layoutCache = {};
      return bootGraph(data, false).then(function () {
        hideBoot();
        try { localStorage.setItem("bedrock.source.v1", name); } catch (e) { /* ignore */ }
        var sel = $("sourceSelect");
        if (sel) sel.value = name;
        if (window.SM && SM.syncSelects) SM.syncSelects();
        emit("graph:source", { source: name });
      });
    }).catch(function (err) {
      showBoot("数据加载失败：" + (err && err.message ? err.message : "未知错误"));
      throw err;
    });
  }
  function setLayout(name) {
    if (!/^(flat|hierarchy|hub|comm)$/.test(name)) return Promise.resolve();
    var sel = $("layoutSelect");
    if (sel) sel.value = name;
    if (window.SM && SM.syncSelects) SM.syncSelects();
    layoutName = name;
    ready = false;
    clearFocus();
    showBoot("正在加载「" + LAYOUT_LABEL[name] + "」布局…");
    return loadLayout(name, false).then(function () {
      hideBoot();
      draw();
    }).catch(function (err) {
      showBoot("布局加载失败：" + (err && err.message ? err.message : ""));
    });
  }

  /* ---------------- 顶部控件 ---------------- */
  function bindTop() {
    var sourceSel = $("sourceSelect");
    if (sourceSel) {
      sourceSel.value = sourceName;
      sourceSel.addEventListener("change", function () { setSource(this.value).catch(function () {}); });
    }
    var layoutSel = $("layoutSelect");
    if (layoutSel) {
      layoutSel.value = layoutName;
      layoutSel.addEventListener("change", function () { setLayout(this.value); });
    }
    var all = $("allAvatars");
    if (all) all.addEventListener("change", function () { draw(); });
    var themeBtn = $("themeBtn");
    if (themeBtn) themeBtn.addEventListener("click", function () {
      applyTheme(theme === "light" ? "dark" : "light", true);
    });
    var shareBtn = $("shareBtn");
    if (shareBtn) shareBtn.addEventListener("click", share);
    var exportBtn = $("exportBtn");
    if (exportBtn) exportBtn.addEventListener("click", function () {
      if (!ready) { SM.toast("图还没画好，稍等一下", 2400); return; }
      if (exporting) return;
      exporting = true;
      hideTip();
      var plan = subsetForExport();
      SM.toast(plan.kind === "subset" ? "正在生成人物视图…" : "正在生成图片…", 1500);
      runExport(plan).then(function (ok) {
        SM.toast(ok ? plan.note : "导出失败：浏览器拒绝写入文件", 2600);
      }).catch(function (err) {
        SM.toast("导出失败：" + (err && err.message ? err.message : err), 2600);
      }).then(function () { exporting = false; });
    });
    var shareClose = $("sharePopClose");
    if (shareClose) shareClose.addEventListener("click", function () { $("sharePop").hidden = true; });
    var shareRetry = $("shareRetry");
    if (shareRetry) shareRetry.addEventListener("click", function () {
      var input = $("shareUrl");
      if (!input) return;
      SM.copyText(input.value).then(function (ok) {
        if (ok) { $("sharePop").hidden = true; SM.toast("链接已复制", 2200); }
        else { input.focus(); input.select(); SM.toast("还是不行，请手动选中复制", 2600); }
      });
    });
    var modeExit = $("modeExit");
    if (modeExit) modeExit.addEventListener("click", clearFocus);
    var resetBtn = $("resetBtn");
    if (resetBtn) resetBtn.addEventListener("click", function () { clearFocus(); fitView(true); });
  }

  /* ---------------- 尺寸 / 主题 / 初始 ---------------- */
  function observeSize() {
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(function () {
        if (resizeRaf) return;
        resizeRaf = requestAnimationFrame(function () { resizeRaf = 0; resize(); });
      }).observe(stage);
    }
    window.addEventListener("resize", function () {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(function () { resizeRaf = 0; resize(); });
    });
    if (window.visualViewport) window.visualViewport.addEventListener("resize", function () {
      if (resizeRaf) return;
      resizeRaf = requestAnimationFrame(function () { resizeRaf = 0; resize(); });
    });
  }

  window.GRAPH_APP = {
    isReady: function () { return ready && nodes.length > 0; },
    era: function () { return "all"; },
    allNodes: function () { return raw ? raw.nodes || [] : []; },
    allLinks: function () { return raw ? raw.links || [] : []; },
    nodeAt: function (clientX, clientY) {
      var rect = scene.getBoundingClientRect();
      var hit = hitTest(clientX - rect.left, clientY - rect.top, 8);
      if (!hit) return null;
      var n = nodes[hit.index];
      return { index: hit.index, id: n.id, name: n.name, face: n.face };
    },
    nodeById: function (id) {
      var rec = rawById.get(String(id));
      return rec ? { id: String(rec.id), name: rec.name || "", face: SM.faceUrl(rec.face) } : null;
    },
    info: info,
    neighbors: neighbors,
    groupInfo: groupInfo,
    focusGroup: focusGroup,
    shortestPath: function (a, b) {
      var from = indexById.get(String(a)), to = indexById.get(String(b));
      if (from === undefined || to === undefined) return null;
      var path = pathBetween(from, to);
      if (!path) return null;
      return {
        nodes: path.nodes.map(function (i) { return nodes[i].id; }),
        edges: path.edges.slice(),
        hops: Math.max(0, path.nodes.length - 1)
      };
    },
    focusPath: function (a, b) {
      var result = focusPath(a, b);
      if (!result) return null;
      return {
        connected: result.connected,
        nodes: result.nodes.map(function (i) { return nodes[i].id; }),
        hops: result.hops
      };
    },
    clearFocus: clearFocus,
    setFavorites: function (ids) {
      favorites = new Set((ids || []).map(String));
      nodes.forEach(function (n) { n.favorite = favorites.has(n.id); });
      drawSoon();
    },
    hideTip: hideTip,
    onReady: function (fn) { if (ready) fn(); else readyHooks.push(fn); },
    openCreator: openCreator,
    layout: function () { return layoutName; },
    source: function () { return sourceName; },
    theme: function () { return theme; },
    exportImage: function () {
      var plan = subsetForExport();
      return runExport(plan);
    },
    stats: function () {
      return { nodes: nodes.length, links: links.length, drawMs: lastDrawMs, avatarDrawn: avatarDrawn, zoom: view.k };
    }
  };

  window.addEventListener("sm:escape", function () {
    if (focus) clearFocus();
    else hideTip();
  });

  function init() {
    try {
      var savedSource = localStorage.getItem("bedrock.source.v1");
      if (savedSource === "graph.json") savedSource = "bedrock.json";
      if (SOURCES[savedSource]) sourceName = savedSource;
    } catch (e) { /* ignore */ }
    var hash = parseHash();
    if (/^(flat|hierarchy|hub|comm)$/.test(hash.layout || "")) layoutName = hash.layout;
    var sourceSel = $("sourceSelect");
    if (sourceSel) sourceSel.value = sourceName;
    var layoutSel = $("layoutSelect");
    if (layoutSel) layoutSel.value = layoutName;
    if (window.SM && SM.syncSelects) SM.syncSelects();
    var themeLabel = $("themeLabel");
    if (themeLabel) themeLabel.textContent = theme === "light" ? "深色" : "白色";
    bindTop();
    observeSize();
    resize();
    setBoot("正在读取星图数据…");
    loadSourceData(sourceName).then(function (data) {
      if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.links)) throw new Error("数据结构无效");
      return bootGraph(data, true);
    }).catch(function (err) {
      showBoot("数据加载失败：" + (err && err.message ? err.message : "未知错误"));
      SM.toast("数据加载失败：" + (err && err.message ? err.message : ""), 5000);
    });
  }

  init();
})();
