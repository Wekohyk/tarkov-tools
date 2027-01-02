<script setup lang="ts">
import Modal from '../ui/Modal.vue'
import Tooltip from '../ui/Tooltip.vue'
import UiButton from '../ui/UiButton.vue'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { X, ZoomIn, ZoomOut } from '@lucide/vue'

const props = defineProps<{ picture: HTMLImageElement }>()
const emit = defineEmits<{ close: [] }>()

const viewport = useTemplateRef<HTMLDivElement>('viewport')
const zoom = ref(false)
const failed = ref(false)
const ready = ref(false)
const label = computed(() => (zoom.value ? '适应窗口' : '查看原图'))

async function toggle(event?: MouseEvent) {
  let x = 0.5
  let y = 0.5
  if (event?.detail) {
    const rect = (event.currentTarget as HTMLButtonElement).getBoundingClientRect()
    x = (event.clientX - rect.left) / rect.width
    y = (event.clientY - rect.top) / rect.height
  }
  zoom.value = !zoom.value
  await nextTick()
  const v = viewport.value
  if (zoom.value && v) {
    v.scrollLeft = x * v.scrollWidth - v.clientWidth / 2
    v.scrollTop = y * v.scrollHeight - v.clientHeight / 2
  }
}
function loaded(event: Event) {
  ready.value = true
  const original = props.picture
  if (original.parentElement?.classList.contains('failed')) {
    original.parentElement.classList.remove('failed')
    original.src = (event.target as HTMLImageElement).src
  }
}
</script>

<template>
  <Modal
    bare
    aria-label="攻略配图"
    class="wiki-lightbox bg-canvas text-ink m-0 p-0 w-full max-w-none h-dvh max-h-none grid grid-cols-1 grid-rows-[auto_minmax(0,1fr)]"
    @close="emit('close')"
  >
    <header class="align-row bg-panel pt-[max(12px,env(safe-area-inset-top))] px-16px pb-12px">
      <Tooltip :text="picture.alt"
        ><span class="flex-1 min-w-0 truncate">{{ picture.alt }}</span></Tooltip
      >
      <UiButton class="flex-none" :disabled="!ready" @click="toggle()">
        <component :is="zoom ? ZoomOut : ZoomIn" :size="16" />
        {{ label }}
      </UiButton>
      <UiButton variant="icon" aria-label="关闭配图" @click="emit('close')"><X :size="17" /></UiButton>
    </header>
    <div ref="viewport" class="flex overflow-auto overscroll-contain" @click.self="emit('close')">
      <div v-if="failed" role="alert" class="flex-none m-auto p-16px max-w-full">
        <p>配图加载失败，请检查网络或查看 Wiki 原文。</p>
        <UiButton class="mt-12px" @click="failed = false">重新加载</UiButton>
      </div>
      <UiButton
        variant="raw"
        v-else
        class="flex-none m-auto"
        :class="zoom ? 'cursor-zoom-out' : 'cursor-zoom-in'"
        :aria-label="label + '，' + picture.alt"
        :disabled="!ready"
        @click="toggle"
      >
        <span v-if="!ready" role="status">正在加载配图…</span>
        <img
          referrerpolicy="no-referrer"
          class="block"
          :class="
            zoom
              ? 'max-w-none max-h-none'
              : 'max-w-screen max-h-[calc(100dvh-72px-env(safe-area-inset-top)-env(safe-area-inset-bottom))]'
          "
          :src="picture.src"
          :alt="picture.alt"
          @load="loaded"
          @error="failed = true"
        />
      </UiButton>
    </div>
  </Modal>
</template>
