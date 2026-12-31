import type { Layer } from '../types.ts'

type Bounds = [[number, number], [number, number]]
export type Floor = Layer & { extents?: { Height: [number, number]; Bounds?: Bounds[] }[] }
export type Calibration = { bounds: Bounds; reverseCoordinate?: boolean; positionRotation?: number }
export type Satellite = {
  zoom: number
  transform: number[]
  coordinateRotation: number
  crop: { x: number; y: number; width: number; height: number }
}

function rotate(x: number, z: number, degrees: number) {
  const r = (degrees * Math.PI) / 180,
    s = Math.sin(r),
    c = Math.cos(r)
  return [x * c - z * s, x * s + z * c]
}
export function project(c: Calibration | Satellite, x: number, z: number) {
  if ('crop' in c) {
    const [rx, rz] = rotate(x, z, c.coordinateRotation || 0),
      [a, b, d, e] = c.transform,
      k = 2 ** c.zoom
    const u = (k * (a * rx + b) - c.crop.x) / c.crop.width,
      v = (k * (-d * rz + e) - c.crop.y) / c.crop.height
    if (c.crop.width > 0 && c.crop.height > 0 && u >= 0 && u <= 1 && v >= 0 && v <= 1) return { u, v }
    return
  }
  const [a, b] = c.bounds
  let u = (x - a[0]) / (b[0] - a[0]),
    v = (z - a[1]) / (b[1] - a[1])
  if (c.reverseCoordinate) [u, v] = [v, u]
  if (c.positionRotation) {
    const [rx, rz] = rotate(u - 0.5, v - 0.5, c.positionRotation)
    u = rx + 0.5
    v = rz + 0.5
  }
  if (u >= -0.08 && u <= 1.08 && v >= -0.08 && v <= 1.08)
    return { u: Math.min(1, Math.max(0, u)), v: Math.min(1, Math.max(0, v)) }
}
const between = (n: number, a: number, b: number) => n >= Math.min(a, b) && n <= Math.max(a, b)
export function intersects(layer: Floor, x: number, z: number, low: number, high: number) {
  return layer.extents?.some(({ Height: [a, b], Bounds: bounds }) => {
    if (low === high ? !between(low, a, b) : Math.max(low, Math.min(a, b)) >= Math.min(high, Math.max(a, b)))
      return false
    return !bounds?.length || bounds.some(([p, q]) => between(x, p[0], q[0]) && between(z, p[1], q[1]))
  })
}
export function visibleLayers(
  layers: Floor[],
  x: number,
  z: number,
  y?: number,
  surface = false,
  bottom?: number,
  top?: number,
) {
  let matched = false
  const ids = layers
    .filter((l) => {
      const at = y != null && intersects(l, x, z, y, y)
      if (at) matched = true
      return at || (bottom != null && top != null && intersects(l, x, z, bottom, top))
    })
    .map((l) => l.id)
  if (!matched || surface) ids.push('surface')
  return ids
}
