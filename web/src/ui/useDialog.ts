import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

export function useDialog() {
  const dialog = useTemplateRef<HTMLDialogElement>('dialog')
  onMounted(() => dialog.value?.showModal())
  onBeforeUnmount(() => dialog.value?.close())
}
