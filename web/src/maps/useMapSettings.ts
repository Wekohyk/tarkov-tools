import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { message, request } from '../api'
import type { MapSpec, MapView, Settings, Style, Viewport, Visibility } from '../types'
import { selection } from './atlas'
import { safeViewport } from './geometry'
import type { MapResult } from './search'

const defaults: Visibility = {
  extract: true,
  transit: true,
  lock: false,
  switch: false,
  task: false,
  pin: true,
}

// Changes are sparse, including individual visibility switches. Retain edits to
// other maps when switching before the debounce expires or retrying a failed PUT.
function merge(previous: Settings | undefined, update: Settings): Settings {
  // Activity and recent records are whole snapshots. Only map views use sparse patches.
  const result = { ...previous, ...update }
  if (update.maps) {
    result.maps = { ...previous?.maps }
    for (const [id, patch] of Object.entries(update.maps)) {
      const before = previous?.maps?.[id]
      const view = { ...before, ...patch }
      if (patch.visible) view.visible = { ...before?.visible, ...patch.visible }
      result.maps[id] = view
    }
  }
  return result
}

export function useMapSettings(maps: MapSpec[], initial: Settings) {
  const settings = shallowRef(initial)
  const map = computed(() => maps.find((m) => m.id === settings.value.mapId) ?? maps[0])
  const view = computed(() => settings.value.maps?.[map.value.id])
  const switches = computed(() => view.value?.visible)
  const selected = computed(() => selection(map.value, view.value?.style, view.value?.layerId))
  const styleId = computed(() => selected.value.style)
  const floor = computed(() => selected.value.layerId)
  const base = computed(() => map.value.styles[styleId.value]!)
  const viewport = computed(() => safeViewport(view.value?.viewport))
  const taskId = computed(() => view.value?.taskId ?? '')
  const saveError = ref('')
  const page = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
  let revision = 0
  let pending: Settings | undefined
  let sending: Settings | undefined
  let saving: Promise<boolean> | undefined
  let timer: number | undefined

  async function write(batch: Settings) {
    sending = batch
    pending = undefined
    try {
      await request('settings', {
        method: 'PUT',
        body: batch,
        keepalive: true,
        headers: { 'X-Settings-Revision': page + ':' + ++revision },
      })
      if (sending === batch) saveError.value = ''
      return true
    } catch (e) {
      if (sending !== batch) return true
      pending = merge(batch, pending ?? {})
      saveError.value = message(e)
      return false
    } finally {
      if (sending === batch) {
        sending = undefined
        saving = undefined
      }
    }
  }

  // Explicit flushes drain edits made during a request. A background save
  // leaves any new gesture on its own debounce timer.
  async function flush(drain: boolean) {
    while (pending || saving) {
      window.clearTimeout(timer)
      timer = undefined
      if (!saving && pending) saving = write(pending)
      if (!(await saving)) return false
      if (!drain && timer !== undefined) break
    }
    return true
  }
  const saveSettings = () => flush(true)

  function change(patch: Settings) {
    settings.value = merge(settings.value, patch)
    pending = merge(pending, patch)
    window.clearTimeout(timer)
    timer = window.setTimeout(() => flush(false), 400)
  }
  function edit(patch: MapView) {
    const mapId = map.value.id
    change({ mapId, maps: { [mapId]: patch } })
  }
  const hidden = computed({
    get: () => settings.value.panelHidden ?? false,
    set: (panelHidden: boolean) => change({ panelHidden }),
  })
  const showLandmarks = computed({
    get: () => view.value?.showLandmarks ?? true,
    set: (value: boolean) => {
      if (value !== showLandmarks.value) edit({ showLandmarks: value })
    },
  })
  const enhanceMap = computed({
    get: () => view.value?.enhanceMap ?? false,
    set: (value: boolean) => {
      if (value !== enhanceMap.value) edit({ enhanceMap: value })
    },
  })
  const visible = computed({
    get: (): Visibility => ({ ...defaults, ...switches.value }),
    set: (next: Visibility) => {
      const diff: Partial<Visibility> = {}
      for (const key of Object.keys(defaults) as (keyof Visibility)[]) {
        if (next[key] !== visible.value[key]) diff[key] = next[key]
      }
      if (Object.keys(diff).length) edit({ visible: diff, ...(diff.task === false && { taskId: '' }) })
    },
  })

  function chooseMap(id: string) {
    if (id !== map.value.id && maps.some((m) => m.id === id)) change({ mapId: id })
  }
  function chooseBase(style: Style, layerId?: string) {
    const next = selection(map.value, style, layerId)
    if (next.style === styleId.value && next.layerId === floor.value) return
    // Only transparent floors share their base image's coordinate system.
    const resetView = next.style !== styleId.value || next.style === '3d'
    edit({ ...next, taskId: '', ...(resetView && { viewport: safeViewport() }) })
  }
  function setViewport(value: Viewport) {
    edit({ viewport: safeViewport(value) })
  }
  function selectTask(id: string) {
    if (taskId.value !== id) edit({ taskId: id })
  }
  function openResult(result: MapResult) {
    chooseBase(result.style, result.layerId)
    if (result.kind === 'landmark') {
      showLandmarks.value = true
      selectTask('')
    } else {
      visible.value = { ...visible.value, [result.point.type]: true }
      selectTask(result.point.taskId ?? '')
    }
  }
  function openLink(params: URLSearchParams) {
    const id = params.get('map')
    if (!id || !maps.some((m) => m.id === id)) return
    chooseMap(id)
    const task = params.get('task')
    if (params.has('floor') || task) chooseBase('2d', params.get('floor') ?? undefined)
    if (!task || !/^[a-zA-Z0-9_:.|/-]{1,300}$/.test(task)) return
    visible.value = { ...visible.value, task: true }
    selectTask(task)
    return task
  }

  function flushPending() {
    if (pending) void saveSettings()
  }
  function leave() {
    if (!pending || !sending) return flushPending()
    // A departing page cannot wait for the previous response. Send one
    // superseding revision with both batches before execution is suspended.
    window.clearTimeout(timer)
    saving = write(merge(sending, pending))
  }
  function visibilityChanged() {
    if (document.visibilityState === 'hidden') flushPending()
  }
  window.addEventListener('pagehide', leave)
  window.addEventListener('online', flushPending)
  document.addEventListener('visibilitychange', visibilityChanged)
  onScopeDispose(() => {
    window.removeEventListener('pagehide', leave)
    window.removeEventListener('online', flushPending)
    document.removeEventListener('visibilitychange', visibilityChanged)
    window.clearTimeout(timer)
  })
  const hasPending = () => Boolean(pending || sending)
  function applyRemoteSettings(next: Settings) {
    if (!hasPending()) settings.value = next
  }
  return {
    settings: computed(() => settings.value),
    updateSettings: change,
    applyRemoteSettings,
    hasPending,
    map,
    styleId,
    base,
    floor,
    viewport,
    hidden,
    visible,
    showLandmarks,
    enhanceMap,
    taskId,
    chooseMap,
    chooseBase,
    setViewport,
    selectTask,
    openResult,
    openLink,
    saveSettings,
    saveError,
  }
}
