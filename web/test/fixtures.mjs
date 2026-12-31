import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

export async function testVite(t, configFile, plugins = [], mode) {
  const cacheDir = await mkdtemp(join(tmpdir(), 'toolbox-vite-'))
  const vite = await createServer({
    configFile,
    mode,
    plugins,
    root: fileURLToPath(new URL('../', import.meta.url)),
    cacheDir,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  t.after(async () => {
    await vite.close()
    await rm(cacheDir, { recursive: true, force: true })
  })
  return vite
}

export function mockWindow(t) {
  const previous = globalThis.window
  globalThis.window = Object.assign(new EventTarget(), { clearTimeout, setTimeout })
  t.after(() => {
    if (previous === undefined) delete globalThis.window
    else globalThis.window = previous
  })
}

export const defaultProfile = {
  level: 1,
  faction: 'USEC',
  edition: 'standard',
  prestige: 0,
  repOverrides: {},
}
export function taskFixture(id, overrides = {}) {
  return {
    id,
    name: id,
    english: id,
    trader: { id: 'therapist', name: '医生', english: 'Therapist' },
    maps: [],
    level: 1,
    experience: 0,
    stage: 's0a',
    stageOrder: 1,
    faction: 'Any',
    kappa: false,
    lightkeeper: false,
    restartable: false,
    objectives: [],
    keys: [],
    rewards: [],
    wiki: '',
    prerequisites: [],
    traderRequirements: [],
    failOnTasks: [],
    otherRequirements: [],
    standingRewards: [],
    ...overrides,
  }
}
