<script setup lang="ts">
import { ref } from 'vue'
import { ChevronRight, KeyRound } from '@lucide/vue'
import { isCloudD1, message, request } from './api'
import Brand from './ui/Brand.vue'

const emit = defineEmits<{ success: [] }>()
const error = ref('')
const token = ref('')
const busy = ref(false)

async function login() {
  if (busy.value || !token.value) return
  busy.value = true
  error.value = ''
  try {
    await request('auth/login', { method: 'POST', body: { token: token.value } })
    token.value = ''
    emit('success')
  } catch (e) {
    error.value = message(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="gate h-dvh overflow-auto bg-[radial-gradient(ellipse_at_50%_0,#293132,transparent_65%)]">
    <form
      class="surface grid gap-14px p-24px md:p-32px w-full max-w-396px [overflow-wrap:anywhere]"
      @submit.prevent="login"
    >
      <Brand class="mb-26px" />
      <h1 class="text-21px">访问个人资料</h1>
      <p class="text-13px text-muted">
        {{
          isCloudD1 ? '输入此工具箱在 Cloudflare Worker 中设置的访问令牌。' : '输入启动服务时设置的访问令牌。'
        }}
      </p>
      <label class="input-frame">
        <KeyRound :size="17" />
        <input
          v-model="token"
          class="plain-input"
          type="password"
          aria-label="访问令牌"
          placeholder="访问令牌"
          autocomplete="current-password"
          required
        />
      </label>
      <p v-if="error" role="alert" class="text-13px text-negative">{{ error }}</p>
      <button class="btn-primary" :disabled="busy || !token">
        {{ busy ? '登录中…' : '进入工具箱' }}
        <ChevronRight :size="17" />
      </button>
    </form>
  </main>
</template>
