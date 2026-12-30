import type { BaseMap, Layer, MapSpec, Style } from '../types'

export const styleNames = { '2d': '二维图', satellite: '卫星图', '3d': '3D 地图' } as const
export const styles = Object.keys(styleNames) as Style[]

export function isStandalone(base: BaseMap, style?: Style) {
  return (
    style === '3d' ||
    base.kind === '3d' ||
    base.kind === 'annotated' ||
    base.kind === 'isometric' ||
    (!style && base.supportsMarkers === false)
  )
}

export function defaultLayerId(base: BaseMap, style?: Style) {
  if (!isStandalone(base, style)) return base.defaultLayerId || 'surface'
  return base.layers.find((l) => l.id === base.defaultLayerId)?.id ?? base.layers[0]?.id
}

export function viewOptions(base: BaseMap, style?: Style): Layer[] {
  if (isStandalone(base, style)) return base.layers
  return [{ id: defaultLayerId(base, style), name: base.surfaceName || '地面' }, ...base.layers]
}

export function selection(map: MapSpec, requested?: Style, layerId?: string) {
  const style = requested && styles.includes(requested) && map.styles[requested] ? requested : '2d'
  const base = map.styles[style]!
  const layer = base.layers.find((l) => l.id === layerId)
  return { style, layerId: layer?.id ?? defaultLayerId(base, style) }
}

export function mapImages(base: BaseMap, style: Style, layerId: string) {
  const layer = base.layers.find((l) => l.id === layerId)
  const standalone = isStandalone(base, style)
  return {
    image: standalone ? (layer?.image ?? base.image) : base.image,
    overlay: standalone ? undefined : (layer?.overlay ?? layer?.image),
    bounds: standalone ? undefined : layer?.focusBounds,
    name: layer?.name ?? base.surfaceName,
  }
}
