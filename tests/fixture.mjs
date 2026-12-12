import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn, execFileSync } from 'node:child_process'
import { mkdir, writeFile, readFile, symlink, mkdtemp, access, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
export const scrub = (text) =>
  text.replace(/token=[^\s&)"']+/g, 'token=…').replace(/sk-[a-zA-Z0-9_-]+/g, 'test-credential')
async function listen(app) {
  app.listen(0, '127.0.0.1')
  await once(app, 'listening')
  return app.address().port
}
export async function browser() {
  let executablePath = process.env.CHROME_PATH
  const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  if (
    !executablePath &&
    (await access(mac).then(
      () => true,
      () => false,
    ))
  )
    executablePath = mac
  return chromium.launch({ executablePath, headless: true })
}

function stream(res, reply) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
  const event = (type, payload) =>
    res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...payload }) + '\n\n')
  const id = crypto.randomUUID()
  event('message_start', {
    message: {
      id: 'msg_' + id,
      type: 'message',
      role: 'assistant',
      model: 'deepseek-v4-pro',
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 30, output_tokens: 1 },
    },
  })
  let index = 0
  if (reply.text) {
    event('content_block_start', { index, content_block: { type: 'text', text: '' } })
    event('content_block_delta', { index, delta: { type: 'text_delta', text: reply.text } })
    event('content_block_stop', { index: index++ })
  }
  if (reply.tool) {
    event('content_block_start', {
      index,
      content_block: { type: 'tool_use', id: 'toolu_' + id, name: 'ui_blocks', input: {} },
    })
    event('content_block_delta', {
      index,
      delta: { type: 'input_json_delta', partial_json: JSON.stringify(reply.tool) },
    })
    event('content_block_stop', { index })
  }
  event('message_delta', {
    delta: { stop_reason: reply.tool ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { output_tokens: 110 },
  })
  event('message_stop', {})
  res.end()
}

