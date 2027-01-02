import { computed, onScopeDispose, ref } from 'vue'
import { message, request } from './api'

type SaveStatus = '已保存' | '保存中…' | '等待保存' | '保存失败'

export function useNote(initial: string, notify: (text: string) => void) {
  const note = ref(initial)
  const saveStatus = ref<SaveStatus>('已保存')
  let saved = initial
  let timer: number | undefined
  let queue = Promise.resolve(true)

  function saveNote() {
    window.clearTimeout(timer)
    // A mode switch or logout can unmount this workspace as soon as we
    // resolve. Include edits made during an earlier PUT before returning.
    queue = queue.then(async () => {
      try {
        while (note.value !== saved) {
          const content = note.value
          saveStatus.value = '保存中…'
          await request('memo', { method: 'PUT', body: { content }, keepalive: true })
          saved = content
        }
        saveStatus.value = '已保存'
        return true
      } catch (e) {
        saveStatus.value = '保存失败'
        notify(message(e))
        return false
      }
    })
    return queue
  }

  function editNote(text: string) {
    note.value = Array.from(text).slice(0, 4000).join('')
    saveStatus.value = '等待保存'
    window.clearTimeout(timer)
    timer = window.setTimeout(saveNote, 550)
    return note.value
  }
  function flush() {
    if (note.value !== saved) void saveNote()
  }
  window.addEventListener('pagehide', flush)
  onScopeDispose(() => {
    window.removeEventListener('pagehide', flush)
    window.clearTimeout(timer)
  })
  const dirty = computed(() => saveStatus.value !== '已保存')
  function applyRemoteNote(content: string) {
    if (!dirty.value) note.value = saved = content
  }
  return { note, editNote, saveStatus, saveNote, dirty, applyRemoteNote }
}
