<script setup lang="ts">
import FilePicker from './ui/FilePicker.vue'
import UiButton from './ui/UiButton.vue'
import { confirmDialog, alertDialog } from './ui/confirm'
import Collapse from './ui/Collapse.vue'
import TextInput from './ui/TextInput.vue'
import { relativeTime } from './device'
import { computed, ref, onMounted, watch } from 'vue'
import {
  CloudSync,
  Database,
  Download,
  HardDrive,
  LockKeyhole,
  LogOut,
  ShieldCheck,
  Upload,
  Wifi,
} from '@lucide/vue'
import noticeURL from '../../THIRD_PARTY_NOTICES.md?url'
import { isCloudD1, isStatic, message, request } from './api'
import { localBackupKey } from './personal'
import { useSession } from './session'
import { modes, type DeviceSession } from './types'
import CacheControl from './ui/CacheControl.vue'
import DetailSection from './ui/DetailSection.vue'
import Heading from './ui/Heading.vue'
import Segments from './ui/Segments.vue'

const {
  accountEnabled,
  isLoggedIn,
  currentUser,
  auth,
  openAuthModal,
  openAccountDrawer,
  lastSyncedAt,
  syncAccount,
  logoutAccount,
  claimLegacyData,
  loadSessions,
  revokeDeviceSession,
  updatePassword,
  toast,
  notify,
  config,
  mode,
  changeMode,
  catalog,
  saveChanges,
  logout,
  reload,
  busy,
  exclusive,
} = useSession()
const resources = computed(() => (catalog.value ? [...catalog.value.missing, ...catalog.value.stale] : []))

const devices = ref<DeviceSession[]>([])
const loading = ref(false)
const deviceError = ref('')
const passwordError = ref('')
const current = ref('')
const next = ref('')
const repeat = ref('')
let deviceRequest = 0
async function refreshDevices() {
  if (!isLoggedIn.value) return
  const version = ++deviceRequest
  loading.value = true
  deviceError.value = ''
  try {
    const list = await loadSessions()
    if (version === deviceRequest) devices.value = list
  } catch (e) {
    if (version === deviceRequest) deviceError.value = message(e)
  } finally {
    if (version === deviceRequest) loading.value = false
  }
}
onMounted(refreshDevices)
watch(lastSyncedAt, refreshDevices)
async function removeDevice(device: DeviceSession) {
  if (
    device.current ||
    !(await confirmDialog({
      title: '下线设备',
      message: '确认将「' + device.deviceName + '」下线？该设备需要重新登录。',
      danger: true,
      confirmText: '下线',
    }))
  )
    return
  await exclusive(async () => {
    await revokeDeviceSession(device.id)
    await refreshDevices()
  })
}
async function changePassword() {
  if (busy.value) return
  if (!current.value) return (passwordError.value = '请输入当前密码')
  if (Array.from(next.value).length < 6 || Array.from(next.value).length > 128)
    return (passwordError.value = '新密码需为 6–128 位')
  if (next.value !== repeat.value) return (passwordError.value = '两次输入的密码不一致')
  if (!(await updatePassword(current.value, next.value))) return (passwordError.value = toast.value)
  current.value = next.value = repeat.value = passwordError.value = ''
  await refreshDevices()
}

function hasLegacyBackup() {
  try {
    return localStorage.getItem(localBackupKey) !== null
  } catch {
    return false
  }
}
const showMigration = isCloudD1 && hasLegacyBackup()

function syncCloud() {
  return exclusive(async () => {
    if (await saveChanges()) reload()
  })
}

