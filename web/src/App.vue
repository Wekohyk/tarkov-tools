<script setup lang="ts">
import ConfirmDialog from './ui/ConfirmDialog.vue'
import UiButton from './ui/UiButton.vue'
import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { storageMode, checkDevServer, message, request } from './api'
import { loadState } from './loadState'
import type { Config, Progress } from './types'
import LoginGate from './LoginGate.vue'
import Workspace from './Workspace.vue'
import EmptyState from './ui/EmptyState.vue'

const config = shallowRef<Config>()
const initial = shallowRef<Progress>()
const mode = computed(() => initial.value?.settings.mode ?? 'regular')
const login = ref(false)
const error = ref('')
let active: AbortController | undefined

const notice = ref('')
async function start(text = '') {
  notice.value = text
  active?.abort()
  active = new AbortController()
  const { signal } = active
  error.value = ''
  login.value = false
  initial.value = undefined
  try {
    if (import.meta.env.DEV && storageMode === 'go') await checkDevServer(signal)
    const settings = await request<Config>('config', { signal })
    if (signal.aborted) return
    config.value = settings
    const state = await loadState(settings.maps, signal)
    if (!signal.aborted) initial.value = state
  } catch (e) {
    if (!signal.aborted) error.value = message(e)
  }
}
function lock() {
  active?.abort()
  login.value = true
  config.value = undefined
  initial.value = undefined
  document.title = '塔科夫工具箱'
}
window.addEventListener('session-expired', lock)
onScopeDispose(() => {
  active?.abort()
  window.removeEventListener('session-expired', lock)
})
void start()
</script>

<template>
  <LoginGate v-if="login" @success="start" />
  <Workspace
    v-else-if="config && initial"
    :key="mode"
    :mode="mode"
    :config="config"
    :initial="initial"
    :notice="notice"
    @lock="lock"
    @reload="start"
  />
  <main v-else class="gate">
    <EmptyState :loading="!error" :text="error || (config ? '正在读取个人资料…' : '正在打开工具箱…')">
      <UiButton v-if="error" @click="start()">重试</UiButton>
    </EmptyState>
  </main>
  <ConfirmDialog />
</template>
