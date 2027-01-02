import { computed, inject, onScopeDispose, provide, ref, shallowRef, type InjectionKey } from 'vue'
import { message, request } from './api'
import { useMapSettings } from './maps/useMapSettings'
import { detectDeviceName } from './device'
import { confirmDialog } from './ui/confirm'
import type {
  AuthInfo,
  AccountUser,
  DeviceSession,
  RecentRecord,
  Page,
  Catalog,
  Config,
  Field,
  Mode,
  PlayerProfile,
  Progress,
} from './types'
import { useNote } from './useNote'
import { useResource } from './useResource'

function restoreRoute(hash = '') {
  if (typeof history !== 'undefined')
    history.replaceState(null, '', hash.startsWith('#') ? hash : location.pathname + location.search)
}

type Workspace = {
  mode: Mode
  config: Config
  initial: Progress
  lock: () => void
  reload: (notice?: string) => void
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

  const auth = ref<AuthInfo | undefined>(config.auth)
  const accountEnabled = computed(() => Boolean(auth.value?.accountEnabled))
  const isLoggedIn = computed(() => Boolean(auth.value?.authenticated && auth.value?.user))
  const currentUser = computed(() => auth.value?.user ?? null)
  const authModalOpen = ref(false)
  const authModalMode = ref<'login' | 'register'>('login')
  const accountDrawerOpen = ref(false)
  const lastSyncedAt = ref(Date.now())
  function openAuthModal(next: 'login' | 'register' = 'login') {
    accountDrawerOpen.value = false
    authModalMode.value = next
    authModalOpen.value = true
  }
  function openAccountDrawer() {
    accountDrawerOpen.value = true
  }

  function recordActivity(
    entry: Pick<RecentRecord, 'kind' | 'id' | 'label' | 'sublabel' | 'hash'> & {
      page?: Page
      mapId?: string
      taskId?: string
      taskName?: string
    },
  ) {
    if (entry.hash.length > 300) return
    const { page, mapId, taskId, taskName, ...record } = entry
    const short = (s: string) => Array.from(s).slice(0, 120).join('')
    record.label = short(record.label)
    if (record.sublabel) record.sublabel = short(record.sublabel)
    const context = { mode, at: Date.now(), device: detectDeviceName() }
    const previous = mapSettings.settings.value.recentRecords ?? []
    const recentRecords = [
      { ...record, ...context },
      ...previous.filter((r) => r.kind !== entry.kind || r.id !== entry.id),
    ].slice(0, 20)
    mapSettings.updateSettings({
      ...(page && { lastPage: page }),
      lastHash: entry.hash,
      lastActivity: {
        page,
        hash: entry.hash,
        mapId,
        taskId,
        taskName: taskName && short(taskName),
        ...context,
      },
      recentRecords,
    })
  }
  const completePrerequisites = computed({
    get() {
      const value = mapSettings.settings.value.completePrerequisites
      if (value !== undefined) return value
      try {
        const legacy = localStorage.getItem('complete-prerequisites')
        return legacy === '1' || legacy === 'true'
      } catch {
        return false
      }
    },
    set(value: boolean) {
      mapSettings.updateSettings({ completePrerequisites: value })
      try {
        localStorage.setItem('complete-prerequisites', value ? '1' : '0')
      } catch {
        /* Storage disabled. */
      }
    },
  })

  let syncVersion = 0
  async function syncAccount(silent = false) {
    const blocked = () => memo.dirty.value || mapSettings.hasPending() || (silent && busy.value)
    if (silent && blocked()) return
    const version = ++syncVersion
    async function sync() {
      if (!silent && !(await saveChanges())) return
      const snapshot = mapSettings.settings.value
      const before = progress.value
      const note = memo.note.value
      const [state, info] = await Promise.all([
        request<Progress>('state?mode=' + mode),
        accountEnabled.value ? request<AuthInfo>('auth/me') : undefined,
      ])
      if (
        version !== syncVersion ||
        blocked() ||
        snapshot !== mapSettings.settings.value ||
        note !== memo.note.value ||
        before !== progress.value
      ) {
        if (!silent) notify('本机记录已变化，请重新同步')
        return
      }
      if (info && info.user?.id !== currentUser.value?.id) {
        restoreRoute()
        return reload()
      }
      if (!silent && state.settings.mode && state.settings.mode !== mode) {
        restoreRoute(state.settings.lastHash)
        return reload()
      }
      progress.value = state
      memo.applyRemoteNote(state.memo)
      mapSettings.applyRemoteSettings(state.settings)
      if (info) auth.value = info
      lastSyncedAt.value = Date.now()
      if (!silent) notify('已同步最新记录')
    }
    if (!silent) return exclusive(sync)
    await sync().catch(() => {
      /* Retry on the next visible transition. */
    })
  }
  let hiddenAt: number | undefined
  function visibilityChanged() {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now()
    else if (document.visibilityState === 'visible') {
      const elapsed = hiddenAt === undefined ? 0 : Date.now() - hiddenAt
      hiddenAt = undefined
      if (elapsed >= 20_000 && isLoggedIn.value) void syncAccount(true)
    }
  }
  document.addEventListener('visibilitychange', visibilityChanged)
  onScopeDispose(() => {
    syncVersion++
    document.removeEventListener('visibilitychange', visibilityChanged)
  })

  type Credentials = { username: string; password: string; deviceName: string }
  function accountAction(action: () => Promise<string>) {
    return exclusive(async () => {
      if (!(await saveChanges())) throw new Error(mapSettings.saveError.value || '请先保存备忘录')
      const text = await action()
      authModalOpen.value = accountDrawerOpen.value = false
      restoreRoute()
      notify(text)
      reload(text)
    })
  }
  function loginAccount(payload: Credentials) {
    return accountAction(async () => {
      const res = await request<{ user: AccountUser }>('auth/account-login', {
        method: 'POST',
        body: payload,
      })
      return '已登录 · ' + res.user.displayName
    })
  }
  function registerAccount(payload: Credentials & { displayName?: string; claimLocalData?: boolean }) {
    return accountAction(async () => {
      await request('auth/register', { method: 'POST', body: payload })
      return '账号已创建并登录'
    })
  }
  function logoutAccount() {
    return accountAction(async () => {
      await request('auth/account-logout', { method: 'POST' })
      return '已退出账号'
    })
  }
  async function claimLegacyData() {
    if (
      !(await confirmDialog({
        title: '导入原有记录',
        message: '未登录时的记录将替换当前账号所有模式的个人数据，其他设备也会受到影响。建议先导出备份。',
        danger: true,
        confirmText: '确认导入',
      }))
    )
      return
    return accountAction(async () => {
      await request('auth/claim-legacy', { method: 'POST' })
      return '已将原有记录导入当前账号'
    })
  }
  function updatePassword(currentPassword: string, newPassword: string) {
    return exclusive(async () => {
      await request('auth/password', { method: 'PUT', body: { currentPassword, newPassword } })
      notify('密码已修改，其他设备需重新登录')
    })
  }
  async function loadSessions() {
    const { sessions, ...info } = await request<AuthInfo & { sessions?: DeviceSession[] }>('auth/me')
    if (info.user?.id !== currentUser.value?.id) {
      restoreRoute()
      reload()
      return []
    }
    auth.value = info
    return sessions ?? []
  }
  function revokeDeviceSession(sessionId: string) {
    return request('auth/sessions/' + encodeURIComponent(sessionId), { method: 'DELETE' })
  }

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
  function changeMode(next: Mode, target?: string) {
    if (next !== mode)
      return exclusive(async () => {
        if (!(await saveChanges())) return
        await request('settings', { method: 'PUT', body: { mode: next }, keepalive: true })
        // The map remains interactive while the mode request is in flight.
        // Drain gestures made then before reload disposes the workspace.
        if (await saveChanges()) {
          if (target) restoreRoute(target)
          reload()
        }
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
    auth,
    accountEnabled,
    isLoggedIn,
    currentUser,
    authModalOpen,
    authModalMode,
    accountDrawerOpen,
    openAuthModal,
    openAccountDrawer,
    recordActivity,
    completePrerequisites,
    lastSyncedAt,
    syncAccount,
    loginAccount,
    registerAccount,
    logoutAccount,
    claimLegacyData,
    updatePassword,
    loadSessions,
    revokeDeviceSession,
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
