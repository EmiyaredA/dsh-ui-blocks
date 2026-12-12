import { build } from 'esbuild'
import { createServer } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'

export async function preview(port = 0) {
  const { outputFiles } = await build({
    entryPoints: ['demo/main.tsx'],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'iife',
    target: 'es2022',
    charset: 'utf8',
    loader: { '.css': 'text' },
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  const names = await readdir('examples/media')
  const types = { mp4: 'video/mp4', mp3: 'audio/mpeg', jpg: 'image/jpeg', csv: 'text/csv' }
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
      res.end(outputFiles[0].contents)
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
  const server = await preview(Number(process.env.PORT ?? 4173))
  console.log('UI Blocks · local preview', server.url)
}
