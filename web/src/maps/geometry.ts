import type { FocusBounds, Landmark, Marker, Viewport } from '../types'

export type Point = { u: number; v: number }
export type Offset = { x: number; y: number }
export type Camera = Offset & { zoom: number }
export const home: Camera = { x: 0, y: 0, zoom: 1 }
export const limit = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

const offset = (n: number) => (Number.isFinite(n) ? limit(n, -0.5, 0.5) : 0)
const scale = (n: number) => (Number.isFinite(n) ? limit(n, 0.65, 12) : 1)

export function safeViewport(view?: Viewport): Viewport {
  return {
    scale: scale(view?.scale ?? 1),
    offsetX: offset(view?.offsetX ?? 0),
    offsetY: offset(view?.offsetY ?? 0),
  }
}

// Store the map point at the center, not CSS pixels from a particular screen.
export function cameraFrom(view: Viewport, fit: number, ratio: number): Camera {
  const width = fit * view.scale
  return { zoom: view.scale, x: view.offsetX * width, y: ratio ? (view.offsetY * width) / ratio : 0 }
}

export function viewportFrom(cam: Camera, fit: number, ratio: number): Viewport {
  const width = fit * cam.zoom
  return safeViewport({ scale: cam.zoom, offsetX: cam.x / width, offsetY: (cam.y * ratio) / width })
}

// Coordinates are offsets from the viewport center, in CSS pixels. A pinch
// also translates the midpoint by half the active finger's movement.
export function zoomAt(cam: Camera, ratio: number, x: number, y: number, dx = 0, dy = 0): Camera {
  const zoom = scale(cam.zoom * ratio)
  const factor = zoom / cam.zoom
  return { zoom, x: x + (cam.x - x) * factor + dx, y: y + (cam.y - y) * factor + dy }
}

export function pointAt(
  x: number,
  y: number,
  bounds: { left: number; top: number; width: number; height: number },
) {
  const u = (x - bounds.left) / bounds.width
  const v = (y - bounds.top) / bounds.height
  return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? { u, v } : undefined
}

export function clusterMarkers(markers: Marker[], width: number, height: number) {
  const groups: (Offset & { items: Marker[] })[] = []
  for (const marker of markers) {
    const x = marker.u * width
    const y = marker.v * height
    const group = groups.find((g) => (g.x - x) ** 2 + (g.y - y) ** 2 < 26 ** 2)
    if (group) group.items.push(marker)
    else groups.push({ x, y, items: [marker] })
  }
  return groups
}

export function focusBounds(
  bounds: FocusBounds,
  fitWidth: number,
  fitHeight: number,
  availableWidth = fitWidth,
  availableHeight = fitHeight,
): Viewport {
  const { minU, maxU, minV, maxV } = bounds
  if (
    !(0 <= minU && minU < maxU && maxU <= 1 && 0 <= minV && minV < maxV && maxV <= 1) ||
    !(fitWidth > 0 && fitHeight > 0 && availableWidth > 0 && availableHeight > 0)
  )
    return safeViewport()
  const horizontal = availableWidth / (fitWidth * (maxU - minU))
  const vertical = availableHeight / (fitHeight * (maxV - minV))
  return safeViewport({
    scale: Math.max(1, Math.min(horizontal, vertical) * 0.82),
    offsetX: 0.5 - (minU + maxU) / 2,
    offsetY: 0.5 - (minV + maxV) / 2,
  })
}

export function focusPoint(point: Point, zoom: number): Viewport {
  return safeViewport({ scale: Math.max(2.25, zoom), offsetX: 0.5 - point.u, offsetY: 0.5 - point.v })
}

type Cluster = ReturnType<typeof clusterMarkers>[number]
export type LabelBox = Offset & { width: number; height: number }
export type LandmarkLabel = Landmark & LabelBox & { fontSize: number }

// Screen-space boxes use the same center, maximum width and fixed height as the
// rendered tags. Width and height passed to the layout already include zoom.
function overlaps(a: LabelBox, b: LabelBox) {
  return Math.abs(a.x - b.x) * 2 < a.width + b.width + 8 && Math.abs(a.y - b.y) * 2 < a.height + b.height + 8
}

function labelWidth(name: string, size: number, max: number) {
  let units = 0
  for (const c of name) units += /[a-z0-9 .-]/.test(c) ? 0.65 : 1
  return Math.min(max, Math.ceil(units * size) + 18)
}

export function markerBoxes(clusters: Cluster[]): LabelBox[] {
  return clusters.map(({ x, y, items }) =>
    items.length > 1 ? { x: x + 4, y: y - 4, width: 37, height: 37 } : { x, y, width: 26, height: 26 },
  )
}

export function layoutLandmarks(
  landmarks: Landmark[],
  width: number,
  height: number,
  zoom: number,
  obstacles: LabelBox[] = [],
  focusedId?: string,
): LandmarkLabel[] {
  const labels: LandmarkLabel[] = []
  if (width <= 0 || height <= 0) return labels
  const tier = zoom < 1.35 ? 1 : zoom < 2.2 ? 2 : 3
  const candidates = landmarks.filter((point) => point.tier <= tier)
  candidates.sort((a, b) => Number(b.id === focusedId) - Number(a.id === focusedId) || a.tier - b.tier)
  for (const point of candidates) {
    const fontSize = (tier === 1 ? 12 : 13) + (point.tier === 1 && tier > 1 ? 1 : 0)
    const tag = {
      ...point,
      x: point.u * width,
      y: point.v * height,
      width: labelWidth(point.name, fontSize, tier === 1 ? 112 : 210),
      height: fontSize + 10,
      fontSize,
    }
    if (labels.some((other) => overlaps(tag, other))) continue
    if (obstacles.some((icon) => overlaps(tag, icon))) {
      const shifted = [-36, 36]
        .map((dy) => ({ ...tag, y: tag.y + dy }))
        .find(
          (box) =>
            box.y > 0 &&
            box.y < height &&
            !obstacles.some((icon) => overlaps(box, icon)) &&
            !labels.some((other) => overlaps(box, other)),
        )
      if (shifted) labels.push(shifted)
      else if (point.id === focusedId) labels.push(tag)
    } else labels.push(tag)
  }
  return labels
}

export function layoutMarkerLabels(
  clusters: Cluster[],
  zoom: number,
  selectedTask: string,
  landmarks: LabelBox[],
) {
  const labels = new Map<Marker, LabelBox>()
  if (zoom < 1.6) return labels
  const occupied = [...markerBoxes(clusters), ...landmarks]
  for (const { x, y, items } of clusters) {
    if (items.length !== 1) continue
    const [m] = items
    if (
      m.type !== 'extract' &&
      m.type !== 'transit' &&
      m.type !== 'pin' &&
      !(m.type === 'task' && selectedTask && m.taskId === selectedTask)
    )
      continue
    const width = labelWidth(m.label, 12, 154)
    const gap = 18 + width / 2
    for (const [dx, dy] of [
      [0, 29],
      [0, -29],
      [gap, 0],
      [-gap, 0],
    ]) {
      const tag = { x: x + dx, y: y + dy, width, height: 22 }
      if (occupied.some((box) => overlaps(tag, box))) continue
      labels.set(m, tag)
      occupied.push(tag)
      break
    }
  }
  return labels
}
