# -*- coding: utf-8 -*-
"""Deterministic community-aware layout generator.

The four arrangements are produced from the graph's node/link records only:

* flat      - one organic field made of touching community clusters
* comm      - the same clusters pulled apart, each in its own orbit
* hierarchy - breadth-first rings around each component's most connected node
* hub       - the strongest nodes become local suns with their neighbours

Only the Python standard library is used.  Every random choice comes from a
fixed seed, so repeated runs on the same input produce identical coordinates.
The output contract is ``{count, hash, x, y, group}``.
"""
from __future__ import annotations

import collections
import math
import random
from typing import Any

SEED = 20261130
IDEAL_EDGE = 34.0
FORCE_ROUNDS = 150
GOLDEN_ANGLE = math.pi * (3.0 - math.sqrt(5.0))


def fnv(ids: list[str]) -> str:
    value = 0x811C9DC5
    for char in ",".join(str(item) for item in ids):
        value ^= ord(char)
        value = (value * 0x01000193) & 0xFFFFFFFF
    return f"{value:08x}"


def _adjacency(count: int, edges: list[tuple[int, int]]) -> list[list[int]]:
    result: list[list[int]] = [[] for _ in range(count)]
    for left, right in edges:
        if left == right:
            continue
        result[left].append(right)
        result[right].append(left)
    for neighbors in result:
        neighbors.sort()
    return result


def _components(adj: list[list[int]]) -> list[list[int]]:
    visited = bytearray(len(adj))
    found: list[list[int]] = []
    for origin in range(len(adj)):
        if visited[origin] or not adj[origin]:
            continue
        visited[origin] = 1
        queue = collections.deque([origin])
        component = []
        while queue:
            current = queue.popleft()
            component.append(current)
            for neighbor in adj[current]:
                if not visited[neighbor]:
                    visited[neighbor] = 1
                    queue.append(neighbor)
        found.append(component)
    found.sort(key=lambda part: (-len(part), part[0]))
    return found


def _communities(adj: list[list[int]], rounds: int = 14) -> list[int]:
    """Synchronous label voting with smallest-label tie breaking."""
    labels = list(range(len(adj)))
    for _ in range(rounds):
        changed = False
        next_labels = labels[:]
        for vertex, neighbors in enumerate(adj):
            if not neighbors:
                continue
            votes = collections.Counter(labels[neighbor] for neighbor in neighbors)
            highest = max(votes.values())
            winner = min(label for label, count in votes.items() if count == highest)
            next_labels[vertex] = winner
            changed = changed or winner != labels[vertex]
        labels = next_labels
        if not changed:
            break
    remap: dict[int, int] = {}
    compact = []
    for label in labels:
        if label not in remap:
            remap[label] = len(remap)
        compact.append(remap[label])
    return compact


def _cluster_centers(members: dict[int, list[int]], spread: float) -> dict[int, tuple[float, float]]:
    ordered = sorted(members, key=lambda label: (-len(members[label]), label))
    centers: dict[int, tuple[float, float]] = {}
    occupied = 0.0
    for position, label in enumerate(ordered):
        size = len(members[label])
        radius = IDEAL_EDGE * (1.15 * math.sqrt(size) + 1.8)
        occupied += (radius * spread * 1.55) ** 2
        orbit = math.sqrt(occupied)
        angle = position * GOLDEN_ANGLE
        centers[label] = (orbit * math.cos(angle), orbit * math.sin(angle))
    return centers


