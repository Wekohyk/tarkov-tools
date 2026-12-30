#!/usr/bin/env python3
"""离线只读检查地标和投影。可用 --source maps.json 对照上游原始文件。"""

import argparse
import hashlib
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path

DATA = Path(__file__).resolve().parents[1] / "internal" / "assets" / "data"


def maps(filename):
    doc = json.loads((DATA / filename).read_bytes())
    return {m["id"]: m for m in doc["maps"]}


def rotate(x, y, degrees):
    angle = math.radians(degrees)
    c, s = math.cos(angle), math.sin(angle)
    return x * c - y * s, x * s + y * c


def project(m, x, z):
    # Match internal/domain/projection.go before the display tolerance and clamp.
    (x0, z0), (x1, z1) = m["bounds"]
    u, v = (x - x0) / (x1 - x0), (z - z0) / (z1 - z0)
    if m.get("reverseCoordinate"):
        u, v = v, u
    if m.get("positionRotation"):
        u, v = rotate(u - 0.5, v - 0.5, m["positionRotation"])
        u, v = u + 0.5, v + 0.5
    return u, v


def satellite(m, x, z):
    rx, rz = rotate(x, z, m["coordinateRotation"])
    a, b, c, d = m["transform"]
    scale, crop = 2 ** m["zoom"], m["crop"]
    u = (scale * (a * rx + b) - crop["x"]) / crop["width"]
    v = (scale * (-c * rz + d) - crop["y"]) / crop["height"]
    return u, v


def source_labels(path, metadata):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != metadata["sha256"]:
        raise ValueError("上游文件与记录的 SHA-256 不一致")
    return {
        (m["key"], index): label
        for group in json.loads(raw)
        for m in group["maps"]
        for index, label in enumerate(m.get("labels", []))
    }


def verify(doc, source):
    catalog = maps("map-catalog.json")
    projections = maps("web-map-projections.json")
    metadata = doc["sources"]["labels"]
    originals = source_labels(source, metadata) if source else None
    indices = defaultdict(set)
    ids, counts, errors = set(), Counter(), []
    for index, point in enumerate(doc["landmarks"]):
        mid, uid = point["mapId"], point["id"]
        aliases = point.get("aliases", [])
        if not isinstance(aliases, list) or not all(
            isinstance(s, str) and s.strip() for s in [uid, mid, point["name"], point["enName"], *aliases]
        ):
            errors.append(f"第 {index + 1} 条的名称、别名或标识无效")
            continue
        if uid in ids:
            errors.append(f"{uid} 重复的地标 ID")
        ids.add(uid)
        if mid not in catalog:
            errors.append(f"{uid} 未知地图 {mid}")
            continue
        counts[mid] += 1
        if type(point["tier"]) is not int or point["tier"] not in (1, 2, 3):
            errors.append(f"{uid} tier 无效")
        x, y, z = point["x"], point["y"], point["z"]
        if not all(type(n) in (float, int) and math.isfinite(n) for n in (x, y, z)):
            errors.append(f"{uid} 坐标必须是有限数值")
            continue
        if not point.get("bottom", -math.inf) <= y <= point.get("top", math.inf):
            errors.append(f"{uid} 高度 {y} 超出上游可见范围")
        if "labelIndex" in point:
            i = point["labelIndex"]
            if type(i) is not int or i < 0 or i in indices[mid]:
                errors.append(f"{uid} 无效或重复的 labelIndex {i}")
            else:
                indices[mid].add(i)
            if originals is not None:
                label = originals.get((mid, i))
                if (not label or label["text"] != point["enName"]
                        or label["position"] != [x, z]
                        or any(label.get(k) != point.get(k) for k in ("bottom", "top"))):
                    errors.append(f"{uid} 与上游地标 {mid}[{i}] 不一致")
        elif not point.get("sourceRef"):
            errors.append(f"{uid} 缺少来源")
        views = {"2D": project(catalog[mid], x, z)}
        if mid in projections:
            views["卫星"] = satellite(projections[mid], x, z)
        for style, (u, v) in views.items():
            if not (0 <= u <= 1 and 0 <= v <= 1):
                errors.append(f"{uid} {style} 投影越界 u={u:.8f} v={v:.8f}")

    for mid, seen in indices.items():
        if seen != set(range(len(seen))):
            errors.append(f"{mid} 上游地标索引不连续")
    n = sum(map(len, indices.values()))
    if n != metadata["count"] or (originals is not None and n != len(originals)):
        errors.append(f"上游地标数量不匹配，当前 {n}，预期 {metadata['count']}")
    for mid in catalog.keys() - counts.keys():
        errors.append(f"{mid} 缺少地标")
    if errors:
        raise ValueError("\n".join(errors))

    print(f"{'mapId':22} {'labels':>6} {'2D':>5} {'satellite':>10}")
    for mid in catalog:
        count = counts[mid]
        print(f"{mid:22} {len(indices[mid]):6} {count:5} {count if mid in projections else '-':>10}")
    print(f"{'total':22} {n:6} {len(ids):5} {sum(counts[m] for m in projections):10}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--landmarks", type=Path, default=DATA / "map-landmarks.json")
    parser.add_argument("--source", type=Path, help="可选的 tarkov-dev/src/data/maps.json 原文件")
    args = parser.parse_args()
    try:
        verify(json.loads(args.landmarks.read_bytes()), args.source)
    except (OSError, ValueError, KeyError, TypeError, ArithmeticError) as exc:
        sys.exit(f"校验失败\n{exc}")