function backup() {
  return exclusive(async () => {
    if (!(await saveChanges())) return
    const data = await request<unknown>('backup/export')
    const file = new Blob([JSON.stringify(data)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(file)
    a.download = 'tarkov-toolbox.json'
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  })
}
async function importBackup(content: string, prompt: string) {
  let data
  try {
    data = JSON.parse(content)
  } catch {
    throw new Error('JSON 文件格式不正确')
  }
  if (data?.version !== 1 || !data?.modes) throw new Error('请选择本工具导出的 JSON 备份')
  if (
    !(await confirmDialog({
      title: '导入个人资料',
      message: prompt,
      danger: true,
      confirmText: '确认导入',
    })) ||
    !(await saveChanges())
  )
    return
  await request('backup/import', { method: 'POST', body: data })
  await alertDialog({ title: '导入完成', message: '已导入个人资料' })
  reload()
}
function migrate() {
  return exclusive(async () => {
    const content = localStorage.getItem(localBackupKey)
    if (content === null) throw new Error('未找到本机旧数据')
    if (new Blob([content]).size > 16 * 1024 * 1024) throw new Error('备份不能超过 16 MB')
    await importBackup(
      content,
      '将用本机旧数据替换云端 D1 中所有模式的个人记录、备忘、标记和备份中的地图设置。其他设备也会受到影响，本机原数据会保留。建议先导出云端备份。确定继续？',
    )
  })
}
function restore(file: File) {
  return exclusive(async () => {
    await importBackup(
      await file.text(),
      '导入将替换全部模式的进度、库存、清单、备忘、地图标记及备份中的地图设置。建议先导出当前数据。确定继续？',
    )
  })
}
</script>

<template>
  <Heading title="设置与数据" />
  <div class="grid grid-cols-1 md:grid-cols-2 gap-14px md:gap-16px">
    <article class="panel md:col-span-2">
      <h2 class="panel-title mb-16px"><CloudSync :size="19" class="text-amber" />账号与多设备同步</h2>
      <template v-if="isStatic || !accountEnabled">
        <p class="panel-text">记录保存在当前浏览器，部署 Go 服务或 Cloudflare D1 后可使用跨设备同步。</p>
        <UiButton @click="openAccountDrawer">查看最近记录</UiButton>
      </template>
      <template v-else-if="!isLoggedIn">
        <p class="panel-text">当前为游客模式 · 登录账号后可在不同设备同步进度与上次记录</p>
        <div class="align-row">
          <UiButton variant="primary" @click="openAuthModal()">登录账号</UiButton
          ><UiButton @click="openAuthModal('register')">注册新账号</UiButton>
        </div>
      </template>
      <template v-else>
        <div class="between flex-wrap gap-12px">
          <div class="[overflow-wrap:anywhere]">
            <strong>{{ currentUser?.displayName }}</strong>
            <span class="text-muted">@{{ currentUser?.username }}</span>
            <p class="caption mt-6px">上次同步 · {{ relativeTime(lastSyncedAt) }}</p>
          </div>
          <div class="align-row flex-wrap">
            <UiButton variant="primary" :disabled="busy" @click="syncAccount()">立即同步</UiButton>
            <UiButton variant="danger" :disabled="busy" @click="logoutAccount">退出账号</UiButton>
          </div>
        </div>
        <UiButton v-if="auth?.hasLegacyData" class="mt-14px" :disabled="busy" @click="claimLegacyData"
          >导入原有未登录数据到当前账号</UiButton
        >
        <DetailSection title="已登录设备">
          <p v-if="loading" class="caption">正在读取设备…</p>
          <div v-else-if="deviceError" role="alert" class="align-row text-negative">
            {{ deviceError }}<UiButton @click="refreshDevices">重试</UiButton>
          </div>
          <div
            v-for="device in devices"
            :key="device.id"
            class="between py-10px border-b border-edge gap-12px"
          >
            <div class="text-14px [overflow-wrap:anywhere]">
              {{ device.deviceName }} <span v-if="device.current" class="badge text-amber">当前设备</span>
              <p class="caption mt-5px">最近活跃 · {{ relativeTime(device.lastSeenAt) }}</p>
            </div>
            <UiButton
              v-if="!device.current"
              :disabled="busy || loading"
              variant="danger"
              @click="removeDevice(device)"
              >下线</UiButton
            >
          </div>
        </DetailSection>
        <Collapse title="修改密码">
          <form class="grid gap-12px pt-16px max-w-400px" novalidate @submit.prevent="changePassword">
            <TextInput
              v-model="current"
              type="password"
              autocomplete="current-password"
              aria-label="当前密码"
              placeholder="当前密码"
            />
            <TextInput
              v-model="next"
              type="password"
              autocomplete="new-password"
              aria-label="新密码"
              placeholder="新密码（至少 6 位）"
            />
            <TextInput
              v-model="repeat"
              type="password"
              autocomplete="new-password"
              aria-label="确认密码"
              placeholder="确认密码"
            />
            <p v-if="passwordError" class="text-negative" role="alert">{{ passwordError }}</p>
            <UiButton variant="primary" type="submit" :disabled="busy">更新密码</UiButton>
          </form>
        </Collapse>
      </template>
    </article>
    <article class="panel">
      <h2 class="panel-title mb-24px">
        <Database :size="19" class="text-amber" />
        公开资料
      </h2>
      <DetailSection title="当前模式">
        <Segments
          class="max-w-335px"
          :model-value="mode"
          :options="modes"
          :disabled="busy"
          label="设置数据模式"
          @update:model-value="changeMode"
        />
        <p class="panel-text">各模式独立保存任务、设施、库存、清单和物品备忘。</p>
      </DetailSection>
      <DetailSection title="行情与任务缓存">
        <CacheControl />
        <p class="panel-text">公开资料缓存在本机 12 小时。更新失败时保留已有数据。</p>
        <p class="panel-text">Wiki 攻略按任务读取并缓存 24 小时，可在任务详情中单独刷新。</p>
        <p v-for="key in resources" :key="key" class="panel-text text-amber [overflow-wrap:anywhere]">
          {{ catalog?.missing.includes(key) ? '暂时缺失' : '沿用旧缓存' }} · {{ key }}
          {{ catalog?.issues?.[key] }}
        </p>
      </DetailSection>
    </article>
    <article class="panel">
      <h2 class="panel-title mb-24px">
        <Wifi :size="19" class="text-amber" />
        访问与连接
      </h2>
      <DetailSection v-if="isStatic" title="本地存储模式（纯静态版）">
        <p class="panel-text">个人数据保存在当前浏览器的 localStorage 中，行情与攻略也缓存在浏览器本地。</p>
        <p class="panel-text">清除网站数据前请导出 JSON 备份。换设备、浏览器或域名后，导入备份即可迁移。</p>
      </DetailSection>
      <DetailSection v-else-if="isCloudD1" title="Cloudflare D1 云端同步">
        <div class="between flex-wrap">
          <span class="caption">多设备云端同步已启用 · Cloudflare D1</span>
          <UiButton :disabled="busy" @click="syncCloud">
            <CloudSync :size="15" />
            立即同步云端
          </UiButton>
        </div>
        <p class="panel-text">修改会自动保存到云端。其他设备有更新时，点击同步即可读取最新进度。</p>
      </DetailSection>
      <DetailSection v-else title="服务地址">
        <div class="grid gap-6px text-[#dce4df] text-13px [overflow-wrap:anywhere]">
          <code v-for="url in config.urls" :key="url" class="digits">{{ url }}</code>
        </div>
        <p class="panel-text">同一服务的访客共享个人数据。仅在可信局域网使用，普通 HTTP 连接不会加密传输。</p>
      </DetailSection>
      <DetailSection v-if="!isStatic" title="访问令牌">
        <div class="between flex-wrap">
          <span class="caption">
            <LockKeyhole :size="15" />
            {{ config.protected ? '已登录 · 令牌保护已启用' : '当前未启用' }}
          </span>
          <UiButton v-if="config.protected" :disabled="busy" @click="logout">
            <LogOut :size="15" />
            退出登录
          </UiButton>
        </div>
        <p v-if="isCloudD1 && !config.protected" class="panel-text">
          任何能访问此站点的人都能读写个人数据。建议在 Cloudflare Worker 中添加
          <code class="digits">TOOLBOX_TOKEN</code> Secret，开启登录保护。
        </p>
        <p v-else-if="!config.protected" class="panel-text">
          启动时添加
          <code class="digits">--token</code>
          参数可要求访客登录。
        </p>
      </DetailSection>
    </article>
    <article class="panel">
      <h2 class="panel-title mb-24px">
        <HardDrive :size="19" class="text-amber" />
        个人数据备份
      </h2>
      <p class="panel-text">
        备份包含所有模式的进度、清单、库存、备忘、地图设置和标记。导入会替换当前个人数据，旧备份没有的地图设置会保留。
      </p>
      <div class="align-row flex-wrap">
        <UiButton variant="primary" :disabled="busy" @click="backup">
          <Download :size="15" />
          导出 JSON
        </UiButton>
        <FilePicker
          accept=".json,application/json"
          :max-bytes="16 * 1024 * 1024"
          :disabled="busy"
          @select="restore"
          @error="notify"
          ><Upload :size="15" />导入备份</FilePicker
        >
        <UiButton v-if="showMigration" :disabled="busy" @click="migrate">
          <CloudSync :size="15" />
          将本机旧数据导入云端 D1
        </UiButton>
      </div>
    </article>
    <article class="panel">
      <h2 class="panel-title mb-24px">
        <ShieldCheck :size="19" class="text-amber" />
        使用说明
      </h2>
      <p class="panel-text">
        这是独立的非官方网页资料手册，仅展示内置资料、公开数据以及你手动录入的内容，与游戏没有交互。资料可能随版本变化，请以游戏内说明和官方规则为准。
      </p>
      <p class="panel-text">
        地图、中文地标和配方可离线查看。公开资料来自
        <a href="https://tarkov.dev/" target="_blank" rel="noreferrer">tarkov.dev</a>。360 个地标中有 303
        个取自
        <a
          href="https://github.com/the-hideout/tarkov-dev/blob/c8d6b092b3d5ce984eada66be4f48d8e52358668/src/data/maps.json"
          target="_blank"
          rel="noreferrer"
          >maps.json</a
        >（MIT），其余根据公开地图和任务坐标补充。
      </p>
      <p class="panel-text">
        部分二维图和楼层图由
        <a href="https://github.com/the-hideout/tarkov-dev-svg-maps" target="_blank" rel="noreferrer">
          The Hideout
        </a>
        提供。23 张 3D 地图和标注参考图来自
        <a href="https://reemr.se/" target="_blank" rel="noreferrer">RE3MR</a>，中文版本由
        KevinDev、RainbowFox 和 TarkovBox 汉化。这些地图采用
        <a
          class="whitespace-nowrap"
          href="https://creativecommons.org/licenses/by-nc-sa/4.0/"
          target="_blank"
          rel="noreferrer"
          >CC BY-NC-SA 4.0 许可协议</a
        >。
      </p>
      <p class="panel-text">
        实验室三层等距图来自
        <a
          href="https://escapefromtarkov.fandom.com/zh/wiki/File:The_Lab_Map_Chinese.png"
          target="_blank"
          rel="noreferrer"
          >中文 Wiki</a
        >，由 FatalBulletHit 绘制、SIIYAML 汉化。图示对应 0.12.4 测试版，单图授权未明确，分发前请核实。
      </p>
      <a class="link" :href="noticeURL" download="THIRD_PARTY_NOTICES.md">
        <Download :size="14" />
        下载第三方许可与署名
      </a>
    </article>
  </div>
</template>
