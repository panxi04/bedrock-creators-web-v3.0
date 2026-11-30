/* 基础工具：DOM、转义、存储、提示、弹窗、剪贴板。 */
(function () {
  "use strict";

  var modalStack = [];

  function $(id) { return document.getElementById(id); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function esc(value) {
    if (value == null) return "";
    return String(value).replace(/[&<>"']/g, function (character) {
      return "&#" + character.charCodeAt(0) + ";";
    });
  }
  function faceUrl(value) {
    var url = String(value == null ? "" : value).trim();
    if (!url) return "";
    if (/^\/\//.test(url)) return "https:" + url;
    return url.replace(/^http:/i, "https:");
  }
  function firstChar(name) {
    var text = String(name == null ? "" : name).trim();
    return text.charAt(0) || "?";
  }
  function nfmt(value) {
    var n = Math.round(Number(value) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  }
  function wan(value) {
    var n = Number(value) || 0;
    if (n >= 1e8) return trimZero((n / 1e8).toFixed(1)) + " 亿";
    if (n >= 1e4) return trimZero((n / 1e4).toFixed(1)) + " 万";
    return nfmt(n);
  }
  function trimZero(text) { return text.replace(/\.0$/, ""); }
  function duration(seconds) {
    var total = Math.max(0, Math.round(Number(seconds) || 0));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    return (h ? h + ":" + pad2(m) : m) + ":" + pad2(s);
  }
  function pad2(n) { return n < 10 ? "0" + n : String(n); }
  function dateText(ts) {
    var n = Number(ts) || 0;
    if (!n) return "";
    var d = new Date(n * 1000);
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }
  function readStore(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) { return fallback; }
  }
  function writeStore(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }
  function removeStore(key) {
    try { localStorage.removeItem(key); } catch (e) { /* ignore */ }
  }
  function toast(message, ms) {
    var el = $("toast");
    if (!el) return;
    el.textContent = String(message == null ? "" : message);
    el.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { el.classList.remove("show"); }, ms || 3000);
  }
  function openModal(el) {
    if (!el) return;
    if (modalStack.indexOf(el) < 0) modalStack.push(el);
    el.hidden = false;
    el.setAttribute("aria-hidden", "false");
  }
  function closeModal(el) {
    if (!el) return;
    var at = modalStack.indexOf(el);
    if (at >= 0) modalStack.splice(at, 1);
    el.hidden = true;
    el.setAttribute("aria-hidden", "true");
    try { window.dispatchEvent(new CustomEvent("sm:modalclosed", { detail: el })); } catch (e) { /* ignore */ }
  }
  function topModal() { return modalStack.length ? modalStack[modalStack.length - 1] : null; }
  function isModalOpen(el) { return modalStack.indexOf(el) >= 0; }
  function bindModal(el) {
    if (!el || el.__smBound) return;
    el.__smBound = true;
    el.addEventListener("pointerdown", function (ev) {
      if (ev.target === el) closeModal(el);
    });
    $$("[data-close]", el).forEach(function (btn) {
      btn.addEventListener("click", function () { closeModal(el); });
    });
  }
  function on(root, type, selector, handler) {
    root.addEventListener(type, function (ev) {
      var target = ev.target && ev.target.closest ? ev.target.closest(selector) : null;
      if (!target || !root.contains(target)) return;
      handler.call(target, ev, target);
    });
  }
  function copyText(text) {
    var value = String(text == null ? "" : text);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(value).then(function () { return true; }, function () { return legacyCopy(value); });
    }
    return Promise.resolve(legacyCopy(value));
  }
  function legacyCopy(value) {
    try {
      var area = document.createElement("textarea");
      area.value = value;
      area.setAttribute("readonly", "");
      area.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch (e) { return false; }
  }
  function openLink(url) {
    var win = window.open(url, "_blank", "noopener");
    if (win) win.opener = null;
  }
  function spaceUrl(id) { return "https://space.bilibili.com/" + encodeURIComponent(id) + "/video"; }
  function searchUrl(keyword) { return "https://search.bilibili.com/upuser?keyword=" + encodeURIComponent(keyword || ""); }
  function videoUrl(bvid) { return "https://www.bilibili.com/video/" + encodeURIComponent(bvid || ""); }
  function debounce(fn, ms) {
    var timer = 0;
    return function () {
      var args = arguments, self = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(self, args); }, ms || 120);
    };
  }
  function faceMarkup(face, name, cls) {
    if (face) return '<span class="' + cls + '"><img src="' + esc(faceUrl(face)) + '" referrerpolicy="no-referrer" alt="" loading="lazy"></span>';
    return '<span class="' + cls + '">' + esc(firstChar(name)) + "</span>";
  }
  function netStatusText(online) {
    if (!online) return "联网功能检测中…";
    return online.helper ? "graph-server 已连接" : "请打开 graph-server.exe（当前仅可跳转 B 站）";
  }

  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Escape") return;
    var modal = topModal();
    if (modal) {
      closeModal(modal);
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    window.dispatchEvent(new CustomEvent("sm:escape"));
  });

  /* 原生 <select> 的弹出层在 Windows 上跟随系统白色菜单，无法跟随页面主题。
     这里保留原生 select 的 value/change 语义，只把可点击外观换成自绘列表。 */
  var openSelect = null;
  var selectApis = [];
  function closeSelects() {
    if (openSelect) { openSelect.close(); openSelect = null; }
  }
  function enhanceSelect(select) {
    if (!select || select.dataset.enhanced === "1") return null;
    var wrapper = document.createElement("span");
    wrapper.className = "sel-ui";
    select.parentNode.insertBefore(wrapper, select);
    wrapper.appendChild(select);
    select.classList.add("sel-native");
    var button = document.createElement("button");
    button.type = "button";
    button.className = "sel-btn";
    button.setAttribute("aria-haspopup", "listbox");
    button.setAttribute("aria-expanded", "false");
    wrapper.appendChild(button);
    var menu = document.createElement("div");
    menu.className = "sel-menu";
    menu.hidden = true;
    menu.setAttribute("role", "listbox");
    document.body.appendChild(menu);
    var api = null;
    function sync() {
      var option = select.options[select.selectedIndex];
      button.textContent = option ? option.textContent : "";
      button.disabled = select.disabled;
      Array.prototype.forEach.call(menu.children, function (row, index) {
        row.setAttribute("aria-selected", index === select.selectedIndex ? "true" : "false");
      });
    }
    function position() {
      var rect = button.getBoundingClientRect();
      menu.hidden = false;
      menu.style.minWidth = Math.max(168, Math.round(rect.width) + 24) + "px";
      var width = menu.offsetWidth, height = menu.offsetHeight;
      var left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
      var top = rect.bottom + 6;
      if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 6);
      menu.style.left = left + "px";
      menu.style.top = top + "px";
    }
    function open() {
      if (select.disabled) return;
      closeSelects();
      menu.innerHTML = "";
      Array.prototype.forEach.call(select.options, function (option, index) {
        var row = document.createElement("button");
        row.type = "button";
        row.className = "sel-option";
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", index === select.selectedIndex ? "true" : "false");
        row.textContent = option.textContent;
        row.addEventListener("click", function () {
          select.selectedIndex = index;
          select.dispatchEvent(new Event("change", { bubbles: true }));
          sync();
          close();
          button.focus();
        });
        menu.appendChild(row);
      });
      position();
      button.setAttribute("aria-expanded", "true");
      openSelect = api;
      var active = menu.children[select.selectedIndex] || menu.children[0];
      if (active) active.focus();
    }
    function close() {
      menu.hidden = true;
      button.setAttribute("aria-expanded", "false");
      if (openSelect === api) openSelect = null;
    }
    button.addEventListener("click", function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (menu.hidden) open(); else close();
    });
    button.addEventListener("keydown", function (ev) {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp" || ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        if (menu.hidden) open();
        else {
          var list = Array.prototype.slice.call(menu.children);
          var at = list.indexOf(document.activeElement);
          at = Math.max(0, Math.min(list.length - 1, at + (ev.key === "ArrowUp" ? -1 : 1)));
          if (list[at]) list[at].focus();
        }
      }
    });
    menu.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape") { close(); button.focus(); return; }
      if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp" && ev.key !== "Home" && ev.key !== "End") return;
      ev.preventDefault();
      var list = Array.prototype.slice.call(menu.children);
      var at = list.indexOf(document.activeElement);
      if (ev.key === "Home") at = 0;
      else if (ev.key === "End") at = list.length - 1;
      else at = Math.max(0, Math.min(list.length - 1, at + (ev.key === "ArrowUp" ? -1 : 1)));
      if (list[at]) list[at].focus();
    });
    document.addEventListener("pointerdown", function (ev) {
      if (!openSelect || openSelect === api) return;
      if (wrapper.contains(ev.target) || menu.contains(ev.target)) return;
      close();
    });
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    select.addEventListener("change", function () { sync(); });
    select.dataset.enhanced = "1";
    api = { open: open, close: close, sync: sync, select: select };
    selectApis.push(api);
    sync();
    return api;
  }
  function initSelects() {
    $$("select").forEach(function (select) { enhanceSelect(select); });
  }
  function syncSelects() {
    selectApis.forEach(function (item) { item.sync(); });
  }
  initSelects();

  window.SM = {
    $: $, $$: $$, esc: esc, faceUrl: faceUrl, firstChar: firstChar,
    nfmt: nfmt, wan: wan, duration: duration, dateText: dateText,
    readStore: readStore, writeStore: writeStore, removeStore: removeStore,
    toast: toast, openModal: openModal, closeModal: closeModal, bindModal: bindModal,
    topModal: topModal, isModalOpen: isModalOpen,
    on: on, copyText: copyText, openLink: openLink,
    spaceUrl: spaceUrl, searchUrl: searchUrl, videoUrl: videoUrl,
    debounce: debounce, faceMarkup: faceMarkup, netStatusText: netStatusText,
    syncSelects: syncSelects
  };
})();
