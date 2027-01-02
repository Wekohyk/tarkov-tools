import { shallowRef } from 'vue'
type Options = { title: string; message: string; confirmText?: string; cancelText?: string; danger?: boolean }
type Request = Options & { alert: boolean; resolve: (value: boolean) => void }
export const currentDialog = shallowRef<Request>()
const queue: Request[] = []
function enqueue(options: Options, alert: boolean) {
  return new Promise<boolean>((resolve) => {
    const request = { ...options, alert, resolve }
    if (currentDialog.value) queue.push(request)
    else currentDialog.value = request
  })
}
export function answer(value: boolean) {
  currentDialog.value?.resolve(value)
  currentDialog.value = queue.shift()
}
export function confirmDialog(options: Options) {
  return enqueue(options, false)
}
export async function alertDialog({
  title,
  message,
  okText,
}: {
  title: string
  message: string
  okText?: string
}) {
  await enqueue({ title, message, confirmText: okText }, true)
}
