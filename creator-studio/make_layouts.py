# -*- coding: utf-8 -*-
"""Generate the four graph arrangements used by the browser client.

Usage:
    python make_layouts.py <graph.json> <output-directory>

Writes ``all_<name>.json`` and the matching ``all_<name>.bundle.js`` for
``flat``, ``comm``, ``hierarchy`` and ``hub``.
"""
from __future__ import annotations

import json
import os
import sys
import time

if sys.stdout is None:
    sys.stdout = open(os.devnull, "w", encoding="utf-8")
if sys.stderr is None:
    sys.stderr = open(os.devnull, "w", encoding="utf-8")

import layout_engine


def _write_layout(directory: str, name: str, payload: dict) -> None:
    json_path = os.path.join(directory, "all_" + name + ".json")
    bundle_path = os.path.join(directory, "all_" + name + ".bundle.js")
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    with open(json_path, "w", encoding="utf-8", newline="\n") as stream:
        stream.write(encoded)
    with open(bundle_path, "w", encoding="utf-8", newline="\n") as stream:
        stream.write("window.__GRAPH_LAYOUT=" + encoded + ";\n")


def make(graph_path: str, outdir: str) -> None:
    started = time.time()
    with open(graph_path, "r", encoding="utf-8") as stream:
        graph = json.load(stream)
    os.makedirs(outdir, exist_ok=True)
    print("reading %s (%d nodes, %d links)" % (graph_path, len(graph.get("nodes") or []), len(graph.get("links") or [])), flush=True)
    layouts = layout_engine.build_layouts(graph)
    for name in ("flat", "comm", "hierarchy", "hub"):
        _write_layout(outdir, name, layouts[name])
        print("  wrote all_%s" % name, flush=True)
    print("layout finished in %.1fs -> %s" % (time.time() - started, outdir), flush=True)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print(__doc__)
        raise SystemExit(2)
    make(sys.argv[1], sys.argv[2])
