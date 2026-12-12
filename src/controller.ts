import { flatten, isField, isMedia, own } from './types.ts'
import type { Action, Card, Group, Mark, MediaBlock, Values } from './types.ts'
import {
  assetList,
  batchCards,
  compatible,
  decision,
  emptyDraft,
  isFinal,
  kindOf,
  markKey,
  resolveFields,
} from './model.ts'
import type { Draft, Packet, Ticket, Transport, Local } from './model.ts'

type Drafts = Record<string, Draft>
export interface StorageLike {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}
const msg = (err: unknown) => (err instanceof Error ? err.message : '操作失败，请重试')
function safeStorage(): StorageLike | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return
  }
}
function persistable(c: Card, d: Draft): Draft {
  if (isFinal(d.ticket) && d.ticket?.stage === 'sent')
    return { ...emptyDraft(), ticket: d.ticket, completed: true }
  const fields: Values = {}
  for (const b of flatten(c.blocks)) {
    if (!isMedia(b) && (!isField(b) || b.type === 'password' || b.sensitive)) continue
    const value = own(d.fields, b.id)
    if (value !== undefined && compatible(b, value)) fields[b.id] = value
  }
  const ticket = d.ticket ? { ...d.ticket, error: undefined } : undefined
  return { fields, marks: d.marks, files: d.files, decision: d.decision, ticket }
}

function allowedFiles(block: MediaBlock, items: Local[]) {
  if (block.type !== 'files' || !Array.isArray(items)) return []
  return items
    .filter(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        /^local-[a-f0-9-]{36}$/i.test(item.id) &&
        typeof item.name === 'string' &&
        Number.isFinite(item.size) &&
        ['image', 'audio', 'video', 'file'].includes(item.kind) &&
        (!block.accept || block.accept.includes(item.kind)),
    )
    .slice(0, block.multiple ? 32 : 1)
}
// This stamp detects a changed declaration while a view was unmounted. It is never used for file identity.
function stamp(c: Card) {
  let hash = 2166136261
  for (const ch of JSON.stringify(c)) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619)
  return hash.toString(36)
}
export function restore(group: Group, serialized: string | null): Drafts {
  const drafts: Drafts = {}
  for (const c of group.cards) drafts[c.id] = emptyDraft()
  if (!serialized) return drafts
  try {
    const { cards, stamps } = JSON.parse(serialized)
    for (const card of group.cards) {
      const saved = cards?.[card.id] as Draft | undefined
      if (!saved?.fields || !saved.marks || !saved.files) continue
      const changed = stamps?.[card.id] !== stamp(card)
      const d = persistable(
        card,
        changed ? { ...saved, decision: undefined, ticket: undefined, completed: false } : saved,
      )
      if (
        !d.ticket?.id?.startsWith('uib-') ||
        !card.actions?.some((a) => a.id === d.ticket?.action && a.kind === d.ticket.kind)
      )
        delete d.ticket
      if (d.ticket?.stage === 'failed') d.ticket.error = '上次发送失败，请核对后重试'
      if (d.ticket?.stage === 'sending')
        d.ticket = { ...d.ticket, stage: 'failed', error: '上次发送中断，请核对后重试' }
      if (!card.actions?.some((a) => a.id === d.decision)) delete d.decision
      const files: Draft['files'] = {},
        marks: Draft['marks'] = {}
      for (const block of flatten(card.blocks)) {
        if (!isMedia(block)) continue
        const items = allowedFiles(block, d.files[block.id])
        if (items.length) files[block.id] = items
        for (const asset of [...(block.assets ?? []), ...items]) {
          const key = markKey(block.id, asset)
          const m = d.marks[key]
          if (
            block.annotate &&
            m &&
            ((m.type === 'time' &&
              Number.isSafeInteger(m.startMs) &&
              Number.isSafeInteger(m.endMs) &&
              m.startMs >= 0 &&
              m.endMs > m.startMs) ||
              (m.type === 'rect' &&
                m.basisWidth > 0 &&
                m.basisHeight > 0 &&
                m.x >= 0 &&
                m.y >= 0 &&
                m.width > 0 &&
                m.height > 0 &&
                m.x + m.width <= 1.000001 &&
                m.y + m.height <= 1.000001))
          )
            marks[key] = m
        }
      }
      drafts[card.id] = { ...d, files, marks }
    }
  } catch {
    /* Ignore broken or obsolete local data. */
  }
  return drafts
}

