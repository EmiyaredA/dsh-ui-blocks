import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Cards } from '../src/Cards.tsx'
import { Controller } from '../src/controller.ts'
import { prepare } from '../src/protocol.ts'
import type { Projection, Group, Templates } from '../src/types.ts'
import { encode } from '../src/transport.ts'
import type { Transport } from '../src/model.ts'
import css from '../src/styles.css'
import gallery from '../examples/gallery.json'
import batch from '../examples/batch.json'
import template from '../examples/template.json'
import timeline from '../examples/timeline.json'
import uploads from '../examples/uploads.json'
import html from '../examples/html.json'
import readonly from '../examples/readonly.json'

const embedded: Record<string, { type: string; data: string }> | null = JSON.parse(
  document.getElementById('examples')?.textContent ?? 'null',
)
const style = document.createElement('style')
style.textContent = css
document.head.appendChild(style)
const samples: Record<string, { title: string } & object> = {
  gallery,
  batch,
  template,
  timeline,
  uploads,
  html,
  readonly,
}
const names = ['图片', '表单', '模板', '音视频', '上传', 'HTML', '只读']
const empty = (): Projection => ({ groups: [], templates: {}, delivered: [] })
// The demo replays its canned response just like the DSH journal. Persist no user data here.
function rewritten(current: Group): Group {
  const changed = {
    ...current.cards[0],
    data: {
      ...current.cards[0].data,
      short: '赶在清晨，去湖边。',
      full: '天刚亮，趁露水还在，来听一听湖边的风。',
    },
  }
  return { ...current, revision: current.revision + 1, cards: [changed, ...current.cards.slice(1)] }
}
function Playground({ id }: { id: string }) {
  const [source, edit] = useState(() => JSON.stringify(samples[id], null, 2))
  const [error, warn] = useState('')
  const [packets, log] = useState<string[]>([])
  const [state, load] = useState(() => {
    const result = prepare(samples[id], empty(), 'demo-' + id)
    return {
      group:
        id === 'template' && sessionStorage.getItem('uib-demo-rewrite')
          ? rewritten(result.group!)
          : result.group!,
      templates: result.templates ?? {},
    }
  })
  const [ctl, swap] = useState<Controller>(() => {
    const transport: Transport = {
      async read(asset, signal) {
        if (!asset.src.startsWith('examples/media/'))
          throw new Error('预览只允许 examples/media 中的示例素材')
        if (embedded) {
          const entry = embedded[asset.src]
          if (!entry) throw new Error('找不到素材')
          signal.throwIfAborted()
          return new Blob([Uint8Array.from(atob(entry.data), (c) => c.charCodeAt(0))], { type: entry.type })
        }
        const res = await fetch('/' + asset.src, { signal })
        if (!res.ok) throw new Error('找不到素材')
        return res.blob()
      },
      async send(packet, signal) {
        const payload = encode(packet)
        signal.throwIfAborted()
        log((list) => [
          payload.text +
            (payload.files.length
              ? '\n' + payload.files.map((f, i) => i + 1 + '. ' + f.name + ' · ' + f.size + ' B').join('\n')
              : ''),
          ...list,
        ])
        if (packet.items[0]?.actionId === 'rewrite' && packet.groupId === 'writing') {
          sessionStorage.setItem('uib-demo-rewrite', '1')
          ctl.update(rewritten(ctl.group))
        }
        return 'sent'
      },
    }
    return new Controller('demo', state.group, transport)
  })
  useEffect(() => () => ctl.close(), [ctl])
  function render() {
    try {
      const raw = JSON.parse(source)
      const current = {
        ...empty(),
        groups: raw.op === 'update' ? [ctl.group] : [],
        templates: state.templates,
      }
      const result = prepare(raw, current, 'demo-' + id)
      const templates: Templates = { ...state.templates, ...result.templates }
      const group: Group = result.group ?? ctl.group
      if (group.id !== ctl.group.id && raw.op !== 'update') {
        // A fresh render starts a new demo object, leaving the previous draft intact.
        const next = new Controller('demo', group, ctl.transport)
        swap(next)
      } else if (result.group) {
        ctl.update({ ...group, revision: ctl.group.revision + 1 })
      }
      load({ templates, group })
      warn(result.group ? '' : result.text)
    } catch (e) {
      warn((e as Error).message)
    }
  }
  function clear() {
    localStorage.removeItem(ctl.key)
    if (id === 'template') sessionStorage.removeItem('uib-demo-rewrite')
    location.reload()
  }
  return (
    <>
      <Cards ctl={ctl} />
      {packets.map((p, i) => (
        <pre key={i} className="demo-packet">
          {p}
        </pre>
      ))}
      <details className="demo-editor">
        <summary>编辑 UI 声明</summary>
        <textarea
          rows={15}
          value={source}
          spellCheck={false}
          aria-label="JSON 声明"
          onChange={(e) => edit(e.target.value)}
        />
        <button onClick={render}>渲染声明</button> <button onClick={clear}>清除此示例的本地状态</button>
        {error && <p className="demo-error">{error}</p>}
      </details>
      <footer>本地模拟回传 · 消息展示在卡片下方，文件留在当前浏览器，不会连接模型。</footer>
    </>
  )
}

const key = () => (Object.hasOwn(samples, location.hash.slice(1)) ? location.hash.slice(1) : 'gallery')
function App() {
  const [id, choose] = useState(key)
  const [dark, toggle] = useState(matchMedia('(prefers-color-scheme:dark)').matches)
  useEffect(() => {
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  }, [dark])
  useEffect(() => {
    const listener = () => choose(key())
    window.addEventListener('hashchange', listener)
    return () => window.removeEventListener('hashchange', listener)
  }, [])
  return (
    <>
      <header>
        <h1>UI Blocks</h1>
        <span>DSH 插件 · 本地预览</span>
        <button onClick={() => toggle((v) => !v)}>{dark ? '浅色' : '深色'}</button>
      </header>
      <nav aria-label="示例">
        {Object.keys(samples).map((name, i) => (
          <button
            key={name}
            aria-pressed={name === id}
            onClick={() => {
              location.hash = name
            }}
          >
            {names[i]}
          </button>
        ))}
      </nav>
      <Playground key={id} id={id} />
    </>
  )
}
createRoot(document.getElementById('demo')!).render(<App />)
