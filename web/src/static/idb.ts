// Personal data never enters this disposable cache.
const memory = new Map<string, unknown>()
let connection: Promise<IDBDatabase> | undefined
function open() {
  return (connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tarkov-toolbox-cache', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('entries')
    request.onsuccess = () => resolve(request.result)
    request.onerror = request.onblocked = () => reject(new Error('IndexedDB 不可用'))
  }))
}
async function access<T>(key: string, value?: T) {
  const db = await open()
  return new Promise<T | undefined>((resolve, reject) => {
    const tx = db.transaction('entries', value === undefined ? 'readonly' : 'readwrite')
    const store = tx.objectStore('entries')
    const request = value === undefined ? store.get(key) : store.put(value, key)
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = tx.onerror = () => reject(tx.error)
  })
}
export async function get<T>(key: string): Promise<T | undefined> {
  if (memory.has(key)) return memory.get(key) as T
  try {
    return await access<T>(key)
  } catch {
    return undefined
  }
}
export async function put<T>(key: string, value: T) {
  try {
    await access(key, value)
    memory.delete(key)
  } catch {
    memory.set(key, value)
  }
}
export function singleFlight<T>() {
  const pending = new Map<string, Promise<T>>()
  return (key: string, load: () => Promise<T>) => {
    let promise = pending.get(key)
    if (!promise) {
      promise = load().finally(() => pending.delete(key))
      pending.set(key, promise)
    }
    return promise
  }
}
