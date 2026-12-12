import { build } from 'esbuild'
import { createServer } from 'node:http'
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'

const types = { mp4: 'video/mp4', mp3: 'audio/mpeg', jpg: 'image/jpeg', csv: 'text/csv' }
async function bundle(minify = false) {
  const { outputFiles } = await build({
    entryPoints: ['demo/main.tsx'],
    bundle: true,
    write: false,
    minify,
    supported: { 'inline-script': true },
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    charset: 'utf8',
    loader: { '.css': 'text' },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  return outputFiles[0].contents
}
export async function offline() {
  const assets = {}
  for (const name of ['dawn.jpg', 'dusk.jpg', 'lake.jpg', 'tone.mp3', 'pan.mp4', 'cues.csv']) {
    const path = 'examples/media/' + name
    assets[path] = { type: types[name.split('.').pop()], data: (await readFile(path)).toString('base64') }
  }
  const notices = []
  for (const path of [
    'LICENSE',
    'THIRD_PARTY_NOTICES.md',
    'node_modules/react/LICENSE',
    'node_modules/react-dom/LICENSE',
    'node_modules/scheduler/LICENSE',
  ]) {
    notices.push(path + '\n' + (await readFile(path, 'utf8')))
  }
  const text = notices.join('\n\n').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  const shell = await readFile('demo/index.html', 'utf8')
  const js = Buffer.from(await bundle(true)).toString('utf8')
  if (/<\/script/i.test(js)) throw new Error('Unescaped script tag in browser bundle')
  const body =
    '<details style="max-width:700px;margin:auto;padding:0 14px 40px;opacity:.7"><summary>开源许可证</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">' +
    text +
    '</pre></details>' +
    '<script id="examples" type="application/json">' +
    JSON.stringify(assets) +
    '</script><script>' +
    js +
    '</script>'
  const output = '.local/release/ui-blocks-demo.html'
  await mkdir('.local/release', { recursive: true })
  await writeFile(
    output,
    shell.replace('<script src="/ui.js"></script>', () => body),
  )
  return output
}

export async function preview(port = 0) {
  const js = await bundle()
  const names = await readdir('examples/media')
  const html = await readFile('demo/index.html')
  const app = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    res.setHeader('x-content-type-options', 'nosniff')
    res.setHeader('cache-control', 'no-store')
    if (url.pathname === '/') {
      res.setHeader('content-type', 'text/html; charset=utf-8')
      res.end(html)
      return
    }
    if (url.pathname === '/ui.js') {
      res.setHeader('content-type', 'text/javascript; charset=utf-8')
      res.end(js)
      return
    }
    const name = names.find((n) => url.pathname === '/examples/media/' + n)
    if (name) {
      res.setHeader('content-type', types[name.split('.').pop()] ?? 'application/octet-stream')
      res.end(await readFile('examples/media/' + name))
      return
    }
    if (url.pathname === '/favicon.ico') {
      res.writeHead(204)
      res.end()
      return
    }
    res.writeHead(404)
    res.end()
  })
  app.listen(port, '127.0.0.1')
  await once(app, 'listening')
  return {
    url: 'http://127.0.0.1:' + app.address().port,
    stop: () => {
      app.closeAllConnections()
      app.close()
    },
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('--offline')) console.log('Offline preview', await offline())
  else {
    const server = await preview(Number(process.env.PORT ?? 4173))
    console.log('UI Blocks · local preview', server.url)
  }
}
