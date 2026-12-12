import { start, browser, openChat, scrub } from './fixture.mjs'
import { mkdir, cp, readFile, open } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
await mkdir('.local', { recursive: true })
const sample = async (name) => JSON.parse(await readFile('examples/' + name + '.json', 'utf8'))
const gallery = await sample('gallery'),
  batch = await sample('batch'),
  html = await sample('html'),
  uploads = await sample('uploads')
// Sparse, valid 16-bit PCM isolates range-read behavior without shipping large test assets.
async function wave(path, bytes) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(bytes - 8, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(44100, 24)
  header.writeUInt32LE(88200, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(bytes - 44, 40)
  const handle = await open(path, 'wx')
  try {
    await handle.write(header)
    await handle.truncate(bytes)
  } finally {
    await handle.close()
  }
}
const limits = {
  op: 'render',
  id: 'limits',
  title: '只读音频',
  templates: {
    audio: [
      {
        type: 'audio',
        id: 'sound',
        assets: [{ kind: 'audio', id: 'long', name: 'long.wav', src: 'long.wav' }],
      },
    ],
  },
  cards: [
    { id: 'large', title: '分段载入', blocks: [{ type: 'template', name: 'audio' }] },
    {
      id: 'over',
      title: '超出预览限制',
      blocks: [
        {
          type: 'audio',
          id: 'sound',
          assets: [{ kind: 'audio', id: 'huge', name: 'huge.wav', src: 'huge.wav' }],
        },
      ],
    },
    {
      id: 'absent',
      title: '缺失资源',
      blocks: [
        {
          type: 'image',
          id: 'test',
          assets: [{ kind: 'image', id: 'none', name: 'missing.jpg', src: 'missing.jpg' }],
        },
      ],
    },
  ],
}
let unblock, entered
const wait = new Promise((r) => (unblock = r)),
  busy = new Promise((r) => (entered = r))
const replies = [],
  payloads = []
const host = await start(async ({ last, registered, requests }) => {
  const body = JSON.stringify(last)
  console.log(
    'model step',
    requests.length,
    registered ? 'tool available' : 'no tool',
    last?.map?.((v) => v.type),
  )
  if (!registered) return { text: 'missing tool' }
  if (requests.length === 1) return { tool: gallery }
  if (body.includes('"type":"tool_result"')) {
    if (body.includes('UI was not displayed')) console.log('tool error', body.slice(0, 220))
    return { text: '请在卡片上确认。' }
  }
  if (body.includes('等待操作')) {
    entered()
    await wait
    return { text: '继续处理。' }
  }
  if (body.includes('分段音频测试')) return { tool: limits }
  if (body.includes('展示表单')) return { tool: batch }
  if (body.includes('自定义卡片')) return { tool: html }
  if (body.includes('添加文件测试')) return { tool: uploads }
  if (body.includes('[UI ')) {
    replies.push(body)
    payloads.push(last)
    if (body.includes('request / review'))
      return {
        tool: {
          ...gallery,
          op: 'update',
          baseRevision: 1,
          cards: [{ ...gallery.cards[0], description: '已核对构图，保留当前输入。' }],
        },
      }
    return { text: '已收到选择 ' + replies.length }
  }
  return { text: '等你确认。' }
})
let b, p
try {
  await wave(join(host.cwd, 'long.wav'), 34 * 1024 * 1024)
  await wave(join(host.cwd, 'huge.wav'), 129 * 1024 * 1024)
  await cp('examples/media', join(host.cwd, 'examples/media'), { recursive: true })
  b = await browser()
  p = await b.newPage({ viewport: { width: 1360, height: 1100 }, locale: 'zh-CN', colorScheme: 'dark' })
  const send = await openChat(p, host.url)
  await send('帮我比较三张封面图。')
  const group = (id) => p.locator('[data-uib="' + id + '"]')
  const covers = group('covers')
  const button = (container, name) => container.getByRole('button', { name, exact: true })
  await covers.waitFor()
  // The preview element mounts before its intrinsic dimensions are available.
  // Keyboard annotation requires a decoded image to set the pixel coordinate basis.
  const markPicture = async (scope) => {
    const plane = scope.locator('.uib-plane')
    await plane.locator('img').evaluate((image) => image.decode())
    await plane.press('Enter')
    await plane.locator('.uib-rect').waitFor()
  }
  await covers.getByLabel('修改意见').fill('保留右侧的光线')
  await covers.scrollIntoViewIfNeeded()
  await markPicture(covers)
  await p.screenshot({ path: '.local/dsh-gallery.png' })
  await button(covers, '请 AI 检查').click()
  await p.locator('[data-uib="covers"][data-rev="2"]').waitFor()
  assert.equal(await covers.count(), 1)
  assert.equal(await covers.getByLabel('修改意见').inputValue(), '保留右侧的光线')
  assert.match(replies[0], /basisWidth/)
  assert.match(replies[0], /dawn.jpg/)
  console.log('ok · anchored update + workspace image + bound edit')
  await p.getByText('已更新 · 封面选择', { exact: false }).last().waitFor()
  await send('等待操作')
  await Promise.race([
    busy,
    new Promise((_, reject) => setTimeout(() => reject(new Error('busy timeout')), 20000).unref()),
  ])
  await button(covers, '确认采用').click()
  await covers.locator('[data-stage=queued]').waitFor()
  assert.equal(replies.length, 1)
  unblock()
  await covers.locator('[data-stage=sent]').waitFor()
  await p.getByText('已收到选择 2', { exact: true }).waitFor()
  assert.match(replies[1], /submit \/ apply/)
  console.log('ok · busy queue → delivered')
  await send('展示表单')
  const forms = group('agenda')
  await forms.getByLabel('称呼', { exact: false }).fill('小川')
  await button(forms, '确定预约').click()
  await forms.getByLabel('补充说明').fill('第一行\n第二行')
  await button(forms, '保存偏好').click()
  assert.equal(replies.length, 2)
  await button(forms, '统一提交').click()
  await p.getByText('已收到选择 3', { exact: true }).waitFor()
  assert.match(replies[2], /agenda\/guide/)
  assert.match(replies[2], /agenda\/visit/)
  assert.match(replies[2], /小川/)
  assert.match(replies[2], /第二行/)
  console.log('ok · two decisions in one prompt')
  await send('自定义卡片')
  const custom = group('html')
  await custom.frameLocator('iframe').locator('input[type=text],input:not([type])').fill('湖畔漫步')
  await button(custom, '确认邀请函').click()
  await p.getByText('已收到选择 4', { exact: true }).waitFor()
  assert.match(replies[3], /湖畔漫步/)
  console.log('ok · sandboxed HTML → prompt')
  await send('添加文件测试')
  const upload = group('uploads')
  await upload
    .locator('input[type=file]')
    .setInputFiles(['examples/media/dawn.jpg', 'examples/media/tone.mp3', 'examples/media/pan.mp4'])
  await upload.locator('video').waitFor()
  for (const [index, name, kind] of [
    [4, 'pan.mp4', 'video'],
    [3, 'tone.mp3', 'audio'],
  ]) {
    await button(upload, '预览 ' + index + ' · ' + name).click()
    await upload.locator(kind).waitFor()
    await upload.getByLabel('起点（秒）').fill('12')
    await upload.getByLabel('起点（秒）').blur()
    await upload.getByLabel('终点（秒）').fill('18')
    await upload.getByLabel('终点（秒）').blur()
    const duration = await upload.locator(kind).evaluate((node) => node.duration)
    assert.ok(Math.abs(duration - 60) < 0.15)
  }
  await button(upload, '预览 2 · dawn.jpg').click()
  await markPicture(upload)
  await button(upload, '发送所选').click()
  await p.getByText('已收到选择 5', { exact: true }).waitFor()
  assert.match(replies[4], /pan.mp4/)
  assert.match(replies[4], /tone.mp3/)
  const parts = payloads[4]
  const modelText = parts
    .filter((x) => x.type === 'text')
    .map((x) => x.text)
    .join('\n')
  for (const filename of ['pan.mp4', 'tone.mp3']) {
    const buf = await readFile('examples/media/' + filename)
    const hash = createHash('sha256').update(buf).digest('hex').slice(0, 8)
    assert.ok(
      modelText.includes(buf.length + ' bytes, sha256:' + hash),
      'model did not get the unchanged ' + filename,
    )
  }
  assert.equal(modelText.match(/"startMs":12000,"endMs":18000/g)?.length, 2)
  assert.match(modelText, /"basisWidth":1160/)
  const imagePart = parts.find((x) => x.type === 'image')
  assert.ok(imagePart?.source?.data)
  const ratio = await p.evaluate(async (source) => {
    const image = new Image()
    image.src = 'data:' + source.media_type + ';base64,' + source.data
    await image.decode()
    return image.naturalWidth / image.naturalHeight
  }, imagePart.source)
  assert.ok(Math.abs(ratio - 1160 / 550) < 0.01)
  console.log('ok · entire image and two byte-identical 60s files with 12–18s marks')
  // Simulate the client losing its local acknowledgement immediately before restart.
  const rewound = await p.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith('dsh-ui-blocks.v1.') || !key.includes('.uploads.')) continue
      const record = JSON.parse(localStorage.getItem(key))
      const draft = record.cards.references
      if (draft.ticket?.stage !== 'sent') continue
      draft.ticket.stage = 'sending'
      localStorage.setItem(key, JSON.stringify(record))
      return true
    }
    return false
  })
  assert.equal(rewound, true)
  await p.reload({ waitUntil: 'domcontentloaded' })
  await upload.locator('[data-stage=sent]').waitFor()
  assert.equal(replies.length, 5)
  console.log('ok · DSH journal reconciled a lost acknowledgement after reload without replay')
  await send('分段音频测试')
  const large = group('limits')
  await large.locator('[data-card=over] [role=alert]').filter({ hasText: '128 MiB' }).waitFor()
  await large.locator('[data-card=absent] [role=alert]').filter({ hasText: '文件不可用' }).waitFor()
  await p.waitForFunction(
    () => document.querySelector('[data-card=large] audio')?.duration > 400,
    undefined,
    { timeout: 60000 },
  )
  const seconds = await large.locator('audio').evaluate((el) => el.duration)
  assert.ok(Math.abs(seconds - (34 * 1024 * 1024 - 44) / 88200) < 0.05)
  assert.equal(await large.locator('.uib-buttons,.uib-time-controls,.uib-bottom').count(), 0)
  console.log('ok · 34 MiB read in chunks, 129 MiB and missing media isolated, read-only template')
} catch (error) {
  console.log('error', scrub(String(error)).slice(-1000))
  console.log(
    host
      .logs()
      .split('\n')
      .filter((l) => /error|invalid|fail|ui-blocks/i.test(l))
      .join('\n')
      .slice(-1400),
  )
  if (p) console.log(scrub((await p.locator('body').innerText()).slice(-1000)))
  process.exitCode = 1
} finally {
  unblock()
  if (p) await p.screenshot({ path: '.local/dsh-last.png' }).catch(() => {})
  await b?.close()
  await host.stop()
}
