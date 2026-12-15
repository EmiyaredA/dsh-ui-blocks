/** Actual React Player with controlled native promises; no media/network required. */
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve, dirname } from 'node:path'
import { build } from 'esbuild'
import { browser } from './fixture.mjs'
const source = resolve('src/Player.tsx'),
  override = process.argv[2] && resolve(process.argv[2])
const result = await build({
  stdin: {
    contents: `import React from 'react';import{createRoot}from'react-dom/client';import{Player}from'./src/Player.tsx';function Demo(){const[span,change]=React.useState({type:'time',startMs:12000,endMs:18000});return <Player src='' name='controlled media' video={window.video} span={span} change={change} fail={()=>{}}/>};window.root=createRoot(document.getElementById('root'));window.root.render(<Demo/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
    sourcefile: 'player-regression.tsx',
  },
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: override
    ? [
        {
          name: 'old-player-proof',
          setup(builder) {
            builder.onLoad({ filter: /\/Player\.tsx$/ }, async ({ path }) =>
              path === source
                ? { contents: await readFile(override, 'utf8'), loader: 'tsx', resolveDir: dirname(source) }
                : undefined,
            )
          },
        },
      ]
    : [],
})
const chrome = await browser()
let passed = 0
async function scenario(video, name, run) {
  const page = await chrome.newPage()
  try {
    await page.setContent('<div id="root"></div>')
    await page.evaluate((video) => {
      window.video = video
      window.plays = []
      window.pauses = 0
      const states = new WeakMap()
      const state = (node) => {
        if (!states.has(node)) states.set(node, { paused: true })
        return states.get(node)
      }
      Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
        get() {
          return 60
        },
      })
      Object.defineProperty(HTMLMediaElement.prototype, 'paused', {
        get() {
          return state(this).paused
        },
      })
      HTMLMediaElement.prototype.play = function () {
        state(this).paused = false
        return new Promise((resolve, reject) => window.plays.push({ resolve, reject, node: this }))
      }
      HTMLMediaElement.prototype.pause = function () {
        const old = state(this).paused
        state(this).paused = true
        window.pauses++
        if (!old) setTimeout(() => this.dispatchEvent(new Event('pause')), 0)
      }
    }, video)
    await page.addScriptTag({ content: result.outputFiles[0].text })
    const media = page.getByLabel('controlled media', { exact: true })
    await media.evaluate((node) => node.dispatchEvent(new Event('durationchange')))
    await page.getByRole('button', { name: '回放选段', exact: true }).waitFor()
    const start = () => page.getByRole('button', { name: '回放选段', exact: true }).click()
    const settle = (index = 0, error = false) =>
      page.evaluate(
        ({ index, error }) => {
          const work = window.plays[index]
          error ? work.reject(new Error('late rejection')) : work.resolve()
        },
        { index, error },
      )
    await run({ page, media, start, settle })
    passed++
    console.log((video ? 'video' : 'audio') + ' ' + name + ' passed')
  } finally {
    await page.close()
  }
}
try {
  for (const video of [false, true]) {
    await scenario(
      video,
      'edit pending start ignores late success',
      async ({ page, media, start, settle }) => {
        await start()
        await page.getByLabel('起点（秒）', { exact: true }).fill('15')
        await page.getByLabel('起点（秒）', { exact: true }).blur()
        assert.match(await page.locator('.uib-fine').innerText(), /0:15 – 0:18/)
        assert.equal(await media.evaluate((node) => node.paused), true)
        await settle()
        await page.getByRole('button', { name: '回放选段', exact: true }).waitFor()
        assert.equal(await page.getByRole('button', { name: '暂停', exact: true }).count(), 0)
      },
    )
    await scenario(
      video,
      'clear pending segment ignores late rejection',
      async ({ page, media, start, settle }) => {
        await start()
        await page.getByRole('button', { name: '清除选段', exact: true }).click()
        await settle(0, true)
        await page.getByRole('button', { name: '回放选段', exact: true }).waitFor()
        assert.equal(await page.getByRole('alert').count(), 0)
        assert.equal(await media.evaluate((node) => node.paused), true)
      },
    )
    await scenario(
      video,
      'cancel and play again owns the current promise',
      async ({ page, media, start, settle }) => {
        await start()
        await page.getByRole('button', { name: '取消回放', exact: true }).click()
        await start()
        const pauses = await page.evaluate(() => window.pauses)
        await settle(0)
        assert.equal(await page.evaluate(() => window.pauses), pauses)
        await settle(1)
        await page.getByRole('button', { name: '暂停', exact: true }).waitFor()
        assert.equal(await media.evaluate((node) => node.paused), false)
      },
    )
    await scenario(
      video,
      'native pause invalidates pending playback',
      async ({ page, media, start, settle }) => {
        await start()
        await media.evaluate((node) => node.pause())
        await page.getByRole('button', { name: '回放选段', exact: true }).waitFor()
        await settle()
        assert.equal(await page.getByRole('button', { name: '暂停', exact: true }).count(), 0)
      },
    )
    await scenario(
      video,
      'normal playback pauses at the segment end',
      async ({ page, media, start, settle }) => {
        await start()
        await settle()
        await page.getByRole('button', { name: '暂停', exact: true }).waitFor()
        await media.evaluate((node) => (node.currentTime = 18.1))
        await page.getByRole('button', { name: '回放选段', exact: true }).waitFor()
        assert.equal(await media.evaluate((node) => node.currentTime), 18)
        assert.equal(await media.evaluate((node) => node.paused), true)
      },
    )
    await scenario(video, 'unmount cancels pending owned playback', async ({ page, start, settle }) => {
      await start()
      await page.evaluate(() => window.root.unmount())
      assert.equal(await page.evaluate(() => window.plays[0].node.paused), true)
      await settle()
    })
  }
  console.log(
    JSON.stringify({
      passed,
      source: override || source,
      scope: 'Actual React/Chrome; controlled native media promises, no real audio/video decode.',
    }),
  )
} finally {
  await chrome.close()
}
