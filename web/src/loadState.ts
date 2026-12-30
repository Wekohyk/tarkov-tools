import { request } from './api'
import { playerProfile, modes, type MapSpec, type Mode, type Progress } from './types'

function legacyPreferences(maps: MapSpec[]) {
  try {
    const mode = localStorage.getItem('toolbox-mode') as Mode | null
    const mapId = localStorage.getItem('toolbox-map')
    return {
      mode: mode && Object.hasOwn(modes, mode) ? mode : undefined,
      mapId: maps.find((m) => m.id === mapId)?.id,
    }
  } catch {
    return {}
  }
}

async function readState(signal: AbortSignal) {
  const state = await request<Progress>('state', { signal })
  if (state) state.profile = playerProfile(state)
  return state
}

export async function loadState(maps: MapSpec[], signal: AbortSignal) {
  const state = await readState(signal)
  if (!state?.settings)
    throw new Error('当前 Go 服务未提供地图设置，请在项目根目录用 make dev 更新服务后重试')
  if (Object.keys(state.settings).length) return state

  // Older clients stored just these two values locally. The server only
  // accepts the migration if another browser hasn't saved preferences first.
  const legacy = legacyPreferences(maps)
  if (!legacy.mode && !legacy.mapId) return state
  await request('settings?initial=1', { method: 'PUT', body: legacy, signal })
  return readState(signal)
}
