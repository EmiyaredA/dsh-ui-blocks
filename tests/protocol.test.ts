import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { prepare, checkSource } from '../src/protocol.ts'
import { initial, fold, tool, definition } from '../src/index.ts'
import { namespace } from '../src/types.ts'
import type { Asset, Block, Projection, Result } from '../src/types.ts'
import { sanitize } from '../src/markup.ts'

const publish = (blocks: unknown[], extra = {}) => ({
  op: 'render',
  id: 'a',
  cards: [{ id: 'c', title: 'Test', blocks, ...extra }],
})
const render = (blocks: unknown[], extra = {}) => prepare(publish(blocks, extra), initial(), 'call')
const basic = { type: 'input', label: 'Input', id: 'note' }
const apply = (p: Projection, r: Result, turn = 1) =>
  fold(p, { type: 'tool/result', data: { turn, meta: { [namespace]: r } } })

test('every example compiles without app-specific services', async () => {
  for (const name of (await readdir('examples')).filter((f) => f.endsWith('.json'))) {
    const raw = JSON.parse(await readFile('examples/' + name, 'utf8'))
    const p = prepare(raw, initial(), name)
    assert.ok(p.group?.cards.length)
    const projection = apply(initial(), p)
    assert.ok(definition.stateSchema.safeParse(projection).success)
    assert.ok(definition.wire.viewSchema.safeParse(definition.wire.view(projection)).success)
  }
})
test('session templates expand recursively without leaking into the wire projection', () => {
  const defined = prepare(
    { op: 'define', templates: { note: [basic], pair: [{ type: 'template', name: 'note' }] } },
    initial(),
    't',
  )
  const p = apply(initial(), defined)
  assert.deepEqual(Object.keys(p.templates), ['note', 'pair'])
  assert.ok(!('templates' in definition.wire.view(p)))
  const r = prepare(publish([{ type: 'template', name: 'pair' }]), p, 'r')
  assert.match(JSON.stringify(r.group), /Input/)
  assert.throws(() => prepare(publish([{ type: 'template', name: 'pair' }]), initial(), 'r'), /Unknown/)
  assert.throws(
    () =>
      prepare({ op: 'define', templates: { cycle: [{ type: 'template', name: 'cycle' }] } }, initial(), 't'),
    /circular/,
  )
  assert.throws(
    () =>
      prepare(
        { op: 'define', templates: { bad: [{ type: 'html', html: '<script>1</script>' }] } },
        initial(),
        't',
      ),
    /Unsupported/,
  )
})
test('updates retain call and turn, reject stale writes, and leave untouched cards intact', () => {
  const first = {
    ...publish([basic]),
    cards: [...publish([basic]).cards, { id: 'b', title: 'Other', blocks: [basic] }],
  }
  const p = apply(initial(), prepare(first, initial(), 'original'), 4)
  const next = { ...publish([{ type: 'text', text: 'Changed' }]), op: 'update', baseRevision: 1 }
  const replacement = prepare(next, p, 'second')
  const state = apply(p, replacement, 9)
  assert.equal(state.groups.length, 1)
  assert.equal(state.groups[0].turn, 4)
  assert.equal(state.groups[0].updatedTurn, 9)
  assert.equal(state.groups[0].callId, 'original')
  assert.equal(state.groups[0].revision, 2)
  assert.deepEqual(
    state.groups[0].cards.map((c) => c.title),
    ['Test', 'Other'],
  )
  assert.equal(apply(state, replacement, 10), state)
  assert.throws(() => prepare(next, state, 'third'), /Stale/)
  assert.throws(() => prepare(first, p, 'again'), /exists/)
  assert.throws(() => prepare({ ...next, mode: 'instant' }, p, 'wrong'), /mode/)
  assert.throws(() => prepare(next, initial(), 'wrong'), /Unknown/)
  const event = fold(p, { type: 'user/message', data: { source: { rpcId: 'uib-123' } } })
  assert.deepEqual(event.delivered, ['uib-123'])
  assert.equal(fold(p, { type: 'user/message', data: { source: { rpcId: 'normal' } } }), p)
})
test('IDs, schemas, types, defaults and table widths are checked before render', () => {
  for (const id of ['__proto__', 'prototype', 'constructor', 'toString', 'a.b', '0key', 'x'.repeat(65)]) {
    assert.throws(() => render([{ ...basic, id }]))
  }
  assert.throws(() => render([basic, basic]), /Duplicate/)
  assert.throws(() => render([{ ...basic, initial: 3 }]), /initial/)
  assert.throws(() => render([{ ...basic, type: 'number', min: 5, max: 2 }]), /range/)
  assert.throws(() => render([{ ...basic, type: 'slider', initial: 101 }]), /initial/)
  assert.throws(() => render([{ ...basic, type: 'date', initial: '2026-02-31' }]), /initial/)
  assert.throws(() => render([{ ...basic, type: 'radio' }]), /options/)
  assert.throws(
    () => render([{ ...basic, type: 'multiselect', options: [{ label: 'A', value: 'a' }], initial: ['b'] }]),
    /initial/,
  )
  assert.throws(() => render([{ type: 'table', columns: ['A', 'B'], rows: [[1]] }]), /width/)
  assert.throws(
    () =>
      render([basic], { actions: [{ kind: 'set', label: 'Reset', id: 'change', values: { note: true } }] }),
    /preset/,
  )
  assert.throws(
    () => render([basic], { actions: [{ kind: 'request', label: 'Oops', id: 'do', include: ['absent'] }] }),
    /Unknown/,
  )
  assert.throws(() => render([{ type: 'unknown' }]))
  assert.throws(() => render([{ ...basic, when: { field: 'missing', equals: true } }]))
  assert.throws(() =>
    render([
      { ...basic, sensitive: true },
      { type: 'text', text: '{{note}}' },
    ]),
  )
  assert.throws(() => render([{ type: 'text', text: 'x'.repeat(256000) }]), /256k/)
  let b: Block = { type: 'divider' }
  for (let i = 0; i < 18; i++) b = { type: 'box', children: [b] }
  assert.throws(() => render([b]), /deeply/)
  assert.throws(
    () =>
      render(
        Array.from({ length: 30 }, () => ({
          type: 'box',
          children: Array.from({ length: 10 }, () => ({ type: 'divider' })),
        })),
      ),
    /Expansion/,
  )
})
test('reject external, hidden, absolute, traversing and executable media sources', () => {
  const image = (src: string): Asset => ({ kind: 'image', name: 'Test', id: 'pic', src })
  for (const unsafe of [
    'http://example.com/a.jpg',
    'file:///a.jpg',
    '/a.jpg',
    'a/../x.jpg',
    '.secret/a.jpg',
    'dir/%2e/s.jpg',
    'a.svg',
    'C:\\a.jpg',
    '\\\\a.jpg',
    'data:image/svg+xml;base64,YQ==',
    'a//b.jpg',
  ]) {
    assert.throws(() => checkSource(image(unsafe)))
  }
  assert.doesNotThrow(() => checkSource(image('目录/第三张.jpg')))
  assert.doesNotThrow(() => checkSource(image('data:image/png;base64,YQ==')))
  assert.throws(() =>
    render([{ type: 'gallery', id: 'photo', assets: [image('x.jpg')], initial: ['missing'] }]),
  )
  assert.throws(() =>
    render([{ type: 'gallery', id: 'photo', assets: [{ ...image('x.jpg'), id: 'local-file' }] }]),
  )
})
test('untrusted HTML rejects active content, ambiguous fields, unauthorized bindings and URL-bearing CSS', () => {
  for (const html of [
    '<script>0</script>',
    '<a href="https://example.com">go</a>',
    '<iframe></iframe>',
    '<p onclick="alert(1)">X</p>',
    '<svg></svg>',
    '<img src="x">',
    '<input type="file">',
    '<meta http-equiv="refresh">',
    '<div style="background:url(https://example.com)">',
    '<textarea data-field="other"></textarea>',
    '<p data-text="undefined"></p>',
    '<div style="color:red;position:fixed">',
    '<form></form>',
  ])
    assert.throws(() => sanitize(html))
  assert.throws(() => render([{ type: 'html', html: '<img data-media="not/declared">' }]))
  assert.throws(() =>
    render([{ type: 'html', html: '<input type="checkbox" data-field="note">', fields: [basic] }]),
  )
  assert.throws(() =>
    render([
      {
        type: 'html',
        html: '<input data-field="note"><span data-text="note"></span>',
        fields: [{ ...basic, sensitive: true }],
      },
    ]),
  )
  const html = sanitize(
    '<div style="display:grid; gap:4px"><input data-field="note"><span data-text="note"></span></div>',
    [{ id: 'note', type: 'input', label: 'Name' }],
  )
  assert.match(html, /display:grid;gap:4px/)
})
test('missing and unconfined assets are isolated without failing other cards', async () => {
  const fs = {
    resolve: async (path: string) => path,
    contains: (_root: unknown, target: unknown) => target !== 'out.jpg',
    processPath: (target: unknown) => (target === '.' ? process.cwd() : process.cwd() + '/' + target),
    stat: async (target: unknown) =>
      target === 'gone.jpg' ? undefined : { type: 'file', version: 'v2', size: 12 },
  }
  const def = tool(initial, fs)
  const args = publish([
    {
      type: 'gallery',
      id: 'img',
      assets: ['ok', 'out', 'gone'].map((id) => ({ id, kind: 'image', src: id + '.jpg', name: id })),
    },
  ])
  const context = {
    callId: 'test',
    agent: { session: { header: { cwd: process.cwd() } } },
    signal: new AbortController().signal,
  }
  const result: Result = await def.execute(args, context)
  const block = result.group!.cards[0].blocks[0]
  assert.ok('assets' in block)
  const list = block.assets!
  assert.equal(list[0].revision, 'v2')
  assert.equal(list[0].bytes, 12)
  assert.ok(list[1].issue && list[2].issue)
  assert.match(result.text, /Unavailable/)
  assert.equal((await def.execute({}, context)).error, true)
  await assert.rejects(def.execute(args, { ...context, signal: AbortSignal.abort() }))
})
