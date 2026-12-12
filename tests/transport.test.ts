import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encode, readAsset, transport } from '../src/transport.ts'
import type { HostServices } from '../src/transport.ts'
import type { Packet } from '../src/model.ts'
import type { Asset } from '../src/types.ts'

const pic: Asset = { id: 'a', kind: 'image', name: 'a.jpg', src: 'images/a.jpg', revision: 'v1' }
const signal = new AbortController().signal
const stat = async () => ({ ok: true as const, value: { version: 'v1' } })
const sample = (): Packet => ({
  groupId: 'sample',
  title: 'Test',
  requestId: 'uib-aaa',
  revision: 1,
  items: [
    {
      cardId: 'one',
      title: 'Card',
      label: 'Accept',
      actionId: 'yes',
      kind: 'submit',
      values: { text: 'a\nb', n: 2, flag: true, tags: ['a', 'b'] },
      media: {
        refs: [
          { id: 'existing', source: 'images/a.jpg', name: 'A', kind: 'image', revision: 'v1' },
          {
            id: 'one',
            file: new File(['one'], 'same.png', { type: 'image/png' }),
            name: 'same.png',
            kind: 'image',
          },
          {
            id: 'two',
            file: new File(['two'], 'same.png', { type: 'image/png' }),
            name: 'same.png',
            kind: 'image',
          },
          {
            id: 'file',
            file: new File(['audio'], 'track.wav', { type: 'audio/wav' }),
            name: 'track.wav',
            kind: 'audio',
            mark: { type: 'time', startMs: 12, endMs: 18 },
          },
        ],
      },
    },
  ],
})
test('compact payload encodes actual types, multiline strings, distinct same-name files and stable ordinals', async () => {
  const packet = encode(sample())
  const data = JSON.parse(packet.text.slice(packet.text.indexOf('{')))
  assert.deepEqual(data.tags, ['a', 'b'])
  assert.equal(data.text, 'a\nb')
  assert.equal(data.n, 2)
  assert.equal(data.flag, true)
  assert.deepEqual(
    data.refs.map((v: { attachment?: number }) => v.attachment),
    [undefined, 1, 2, 3],
  )
  assert.deepEqual(await Promise.all(packet.files.map((f) => f.text())), ['one', 'two', 'audio'])
  assert.ok(!packet.text.includes('receiptId'))
})
test('long content becomes a companion file while the conversation message stays concise', async () => {
  const packet = sample()
  const long = '这是一段文字\n'.repeat(1200)
  packet.items[0].values.text = long
  const data = encode(packet)
  assert.ok(data.text.length < 180)
  assert.equal(data.files.length, 4)
  assert.ok((await data.files[3].text()).includes(JSON.stringify(long)))
})
test('a file larger than the default full-file read cap is reconstructed in bounded chunks', async () => {
  const total = 33 * 1024 * 1024 + 19
  let calls = 0
  const blob = await readAsset(
    {
      stat,
      readBytes: async (session, path, { range }) => {
        assert.equal(session, 's')
        assert.equal(path, 'images/a.jpg')
        assert.ok(range.length <= 1024 * 1024)
        assert.equal(range.offset, calls * 1024 * 1024)
        const bytes = new Uint8Array(Math.min(range.length, total - range.offset)).fill(++calls)
        return {
          ok: true,
          value: {
            offset: range.offset,
            bytes: total,
            version: 'v1',
            data: bytes,
            eof: range.offset + bytes.length >= total,
          },
        }
      },
    },
    's',
    pic,
    signal,
  )
  assert.equal(blob.size, total)
  assert.equal(calls, 34)
  assert.equal(blob.type, 'image/jpeg')
  assert.equal((await blob.slice(-1).bytes())[0], 34)
})
test('no preview on access denial, changed revision, partial read, oversized, empty or aborted content', async () => {
  const base = { offset: 0, eof: true, data: new Uint8Array(2), bytes: 2, version: 'v1' }
  for (const patch of [
    { version: 'v2' },
    { offset: 1 },
    { bytes: 999 },
    { bytes: 140 * 1024 * 1024 },
    { bytes: 0, data: new Uint8Array() },
  ]) {
    await assert.rejects(
      readAsset(
        { stat, readBytes: async () => ({ ok: true, value: { ...base, ...patch } }) },
        's',
        pic,
        signal,
      ),
    )
  }
  const denied = { stat, readBytes: async () => ({ ok: false as const, error: { message: 'denied' } }) }
  await assert.rejects(readAsset(denied, 's', pic, signal), /权限/)
  await assert.rejects(readAsset(denied, 's', pic, AbortSignal.abort()))
})
test('all uploads and queued messages stay in the originating session; invalid references stop upload', async () => {
  const events: string[] = []
  let current = 'v1'
  const stage = (session: string, name: string) => {
    assert.equal(session, 'original')
    events.push(name)
    return { ok: true as const, value: { receiptId: 'r' + events.length } }
  }
  const ctx: HostServices = {
    fileUpload: {
      upload: async (s, _, name) => stage(s, name),
      uploadImage: async (s, _, kind, name) => stage(s, kind + name),
    },
    remote: {
      workspaceFiles: {
        stat: async (session) => {
          assert.equal(session, 'original')
          return { ok: true, value: { version: current } }
        },
        readBytes: async () => {
          throw new Error('reading unnecessary')
        },
      },
      session: {
        prompt: async (input) => {
          assert.equal(input.sessionId, 'original')
          assert.equal(input.mode, 'queue')
          assert.equal(input.requestId, 'uib-aaa')
          assert.deepEqual(
            input.content.slice(1),
            ['r1', 'r2', 'r3'].map((receiptId) => ({ type: 'file', receiptId })),
          )
          events.push('send')
          return { ok: true, value: { accepted: true } }
        },
      },
    },
  }
  const t = transport(ctx, 'original')
  current = 'v2'
  await assert.rejects(t.send(sample(), signal), /变化/)
  assert.deepEqual(events, [])
  current = 'v1'
  assert.equal(await t.send(sample(), signal), 'queued')
  assert.deepEqual(events, ['image/pngsame.png', 'image/pngsame.png', 'track.wav', 'send'])
  ctx.fileUpload.uploadImage = async () => ({ ok: false, error: { message: 'too large' } })
  await assert.rejects(t.send(sample(), signal), /too large/)
  assert.equal(events.length, 4)
})
