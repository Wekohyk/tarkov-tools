import assert from 'node:assert/strict'
import { test } from 'node:test'
import { effectScope, nextTick, ref } from 'vue'
import { usePaging } from '../src/ui/usePaging.ts'
import { mockWindow, testVite } from './fixtures.mjs'

function setup(t, create) {
  const scope = effectScope()
  t.after(() => scope.stop())
  return scope.run(create)
}

test('paging returns to the first result after filtering and clamps a shrinking list', async (t) => {
  const rows = ref([0, 1, 2, 3, 4])
  const query = ref('')
  const { page, visible } = setup(t, () => usePaging(rows, 2, [query]))
  page.value = 2
  assert.deepEqual(visible.value, [4])
  rows.value = rows.value.slice(0, 4)
  assert.deepEqual(visible.value, [2, 3])
  query.value = 'new search'
  await nextTick()
  assert.equal(page.value, 0)
  assert.deepEqual(visible.value, [0, 1])
  rows.value = []
  assert.equal(page.value, 0)
})

test('only the latest catalog response wins and refresh errors retain the last good data', async (t) => {
  const vite = await testVite(t, false)
  const { useResource } = await vite.ssrLoadModule('/src/useResource.ts')
  const calls = []
  const scope = effectScope()
  t.after(() => scope.stop())
  const result = scope.run(() =>
    useResource((signal, force) => {
      const call = { signal, force, ...Promise.withResolvers() }
      calls.push(call)
      return call.promise
    }),
  )
  assert.equal(result.pending.value, true)
  const refresh = result.reload(true)
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(calls[1].force, true)
  calls[1].resolve('current')
  await refresh
  calls[0].resolve('outdated')
  await nextTick()
  assert.equal(result.data.value, 'current')
  const retry = result.reload()
  calls[2].reject(new Error('unavailable'))
  await retry
  assert.equal(result.pending.value, false)
  assert.equal(result.error.value, 'unavailable')
  assert.equal(result.data.value, 'current')
  const pending = result.reload()
  scope.stop()
  assert.equal(calls[3].signal.aborted, true)
  calls[3].resolve('late')
  await pending
  assert.equal(result.data.value, 'current')
})

test('memo save drains edits made during a PUT, limits Unicode characters and allows retry', async (t) => {
  const vite = await testVite(t, false)
  const { useNote } = await vite.ssrLoadModule('/src/useNote.ts')
  const first = Promise.withResolvers()
  const writes = []
  const { mock } = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/memo')
    assert.equal(options.method, 'PUT')
    assert.equal(options.keepalive, true)
    writes.push(JSON.parse(options.body).content)
    if (writes.length === 1) await first.promise
    return new Response(null, { status: 204 })
  })
  const messages = []
  const draft = setup(t, () => {
    mockWindow(t)
    return useNote('', (s) => messages.push(s))
  })
  draft.editNote('first')
  const saving = draft.saveNote()
  await nextTick()
  assert.equal(draft.saveStatus.value, '保存中…')
  const long = '字'.repeat(3999) + '😀'
  assert.equal(draft.editNote(long + 'overflow'), long)
  first.resolve()
  assert.equal(await saving, true)
  assert.deepEqual(writes, ['first', long])
  assert.equal(await draft.saveNote(), true)
  assert.equal(writes.length, 2)
  mock.mockImplementationOnce(async () => Response.json({ error: 'offline' }, { status: 503 }))
  draft.editNote('retry')
  assert.equal(await draft.saveNote(), false)
  assert.equal(draft.saveStatus.value, '保存失败')
  assert.match(messages[0], /offline/)
  assert.equal(await draft.saveNote(), true)
  assert.equal(draft.saveStatus.value, '已保存')
  assert.equal(writes.at(-1), 'retry')
})
