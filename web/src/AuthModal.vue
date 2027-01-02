<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { User, Laptop, LockKeyhole } from '@lucide/vue'
import { detectDeviceName } from './device'
import { useSession } from './session'
import Modal from './ui/Modal.vue'
import Segments from './ui/Segments.vue'
import TextInput from './ui/TextInput.vue'
import Checkbox from './ui/Checkbox.vue'
import UiButton from './ui/UiButton.vue'

const { auth, authModalOpen, authModalMode, loginAccount, registerAccount, busy, toast } = useSession()
const register = computed(() => authModalMode.value === 'register')
const username = ref('')
const displayName = ref('')
const password = ref('')
const repeat = ref('')
const deviceName = ref(detectDeviceName())
const claimLocalData = ref(true)
const error = ref('')
watch(register, () => {
  password.value = repeat.value = error.value = ''
})
async function submit() {
  if (busy.value) return
  const payload = {
    username: username.value.trim(),
    password: password.value,
    deviceName: deviceName.value.trim() || detectDeviceName(),
  }
  if (!payload.username || !password.value) return (error.value = '请输入用户名和密码')
  if (register.value) {
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/i.test(payload.username))
      return (error.value = '用户名须以字母或数字开头，共 3–32 位，仅支持字母、数字和 ._-')
    if (Array.from(password.value).length < 6 || Array.from(password.value).length > 128)
      return (error.value = '密码需为 6–128 位')
    if (repeat.value !== password.value) return (error.value = '两次输入的密码不一致')
  }
  error.value = ''
  const ok = register.value
    ? await registerAccount({
        ...payload,
        displayName: displayName.value.trim() || undefined,
        claimLocalData: Boolean(auth.value?.hasLegacyData && claimLocalData.value),
      })
    : await loginAccount(payload)
  if (!ok) error.value = toast.value
}
</script>

<template>
  <Modal title="账号与同步" @close="!busy && (authModalOpen = false)">
    <Segments
      v-model="authModalMode"
      label="账号操作"
      :options="{ login: '登录账号', register: '注册新账号' }"
      :disabled="busy"
    />
    <form novalidate class="grid gap-14px mt-18px text-13px" @submit.prevent="submit">
      <div>
        用户名<TextInput
          class="mt-6px"
          v-model="username"
          aria-label="用户名"
          autocomplete="username"
          :maxlength="32"
        >
          <template #prefix><User :size="16" /></template
        ></TextInput>
        <small v-if="register" class="text-muted">3–32 位字母、数字或 ._-，以字母或数字开头</small>
      </div>
      <div v-if="register">
        显示名称<TextInput
          class="mt-6px"
          v-model="displayName"
          aria-label="显示名称"
          placeholder="选填，默认与用户名相同"
          :maxlength="32"
        />
      </div>
      <div>
        密码<TextInput
          :key="authModalMode"
          class="mt-6px"
          v-model="password"
          type="password"
          aria-label="密码"
          :placeholder="register ? '至少 6 位' : ''"
          :autocomplete="register ? 'new-password' : 'current-password'"
        >
          <template #prefix><LockKeyhole :size="16" /></template
        ></TextInput>
      </div>
      <div v-if="register">
        确认密码<TextInput
          class="mt-6px"
          v-model="repeat"
          type="password"
          aria-label="确认密码"
          autocomplete="new-password"
        />
      </div>
      <div>
        设备名称<TextInput
          class="mt-6px"
          v-model="deviceName"
          aria-label="设备名称"
          :maxlength="80"
          placeholder="例如：公司电脑 · Chrome"
        >
          <template #prefix><Laptop :size="16" /></template
        ></TextInput>
      </div>
      <Checkbox
        v-if="register && auth?.hasLegacyData"
        v-model="claimLocalData"
        label="同时导入当前未登录状态的进度、备忘和地图标记"
      />
      <p v-if="error" role="alert" class="text-negative">{{ error }}</p>
      <UiButton type="submit" variant="primary" :loading="busy">{{
        register ? '创建账号并登录' : '登录并同步记录'
      }}</UiButton>
    </form>
  </Modal>
</template>
