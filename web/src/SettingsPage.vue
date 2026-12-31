<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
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
import { isCloudD1, isStatic, request } from './api'
import { localBackupKey } from './personal'
import { useSession } from './session'
import { modes } from './types'
import CacheControl from './ui/CacheControl.vue'
import DetailSection from './ui/DetailSection.vue'
import Heading from './ui/Heading.vue'
import Segments from './ui/Segments.vue'

const { config, mode, changeMode, catalog, saveChanges, logout, reload, busy, exclusive } = useSession()
const input = useTemplateRef<HTMLInputElement>('input')
const resources = computed(() => (catalog.value ? [...catalog.value.missing, ...catalog.value.stale] : []))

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
  if (!window.confirm(prompt) || !(await saveChanges())) return
  await request('backup/import', { method: 'POST', body: data })
  window.alert('已导入个人资料')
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
function restore(event: Event) {
  const field = event.target as HTMLInputElement
  const file = field.files?.[0]
  field.value = ''
  if (!file) return
  return exclusive(async () => {
    if (file.size > 16 * 1024 * 1024) throw new Error('备份不能超过 16 MB')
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
          <button class="btn" :disabled="busy" @click="syncCloud">
            <CloudSync :size="15" />
            立即同步云端
          </button>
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
          <button v-if="config.protected" class="btn" :disabled="busy" @click="logout">
            <LogOut :size="15" />
            退出登录
          </button>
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
        <button class="btn-primary" :disabled="busy" @click="backup">
          <Download :size="15" />
          导出 JSON
        </button>
        <button class="btn" :disabled="busy" @click="input?.click()">
          <Upload :size="15" />
          导入备份
        </button>
        <button v-if="showMigration" class="btn" :disabled="busy" @click="migrate">
          <CloudSync :size="15" />
          将本机旧数据导入云端 D1
        </button>
      </div>
      <input
        ref="input"
        type="file"
        accept=".json,application/json"
        aria-label="选择备份文件"
        hidden
        @change="restore"
      />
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
