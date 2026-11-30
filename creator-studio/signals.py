# -*- coding: utf-8 -*-
"""Configurable topic classifier and @mention resolver.

The classifier combines four regular-expression groups from ``config.json``:

* ``strong``      a direct topic signal
* ``context``     words that establish the Minecraft context
* ``weak``        signals that only count together with context
* ``other_game``  games that must not be mixed into this topic

A mention is resolved against the longest known creator name using a prefix
tree, so ``@张三丰`` can match ``张三`` only when no longer name exists.
"""
from __future__ import annotations

import re
from typing import Iterable

MENTION_PATTERN = re.compile(r"[@＠]([一-鿿A-Za-z0-9_\-]{1,24})")


class Matcher:
    def __init__(self, config: dict):
        self._positive = self._build(config.get("strong", ()))
        self._conditional = self._build(config.get("weak", ()))
        self._context = self._build(config.get("context", ()))
        self._excluded = self._build(config.get("other_game", ()))

    @staticmethod
    def _build(expressions: Iterable[str]):
        cleaned = [str(item) for item in expressions if item]
        if not cleaned:
            return None
        joined = "|".join("(?:" + item + ")" for item in cleaned)
        return re.compile(joined, re.IGNORECASE)

    @staticmethod
    def _search(expression, text: str) -> bool:
        return bool(expression and expression.search(text))

    def hit(self, title: str, desc: str = "", tag: str = "") -> bool:
        headline = str(title or "")
        whole = " ".join((headline, str(desc or ""), str(tag or "")))
        positive = self._search(self._positive, whole)
        contextual = self._search(self._context, whole)
        if positive:
            conflict = self._search(self._excluded, headline)
            return not (conflict and not contextual)
        if self._search(self._excluded, whole):
            return False
        return self._search(self._conditional, whole) and contextual

    def match_at(self, text: str, names: Iterable[str]) -> set[str]:
        tree: dict = {}
        for raw_name in names:
            name = str(raw_name)
            if not name:
                continue
            node = tree
            for character in name:
                node = node.setdefault(character, {})
            node[None] = name

        found = set()
        for mention in MENTION_PATTERN.finditer(str(text or "")):
            node = tree
            longest = None
            for character in mention.group(1):
                child = node.get(character)
                if child is None:
                    break
                node = child
                if None in node:
                    longest = node[None]
            if longest is not None:
                found.add(longest)
        return found
