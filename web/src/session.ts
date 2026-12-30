import { computed, inject, onScopeDispose, provide, ref, shallowRef, type InjectionKey } from 'vue'
import { message, request } from './api'
import { useMapSettings } from './maps/useMapSettings'
import type { Catalog, Config, Field, Mode, PlayerProfile, Progress } from './types'
import { useNote } from './useNote'
import { useResource } from './useResource'

type Workspace = {
  mode: Mode
  config: Config
  initial: Progress
  lock: () => void
  reload: () => void
}

const key: InjectionKey<ReturnType<typeof createSession>> = Symbol('workspace')

export function createSession({ mode, config, initial, lock, reload }: Workspace) {
  const progress = shallowRef(initial)
  const busy = ref(false)
  const toast = ref('')
  let timer: number | undefined
  function notify(text: string) {
    window.clearTimeout(timer)
    toast.value = text
    if (text)
      timer = window.setTimeout(() => {
        toast.value = ''
      }, 3400)
  }
  onScopeDispose(() => window.clearTimeout(timer))
  const memo = useNote(initial.memo, notify)
  const mapSettings = useMapSettings(config.maps, initial.settings)

  async function saveChanges() {
    return (await memo.saveNote()) && (await mapSettings.saveSettings())
  }

  const {
    data: catalog,
    pending,
    error,
    reload: fetchCatalog,
  } = useResource((signal, force) =>
    request<Catalog>((force ? 'refresh' : 'catalog') + '?mode=' + mode, {
      method: force ? 'POST' : 'GET',
      signal,
    }),
  )
  const issues = computed(() => {
    if (error.value || !catalog.value || pending.value) return error.value
    const { missing, stale, issues } = catalog.value
    const failed = missing.length ? missing : stale
    if (!failed.length) return ''
    const resource = failed.includes(mode + '/items') ? mode + '/items' : failed[0]
    return [
      missing.length && missing.length + ' 项资料未加载',
      stale.length && stale.length + ' 项资料使用旧缓存',
      'json.tarkov.dev/' + resource,
      issues?.[resource],
    ]
      .filter(Boolean)
      .join('，')
  })
  async function refresh() {
    if (pending.value) return
    const data = await fetchCatalog(true)
    if (data && !data.missing.length && !data.stale.length) notify('公开资料已更新')
  }

  async function exclusive(action: () => Promise<void>) {
    if (busy.value) return false
    busy.value = true
    try {
      await action()
      return true
    } catch (e) {
      notify(message(e))
      return false
    } finally {
      busy.value = false
    }
  }
  function mutate(path: string, method: string, body?: unknown) {
    return exclusive(async () => {
      await request(path + '?mode=' + mode, { method, body })
      progress.value = await request<Progress>('state?mode=' + mode)
    })
  }
  function setValue(kind: Field, id: string, value: number, auto = false) {
    return mutate(kind + '/' + encodeURIComponent(id), 'PUT', { value, auto })
  }
  function saveProfile(profile: PlayerProfile) {
    return mutate('profile', 'PUT', profile)
  }
  function setTaskStatus(id: string, value: number, opts?: { auto?: boolean; failMutex?: boolean }) {
    return mutate('tasks/' + encodeURIComponent(id), 'PUT', {
      value,
      auto: Boolean(opts?.auto),
      failMutex: Boolean(opts?.failMutex),
    })
  }
  async function saveMemoItem(id: string, count: number, add = false) {
    const items = progress.value.memoItems
    const current = items[id] ?? 0
    if (add && !current && Object.keys(items).length >= 100) {
      notify('当前模式已记录 100 种物品，请先移除一种')
      return false
    }
    if (add && current + count > 9999) {
      notify('已记录 ' + current + ' 件，每种物品最多 9,999 件')
      return false
    }
    return mutate('memo/items/' + encodeURIComponent(id), add ? 'POST' : 'PUT', { count })
  }
  function changeMode(next: Mode) {
    if (next !== mode)
      return exclusive(async () => {
        if (!(await saveChanges())) return
        await request('settings', { method: 'PUT', body: { mode: next }, keepalive: true })
        // The map remains interactive while the mode request is in flight.
        // Drain gestures made then before reload disposes the workspace.
        if (await saveChanges()) reload()
      })
  }
  function logout() {
    void exclusive(async () => {
      if (!(await saveChanges())) return
      await request('auth/logout', { method: 'POST' })
      lock()
    })
  }

  return {
    config,
    mode,
    mapSettings,
    saveChanges,
    changeMode,
    logout,
    reload,
    progress,
    busy,
    mutate,
    setValue,
    saveProfile,
    setTaskStatus,
    saveMemoItem,
    exclusive,
    catalog,
    pending,
    issues,
    refresh,
    toast,
    notify,
    ...memo,
  }
}

export function provideSession(workspace: Workspace) {
  const session = createSession(workspace)
  provide(key, session)
  return session
}

export function useSession() {
  const session = inject(key)
  if (!session) throw new Error('缺少工作区')
  return session
}
