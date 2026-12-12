import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Action, Card, Group, MediaBlock } from '../src/types.ts'
import { Controller } from '../src/controller.ts'
import { decision, emptyDraft, markKey, normalizeRect, resolveFields, timeSpan } from '../src/model.ts'
import type { Packet, Transport } from '../src/model.ts'

const store = () => {
  const values = new Map<string, string>()
  return {
    getItem: (k: string) => values.get(k) ?? null,
    setItem: (k: string, v: string) => {
      values.set(k, v)
    },
    removeItem: (k: string) => {
      values.delete(k)
    },
  }
}
const submit: Action = { kind: 'submit', id: 'yes', label: '同意' }
const reject: Action = { kind: 'reject', id: 'no', label: '拒绝' }
const request: Action = { kind: 'request', id: 'review', label: '检查', include: ['note'] }
const files: MediaBlock = { type: 'files', id: 'media', multiple: true, annotate: true, accept: ['image'] }
const card: Card = {
  id: 'c',
  title: 'Card',
  blocks: [
    { type: 'input', id: 'note', label: 'Note', required: true },
    { type: 'checkbox', id: 'show', label: 'More' },
    { type: 'number', id: 'qty', label: 'Size', when: { field: 'show', equals: true }, required: true },
    { type: 'password', id: 'password', label: 'Private' },
    { type: 'input', id: 'secret', label: 'Private', sensitive: true },
    files,
  ],
  actions: [submit, reject, request],
}
const second = { ...card, id: 'd' }
const group: Group = { id: 'g', cards: [card, second], revision: 1, callId: 'call', mode: 'instant' }
const image = () => new File(['ABC'], 'pic.jpg', { type: 'image/jpeg' })
const mock = () => {
  const packets: Packet[] = []
  const transport: Transport = {
    send: async (p) => {
      packets.push(p)
      return 'sent'
    },
  }
  return { packets, transport }
}

