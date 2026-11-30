# -*- coding: utf-8 -*-
"""Thin client for Bilibili's public web API.

The client is deliberately stateless from the caller's point of view: it keeps
one cookie jar, refreshes the anonymous ``buvid`` when needed, signs WBI
requests, and turns rate-limit responses into a single ``RiskError`` that the
crawler can handle globally.  It never logs in, downloads media, or touches
private endpoints.
"""
from __future__ import annotations

import hashlib
import http.cookiejar
import json
import random
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import throttle

API = "https://api.bilibili.com"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

# Bilibili's public WBI permutation.  It is protocol data, not a secret: every
# anonymous client uses the same 64 positions to derive the signing key.
PERMUTATION = (
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35,
    27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13,
    37, 48, 7, 16, 24, 55, 40, 61, 26, 17, 0, 1, 60, 51, 30, 4,
    22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36, 20, 34, 44, 52,
)

KEY_LIFETIME = 1800.0
BUVID_LIFETIME = 1800.0
BUVID_COOLDOWN = 30.0

_KEY_LOCK = threading.Lock()
_KEYS: dict[str, str | float | None] = {"img": None, "sub": None, "stamp": 0.0}


class RiskError(Exception):
    """An HTTP-level rate limit that must pause the whole crawler."""

    def __init__(self, status: int):
        super().__init__("http %d" % status)
        self.status = status


class Bili:
    def __init__(self, log=print, user_agent: str = UA, lazy: bool = False):
        self.log = log
        self.ua = user_agent
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))
        self.opener.addheaders = [
            ("User-Agent", user_agent),
            ("Referer", "https://search.bilibili.com/"),
            ("Origin", "https://search.bilibili.com"),
            ("Accept", "application/json, text/plain, */*"),
            ("Accept-Language", "zh-CN,zh;q=0.9"),
        ]
        self._buvid_stamp = 0.0
        self._buvid_attempt = 0.0
        self._buvid_lock = threading.Lock()
        if not lazy:
            self.refresh_buvid()

    # ------------------------------------------------------------------ cookie
    def _set_cookie(self, name: str, value: str) -> None:
        expires = int(time.time()) + 86400 * 30
        cookie = http.cookiejar.Cookie(
            0, name, value, None, False, ".bilibili.com", True, False,
            "/", True, False, expires, False, None, None, {},
        )
        self.jar.set_cookie(cookie)

    def refresh_buvid(self) -> bool:
        self._buvid_attempt = time.time()
        try:
            throttle.wait()
            request = urllib.request.Request(
                API + "/x/frontend/finger/spi",
                headers={"User-Agent": self.ua, "Referer": "https://www.bilibili.com/"},
            )
            with self.opener.open(request, timeout=15) as response:
                payload = json.loads(response.read().decode("utf-8"))["data"]
            self._set_cookie("buvid3", payload["b_3"])
            self._set_cookie("buvid4", payload["b_4"])
            self._set_cookie("b_nut", str(int(time.time())))
            self._buvid_stamp = time.time()
            return True
        except Exception as exc:  # network failures are non-fatal here
            self.log("spi 失败: %r" % (exc,))
            return False

    def ensure_buvid(self, ttl: float = BUVID_LIFETIME, cooldown: float = BUVID_COOLDOWN) -> "Bili":
        if self._buvid_stamp and time.time() - self._buvid_stamp < ttl:
            return self
        if self._buvid_attempt and time.time() - self._buvid_attempt < cooldown:
            return self
        with self._buvid_lock:
            if self._buvid_stamp and time.time() - self._buvid_stamp < ttl:
                return self
            if self._buvid_attempt and time.time() - self._buvid_attempt < cooldown:
                return self
            self.refresh_buvid()
        return self

    # ----------------------------------------------------------------- request
    def get(self, url: str, timeout: int = 15) -> dict:
        self.ensure_buvid()
        try:
            throttle.wait()
            with self.opener.open(url, timeout=timeout) as response:
                return json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            if exc.code in (403, 412):
                raise RiskError(exc.code) from exc
            raise

    @staticmethod
    def invalidate_keys() -> None:
        with _KEY_LOCK:
            _KEYS["img"] = None
            _KEYS["sub"] = None
            _KEYS["stamp"] = 0.0

    def _load_keys(self, force: bool = False) -> None:
        if not force and _KEYS["img"] and time.time() - float(_KEYS["stamp"] or 0) < KEY_LIFETIME:
            return
        with _KEY_LOCK:
            if not force and _KEYS["img"] and time.time() - float(_KEYS["stamp"] or 0) < KEY_LIFETIME:
                return
            nav = self.get(API + "/x/web-interface/nav")
            part = nav["data"]["wbi_img"]
            _KEYS["img"] = part["img_url"]
            _KEYS["sub"] = part["sub_url"]
            _KEYS["stamp"] = time.time()

    def wbi_qs(self, params: dict) -> str:
        self._load_keys()
        img = str(_KEYS["img"] or "").rsplit("/", 1)[-1].split(".")[0]
        sub = str(_KEYS["sub"] or "").rsplit("/", 1)[-1].split(".")[0]
        shuffled = "".join((img + sub)[position] for position in PERMUTATION)[:32]
        query = dict(params)
        query["wts"] = int(time.time())
        encoded = urllib.parse.urlencode(sorted(query.items()), quote_via=urllib.parse.quote)
        clean = "".join(character for character in encoded if character not in "!'()*")
        query["w_rid"] = hashlib.md5((clean + shuffled).encode()).hexdigest()
        return urllib.parse.urlencode(sorted(query.items()), quote_via=urllib.parse.quote)

    def signed_get(self, path: str, params: dict, prefix: str = "/x/web-interface/wbi/") -> dict:
        return self.get(API + prefix + path + "?" + self.wbi_qs(params))

    # ------------------------------------------------------------------- retry
    def call(self, func, what: str, tries: int = 4, on_risk=None):
        """Run one logical API call with global back-off on rate limits.

        ``func`` returns the decoded JSON object.  Business codes are inspected
        here so the engine can keep a single failure counter for every stage.
        """
        for attempt in range(tries):
            try:
                payload = func()
                code = payload.get("code")
                if code == 0:
                    return payload
                if code in (-412, -352, -799):
                    if on_risk:
                        on_risk(code)
                    delay = 60 * (attempt + 1) + random.uniform(0, 15)
                    self.log("风控 %s code=%s 休眠 %.0fs (%d/%d)" % (what, code, delay, attempt + 1, tries))
                    time.sleep(delay)
                    self.refresh_buvid()
                    self.invalidate_keys()
                    continue
                if code == -403:
                    self.invalidate_keys()
                    time.sleep(5)
                    continue
                self.log("接口错误 %s code=%s msg=%s" % (what, code, payload.get("message")))
                return payload
            except RiskError as exc:
                if on_risk:
                    on_risk(exc.status)
                delay = 45 * (attempt + 1) + random.uniform(0, 15)
                self.log("风控 %s HTTP%d 休眠 %.0fs (%d/%d)" % (what, exc.status, delay, attempt + 1, tries))
                time.sleep(delay)
                self.refresh_buvid()
                self.invalidate_keys()
            except Exception as exc:
                self.log("网络异常 %s: %r，10s 后重试" % (what, exc))
                time.sleep(10)
        return None


def strip_tags(value: str) -> str:
    return re.sub(r"<[^>]*>", "", value or "").strip()
