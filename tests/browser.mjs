import { mkdir, readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { browser } from './fixture.mjs'
import { pathToFileURL } from 'node:url'
import { preview, offline } from '../scripts/preview.mjs'
await mkdir('.local', { recursive: true })
const local = process.argv.includes('--offline')
const server = local ? { url: pathToFileURL(await offline()).href, stop() {} } : await preview()
let chrome, p
const errors = []
const take = async (name) =>
  p.locator('[data-uib]').screenshot({ path: '.local/' + name + '.png', animations: 'disabled' })
const pick = (name, root = p) => root.getByRole('button', { name, exact: true })
const label = (name, root = p) => root.getByLabel(name, { exact: true })
const packet = () => p.locator('.demo-packet')
async function goto(id) {
  await p.goto(server.url + '#' + id)
  await p.locator('nav button[aria-pressed=true]').waitFor()
  await p.locator('[data-uib]').waitFor()
}
async function drag(root, x, y, toX, toY) {
  await root.scrollIntoViewIfNeeded()
  const box = await root.boundingBox()
  assert.ok(box && box.width > 0 && box.height > 0)
  await p.mouse.move(box.x + x * box.width, box.y + y * box.height)
  await p.mouse.down()
  await p.mouse.move(box.x + toX * box.width, box.y + toY * box.height, { steps: 8 })
  await p.mouse.up()
}
async function rectangle(root) {
  return root
    .locator('.uib-rect')
    .evaluate((el) => [el.style.left, el.style.top, el.style.width, el.style.height].map(parseFloat))
}
async function waitVideo(root, selector) {
  await root.locator(selector).waitFor()
  await p.waitForFunction((sel) => Number.isFinite(document.querySelector(sel)?.duration), selector)
}
async function fileEvent(type, path, name, kind) {
  const bytes = (await readFile(path)).toString('base64')
  await p.locator('[data-media-id=refs]').evaluate(
    (node, { type, bytes, name, kind }) => {
      const data = new DataTransfer()
      data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type: kind }))
      node.dispatchEvent(
        type === 'drop'
          ? new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true })
          : new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }),
      )
    },
    { type, bytes, name, kind },
  )
}
async function interval(root) {
  await label('起点（秒）', root).fill('12')
  await label('起点（秒）', root).blur()
  await label('终点（秒）', root).fill('18')
  await label('终点（秒）', root).blur()
  await root.getByText(/已标记 0:12 – 0:18/).waitFor()
}
async function replaceSource(raw) {
  const details = p.locator('.demo-editor')
  if (!(await details.evaluate((el) => el.open))) await details.locator('summary').click()
  await label('JSON 声明').fill(JSON.stringify(raw))
  await pick('渲染声明').click()
}
try {
  chrome = await browser()
  p = await chrome.newPage({ colorScheme: 'light', locale: 'zh-CN', viewport: { width: 1080, height: 1100 } })
  p.setDefaultTimeout(12000)
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log('browser error', e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') console.log('console', m.text().slice(0, 250))
  })
  if (local)
    await p.route(/^https?:/, (route) => {
      errors.push('unexpected network access')
      return route.abort()
    })
  await goto('gallery')
  const plane = p.locator('.uib-plane').first()
  await plane.locator('img').evaluate((img) => img.decode())
  await drag(plane, 0.56, 0.11, 0.795, 0.48)
  const initial = await rectangle(p)
  assert.ok(Math.abs(initial[0] - 56) < 1)
  await label('修改意见').fill('保留晨光，稍微减弱高光。')
  await take('cover-light')
  await pick('查看大图').click()
  const dialog = p.getByRole('dialog')
  await pick('放大', dialog).click()
  assert.deepEqual(await rectangle(dialog), initial)
  await pick('关闭大图').click()
  await pick('预览 2 · 深蓝.jpg').click()
  assert.equal(await p.locator('.uib-rect').count(), 0)
  await pick('预览 1 · 晨光.jpg').click()
  assert.deepEqual(await rectangle(p), initial)
  await drag(plane, 0.65, 0.26, 0.69, 0.3)
  assert.ok((await rectangle(p))[0] > initial[0] + 2)
  await pick('深色').click()
  await take('cover-dark')
  await p.setViewportSize({ width: 358, height: 940 })
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await take('cover-mobile')
  await p.setViewportSize({ width: 1080, height: 1100 })
  await pick('确认采用').click()
  assert.equal(await packet().count(), 1)
  assert.match(await packet().innerText(), /"basisWidth":1160/)
  await p.reload()
  await p.locator('[data-stage=sent]').first().waitFor()
  assert.equal(await packet().count(), 0)
  console.log('ok · picture rectangle, move, zoom, asset identity, mobile, final reload')

  await goto('batch')
  await pick('确定预约').click()
  await p.getByRole('alert').filter({ hasText: '不能为空' }).waitFor()
  await p.getByLabel('称呼').fill('Kite')
  await pick('确定预约').click()
  await label('补充说明').fill('一\n二')
  await pick('保存偏好').click()
  assert.equal(await packet().count(), 0)
  await label('补充说明').fill('再编辑')
  assert.ok(await pick('统一提交').isDisabled())
  await pick('保存偏好').click()
  await take('batch')
  await pick('统一提交').click()
  await packet().waitFor()
  const summary = await packet().innerText()
  assert.match(summary, /"notify":true/)
  assert.match(summary, /"people":2/)
  assert.match(summary, /再编辑/)
  assert.equal(await packet().count(), 1)
  console.log('ok · local validation and one batch')
  await goto('template')
  await label('编辑意见', p.locator('[data-card=intro]')).fill('保持简洁')
  await pick('展开全文').click()
  await p.locator('.uib').getByText('趁晨雾还没散去，在湖边等第一缕日光。').waitFor()
  await pick('请 AI 改写').click()
  await p.locator('.uib').getByText('天刚亮，趁露水还在，来听一听湖边的风。').waitFor()
  assert.equal(await label('编辑意见', p.locator('[data-card=intro]')).inputValue(), '保持简洁')
  await p.locator('[data-card=intro]').getByText('精简', { exact: true }).click()
  await p.locator('.uib').getByText('赶在清晨，去湖边。').waitFor()
  await label('编辑意见', p.locator('[data-card=outro]')).fill('第二张草稿')
  await pick('采用').click()
  await p.reload()
  await p.locator('[data-card=intro] [data-stage=sent]').waitFor()
  assert.equal(await label('编辑意见', p.locator('[data-card=outro]')).inputValue(), '第二张草稿')
  console.log('ok · template, local actions, update, switching, independent drafts')

  await goto('timeline')
  await waitVideo(p, 'audio')
  await waitVideo(p, 'video')
  for (const kind of ['audio', 'video']) {
    const card = p.locator('[data-card=' + kind + ']')
    const player = card.locator(kind)
    assert.ok(Math.abs((await player.evaluate((el) => el.duration)) - 60) < 0.2)
    await interval(card)
    await pick('回放选段', card).click()
    await p.waitForFunction((k) => document.querySelector(k).currentTime >= 12.05, kind)
    await player.evaluate((el) => {
      el.currentTime = 17.94
    })
    await p.waitForFunction((k) => document.querySelector(k).paused, kind)
    assert.ok(Math.abs((await player.evaluate((el) => el.currentTime)) - 18) < 0.1)
    await label('终点（秒）', card).fill('70')
    await label('终点（秒）', card).blur()
    await card.getByRole('alert').waitFor()
    assert.equal(await label('终点（秒）', card).inputValue(), '18')
    await label('起点（秒）', card).fill('11')
    await label('起点（秒）', card).blur()
    await interval(card)
    await pick('选用片段', card).click()
  }
  await take('timeline')
  await pick('统一提交').click()
  const ranges = await packet().innerText()
  assert.equal(ranges.match(/"startMs":12000,"endMs":18000/g).length, 2)
  assert.match(ranges, /pan.mp4/)
  assert.match(ranges, /tone.mp3/)
  console.log('ok · 60-second audio/video play 12–18, reject invalid time, two complete references')

  await goto('uploads')
  const files = p.locator('input[type=file]')
  const image = {
    name: 'same.jpg',
    mimeType: 'image/jpeg',
    buffer: await readFile('examples/media/dawn.jpg'),
  }
  await files.setInputFiles(image)
  await p.locator('.uib').getByText('same.jpg', { exact: true }).waitFor()
  await plane.locator('img').evaluate((img) => img.decode())
  await drag(plane, 0.13, 0.14, 0.71, 0.77)
  const localRect = await rectangle(p)
  await p.reload()
  await p.locator('.uib').getByText('请重新选择本地文件', { exact: true }).waitFor()
  await pick('发送所选').click()
  await p.getByRole('alert').filter({ hasText: '重新选择' }).waitFor()
  let picker = p.waitForEvent('filechooser')
  await pick('重新选择').click()
  await (await picker).setFiles(image)
  await p.locator('.uib-rect').waitFor()
  assert.deepEqual(await rectangle(p), localRect)
  picker = p.waitForEvent('filechooser')
  await pick('替换').click()
  await (await picker).setFiles({ ...image, buffer: await readFile('examples/media/dusk.jpg') })
  await p.getByRole('alert').filter({ hasText: '重新标记' }).waitFor()
  assert.equal(await p.locator('.uib-rect').count(), 0)
  await pick('移除文件').click()
  assert.equal(await p.locator('.uib').getByText('same.jpg').count(), 0)
  await fileEvent('drop', 'examples/media/tone.mp3', 'drop.mp3', 'audio/mpeg')
  await waitVideo(p, 'audio')
  await interval(p)
  await fileEvent('paste', 'examples/media/pan.mp4', 'paste.mp4', 'video/mp4')
  await waitVideo(p, 'video')
  await interval(p)
  await pick('只检查备注').click()
  await packet().first().waitFor()
  assert.doesNotMatch(await packet().first().innerText(), /drop.mp3|paste.mp4|attachment/)
  await pick('发送所选').click()
  await p.locator('[data-stage=sent]').waitFor()
  const payload = await packet().first().innerText()
  assert.match(payload, /drop.mp3/)
  assert.match(payload, /paste.mp4/)
  assert.equal(payload.match(/"endMs":18000/g).length, 2)
  console.log('ok · picker, drop, paste, reselect with hash, remove, complete files with marks')

  await goto('html')
  const frame = p.frameLocator('iframe')
  const title = frame.locator('[data-field=title]')
  await title.fill('重新起名')
  await frame.getByText('重新起名').waitFor()
  await frame.locator('[data-field=badge]').uncheck()
  await frame.locator('[data-visible]').waitFor({ state: 'hidden' })
  assert.ok(
    await title.evaluate(() => {
      try {
        void parent.document
        return false
      } catch {
        return true
      }
    }),
  )
  await take('html')
  await pick('确认邀请函').click()
  assert.match(await packet().innerText(), /"badge":false/)
  await replaceSource({
    op: 'render',
    id: 'test',
    cards: [
      {
        id: 'a',
        title: 'Media in HTML',
        blocks: [
          {
            type: 'image',
            id: 'photos',
            assets: [{ kind: 'image', id: 'lake', name: '湖', src: 'examples/media/lake.jpg' }],
          },
          { type: 'html', html: '<img data-media="photos/lake" alt="湖面">' },
        ],
      },
    ],
  })
  await frame.locator('img').waitFor()
  await frame.locator('img').evaluate((el) => el.decode())
  console.log('ok · HTML isolation, two-way binding, authorized media')
  await goto('readonly')
  await waitVideo(p, 'video')
  await waitVideo(p, 'audio')
  assert.equal(await p.locator('.uib-buttons,.uib-time-controls,.uib-bottom,.uib-pick').count(), 0)
  await replaceSource({
    op: 'render',
    id: 'other',
    cards: [
      {
        id: 'a',
        title: 'A',
        blocks: [
          {
            type: 'image',
            id: 'broken',
            assets: [{ id: 'bad', src: 'examples/media/no.jpg', name: 'missing', kind: 'image' }],
          },
        ],
      },
      { id: 'b', title: 'B', blocks: [{ type: 'text', text: '其他内容正常' }] },
    ],
  })
  await p.getByRole('alert').filter({ hasText: '找不到素材' }).waitFor()
  await p.locator('.uib').getByText('其他内容正常').waitFor()
  assert.deepEqual(errors, [])
  console.log('ok · read-only views and recoverable media errors')
} catch (e) {
  if (p) {
    await p.screenshot({ path: '.local/browser-failure.png' }).catch(() => {})
    console.error((await p.locator('body').innerText()).slice(0, 700))
  }
  throw e
} finally {
  await chrome?.close()
  server.stop()
}
