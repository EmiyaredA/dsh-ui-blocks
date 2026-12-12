import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
const dir = resolve('.local/release')
await mkdir(dir, { recursive: true })
const npm = (args) =>
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { encoding: 'utf8' })
npm(['run', 'build'])
const [pack] = JSON.parse(npm(['pack', '--ignore-scripts', '--json', '--pack-destination', dir]))
const paths = pack.files.map((f) => f.path)
const manifest = JSON.parse(await readFile('package.json', 'utf8'))
assert.equal(manifest.license, 'MIT')
assert.equal(pack.name, manifest.name)
for (const name of [
  'LICENSE',
  'README.md',
  'docs/protocol.md',
  'dist/protocol.d.ts',
  'dist/ui-blocks.schema.json',
  'THIRD_PARTY_NOTICES.md',
  'dist/index.js',
  'dist/client.js',
  'cordis.patch.yml',
  'examples/gallery.json',
  'examples/media/pan.mp4',
]) {
  assert.ok(paths.includes(name), 'missing ' + name)
}
for (const path of paths)
  assert.match(
    path,
    /^(?:dist\/[^/]+\.(?:js|svg|d\.ts|schema\.json)|examples\/(?:\w+\.json|media\/[\w.-]+)|docs\/protocol\.md|LICENSE|THIRD_PARTY_NOTICES\.md|README\.md|package\.json|icon\.svg|cordis\.patch\.yml)$/,
  )
console.log('package', pack.filename, pack.size + ' bytes', paths.length + ' files')
process.env.UIB_TARBALL = resolve(dir, pack.filename)
await import('./dsh.mjs')
