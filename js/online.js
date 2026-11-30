/* 联网增强：我的添加、助手探测、作品弹窗、右键菜单、添加 UP、B 站用户搜索。 */
(function () {
  "use strict";

  var SM = window.SM;
  var $ = SM.$;
  var esc = SM.esc;

  var HELPER_DEFAULT = "http://127.0.0.1:8788";
  var K_FAV = "bedrock.favs.v1";
  var K_HELPER = "bedrock.helper.v1";
  var K_VCACHE = "bedrock.vcache.v1";
  var VC_TTL = 6 * 3600 * 1000;

  var favs = SM.readStore(K_FAV, []);
  if (!Array.isArray(favs)) favs = [];
  var favMap = {};
  var vcache = SM.readStore(K_VCACHE, {});
  if (!vcache || typeof vcache !== "object" || Array.isArray(vcache)) vcache = {};

  var online = { helper: false, checked: false, message: "" };
  var probing = null;
  var watcher = 0;
  var waiting = false;
  var oSearch = { q: "", status: "idle", items: [], error: "" };
  var lastQ = "";
  var workCtx = { id: null, token: 0 };

  function nodeById(id) {
    return window.GRAPH_APP && window.GRAPH_APP.nodeById ? window.GRAPH_APP.nodeById(id) : null;
  }
  function rebuildFavMap() {
    favMap = {};
    favs.forEach(function (item) { if (item && item.id != null) favMap[String(item.id)] = item; });
  }
  function isFav(id) { return !!favMap[String(id)]; }
  function favOf(id) { return favMap[String(id)] || null; }
  function favCount() { return favs.length; }

  function saveFavs() {
    SM.writeStore(K_FAV, favs);
    rebuildFavMap();
    if (window.GRAPH_APP && window.GRAPH_APP.setFavorites) {
      window.GRAPH_APP.setFavorites(favs.map(function (item) { return String(item.id); }));
    }
    if (window.GRAPH_REFRESH_SEARCH) window.GRAPH_REFRESH_SEARCH();
    window.dispatchEvent(new CustomEvent("graph:favs"));
  }
  function putFav(record) {
    var id = String(record.id);
    var old = favMap[id];
    if (old) {
      record.addedAt = old.addedAt || Date.now();
      record.faceData = record.faceData || old.faceData;
      var at = favs.indexOf(old);
      if (at >= 0) favs[at] = record;
      else favs.push(record);
    } else {
      record.addedAt = Date.now();
      favs.push(record);
    }
    saveFavs();
    return record;
  }
  function removeFav(id) {
    var key = String(id);
    var record = favMap[key];
    if (!record) return false;
    var at = favs.indexOf(record);
    if (at >= 0) favs.splice(at, 1);
    saveFavs();
    return true;
  }
  function toggleFav(id, fallback) {
    var key = String(id);
    if (isFav(key)) { removeFav(key); return false; }
    var node = nodeById(key) || fallback || { id: key, name: "UID " + key, face: "" };
    var record = putFav({
      id: key, name: node.name || ("UID " + key), face: SM.faceUrl(node.face),
      src: node.name ? "graph" : "unresolved"
    });
    cacheFace(record);
    return true;
  }

  /* ---------- 头像缓存 ---------- */
  function downscale(blob, size) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        try {
          var cv = document.createElement("canvas");
          cv.width = cv.height = size;
          var g = cv.getContext("2d");
          var side = Math.min(img.width, img.height);
          g.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
          resolve(cv.toDataURL("image/jpeg", 0.82));
        } catch (e) { resolve(""); }
        URL.revokeObjectURL(url);
      };
      img.onerror = function () { URL.revokeObjectURL(url); resolve(""); };
      img.src = url;
    });
  }
  function cacheFace(record) {
    if (!record || !record.face || record.faceData || !online.helper) return;
    fetch(helperBase() + "/img?u=" + encodeURIComponent(record.face))
      .then(function (res) { if (!res.ok) throw new Error("img"); return res.blob(); })
      .then(function (blob) { return downscale(blob, 96); })
      .then(function (data) {
        if (!data) return;
        var current = favMap[String(record.id)];
        if (!current) return;
        current.faceData = data;
        SM.writeStore(K_FAV, favs);
        if (window.GRAPH_REFRESH_SEARCH) window.GRAPH_REFRESH_SEARCH();
      })
      .catch(function () { /* 头像缓存失败不影响功能 */ });
  }

  /* ---------- 助手通道 ---------- */
  function helperBase() {
    if (location.protocol !== "file:") return "";
    var value = SM.readStore(K_HELPER, HELPER_DEFAULT);
    if (typeof value !== "string" || !/^https?:\/\//.test(value)) value = HELPER_DEFAULT;
    return value.replace(/\/+$/, "");
  }
  function call(path, timeoutMs) {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { if (controller) controller.abort(); }, timeoutMs || 9000);
    return fetch(helperBase() + path, { signal: controller ? controller.signal : undefined, cache: "no-store" })
      .then(function (res) {
        clearTimeout(timer);
        if (!res.ok) {
          return res.json().catch(function () { return {}; }).then(function (body) {
            return { ok: false, code: body.code, message: body.message || ("HTTP " + res.status), http: res.status };
          });
        }
        return res.json();
      })
      .catch(function (err) {
        clearTimeout(timer);
        return {
          ok: false, offline: true,
          message: err && err.name === "AbortError" ? "请求超时" : "助手未连接"
        };
      });
  }
  function statusText() {
    if (!online.checked) return "联网功能检测中…";
    return online.helper ? "graph-server 已连接" : "请打开 graph-server.exe（当前仅可跳转 B 站）";
  }
  function paintStatus() {
    var text = statusText();
    SM.$$("[data-net-status]").forEach(function (el) {
      el.textContent = text;
      el.classList.remove("on", "off");
      if (online.helper) el.classList.add("on");
      else if (online.checked) el.classList.add("off");
    });
    paintHelperBtn();
    updateButtons();
  }
  function probe() {
    if (online.helper) return Promise.resolve(true);
    if (probing) return probing;
    probing = call("/ping", 1500).then(function (res) {
      online.busy = false;
      online.checked = true;
      online.helper = !!res.ok;
      online.message = res.ok ? "" : (res.message || "助手未连接");
      probing = null;
      paintStatus();
      return online.helper;
    });
    online.busy = true;
    return probing;
  }
  function watchHelper(onUp, tries) {
    if (watcher) { clearInterval(watcher); watcher = 0; }
    var left = tries || 12;
    function tick() {
      if (document.hidden) return;
      if (left <= 0) {
        clearInterval(watcher); watcher = 0;
        waiting = false;
        paintHelperBtn();
        paintWait(null);
        var pop = $("helperPop");
        if (pop && !pop.hidden) {
          var slot = pop.querySelector("[data-net-wait]");
          if (slot) slot.textContent = "超过 1 分钟没检测到，确认程序已运行后再点「重新检测」";
        }
        return;
      }
      paintWait(left--);
      call("/ping", 1200).then(function (res) {
        if (!res.ok) return;
        clearInterval(watcher); watcher = 0;
        online.helper = true; online.checked = true; online.message = "";
        waiting = false;
        paintStatus();
        paintWait(null);
        paintHelperBtn();
        if (onUp) onUp();
      });
    }
    tick();
    watcher = setInterval(tick, 4000);
  }
  function paintWait(left) {
    SM.$$("[data-net-wait]").forEach(function (el) {
      el.textContent = left == null ? "" : "正在等待助手启动…（还会检测 " + left + " 次）";
    });
  }
  function paintHelperBtn() {
    var btn = $("helperBtn");
    if (!btn) return;
    btn.classList.toggle("on", !!online.helper);
    btn.classList.toggle("wait", !online.helper && waiting);
    btn.title = online.helper ? "graph-server 已连接（点击重新检测）" : "请打开 graph-server.exe";
  }

  function openWorks(id, name, face) {
    var key = String(id);
    if (!key || key === "null") return;
    if (window.GRAPH_APP && window.GRAPH_APP.hideTip) window.GRAPH_APP.hideTip();
    hideCtx();
    var node = nodeById(key);
    var fav = favOf(key);
    name = name || (node && node.name) || (fav && fav.name) || ("UID " + key);
    face = SM.faceUrl(face || (node && node.face) || (fav && fav.face) || "");
    workCtx.id = key;
    var faceEl = $("worksFace");
    if (faceEl) faceEl.innerHTML = face ? '<img src="' + esc(face) + '" referrerpolicy="no-referrer" alt="">' : esc(SM.firstChar(name));
    $("worksName").textContent = name;
    $("worksMeta").textContent = "UID " + key + (fav ? " · ★ 已添加" : "");
    $("worksSpace").href = SM.spaceUrl(key);
    $("worksSearch").href = SM.searchUrl(name === "UID " + key ? key : name);
    var favBtn = $("worksFav");
    if (favBtn) { favBtn.textContent = isFav(key) ? "从我的添加移除" : "加入我的添加"; favBtn.dataset.id = key; }
    SM.openModal($("worksModal"));
    loadWorks(key);
  }
  function loadWorks(id) {
    var key = String(id);
    workCtx.id = key;
    var token = ++workCtx.token;
    var cached = vcacheGet(key);
    if (cached) { renderWorks(cached); return; }
    $("worksBody").innerHTML = '<div class="works-state">正在读取 B 站作品…</div>';
    paintStatus();
    probe().then(function (ok) {
      if (token !== workCtx.token) return;
      if (!ok) { renderNeedHelper(); return; }
      Promise.all([call("/videos?mid=" + encodeURIComponent(key) + "&ps=12"), call("/card?mid=" + encodeURIComponent(key))])
        .then(function (results) {
          if (token !== workCtx.token) return;
          var videos = results[0], card = results[1];
          if (!videos || !videos.ok) {
            $("worksBody").innerHTML = '<div class="works-state">读取失败：' + esc((videos && (videos.message || ("code " + videos.code))) || "未知错误") +
              '<br><span>可能是 B 站频率限制，稍后重试</span></div><div class="works-state"><button class="btn" data-retry type="button">重试</button></div>';
            bindRetry(key);
            return;
          }
          if (!videos.data || !Array.isArray(videos.data.items)) {
            $("worksBody").innerHTML = '<div class="works-state">没有取到投稿（可能该 UP 投稿不可见，或接口限流）</div>';
            return;
          }
          vcacheSet(key, card && card.ok ? card.data : null, videos.data.items);
          renderWorks(vcache[key]);
        });
    });
  }
  function bindRetry(id) {
    var btn = $("worksBody").querySelector("[data-retry]");
    if (btn) btn.addEventListener("click", function () { delete vcache[id]; loadWorks(id); });
  }
  function renderNeedHelper() {
    $("worksBody").innerHTML =
      '<div class="works-state"><b>请打开 graph-server.exe</b>' +
      '<p>浏览器无法直接读取 B 站接口（B 站不开放跨域），读取作品由本机的 graph-server 统一提供。</p>' +
      '<p class="works-cmd">双击与本页同目录的 <b>graph-server.exe</b>，保持窗口开启即可联网搜人、看作品。</p>' +
      '<p data-net-wait></p></div>' +
      '<div class="works-state"><button class="btn" data-retry type="button">已启动，重新检测</button></div>';
    var btn = $("worksBody").querySelector("[data-retry]");
    if (btn) btn.addEventListener("click", function () { online.checked = false; loadWorks(workCtx.id); });
    paintStatus();
    watchHelper(function () { if (workCtx.id) loadWorks(workCtx.id); });
  }
  function renderWorks(hit) {
    var card = hit.card || null;
    var items = hit.items || [];
    var head = "";
    if (card) {
      if (card.name) $("worksName").textContent = card.name;
      if (card.face) {
        var faceEl = $("worksFace");
        if (faceEl) faceEl.innerHTML = '<img src="' + esc(SM.faceUrl(card.face)) + '" referrerpolicy="no-referrer" alt="">';
      }
      $("worksMeta").textContent = "UID " + esc(card.mid || workCtx.id) + " · Lv" + (card.level || "?") +
        " · " + SM.wan(card.fans) + " 粉丝 · " + SM.wan(card.archive) + " 个投稿" + (favOf(card.mid) ? " · ★ 已添加" : "");
      if (card.sign) head = '<div class="works-sign">' + esc(String(card.sign).replace(/\n/g, " ")) + "</div>";
    }
    if (!items.length) {
      $("worksBody").innerHTML = head + '<div class="works-state">没有取到投稿（可能该 UP 投稿不可见，或接口限流）</div>';
      return;
    }
    var html = head + '<div class="works-grid">';
    items.forEach(function (video) {
      var cover = SM.faceUrl(video.pic);
      html += '<a class="work-card" href="' + esc(SM.videoUrl(video.bvid)) + '" target="_blank" rel="noopener noreferrer">' +
        '<span class="work-pic">' + (cover ? '<img src="' + esc(cover) + '" referrerpolicy="no-referrer" loading="lazy" alt="">' : "") +
        "<em>" + esc(SM.duration(video.duration)) + "</em></span>" +
        "<b>" + esc(video.title) + "</b>" +
        '<span class="work-meta">' + esc(video.bvid) + " · av" + esc(video.aid) + " · " +
        SM.wan(video.view) + " 播放 · " + esc(SM.dateText(video.pubdate)) + "</span></a>";
    });
    html += "</div>";
    $("worksBody").innerHTML = html;
  }
  function vcacheGet(id) {
    var hit = vcache[id];
    if (!hit) return null;
    if (Date.now() - (hit.ts || 0) > VC_TTL) { delete vcache[id]; return null; }
    return hit;
  }
  function vcacheSet(id, card, items) {
    vcache[id] = { ts: Date.now(), card: card || null, items: items || [] };
    var keys = Object.keys(vcache);
    if (keys.length > 60) {
      keys.slice(0, keys.length - 40).forEach(function (key) { delete vcache[key]; });
    }
    SM.writeStore(K_VCACHE, vcache);
  }

  /* ---------- 右键菜单 ---------- */
  function openCtx(detail) {
    if (!detail || !detail.id) return;
    var menu = $("nodeMenu");
    var id = String(detail.id);
    var items = [
      { key: "detail", label: "查看简介卡片" },
      { key: "works", label: "查看作品（联网）" },
      { key: "fav", label: isFav(id) ? "从我的添加中移除" : "加入我的添加" },
      { key: "space", label: "在 B 站打开空间 ↗" },
      { key: "copy", label: "复制 UID" }
    ];
    menu.innerHTML = items.map(function (item) {
      return '<button type="button" data-key="' + item.key + '" data-id="' + esc(id) + '" data-name="' + esc(detail.name || "") +
        '" data-face="' + esc(SM.faceUrl(detail.face || "")) + '">' + item.label + "</button>";
    }).join("");
    menu.hidden = false;
    var w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(detail.x, window.innerWidth - w - 8)) + "px";
    menu.style.top = Math.max(8, Math.min(detail.y, window.innerHeight - h - 8)) + "px";
  }
  function hideCtx() { var menu = $("nodeMenu"); if (menu) menu.hidden = true; }
  function onMenuPick(ev) {
    var btn = ev.target.closest("button[data-key]");
    if (!btn) return;
    var key = btn.dataset.key, id = btn.dataset.id, name = btn.dataset.name, face = btn.dataset.face;
    hideCtx();
    if (key === "detail") { if (window.GRAPH_DETAIL) window.GRAPH_DETAIL.open(id); }
    else if (key === "works") openWorks(id, name, face);
    else if (key === "fav") toggleFav(id, { id: id, name: name, face: face });
    else if (key === "space") SM.openLink(SM.spaceUrl(id));
    else if (key === "copy") {
      SM.copyText(id).then(function (ok) { SM.toast(ok ? "已复制 UID：" + id : "复制失败：" + id, 2200); });
    }
  }

  /* ---------- 添加 UP ---------- */
  function extractMid(value) {
    var text = String(value || "").trim();
    if (!text) return "";
    var m = text.match(/space\.bilibili\.com\/(\d+)/i) || text.match(/[?&]mid=(\d+)/i) || text.match(/^(\d{3,})$/);
    return m ? m[1] : "";
  }
  function openAdd(prefill) {
    var input = $("addInput");
    if (!input) return;
    input.value = prefill || "";
    var msg = $("addMsg");
    if (msg) { msg.textContent = ""; msg.className = "form-msg"; }
    SM.openModal($("addModal"));
    paintStatus();
    setTimeout(function () { input.focus(); input.select(); }, 40);
  }
  function submitAdd() {
    var input = $("addInput");
    if (!input) return;
    var id = extractMid(input.value);
    var msg = $("addMsg");
    if (!id) { msg.textContent = "没找到 UID，请粘贴数字 UID 或空间链接"; msg.className = "form-msg err"; return; }
    var node = nodeById(id);
    if (node) {
      putFav({ id: id, name: node.name, face: SM.faceUrl(node.face), src: "graph" });
      msg.textContent = "已添加「" + node.name + "」（数据来自本地图谱）";
      msg.className = "form-msg ok";
      return;
    }
    msg.textContent = "本地图谱里没有这个 UID，正在联网补全…";
    msg.className = "form-msg";
    probe().then(function (ok) {
      if (!ok) {
        putFav({ id: id, name: "UID " + id, face: "", src: "unresolved" });
        msg.textContent = "已保存 UID（未联网，名字和头像待补全）";
        msg.className = "form-msg ok";
        return;
      }
      call("/card?mid=" + encodeURIComponent(id)).then(function (res) {
        if (res.ok && res.data) {
          var record = putFav({
            id: id, name: res.data.name || ("UID " + id), face: SM.faceUrl(res.data.face),
            sign: res.data.sign, fans: res.data.fans, src: "live"
          });
          cacheFace(record);
          msg.textContent = "已添加「" + record.name + "」";
          msg.className = "form-msg ok";
        } else {
          msg.textContent = "B 站没有返回这个 UID：" + (res.message || ("code " + res.code));
          msg.className = "form-msg err";
        }
      });
    });
  }

  /* ---------- 我的添加 / 联网结果渲染 ---------- */
  function favAvatar(f, cls) {
    var src = f.faceData || f.face;
    if (src) return '<span class="' + cls + '"><img src="' + esc(src) + '" referrerpolicy="no-referrer" alt="" loading="lazy"></span>';
    return '<span class="' + cls + '">' + esc(SM.firstChar(f.name)) + "</span>";
  }
  function renderFavs() {
    if (!favs.length) {
      return {
        html: '<div class="empty-state">「我的添加」还是空的<br><span class="dim">搜索创作者点 ＋ 收藏，或点下面的「＋ 添加 UP」粘贴 UID</span></div>',
        foot: statusText()
      };
    }
    var html = '<div class="group-label">我的添加 · ' + favs.length + " 位</div>";
    favs.forEach(function (f) {
      var inGraph = !!nodeById(f.id);
      html += '<div class="row-item fv-row" data-id="' + esc(f.id) + '">' +
        favAvatar(f, "face face-xs") +
        '<span class="row-main"><b>' + esc(f.name || ("UID " + f.id)) + "</b><span>" + esc(f.id) +
        (inGraph ? " · 在图谱中" : (f.src === "unresolved" ? " · 待补全" : " · 仅本地")) + "</span></span>" +
        '<span class="row-btns">' +
        (inGraph ? '<button type="button" data-act="locate" data-id="' + esc(f.id) + '">定位</button>' : "") +
        '<button type="button" data-act="works" data-id="' + esc(f.id) + '">作品</button>' +
        '<button type="button" data-act="space" data-id="' + esc(f.id) + '">空间</button>' +
        '<button class="del" type="button" data-act="del" data-id="' + esc(f.id) + '" title="移除">×</button>' +
        "</span></div>";
    });
    return { html: html, foot: statusText() };
  }
  function startOnlineSearch(query) {
    var q = String(query || "").trim();
    if (!q) return;
    oSearch = { q: q, status: "loading", items: [], error: "" };
    updateButtons();
    if (window.GRAPH_REFRESH_SEARCH) window.GRAPH_REFRESH_SEARCH();
    probe().then(function (ok) {
      if (oSearch.q !== q) return;
      if (!ok) {
        oSearch.status = "error";
        oSearch.error = "请打开 graph-server.exe，才能在线搜人";
        updateButtons();
        if (window.GRAPH_REFRESH_SEARCH) window.GRAPH_REFRESH_SEARCH();
        return;
      }
      call("/search?keyword=" + encodeURIComponent(q) + "&page=1").then(function (res) {
        if (oSearch.q !== q) return;
        if (!res.ok) {
          oSearch.status = "error";
          oSearch.error = res.offline ? "请打开 graph-server.exe" : ("B 站搜索失败：" + (res.message || ("code " + res.code)));
        } else if (!res.data || !Array.isArray(res.data.items)) {
          oSearch.status = "error";
          oSearch.error = "B 站返回的数据不完整";
        } else {
          oSearch.status = "done";
          oSearch.items = res.data.items;
        }
        updateButtons();
        if (window.GRAPH_REFRESH_SEARCH) window.GRAPH_REFRESH_SEARCH();
      });
    });
  }
  function renderOnline() {
    var state = oSearch, q = esc(state.q);
    if (state.status === "loading") {
      return { html: '<div class="empty-state">正在 B 站搜索「' + q + '」…</div>', foot: "联网数据来自 bilibili.com" };
    }
    if (state.status === "error") {
      return {
        html: '<div class="empty-state">' + esc(state.error) + '<br><span class="dim">也可以点「B 站搜索」直接在浏览器里搜</span></div>',
        foot: statusText()
      };
    }
    if (!state.items.length) {
      return { html: '<div class="empty-state">B 站没有搜到「' + q + '」<br><span class="dim">换个关键词，注意别带太多空格</span></div>', foot: statusText() };
    }
    var html = '<div class="group-label">B 站用户 · ' + state.items.length + " 位 · " + q + "</div>";
    state.items.forEach(function (user) {
      var added = isFav(user.mid), inGraph = !!nodeById(user.mid);
      html += '<div class="row-item on-row" data-mid="' + esc(user.mid) + '">' +
        (user.face ? '<span class="face face-xs"><img src="' + esc(SM.faceUrl(user.face)) + '" referrerpolicy="no-referrer" alt="" loading="lazy"></span>'
          : '<span class="face face-xs">' + esc(SM.firstChar(user.name)) + "</span>") +
        '<span class="row-main"><b>' + esc(user.name) + "</b><span>" + esc(user.mid) + " · " + SM.wan(user.fans) +
        " 粉丝 · " + SM.wan(user.videos) + " 投稿" + (inGraph ? " · 在图谱中" : "") + "</span></span>" +
        '<span class="row-star' + (added ? " on" : "") + '" data-online-add="' + esc(user.mid) + '" title="' +
        (added ? "已在「我的添加」中" : "加入「我的添加」") + '">' + (added ? "★" : "＋") + "</span></div>";
    });
    return { html: html, foot: "点一行看 TA 的作品 · ＋ 加入我的添加" };
  }
  function addOnlineFav(mid) {
    var user = null;
    oSearch.items.forEach(function (item) { if (String(item.mid) === String(mid)) user = item; });
    if (!user) return;
    if (isFav(user.mid)) removeFav(user.mid);
    else {
      putFav({
        id: String(user.mid), name: user.name, face: SM.faceUrl(user.face),
        sign: user.sign, fans: user.fans, videos: user.videos, src: "live"
      });
      cacheFace(favMap[String(user.mid)]);
    }
    updateButtons();
    if (window.GRAPH_REFRESH_SEARCH) window.GRAPH_REFRESH_SEARCH();
  }
  function handleListAction(ev) {
    var add = ev.target.closest("[data-online-add]");
    if (add) {
      ev.preventDefault();
      ev.stopPropagation();
      addOnlineFav(add.dataset.onlineAdd);
      return true;
    }
    var act = ev.target.closest("[data-act]");
    if (!act) return false;
    ev.preventDefault();
    ev.stopPropagation();
    var id = act.dataset.id, action = act.dataset.act;
    if (action === "locate") { if (window.GRAPH_APP) window.GRAPH_APP.openCreator(id); }
    else if (action === "works") openWorks(id);
    else if (action === "space") SM.openLink(SM.spaceUrl(id));
    else if (action === "del") removeFav(id);
    return true;
  }
  function handleListClick(ev) {
    if (ev.target.closest("[data-online-add], [data-act]")) return;
    var row = ev.target.closest(".on-row[data-mid]");
    if (row) openWorks(row.dataset.mid);
  }

  /* ---------- 面板按钮 ---------- */
  function onlineActive(query) {
    return !!query && oSearch.q === query && oSearch.status !== "idle";
  }
  function resetOnline() { oSearch = { q: "", status: "idle", items: [], error: "" }; }
  function onQuery(query) {
    if (query !== oSearch.q && oSearch.status !== "idle") resetOnline();
    lastQ = query || "";
    updateButtons();
  }
  function updateButtons() {
    var bili = $("biliSearchBtn"), onlineBtn = $("onlineSearchBtn");
    var back = $("searchBackBtn"), add = $("addUpBtn");
    if (!bili) return;
    var active = onlineActive(lastQ);
    bili.hidden = !lastQ;
    bili.dataset.q = lastQ;
    bili.title = lastQ ? "在浏览器里打开 B 站搜索「" + lastQ + "」" : "";
    if (onlineBtn) onlineBtn.hidden = !lastQ || !online.helper || active;
    if (back) back.hidden = !active;
    if (add) add.hidden = false;
  }

  /* ---------- 绑定 ---------- */
  function bind() {
    rebuildFavMap();
    if (window.GRAPH_APP && window.GRAPH_APP.setFavorites && favs.length) {
      window.GRAPH_APP.setFavorites(favs.map(function (f) { return String(f.id); }));
    }
    SM.bindModal($("worksModal"));
    SM.bindModal($("addModal"));
    SM.$$("#worksModal [data-close], #addModal [data-close]").forEach(function (btn) {
      btn.addEventListener("click", function () { workCtx.id = null; workCtx.token++; });
    });
    var worksModal = $("worksModal");
    if (worksModal) worksModal.addEventListener("click", function (ev) {
      if (ev.target === worksModal) { workCtx.id = null; workCtx.token++; }
    });
    var worksFav = $("worksFav");
    if (worksFav) worksFav.addEventListener("click", function () {
      var id = worksFav.dataset.id;
      if (!id) return;
      if (isFav(id)) { removeFav(id); worksFav.textContent = "加入我的添加"; }
      else {
        toggleFav(id, { id: id, name: $("worksName").textContent, face: ($("worksFace").querySelector("img") || {}).src || "" });
        worksFav.textContent = "从我的添加移除";
      }
      var meta = $("worksMeta").textContent.replace(/ · ★ 已添加$/, "");
      $("worksMeta").textContent = meta + (isFav(id) ? " · ★ 已添加" : "");
    });
    var addSubmit = $("addSubmit");
    if (addSubmit) addSubmit.addEventListener("click", submitAdd);
    var addInput = $("addInput");
    if (addInput) addInput.addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.isComposing) { ev.preventDefault(); submitAdd(); }
    });

    var menu = $("nodeMenu");
    if (menu) {
      menu.addEventListener("click", onMenuPick);
      document.addEventListener("pointerdown", function (ev) {
        if (!menu.hidden && !menu.contains(ev.target)) hideCtx();
      }, true);
      window.addEventListener("resize", hideCtx);
      window.addEventListener("blur", hideCtx);
    }
    window.addEventListener("graph:nodecontext", function (ev) { openCtx(ev.detail); });

    var helperBtn = $("helperBtn");
    if (helperBtn) helperBtn.addEventListener("click", launchHelper);
    var helperPop = $("helperPop");
    if (helperPop) {
      var close = $("helperPopClose");
      if (close) close.addEventListener("click", function () { setPop(false); });
      var retry = $("helperRetry");
      if (retry) retry.addEventListener("click", function () {
        online.checked = false;
        probe().then(function (ok) {
          if (ok) { setPop(false); SM.toast("graph-server 已连接", 2400); }
          else SM.toast("还没检测到助手，确认程序已经运行起来了", 4000);
        });
      });
      document.addEventListener("pointerdown", function (ev) {
        if (helperPop.hidden) return;
        if (helperPop.contains(ev.target) || (helperBtn && helperBtn.contains(ev.target))) return;
        setPop(false);
      });
      var searchInput = $("searchInput");
      if (searchInput) searchInput.addEventListener("focus", function () { setPop(false); });
    }

    var bili = $("biliSearchBtn");
    if (bili) bili.addEventListener("click", function () {
      var q = bili.dataset.q;
      SM.openLink(q ? SM.searchUrl(q) : "https://search.bilibili.com/");
    });
    var onlineBtn = $("onlineSearchBtn");
    if (onlineBtn) onlineBtn.addEventListener("click", function () {
      if (!lastQ) return;
      startOnlineSearch(lastQ);
      var input = $("searchInput");
      if (input) input.focus();
    });
    var back = $("searchBackBtn");
    if (back) back.addEventListener("click", function () {
      resetOnline();
      updateButtons();
      if (window.GRAPH_REFRESH_SEARCH) window.GRAPH_REFRESH_SEARCH();
    });
    var add = $("addUpBtn");
    if (add) add.addEventListener("click", function () { openAdd(""); });

    var list = $("searchList");
    if (list) list.addEventListener("click", handleListClick);

    window.addEventListener("sm:modalclosed", function (ev) {
      if (ev.detail === $("worksModal")) { workCtx.id = null; workCtx.token++; }
    });

    paintStatus();
    probe().then(function (ok) { if (!ok) watchHelper(null, 4); });
  }
  function launchHelper() {
    if (online.helper) {
      probe().then(paintHelperBtn);
      SM.toast("graph-server 已连接", 1800);
      return;
    }
    setPop(true);
    waiting = true;
    paintHelperBtn();
    watchHelper(function () {
      waiting = false;
      paintHelperBtn();
      setPop(false);
      SM.toast("graph-server 已连接", 2400);
      var modal = $("worksModal");
      if (workCtx.id && modal && !modal.hidden) loadWorks(workCtx.id);
    }, 15);
  }
  function setPop(show) {
    var pop = $("helperPop");
    if (!pop) return;
    pop.hidden = !show;
    if (show) {
      var panel = $("searchPanel");
      if (panel) panel.hidden = true;
      var input = $("searchInput");
      if (input) input.blur();
    } else {
      paintWait(null);
    }
  }

  window.GRAPH_ONLINE = {
    isFav: isFav,
    toggleFav: toggleFav,
    dropFav: removeFav,
    favCount: favCount,
    onQuery: onQuery,
    renderFavs: renderFavs,
    handleListAction: handleListAction,
    openAdd: openAdd,
    openWorks: openWorks,
    statusText: statusText,
    helperBase: helperBase,
    isOnline: function () { return online.helper; },
    onlineActive: onlineActive,
    renderOnline: renderOnline,
    startOnlineSearch: startOnlineSearch,
    toast: SM.toast
  };

  if (window.GRAPH_APP && window.GRAPH_APP.isReady && window.GRAPH_APP.isReady()) bind();
  else if (window.GRAPH_APP) window.GRAPH_APP.onReady(bind);
  else bind();
})();