def _force_positions(adj: list[list[int]], ids: list[str], degrees: list[int],
                     labels: list[int], groups: list[int],
                     members: dict[int, list[int]], spread: float
                     ) -> tuple[list[float], list[float]]:
    """Cluster-centred spring embedding with a local grid for repulsion."""
    count = len(ids)
    rng = random.Random(SEED)
    centers = _cluster_centers(members, spread)
    x = [0.0] * count
    y = [0.0] * count
    cluster_radius: dict[int, float] = {}
    for label, vertices in members.items():
        center_x, center_y = centers[label]
        radius = IDEAL_EDGE * (0.95 * math.sqrt(len(vertices)) + 1.5)
        cluster_radius[label] = radius
        for vertex in vertices:
            angle = rng.random() * math.tau
            distance = radius * math.sqrt(rng.random())
            x[vertex] = center_x + math.cos(angle) * distance
            y[vertex] = center_y + math.sin(angle) * distance

    connected = [i for i in range(count) if adj[i]]
    if not connected:
        return x, y
    cell = IDEAL_EDGE * 1.15
    for round_index in range(FORCE_ROUNDS):
        grid: dict[tuple[int, int], list[int]] = {}
        for vertex in connected:
            key = (int(x[vertex] // cell), int(y[vertex] // cell))
            grid.setdefault(key, []).append(vertex)
        dx = [0.0] * count
        dy = [0.0] * count
        # local repulsion: the 3x3 neighbourhood already covers the visible
        # spacing; distant clusters are kept apart by their own centres.
        for vertex in connected:
            gx = int(x[vertex] // cell)
            gy = int(y[vertex] // cell)
            vx, vy = x[vertex], y[vertex]
            for ox in (-1, 0, 1):
                for oy in (-1, 0, 1):
                    bucket = grid.get((gx + ox, gy + oy))
                    if not bucket:
                        continue
                    for other in bucket:
                        if other <= vertex:
                            continue
                        ox2 = vx - x[other]
                        oy2 = vy - y[other]
                        distance2 = ox2 * ox2 + oy2 * oy2
                        if distance2 < 1e-4:
                            ox2 = (rng.random() - 0.5) * 0.1
                            oy2 = (rng.random() - 0.5) * 0.1
                            distance2 = ox2 * ox2 + oy2 * oy2
                        if distance2 > (IDEAL_EDGE * 2.6) ** 2:
                            continue
                        distance = math.sqrt(distance2)
                        force = (IDEAL_EDGE * IDEAL_EDGE) / distance
                        ux, uy = ox2 / distance, oy2 / distance
                        dx[vertex] += ux * force
                        dy[vertex] += uy * force
                        dx[other] -= ux * force
                        dy[other] -= uy * force
        # springs: edges pull their endpoints to the ideal length
        for vertex in connected:
            for other in adj[vertex]:
                if other <= vertex:
                    continue
                ox2 = x[other] - x[vertex]
                oy2 = y[other] - y[vertex]
                distance = math.hypot(ox2, oy2) or 0.01
                force = (distance - IDEAL_EDGE) * 0.42
                ux, uy = ox2 / distance, oy2 / distance
                dx[vertex] += ux * force
                dy[vertex] += uy * force
                dx[other] -= ux * force
                dy[other] -= uy * force
        # gentle gravity keeps a cluster round instead of letting it drift
        for vertex in connected:
            label = labels[vertex]
            if label < 0 or label not in centers:
                continue
            center_x, center_y = centers[label]
            ox2 = x[vertex] - center_x
            oy2 = y[vertex] - center_y
            distance = math.hypot(ox2, oy2) or 0.01
            limit = cluster_radius[label]
            pull = 0.06 * distance / limit
            if distance > limit:
                pull += 0.5 * (distance - limit) / limit
            dx[vertex] -= ox2 / distance * pull
            dy[vertex] -= oy2 / distance * pull
        temperature = IDEAL_EDGE * (0.55 * (1.0 - round_index / FORCE_ROUNDS) + 0.06)
        for vertex in connected:
            length = math.hypot(dx[vertex], dy[vertex])
            if length < 1e-9:
                continue
            step = min(length, temperature)
            x[vertex] += dx[vertex] / length * step
            y[vertex] += dy[vertex] / length * step
    return x, y


def _shift_to_origin(x: list[float], y: list[float]) -> None:
    if not x:
        return
    center_x = (min(x) + max(x)) / 2.0
    center_y = (min(y) + max(y)) / 2.0
    for index in range(len(x)):
        x[index] -= center_x
        y[index] -= center_y


def _merge_small(adj: list[list[int]], labels: list[int], minimum: int = 12) -> list[int]:
    """Fold tiny communities into the large community most of their edges touch."""
    labels = list(labels)
    for _ in range(24):
        counts = collections.Counter(labels)
        small = {label for label, size in counts.items() if label >= 0 and size < minimum}
        if not small:
            break
        changed = False
        for vertex, neighbors in enumerate(adj):
            if not neighbors or labels[vertex] not in small:
                continue
            votes = collections.Counter(labels[n] for n in neighbors if labels[n] not in small)
            if not votes:
                continue
            winner = max(votes.items(), key=lambda item: (item[1], counts[item[0]], -item[0]))[0]
            if winner != labels[vertex]:
                labels[vertex] = winner
                changed = True
        if not changed:
            break
    counts = collections.Counter(labels)
    dropped = {label for label, size in counts.items() if label >= 0 and size < minimum}
    labels = [-1 if label in dropped else label for label in labels]
    remap: dict[int, int] = {}
    compact = []
    for label in labels:
        if label < 0:
            compact.append(-1)
            continue
        if label not in remap:
            remap[label] = len(remap)
        compact.append(remap[label])
    return compact


def _ring_cloud(x: list[float], y: list[float], indices: list[int],
                start_radius: float, spacing: float, rng: random.Random) -> None:
    """Place many unconnected/minor nodes on concentric rings with real spacing.

    The old implementation put every isolated node on one 1080-unit ring.  For
    bedrock that is 33k nodes on a ~6800-unit circumference, i.e. nearest
    neighbours 0.2 units apart - the source of the huge avatar pile-up.
    """
    if not indices:
        return
    start = max(start_radius, IDEAL_EDGE * 3.0)
    step_area = spacing * spacing / math.pi
    for position, vertex in enumerate(indices):
        # Golden-angle sunflower: uniform area fill instead of visible
        # concentric rings, while keeping the requested nearest-neighbour gap.
        radius = math.sqrt(start * start + (position + 1) * step_area)
        angle = position * GOLDEN_ANGLE + (rng.random() - 0.5) * 0.02
        x[vertex] = math.cos(angle) * radius
        y[vertex] = math.sin(angle) * radius


def _normalise_core(x: list[float], y: list[float], connected: list[int], target: float = 1000.0) -> None:
    if not connected:
        return
    radii = sorted(math.hypot(x[i], y[i]) for i in connected)
    reference = radii[min(len(radii) - 1, int(len(radii) * 0.94))]
    scale = target / max(reference, 1.0)
    limit = target * 1.28
    for vertex in connected:
        x[vertex] *= scale
        y[vertex] *= scale
        distance = math.hypot(x[vertex], y[vertex])
        if distance > limit:
            x[vertex] *= limit / distance
            y[vertex] *= limit / distance


def _add_isolated_ring(x: list[float], y: list[float], isolated: list[int],
                       connected: list[int], rng: random.Random,
                       ring_radius: float | None = None) -> None:
    if not isolated:
        return
    core_radius = max((math.hypot(x[i], y[i]) for i in connected), default=0.0)
    if ring_radius is None:
        ring_radius = core_radius * 1.035 if core_radius else IDEAL_EDGE * 4
    else:
        ring_radius = max(ring_radius, core_radius * 1.035)
    _ring_cloud(x, y, sorted(isolated), max(ring_radius, IDEAL_EDGE * 3), IDEAL_EDGE * 1.15, rng)



def _derive_comm(x: list[float], y: list[float], labels: list[int],
                 members: dict[int, list[int]], spread: float) -> tuple[list[float], list[float]]:
    """Move cluster centres apart while keeping each cluster's internal shape."""
    centers = _cluster_centers(members, spread)
    offsets: dict[int, tuple[float, float]] = {}
    for label, vertices in members.items():
        sx = sum(x[i] for i in vertices) / len(vertices)
        sy = sum(y[i] for i in vertices) / len(vertices)
        offsets[label] = (sx, sy)
    out_x = list(x)
    out_y = list(y)
    for label, vertices in members.items():
        old_x, old_y = offsets[label]
        new_x, new_y = centers[label]
        max_distance = max(math.hypot(x[i] - old_x, y[i] - old_y) for i in vertices) or 1.0
        target = IDEAL_EDGE * (0.95 * math.sqrt(len(vertices)) + 1.5)
        factor = min(1.0, target / max_distance)
        for vertex in vertices:
            out_x[vertex] = new_x + (x[vertex] - old_x) * factor
            out_y[vertex] = new_y + (y[vertex] - old_y) * factor
    return out_x, out_y


def _hierarchy_positions(adj: list[list[int]], ids: list[str], degrees: list[int]
                         ) -> tuple[list[float], list[float], list[int]]:
    count = len(ids)
    x = [0.0] * count
    y = [0.0] * count
    levels = [-1] * count
    components = _components(adj)
    rng = random.Random(SEED + 1)
    placed: list[tuple[float, float, float]] = []  # center_x, center_y, radius
    packed_area = 0.0
    for component_index, component in enumerate(components):
        root = min(component, key=lambda i: (-degrees[i], ids[i]))
        depth: dict[int, int] = {root: 0}
        queue = collections.deque([root])
        while queue:
            current = queue.popleft()
            for neighbor in adj[current]:
                if neighbor not in depth:
                    depth[neighbor] = depth[current] + 1
                    queue.append(neighbor)
        by_depth: dict[int, list[int]] = collections.defaultdict(list)
        for vertex in component:
            by_depth[depth.get(vertex, 0)].append(vertex)
        local: dict[int, tuple[float, float]] = {}
        previous = 0.0
        for depth_value in sorted(by_depth):
            vertices = by_depth[depth_value]
            needed = max(46.0, len(vertices) * 15.0 / math.tau)
            radius = max(previous + 62.0, 54.0 + 42.0 * math.sqrt(depth_value + 1.0), needed)
            previous = radius
            offset_angle = depth_value * 0.41
            for position, vertex in enumerate(sorted(vertices, key=lambda i: (-degrees[i], ids[i]))):
                angle = offset_angle + math.tau * position / max(1, len(vertices))
                local[vertex] = (math.cos(angle) * radius, math.sin(angle) * radius)
        component_radius = max((math.hypot(px, py) for px, py in local.values()), default=60.0)
        if not placed:
            center_x, center_y = 0.0, 0.0
        else:
            packed_area += (component_radius * 2.35) ** 2
            orbit = math.sqrt(packed_area)
            angle = component_index * GOLDEN_ANGLE
            center_x, center_y = orbit * math.cos(angle), orbit * math.sin(angle)
        placed.append((center_x, center_y, component_radius))
        for vertex, (local_x, local_y) in local.items():
            x[vertex] = center_x + local_x
            y[vertex] = center_y + local_y
            levels[vertex] = depth.get(vertex, 0)
    isolated = [i for i, neighbors in enumerate(adj) if not neighbors]
    connected = [i for i in range(count) if adj[i]]
    _normalise_core(x, y, connected, 1000.0)
    _add_isolated_ring(x, y, isolated, connected, rng)
    for vertex in isolated:
        levels[vertex] = -1
    return x, y, levels


def _hub_positions(adj: list[list[int]], ids: list[str], degrees: list[int]
                   ) -> tuple[list[float], list[float], list[int]]:
    count = len(ids)
    x = [0.0] * count
    y = [0.0] * count
    labels = [-1] * count
    components = _components(adj)
    connected = [i for i in range(count) if adj[i]]
    rng = random.Random(SEED + 2)
    hubs: list[int] = []
    for component in components:
        if len(component) >= 28:
            hubs.append(min(component, key=lambda i: (-degrees[i], ids[i])))
    target = min(36, max(8, int(math.sqrt(max(1, len(connected))))))
    hubs.extend(sorted(connected, key=lambda i: (-degrees[i], ids[i]))[:target])
    hubs = sorted(set(hubs), key=lambda i: (-degrees[i], ids[i]))
    hub_set = set(hubs)
    # assign every node to its nearest hub through a multi-source BFS
    queue = collections.deque(hubs)
    for position, hub in enumerate(hubs):
        labels[hub] = position
    while queue:
        current = queue.popleft()
        for neighbor in adj[current]:
            if labels[neighbor] == -1:
                labels[neighbor] = labels[current]
                queue.append(neighbor)
    buckets: dict[int, list[int]] = collections.defaultdict(list)
    for vertex in connected:
        if vertex not in hub_set:
            buckets[labels[vertex]].append(vertex)
    # hub centres: big clusters claim more space; pack them on a golden spiral
    positions: list[tuple[float, float]] = []
    occupied = 0.0
    hub_radius: dict[int, float] = {}
    for hub in hubs:
        size = len(buckets[hub]) + 1
        radius = 70.0 + 17.0 * math.sqrt(size)
        hub_radius[hub] = radius
        occupied += (radius * 2.05) ** 2
        orbit = math.sqrt(occupied)
        angle = len(positions) * GOLDEN_ANGLE
        positions.append((orbit * math.cos(angle), orbit * math.sin(angle)))
    for index, hub in enumerate(hubs):
        center_x, center_y = positions[index]
        x[hub], y[hub] = center_x, center_y
        satellites = sorted(buckets.get(index, []), key=lambda i: (-degrees[i], ids[i]))
        if not satellites:
            continue
        ring = hub_radius[hub]
        for position, vertex in enumerate(satellites):
            angle = math.tau * position / len(satellites) + rng.random() * 0.08
            radius = ring * (0.35 + 0.65 * math.sqrt((position + 1) / len(satellites)))
            x[vertex] = center_x + math.cos(angle) * radius
            y[vertex] = center_y + math.sin(angle) * radius
    isolated = [i for i, neighbors in enumerate(adj) if not neighbors]
    unassigned = [i for i in connected if labels[i] == -1]
    for vertex in unassigned:
        labels[vertex] = -1
    connected_all = [i for i in range(count) if adj[i]]
    _normalise_core(x, y, connected_all, 1000.0)
    extras = sorted(set(unassigned) | set(isolated))
    _add_isolated_ring(x, y, extras, connected_all, rng)
    for vertex in isolated:
        labels[vertex] = -1
    return x, y, [max(-1, label) for label in labels]


def build_layouts(graph: dict[str, Any]) -> dict[str, dict[str, Any]]:
    records = graph.get("nodes") or []
    raw_links = graph.get("links") or []
    ids = [str(record["id"]) for record in records]
    position_of = {identifier: index for index, identifier in enumerate(ids)}
    edges: list[tuple[int, int]] = []
    seen = set()
    for link in raw_links:
        left = position_of.get(str(link.get("source")))
        right = position_of.get(str(link.get("target")))
        if left is None or right is None or left == right:
            continue
        pair = (left, right) if left < right else (right, left)
        if pair in seen:
            continue
        seen.add(pair)
        edges.append(pair)

    adj = _adjacency(len(records), edges)
    degrees = [len(neighbors) for neighbors in adj]
    labels = _merge_small(adj, _communities(adj))
    isolated = [i for i, neighbors in enumerate(adj) if not neighbors]
    connected = [i for i, neighbors in enumerate(adj) if neighbors]
    members: dict[int, list[int]] = collections.defaultdict(list)
    for vertex in connected:
        if labels[vertex] >= 0:
            members[labels[vertex]].append(vertex)
    minor = [i for i in connected if labels[i] < 0]
    groups = [labels[i] if adj[i] and labels[i] >= 0 else -1 for i in range(len(records))]
    rng = random.Random(SEED + 3)

    flat_x, flat_y = _force_positions(adj, ids, degrees, labels, groups, members, 1.0)
    _normalise_core(flat_x, flat_y, connected, 1000.0)
    flat_extras = sorted(set(minor) | set(isolated))
    _add_isolated_ring(flat_x, flat_y, flat_extras, connected, rng)
    _shift_to_origin(flat_x, flat_y)

    comm_members = {label: vertices for label, vertices in members.items() if len(vertices) >= 18}
    comm_minor = [i for i in connected if labels[i] < 0 or labels[i] not in comm_members]
    comm_x, comm_y = _derive_comm(flat_x, flat_y, labels, comm_members, 1.9)
    _normalise_core(comm_x, comm_y, connected, 1000.0)
    comm_rng = random.Random(SEED + 4)
    comm_extras = sorted(set(comm_minor) | set(isolated))
    _add_isolated_ring(comm_x, comm_y, comm_extras, connected, comm_rng)
    _shift_to_origin(comm_x, comm_y)

    hierarchy_x, hierarchy_y, hierarchy_groups = _hierarchy_positions(adj, ids, degrees)
    _shift_to_origin(hierarchy_x, hierarchy_y)

    hub_x, hub_y, hub_groups = _hub_positions(adj, ids, degrees)
    _shift_to_origin(hub_x, hub_y)

    fingerprint = fnv(ids)
    layouts = {
        "flat": (flat_x, flat_y, groups),
        "comm": (comm_x, comm_y, groups),
        "hierarchy": (hierarchy_x, hierarchy_y, hierarchy_groups),
        "hub": (hub_x, hub_y, hub_groups),
    }
    result: dict[str, dict[str, Any]] = {}
    for name, (x_values, y_values, group_values) in layouts.items():
        result[name] = {
            "count": len(records),
            "hash": fingerprint,
            "x": [round(value, 1) for value in x_values],
            "y": [round(value, 1) for value in y_values],
            "group": group_values,
        }
    return result
