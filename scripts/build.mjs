import { build } from 'esbuild'
import { z } from 'zod'
import { mkdir, copyFile, writeFile } from 'node:fs/promises'

await mkdir('dist', { recursive: true })
const common = { bundle: true, logLevel: 'warning', target: 'es2022', charset: 'utf8', legalComments: 'eof' }
await Promise.all([
  build({
    ...common,
    entryPoints: ['src/index.ts', 'src/protocol.ts'],
    outdir: 'dist',
    platform: 'node',
    format: 'esm',
    packages: 'external',
  }),
  build({
    ...common,
    entryPoints: ['src/client.tsx'],
    outfile: 'dist/client.js',
    platform: 'browser',
    format: 'cjs',
    external: ['react'],
    loader: { '.css': 'text' },
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    banner: {
      js: 'window.__ModuleLoader__.load({id:"dsh-ui-blocks",factory(require){var module={exports:{}};',
    },
    footer: { js: 'return module.exports;}});' },
  }),
])
await copyFile('icon.svg', 'dist/icon.svg')

const { input } = await import('../dist/protocol.js')
const schema = z.toJSONSchema(input, { target: 'draft-7', io: 'input' })
await writeFile('dist/ui-blocks.schema.json', JSON.stringify(schema, null, 2) + '\n')
