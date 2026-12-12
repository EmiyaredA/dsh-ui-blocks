import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { Block, Value, Values } from './types.ts'
import { flatten, isMedia, own } from './types.ts'
import { compatible } from './model.ts'
import { blobFor } from './view-model.ts'
import type { CardView } from './view-model.ts'

type Html = Extract<Block, { type: 'html' }>
const frameCss = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
body{margin:0;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:var(--ink,#242623);overflow-wrap:anywhere}
input:not([type=checkbox]),textarea,select{display:block;max-width:100%;width:100%;border:1px solid #8b918e66;border-radius:7px;padding:.55em .7em;background:transparent;color:inherit;font:inherit;outline-color:#16947d}
input,select,textarea{accent-color:#138472}
label{font-size:13px;font-weight:500}
img,video,audio{max-width:100%}
p,h1,h2,h3,h4,figure{margin:0}
[hidden]{display:none!important}`

// This function is serialized into an opaque-origin frame. Keep it fully self-contained.
function bridge() {
  type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  let initialized = false
  window.addEventListener('message', (event) => {
    if (initialized || event.source !== parent || event.data !== 'uib:init' || !event.ports[0]) return
    initialized = true
    const port = event.ports[0]
    const urls = new Map<string, string>()
    let controls: Control[] = []
    const shape = (e: Control) => {
      if (e instanceof HTMLSelectElement && e.multiple) return Array.from(e.selectedOptions, (o) => o.value)
      if (e instanceof HTMLInputElement) {
        if (e.type === 'checkbox') return e.checked
        if (e.type === 'number' || e.type === 'range') return e.value === '' ? '' : e.valueAsNumber
      }
      return e.value.slice(0, 16000)
    }
    port.onmessage = ({ data }) => {
      if (data.html !== undefined) {
        const main = document.querySelector('main')!
        main.innerHTML = data.html
        controls = Array.from(main.querySelectorAll<Control>('[data-field]'))
        for (const el of controls) {
          if (el.disabled) el.dataset.readonly = ''
          el.autocomplete = 'off'
          el.addEventListener('input', () => port.postMessage({ key: el.dataset.field, value: shape(el) }))
        }
        new ResizeObserver(() =>
          port.postMessage({ height: Math.ceil(main.getBoundingClientRect().height) + 3 }),
        ).observe(main)
      }
      if (data.media) {
        const { key, blob } = data.media
        const prev = urls.get(key)
        if (prev) URL.revokeObjectURL(prev)
        const url = URL.createObjectURL(blob)
        urls.set(key, url)
        for (const el of document.querySelectorAll<HTMLImageElement | HTMLMediaElement>('[data-media]')) {
          if (el.dataset.media !== key) continue
          el.src = url
          if (el instanceof HTMLMediaElement) el.controls = true
        }
      }
      if (!data.values) return
      const values = data.values
      document.documentElement.style.colorScheme = data.scheme
      document.body.style.setProperty('--ink', data.color)
      for (const el of controls) {
        const v = values[el.dataset.field!]
        el.disabled = data.locked || el.hasAttribute('data-readonly')
        if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = Boolean(v)
        else if (el instanceof HTMLSelectElement && Array.isArray(v)) {
          for (const o of el.options) o.selected = v.includes(o.value)
        } else if (el.value !== String(v ?? '')) el.value = String(v ?? '')
      }
      for (const el of document.querySelectorAll<HTMLElement>('[data-text]')) {
        const v = values[el.dataset.text!]
        el.textContent = Array.isArray(v) ? v.join('、') : String(v ?? '')
      }
      for (const el of document.querySelectorAll<HTMLElement>('[data-visible]'))
        el.hidden = !values[el.dataset.visible!]
    }
    port.start()
  })
}
function frameDoc() {
  const nonce = crypto.randomUUID().replaceAll('-', '')
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src blob:; media-src blob:"><style>${frameCss}</style></head><body><main></main><script nonce="${nonce}">(${bridge.toString()})()</script></body></html>`
}
export function HtmlBlock({ view, block }: { view: CardView; block: Html }) {
  const { ctl, card, values, locked } = view
  const element = useRef<HTMLIFrameElement>(null)
  const channel = useRef<MessagePort>()
  const [load, ready] = useState(0)
  const [height, resize] = useState(100)
  const [warning, warn] = useState('')
  const srcDoc = useMemo(frameDoc, [block.html])
  const latest = useRef(view)
  latest.current = view
  useEffect(() => {
    const frame = element.current?.contentWindow
    if (!load || !frame) return
    const abort = new AbortController()
    const { port1, port2 } = new MessageChannel()
    channel.current = port1
    port1.onmessage = ({ data }) => {
      if (typeof data?.height === 'number' && Number.isFinite(data.height)) {
        resize(Math.min(720, Math.max(40, data.height)))
        return
      }
      const { locked, ctl, card } = latest.current
      const field = block.fields?.find((f) => f.id === data?.key)
      if (!locked && field && compatible(field, data.value as Value))
        ctl.set(card, { [field.id]: data.value })
    }
    frame.postMessage('uib:init', '*', [port2])
    port1.postMessage({ html: block.html })
    warn('')
    // Only explicitly named, already declared workspace assets are shared. No paths or file handles.
    for (const b of flatten(card.blocks)) {
      if (!isMedia(b)) continue
      for (const asset of b.assets ?? []) {
        const key = b.id + '/' + asset.id
        if (asset.kind === 'file' || !block.html.includes('data-media="' + key + '"')) continue
        void blobFor(ctl, asset, abort.signal)
          .then((blob) => {
            if (!abort.signal.aborted) port1.postMessage({ media: { key, blob } })
          })
          .catch(() => {
            if (!abort.signal.aborted) warn('部分媒体无法载入')
          })
      }
    }
    return () => {
      abort.abort()
      port1.close()
      channel.current = undefined
    }
  }, [load, block, ctl, card])
  useEffect(() => {
    if (!channel.current || !element.current) return
    const allowed: Values = {}
    for (const f of block.fields ?? []) allowed[f.id] = own(values, f.id) ?? ''
    for (const [k, v] of Object.entries(card.data ?? {})) allowed['data.' + k] = v
    const style = getComputedStyle(element.current)
    channel.current.postMessage({ values: allowed, locked, color: style.color, scheme: style.colorScheme })
  }, [load, block, card, values, locked])
  return (
    <>
      <iframe
        ref={element}
        className="uib-html"
        title={card.title + ' · 自定义内容'}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        srcDoc={srcDoc}
        onLoad={() => ready((n) => n + 1)}
        style={{ height: block.height ?? height }}
      />
      {warning && <div role="alert">{warning}</div>}
    </>
  )
}