test('a request is narrow and non-final, sensitive and hidden fields never enter the packet or storage', async () => {
  const { transport, packets } = mock()
  const storage = store()
  const ctl = new Controller('one', group, transport, storage)
  ctl.set(card, { note: 'Draft', qty: 6, password: 'do-not-log', secret: 'do-not-log' })
  await ctl.add(card, files, [image()])
  await ctl.act(card, request)
  assert.equal(packets.length, 1)
  assert.deepEqual(packets[0].items[0].values, { note: 'Draft' })
  assert.deepEqual(packets[0].items[0].media, {})
  ctl.set(card, { note: 'Later' })
  assert.doesNotMatch(storage.getItem(ctl.key)!, /do-not-log|ABC/)
  await ctl.act(card, submit)
  const item = packets[1].items[0]
  assert.deepEqual(item.values, { note: 'Later', show: false })
  assert.equal(await item.media.media[0].file?.text(), 'ABC')
  assert.equal(packets[1].items.length, 1)
  assert.doesNotMatch(storage.getItem(ctl.key)!, /Later|pic.jpg/)
  await ctl.act(card, submit)
  assert.equal(packets.length, 2)
})
test('editing revokes a staged decision, validation blocks batch, reject carries no fields or files', async () => {
  const { transport, packets } = mock()
  const ctl = new Controller('one', { ...group, mode: 'batch' }, transport, store())
  ctl.set(card, { show: true, note: 'A' })
  await ctl.act(card, submit)
  assert.match(ctl.snapshot().c.error!, /Size/)
  ctl.set(card, { qty: 3 })
  await ctl.act(card, submit)
  ctl.set(second, { note: 'B' })
  await ctl.add(second, files, [image()])
  await ctl.act(second, reject)
  assert.equal(packets.length, 0)
  ctl.set(card, { qty: 4 })
  await ctl.batch()
  assert.equal(packets.length, 0)
  await ctl.act(card, submit)
  await ctl.batch()
  assert.equal(packets.length, 1)
  assert.deepEqual(packets[0].items[0].values, { show: true, note: 'A', qty: 4 })
  assert.deepEqual(packets[0].items[1].values, {})
  assert.deepEqual(packets[0].items[1].media, {})
  await ctl.batch()
  assert.equal(packets.length, 1)
})
test('a lost acknowledgement keeps data and retries the same logical request only once', async () => {
  const accepted = new Set<string>(),
    requests: string[] = []
  const transport: Transport = {
    send: async (p) => {
      requests.push(p.requestId)
      if (!accepted.has(p.requestId)) {
        accepted.add(p.requestId)
        throw new Error('lost acknowledgement')
      }
      return 'queued'
    },
  }
  const storage = store()
  let ctl = new Controller('chat', group, transport, storage)
  ctl.set(card, { note: 'preserve' })
  await ctl.act(card, submit)
  assert.equal(ctl.snapshot().c.ticket?.stage, 'failed')
  ctl = new Controller('chat', group, transport, storage)
  assert.equal(ctl.snapshot().c.fields.note, 'preserve')
  await ctl.act(card, submit)
  assert.equal(requests.length, 2)
  assert.equal(requests[0], requests[1])
  assert.equal(accepted.size, 1)
  ctl.observe([], requests)
  assert.equal(ctl.snapshot().c.ticket?.stage, 'queued')
  ctl.observe(requests)
  assert.equal(ctl.snapshot().c.ticket?.stage, 'sent')
  const reopened = new Controller('chat', group, transport, storage)
  assert.equal(reopened.snapshot().c.completed, true)
  await reopened.act(card, submit)
  assert.equal(requests.length, 2)
})
test('journal delivery wins over an interrupted RPC; recovery does not post twice', async () => {
  const storage = store()
  let release!: () => void
  const pause = new Promise<void>((resolve) => {
    release = resolve
  })
  let sends = 0
  const t: Transport = {
    send: async () => {
      sends++
      await pause
      throw new Error('interrupted')
    },
  }
  const ctl = new Controller('chat', group, t, storage)
  ctl.set(card, { note: 'abc' })
  const first = ctl.act(card, submit)
  await ctl.act(card, submit)
  const id = ctl.snapshot().c.ticket!.id
  const reloaded = new Controller('chat', group, t, storage)
  assert.equal(reloaded.snapshot().c.ticket?.stage, 'failed')
  reloaded.observe([id])
  await reloaded.act(card, submit)
  ctl.observe([id])
  release()
  await first
  assert.equal(ctl.snapshot().c.ticket?.stage, 'sent')
  assert.equal(reloaded.snapshot().c.ticket?.stage, 'sent')
  assert.equal(sends, 1)
})
test('queued removal reopens a draft; an intentional new send has its own request ID', async () => {
  const storage = store()
  const t: Transport = { send: async () => 'queued' }
  const ctl = new Controller('chat', group, t, storage)
  ctl.set(card, { note: 'keep' })
  await ctl.act(card, submit)
  const id = ctl.snapshot().c.ticket!.id
  const reloaded = new Controller('chat', group, t, storage)
  reloaded.observe([], [id])
  reloaded.reconcile([], [id])
  assert.equal(reloaded.snapshot().c.ticket?.stage, 'queued')
  reloaded.reconcile([], [])
  assert.equal(reloaded.snapshot().c.ticket?.stage, 'removed')
  assert.equal(reloaded.snapshot().c.fields.note, 'keep')
  await reloaded.act(card, submit)
  assert.notEqual(reloaded.snapshot().c.ticket?.id, id)
})
test('cancel an in-flight send, keep draft, and handle local storage denial', async () => {
  const denied = () => {
    throw new Error('storage unavailable')
  }
  const ctl = new Controller(
    'chat',
    group,
    {
      send: (_, signal) =>
        new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))),
    },
    { getItem: denied, setItem: denied, removeItem: denied },
  )
  ctl.set(card, { note: 'keep' })
  const pending = ctl.act(card, submit)
  ctl.cancel(ctl.snapshot().c.ticket!.id)
  await pending
  assert.ok(ctl.persistenceWarning)
  assert.equal(ctl.snapshot().c.ticket?.stage, 'failed')
  assert.equal(ctl.snapshot().c.fields.note, 'keep')
})
test('same session and card preserve compatible data, while other calls and sessions remain isolated', async () => {
  const { transport } = mock(),
    storage = store()
  const ctl = new Controller('chat', group, transport, storage)
  ctl.set(card, { note: 'Draft', secret: 'Private' })
  ctl.set(second, { note: 'second' })
  const changes = {
    ...group,
    revision: 2,
    cards: [
      {
        ...card,
        title: 'Updated',
        blocks: [...card.blocks, { type: 'input' as const, id: 'new', label: 'more', initial: 'AI' }],
      },
      second,
    ],
  }
  ctl.update(changes)
  assert.deepEqual(ctl.snapshot().c.fields, { note: 'Draft' })
  assert.equal(resolveFields(changes.cards[0], ctl.snapshot().c).new, 'AI')
  assert.equal(ctl.snapshot().d.fields.note, 'second')
  ctl.update(group)
  assert.equal(ctl.group.revision, 2)
  const other = new Controller('chat2', changes, transport, storage)
  assert.deepEqual(other.snapshot().c.fields, {})
  assert.deepEqual(
    new Controller('chat', { ...changes, callId: 'fork' }, transport, storage).snapshot().d.fields,
    {},
  )
  assert.equal(new Controller('chat', changes, transport, storage).snapshot().c.fields.note, 'Draft')
})
test('same filename is insufficient for restoring an annotation after replacement', async () => {
  const { transport } = mock(),
    storage = store()
  let ctl = new Controller('chat', group, transport, storage)
  ctl.set(card, { note: 'Sample' })
  await assert.rejects(ctl.add(card, files, [new File(['a'], 'a.txt', { type: 'text/plain' })]))
  await ctl.add(card, files, [image()])
  const file = ctl.snapshot().c.files.media[0]
  const rect = normalizeRect(0.9, 1, 0.2, -0.2, 100, 200)
  ctl.mark(card, files, file.id, rect)
  ctl = new Controller('chat', group, transport, storage)
  assert.throws(() => decision(card, ctl.snapshot().c, submit, ctl.files), /重新选择/)
  await ctl.add(card, files, [image()], file.id)
  assert.deepEqual(decision(card, ctl.snapshot().c, submit, ctl.files).media.media[0].mark, rect)
  await ctl.add(card, files, [new File(['ABD'], 'pic.jpg', { type: 'image/jpeg' })], file.id)
  assert.equal(ctl.snapshot().c.marks[markKey('media', file)], undefined)
  assert.match(ctl.snapshot().c.error!, /重新标记/)
  ctl.reset(card)
  assert.equal(ctl.files.size, 0)
  assert.deepEqual(ctl.snapshot().c, emptyDraft())
})
test('new workspace revisions never receive earlier markers', () => {
  const a = { kind: 'image' as const, name: 'A', src: 'a.jpg', id: 'pic', revision: '1' }
  const b: MediaBlock = { type: 'image', id: 'picture', assets: [a], annotate: true }
  const c = { ...card, blocks: [b] }
  const g = { ...group, cards: [c] }
  const ctl = new Controller('chat', g, mock().transport, store())
  ctl.mark(c, b, a.id, normalizeRect(0.3, 0.1, 0.5, 0.7, 300, 600))
  ctl.update({ ...g, revision: 2, cards: [{ ...c, blocks: [{ ...b, assets: [{ ...a, revision: '2' }] }] }] })
  assert.deepEqual(ctl.snapshot().c.marks, {})
})
test('out-of-bounds and zero-size annotations are not accepted', () => {
  assert.equal(normalizeRect(0, 0, 0.001, 0.002, 10, 10), undefined)
  assert.deepEqual(normalizeRect(1.1, 2, -0.1, -0.5, 50, 100), {
    type: 'rect',
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    basisWidth: 50,
    basisHeight: 100,
  })
  assert.deepEqual(timeSpan(12.0004, 18, 60), { type: 'time', startMs: 12000, endMs: 18000 })
  for (const [start, end] of [
    [-1, 1],
    [0, 61],
    [5, 5],
    [8, 6],
    [NaN, 1],
  ])
    assert.throws(() => timeSpan(start, end, 60))
})
