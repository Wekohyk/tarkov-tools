<script setup lang="ts">
import UiButton from '../ui/UiButton.vue'
import { computed, shallowRef, useTemplateRef } from 'vue'
import { ExternalLink, RefreshCw } from '@lucide/vue'
import { request } from '../api'
import { cacheTime } from '../format'
import { useSession } from '../session'
import type { Task } from '../types'
import { useResource } from '../useResource'
import GuideLightbox from './GuideLightbox.vue'

type Guide = {
  language: 'zh' | 'en'
  fallbackUsed: boolean
  pageTitle: string
  wikiUrl: string
  enWikiUrl: string
  sections: { title: string; html: string }[]
  updatedAt: number
  expiresAt: number
  stale: boolean
  warning?: string
}
const props = defineProps<{ task: Task }>()
const { mode } = useSession()
const heading = useTemplateRef<HTMLHeadingElement>('heading')
const picture = shallowRef<HTMLImageElement>()
const {
  data: guide,
  pending,
  error,
  reload,
} = useResource((signal, force) =>
  request<Guide>(
    'tasks/' + encodeURIComponent(props.task.id) + '/guide?mode=' + mode + (force ? '&refresh=1' : ''),
    { signal },
  ),
)
const links = computed(() => {
  const source = guide.value?.wikiUrl || props.task.wiki
  const english = guide.value?.enWikiUrl
  return [
    { label: 'Wiki 原文', url: source },
    { label: '英文 Wiki', url: english !== source && english },
    {
      label: 'B 站攻略',
      url:
        'https://search.bilibili.com/all?keyword=' +
        encodeURIComponent('逃离塔科夫 ' + props.task.name + ' 任务攻略'),
    },
  ]
})
function jump() {
  heading.value?.focus({ preventScroll: true })
  heading.value?.scrollIntoView({ block: 'start' })
}
defineExpose({ jump })
function imageFailed(event: Event) {
  if (event.target instanceof HTMLImageElement) event.target.closest('.wiki-image')?.classList.add('failed')
}
function activate(event: MouseEvent | KeyboardEvent) {
  if (!(event.target instanceof Element)) return
  const control = event.target.closest<HTMLElement>('.wiki-image,.wiki-collapse-trigger')
  if (!control) return
  if (event instanceof KeyboardEvent) {
    if (!['Enter', ' '].includes(event.key)) return
    event.preventDefault()
    if (event.repeat) return
  }
  if (control.classList.contains('wiki-collapse-trigger')) {
    const body = control.nextElementSibling
    if (body instanceof HTMLElement && body.classList.contains('wiki-collapse-body')) {
      body.hidden = !body.hidden
      control.setAttribute('aria-expanded', String(!body.hidden))
    }
    return
  }
  const img = control.querySelector('img')
  if (img) picture.value = img
}
</script>

<template>
  <section class="section-block" aria-labelledby="task-guide-title">
    <div class="between mb-12px">
      <h3 id="task-guide-title" ref="heading" tabindex="-1" class="scroll-mt-84px">任务攻略（Wiki）</h3>
      <UiButton class="py-7px px-11px" :disabled="pending" @click="reload(true)">
        <RefreshCw :size="15" :class="{ 'animate-spin': pending }" />
        {{ pending && guide ? '刷新中…' : '刷新攻略' }}
      </UiButton>
    </div>
    <div role="status">
      <p v-if="pending && !guide" class="muted">正在读取 Wiki 攻略…</p>
      <template v-if="guide">
        <div class="align-row flex-wrap">
          <span class="badge text-12px">
            {{ guide.fallbackUsed ? '英文 Wiki · 中文缺失自动回退' : '中文 Wiki' }}
          </span>
          <span class="badge text-12px" :class="{ 'text-negative': guide.stale }">
            {{ guide.stale ? '离线旧缓存' : '已缓存' }} · 更新于 {{ cacheTime(guide.updatedAt) }}
          </span>
        </div>
        <p class="muted mt-8px">攻略可能与当前版本不同，请以游戏内的任务要求为准。</p>
      </template>
      <p v-if="error || guide?.warning" class="text-13px text-negative mt-10px">
        {{ error.split('（HTTP ')[0] || guide?.warning }}
      </p>
    </div>
    <div class="flex items-center flex-wrap gap-x-18px mt-5px mb-12px text-13px">
      <template v-for="link in links" :key="link.label">
        <a
          v-if="link.url"
          :href="link.url"
          target="_blank"
          rel="noopener noreferrer"
          class="align-row gap-5px min-h-36px"
        >
          {{ link.label }}
          <ExternalLink :size="13" />
        </a>
      </template>
    </div>
    <template v-if="guide">
      <div
        class="wiki-content"
        :lang="guide.language === 'zh' ? 'zh-CN' : 'en'"
        @error.capture="imageFailed"
        @click="activate"
        @keydown="activate"
      >
        <div v-for="(part, i) in guide.sections" :key="i">
          <h4 v-if="guide.sections.length > 1 || !/^(任务攻略|攻略|Guide)$/i.test(part.title)">
            {{ part.title }}
          </h4>
          <!-- Only allowlisted Wiki renderer output is inserted here. -->
          <div v-html="part.html" />
        </div>
      </div>
      <footer class="muted leading-[1.65] mt-20px">
        攻略内容来自 Escape from Tarkov Wiki，遵循
        <a
          class="whitespace-nowrap"
          href="https://creativecommons.org/licenses/by-nc-sa/4.0/"
          target="_blank"
          rel="noopener noreferrer"
        >
          CC BY-NC-SA 4.0 许可协议
        </a>
      </footer>
    </template>
    <GuideLightbox v-if="picture" :picture="picture" @close="picture = undefined" />
  </section>
</template>
