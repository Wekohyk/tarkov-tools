import { computed, ref, watch, type Ref, type WatchSource } from 'vue'

export function usePaging<T>(rows: Ref<T[]>, size: number, filters: WatchSource[]) {
  const index = ref(0)
  watch(filters, () => {
    index.value = 0
  })
  const page = computed({
    get: () => Math.min(index.value, Math.max(0, Math.ceil(rows.value.length / size) - 1)),
    set: (value: number) => {
      index.value = value
    },
  })
  const visible = computed(() => rows.value.slice(page.value * size, (page.value + 1) * size))
  return { page, size, visible }
}
