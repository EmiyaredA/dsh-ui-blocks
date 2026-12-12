import { readFile, access } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepare } from '../src/protocol.ts'
import { fold, initial } from '../src/index.ts'
import { namespace } from '../src/types.ts'

for (const path of ['README.md', 'docs/protocol.md']) {
  test(path + ' · declarations, standalone block snippets and relative links', async () => {
    const content = await readFile(path, 'utf8')
    let projection = initial()
    let count = 0
    for (const block of content.matchAll(/```json\n([\s\S]*?)\n```/g)) {
      const raw = JSON.parse(block[1])
      const args = raw.op
        ? raw
        : { op: 'render', id: 'snippet' + count, cards: [{ id: 'doc', title: 'Doc', blocks: [raw] }] }
      const result = prepare(args, projection, 'doc-' + count)
      projection = fold(projection, {
        type: 'tool/result',
        data: { turn: count++, meta: { [namespace]: result } },
      })
    }
    assert.ok(count)
    for (const match of content.matchAll(/\]\(([^)#]+)(?:#[^)]+)?\)/g)) {
      if (match[1].startsWith('http')) continue
      await access(resolve(dirname(path), match[1]))
    }
  })
}