export async function start(reply) {
  const root = await mkdtemp(join(tmpdir(), 'uib-dsh-'))
  const home = join(root, 'harness'),
    guest = join(root, 'guest'),
    profile = join(home, 'profiles/web'),
    cwd = join(guest, 'Documents/deepseek-harness/default-workspace')
  await mkdir(cwd, { recursive: true })
  const env = {
    HOME: guest,
    USER: 'tester',
    LOGNAME: 'tester',
    TMPDIR: root,
    PATH: process.env.PATH,
    LANG: 'zh_CN.UTF-8',
    LC_ALL: 'zh_CN.UTF-8',
    TERM: 'dumb',
    DSH_HOME: home,
    DSH_TELEMETRY_MODE: 'DISABLED',
  }
  const meta = JSON.parse(await readFile('package.json', 'utf8'))
  if (process.env.UIB_TARBALL) {
    const executable = process.env.DSH_BIN ?? 'dsh'
    execFileSync(executable, ['web', '--dump-config'], { env, cwd, stdio: ['ignore', 'ignore', 'inherit'] })
    execFileSync(executable, ['plugin', '--profile', 'web', 'add', resolve(process.env.UIB_TARBALL)], {
      env,
      cwd,
      timeout: 180000,
      stdio: 'inherit',
    })
    const index = JSON.parse(await readFile(join(profile, 'package.json'), 'utf8'))
    if (!index.dsh.profile.bundles.includes(meta.name)) throw new Error('plugin was not enabled')
    const file = join(profile, 'node_modules', meta.name)
    if ((await readFile(join(file, 'LICENSE'), 'utf8')) !== (await readFile('LICENSE', 'utf8')))
      throw new Error('license missing')
    console.log('ok · isolated CLI install and MIT license')
  } else {
    await mkdir(join(profile, 'node_modules'), { recursive: true })
    await symlink(resolve(process.env.UIB_PACKAGE || '.'), join(profile, 'node_modules', meta.name), 'dir')
    await writeFile(
      join(profile, 'package.json'),
      JSON.stringify({
        name: 'dsh-profile-web',
        private: true,
        dependencies: { [meta.name]: meta.version },
        dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app', meta.name] } },
      }),
    )
    await writeFile(join(profile, 'cordis.yml'), '[]\n')
    await writeFile(
      join(profile, 'pnpm-workspace.yaml'),
      'packages:\n  - .\nnodeLinker: hoisted\nautoInstallPeers: false\n',
    )
  }
  const requests = []
  const api = createServer(async (req, res) => {
    if (req.method !== 'POST' || !req.url.includes('messages')) {
      res.writeHead(404)
      res.end()
      return
    }
    let body = ''
    for await (const buf of req) body += buf
    const { messages = [], tools = [] } = JSON.parse(body)
    const last = messages.at(-1)?.content
    requests.push(last)
    const output = await reply({ last, requests, registered: tools.some((t) => t.name === 'ui_blocks') })
    stream(res, output)
  })
  const port = await listen(api)
  const reserve = createServer()
  const uiPort = await listen(reserve)
  await new Promise((r) => reserve.close(r))
  const base = 'http://127.0.0.1:' + port
  await writeFile(
    join(profile, 'cordis.patch.yml'),
    `- id: llm-deepseek
  name: "@deepseek-ai/dsh-llm-deepseek-api-key"
  config:
    baseURL: "${base}"
    thinking: disabled
    reasoningEffort: off
- id: session-title-llm
  name: "@deepseek-ai/dsh-session-title-first-prompt-llm"
  disabled: true
- id: workspace-controller
  name: "@deepseek-ai/dsh-api-workspace-controller"
  config:
    documentsDirectory: ${JSON.stringify(join(guest, 'Documents'))}
- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: 2026-09-28.1
`,
  )
  env.DEEPSEEK_API_KEY = 'sk-' + '0'.repeat(32)
  env.DEEPSEEK_BASE_URL = base
  const proc = spawn(
    process.env.DSH_BIN ?? 'dsh',
    ['web', '--host', '127.0.0.1', '--port', String(uiPort), '--no-open'],
    { cwd, stdio: ['ignore', 'pipe', 'pipe'], env },
  )
  let logs = ''
  const ready = new Promise((ok, fail) => {
    proc.once('error', fail)
    proc.once('exit', (code) => fail(new Error('DSH exited: ' + code)))
    const line = (d) => {
      logs += d.toString()
      const url = logs.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9%_.~-]+/)?.[0]
      if (url) ok(url)
    }
    proc.stdout.on('data', line)
    proc.stderr.on('data', line)
  })
  async function stop() {
    if (proc.pid && proc.exitCode === null && !proc.signalCode) {
      proc.kill('SIGTERM')
      const timer = setTimeout(() => proc.kill('SIGKILL'), 4000)
      await once(proc, 'exit').catch(() => {})
      clearTimeout(timer)
    }
    api.closeAllConnections()
    api.close()
    if (!process.env.UIB_KEEP_TEST_HOME) await rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
  let timer
  try {
    const url = await Promise.race([
      ready,
      new Promise((_, fail) => {
        timer = setTimeout(() => fail(new Error('DSH startup timeout')), 30000)
      }),
    ])
    return { root, cwd, requests, stop, url, logs: () => scrub(logs) }
  } catch (error) {
    await stop()
    console.error(scrub(logs).slice(-3000))
    throw error
  } finally {
    clearTimeout(timer)
  }
}

export async function openChat(page, url) {
  page.setDefaultTimeout(30000)
  page.on('pageerror', (e) => console.error('client error', scrub(e.message).slice(0, 350)))
  page.on('console', (e) => {
    if (e.type() === 'error' || e.text().includes('ui-blocks'))
      console.log('page', scrub(e.text()).slice(0, 360))
  })
  await page.route(/^https?:/, (r) =>
    new URL(r.request().url()).origin === new URL(url).origin ? r.continue() : r.abort(),
  )
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 })
  const editor = page
    .locator('[contenteditable=true][role=textbox],[contenteditable=true][data-lexical-editor]')
    .first()
  await page
    .getByText(/新会话|新对话|New session|New chat/)
    .first()
    .waitFor()
  if (
    !(await editor.waitFor({ timeout: 1400 }).then(
      () => true,
      () => false,
    ))
  ) {
    const pick = page.getByRole('button', { name: /选择工作区|Select workspace|Choose workspace/ }).first()
    if (await pick.isVisible()) {
      await pick.click()
      const choice = page.getByRole('button', { name: /默认工作区|Default workspace/ }).first()
      if (await choice.isVisible()) await choice.click()
      else await page.keyboard.press('Escape')
    }
  }
  await editor.waitFor()
  return async (content) => {
    await editor.fill(content)
    await page
      .getByRole('button', { name: /发送消息|Send message/ })
      .first()
      .click()
  }
}
