import { onScopeDispose, ref, shallowRef } from 'vue'
import { message } from './api'

// Catalog and guide payloads are immutable snapshots. Keep stale data usable
// during a refresh, and never let an older response overwrite a newer one.
export function useResource<T>(load: (signal: AbortSignal, force: boolean) => Promise<T>) {
  const data = shallowRef<T>()
  const pending = ref(false)
  const error = ref('')
  let active: AbortController | undefined

  async function reload(force = false) {
    active?.abort()
    active = new AbortController()
    const { signal } = active
    pending.value = true
    error.value = ''
    try {
      const result = await load(signal, force)
      if (!signal.aborted) {
        data.value = result
        return result
      }
    } catch (e) {
      if (!signal.aborted) error.value = message(e)
    } finally {
      if (!signal.aborted) pending.value = false
    }
  }
  onScopeDispose(() => active?.abort())
  void reload()
  return { data, pending, error, reload }
}