async function fingerprint(file: File) {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
function editable(d: Draft) {
  if (isFinal(d.ticket) || d.ticket?.stage === 'sending') throw new Error('当前操作已经提交')
}
function edited(d: Draft): Draft {
  return {
    ...d,
    decision: undefined,
    error: undefined,
    ticket: ['removed', 'failed'].includes(d.ticket?.stage ?? '') ? undefined : d.ticket,
  }
}

/** One controller per (host session, originating call, group). Cards share no global form state. */
export class Controller {
  group: Group
  readonly session: string
  readonly transport: Transport
  readonly storage?: StorageLike
  readonly key: string
  readonly files = new Map<string, File>()
  private listeners = new Set<() => void>()
  private pending = new Map<string, AbortController>()
  private state: Drafts
  private seen = new Set<string>()
  private stamps: Record<string, string>
  persistenceWarning = false
  constructor(session: string, group: Group, transport: Transport, storage = safeStorage()) {
    this.session = session
    this.group = group
    this.transport = transport
    this.stamps = Object.fromEntries(group.cards.map((c) => [c.id, stamp(c)]))
    this.storage = storage
    this.persistenceWarning = !storage
    this.key = 'dsh-ui-blocks.v1.' + [session, group.id, group.callId].map(encodeURIComponent).join('.')
    let saved = null
    try {
      saved = storage?.getItem(this.key) ?? null
    } catch {
      this.persistenceWarning = true
    }
    this.state = restore(group, saved)
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  snapshot = () => this.state
  private commit(patch: Drafts) {
    this.state = { ...this.state, ...patch }
    try {
      const cards = Object.fromEntries(this.group.cards.map((c) => [c.id, persistable(c, this.state[c.id])]))
      this.storage?.setItem(this.key, JSON.stringify({ cards, stamps: this.stamps }))
    } catch {
      this.persistenceWarning = true
    }
    this.listeners.forEach((fn) => fn())
  }
  update(group: Group) {
    if (
      group.id !== this.group.id ||
      group.callId !== this.group.callId ||
      group.revision <= this.group.revision
    )
      return
    const next: Drafts = {}
    for (const c of group.cards) {
      const d = this.state[c.id]
      const old = this.group.cards.find((x) => x.id === c.id)
      if (!d || !old) {
        next[c.id] = emptyDraft()
        continue
      }
      if (JSON.stringify(c) === JSON.stringify(old)) {
        next[c.id] = d
        continue
      }
      const fields: Values = {},
        files: Draft['files'] = {},
        marks: Draft['marks'] = {}
      const prev = flatten(old.blocks)
      for (const b of flatten(c.blocks)) {
        if (!isField(b) && !isMedia(b)) continue
        const before = prev.find((v) => 'id' in v && v.id === b.id)
        if (!before || before.type !== b.type) continue
        if (isField(before) && (before.type === 'password' || before.sensitive)) continue
        const v = own(d.fields, b.id)
        if (v !== undefined && compatible(b, v)) fields[b.id] = v
        if (isMedia(b)) {
          const kept = allowedFiles(b, d.files[b.id])
          if (kept.length) files[b.id] = kept
          for (const a of [...(b.assets ?? []), ...kept]) {
            const key = markKey(b.id, a)
            if (d.marks[key]) marks[key] = d.marks[key]
          }
        }
      }
      next[c.id] = { fields, files, marks, ...(d.ticket?.stage === 'sending' ? { ticket: d.ticket } : {}) }
    }
    this.group = group
    this.stamps = Object.fromEntries(group.cards.map((c) => [c.id, stamp(c)]))
    this.commit(next)
    this.releaseUnused()
  }
  private releaseUnused() {
    const refs = new Set(
      Object.values(this.state).flatMap((d) => Object.values(d.files).flatMap((fs) => fs.map((f) => f.id))),
    )
    for (const id of this.files.keys()) if (!refs.has(id)) this.files.delete(id)
  }
  set(card: Card, fields: Values) {
    const d = this.state[card.id]
    editable(d)
    const next = { ...d.fields }
    for (const [id, v] of Object.entries(fields)) {
      const b = flatten(card.blocks).find((x) => 'id' in x && x.id === id)
      if (b && (isMedia(b) || isField(b)) && compatible(b, v)) next[id] = v
    }
    this.commit({ [card.id]: { ...edited(d), fields: next } })
  }
  reset(c: Card) {
    if (this.state[c.id].loading) return
    editable(this.state[c.id])
    this.commit({ [c.id]: emptyDraft() })
    this.releaseUnused()
  }
  report(c: Card, error: string) {
    this.commit({ [c.id]: { ...this.state[c.id], error } })
  }
  mark(c: Card, b: MediaBlock, assetId: string, mark?: Mark) {
    const d = this.state[c.id]
    editable(d)
    const asset = assetList(b, d).find((a) => a.id === assetId)
    if (!asset) return
    const marks = { ...d.marks },
      key = markKey(b.id, asset)
    if (mark) marks[key] = mark
    else delete marks[key]
    const selected = resolveFields(c, d)[b.id] as string[]
    const next = b.multiple ? [...new Set([...selected, assetId])] : [assetId]
    this.commit({ [c.id]: { ...edited(d), fields: { ...d.fields, [b.id]: next }, marks } })
  }
  async add(c: Card, b: MediaBlock, incoming: File[], replace?: string) {
    const d = this.state[c.id]
    if (!incoming.length || d.loading) return
    editable(d)
    this.commit({ [c.id]: { ...d, loading: true } })
    try {
      await this.stageFiles(c, b, incoming, replace)
    } finally {
      const current = this.state[c.id]
      if (current.loading) this.commit({ [c.id]: { ...current, loading: false } })
    }
  }
  private async stageFiles(c: Card, b: MediaBlock, incoming: File[], replace?: string) {
    const count = b.multiple && !replace ? incoming.length : 1
    const items: { local: Local; file: File }[] = []
    for (const file of incoming.slice(0, count)) {
      const kind = kindOf(file)
      if (b.accept && !b.accept.includes(kind)) throw new Error('文件类型不匹配 · ' + file.name)
      if (!file.size) throw new Error('不能提交空文件')
      // Large media are previewed straight from File; never allocate their full contents for recovery.
      const digest =
        file.size <= 32 * 1024 * 1024 && globalThis.crypto?.subtle ? await fingerprint(file) : undefined
      items.push({
        local: { id: 'local-' + crypto.randomUUID(), kind, name: file.name, size: file.size, digest },
        file,
      })
    }
    if (!this.group.cards.includes(c)) throw new Error('卡片已更新，请重新选择')
    const d = this.state[c.id]
    editable(d)
    let list = [...(d.files[b.id] ?? [])]
    const previous = replace ? list.find((x) => x.id === replace) : !b.multiple ? list[0] : undefined
    if (previous) list = list.filter((x) => x.id !== previous.id)
    if (items.length + list.length > 32) throw new Error('一次最多添加 32 个文件')
    let selected = b.multiple ? (resolveFields(c, d)[b.id] as string[]).filter((k) => k !== previous?.id) : []
    const marks = { ...d.marks }
    let notice = ''
    for (const { local, file } of items) {
      if (previous) {
        if (previous.digest && previous.digest === local.digest) local.id = previous.id
        else if (marks[markKey(b.id, previous)]) {
          delete marks[markKey(b.id, previous)]
          notice = '文件内容发生变化或无法核对，请重新标记'
        }
      }
      this.files.set(local.id, file)
      list.push(local)
      selected = [...selected, local.id]
    }
    this.commit({
      [c.id]: {
        ...edited(d),
        error: notice,
        fields: { ...d.fields, [b.id]: selected },
        files: { ...d.files, [b.id]: list },
        marks,
      },
    })
    this.releaseUnused()
  }
  remove(c: Card, b: MediaBlock, id: string) {
    const d = this.state[c.id]
    editable(d)
    const item = d.files[b.id]?.find((f) => f.id === id)
    if (!item) return
    const marks = { ...d.marks }
    delete marks[markKey(b.id, item)]
    const selected = (resolveFields(c, d)[b.id] as string[]).filter((k) => k !== id)
    this.commit({
      [c.id]: {
        ...edited(d),
        fields: { ...d.fields, [b.id]: selected },
        files: { ...d.files, [b.id]: d.files[b.id].filter((f) => f.id !== id) },
        marks,
      },
    })
    this.releaseUnused()
  }
  async act(card: Card, a: Action) {
    const d = this.state[card.id]
    if (d.loading || isFinal(d.ticket) || d.ticket?.stage === 'sending') return
    if (a.kind === 'reset') {
      this.reset(card)
      return
    }
    if (a.kind === 'set') {
      this.set(card, a.values ?? {})
      return
    }
    if (a.kind !== 'request' && this.group.mode === 'batch') {
      try {
        decision(card, d, a, this.files)
        this.commit({ [card.id]: { ...d, decision: a.id, error: undefined } })
      } catch (e) {
        this.report(card, msg(e))
      }
      return
    }
    await this.send([{ card, a }])
  }
  async batch() {
    const items: { card: Card; a: Action }[] = []
    for (const card of batchCards(this.group)) {
      const d = this.state[card.id]
      if (isFinal(d.ticket)) continue
      const a = card.actions?.find((x) => x.id === d.decision && (x.kind === 'submit' || x.kind === 'reject'))
      if (!a) {
        this.report(card, '请先选择一项操作')
        return
      }
      items.push({ card, a })
    }
    if (items.length) await this.send(items)
  }
  private async send(items: { card: Card; a: Action }[]) {
    const decisions: Packet['items'] = []
    for (const { card, a } of items) {
      const d = this.state[card.id]
      if (d.loading || isFinal(d.ticket) || d.ticket?.stage === 'sending') return
      try {
        decisions.push(decision(card, d, a, this.files))
      } catch (e) {
        this.report(card, msg(e))
        return
      }
    }
    const previous = this.state[items[0].card.id].ticket
    const retry =
      previous?.stage === 'failed' &&
      items.every(({ card, a }) => {
        const t = this.state[card.id].ticket
        return t?.id === previous.id && t.action === a.id
      })
    const id = retry ? previous.id : 'uib-' + crypto.randomUUID()
    const changes: Drafts = {}
    for (const { card, a } of items) {
      changes[card.id] = {
        ...this.state[card.id],
        error: undefined,
        ticket: { id, action: a.id, kind: a.kind, stage: 'sending' },
      }
    }
    this.commit(changes)
    const ctrl = new AbortController()
    this.pending.set(id, ctrl)
    try {
      const stage = await this.transport.send(
        {
          requestId: id,
          groupId: this.group.id,
          title: this.group.title ?? this.group.id,
          revision: this.group.revision,
          items: decisions,
        },
        ctrl.signal,
      )
      this.settle(id, this.seen.has(id) ? 'sent' : stage)
    } catch (e) {
      this.settle(id, 'failed', ctrl.signal.aborted ? '发送已取消' : msg(e))
    } finally {
      this.pending.delete(id)
    }
  }
  private settle(id: string, stage: Ticket['stage'], error?: string) {
    const changes: Drafts = {}
    for (const [key, d] of Object.entries(this.state)) {
      const t = d.ticket
      if (t?.id !== id || t.stage === 'sent' || t.stage === stage) continue
      changes[key] = { ...d, ticket: { ...t, stage, error } }
    }
    if (Object.keys(changes).length) this.commit(changes)
  }
  observe(delivered: string[], queued: string[] = []) {
    this.seen = new Set(delivered)
    for (const d of Object.values(this.state)) {
      const id = d.ticket?.id
      if (!id) continue
      if (this.seen.has(id)) this.settle(id, 'sent')
      else if (queued.includes(id)) this.settle(id, 'queued')
    }
  }
  reconcile(delivered: string[], queued: string[]) {
    for (const d of Object.values(this.state)) {
      const t = d.ticket
      if (
        t?.stage === 'queued' &&
        !this.pending.has(t.id) &&
        !delivered.includes(t.id) &&
        !queued.includes(t.id)
      )
        this.settle(t.id, 'removed')
    }
  }
  cancel(id: string) {
    this.pending.get(id)?.abort()
  }
  close() {
    for (const ctrl of this.pending.values()) ctrl.abort()
    this.files.clear()
    this.listeners.clear()
  }
}
