import { isField, isMedia, own, flatten } from './types.ts'
import type {
  Action,
  Asset,
  AssetKind,
  Block,
  Card,
  Field,
  Group,
  Mark,
  MediaBlock,
  Value,
  Values,
} from './types.ts'

export interface Local {
  id: string
  kind: AssetKind
  name: string
  size: number
  digest?: string
}
export type Stage = 'sending' | 'queued' | 'sent' | 'failed' | 'removed'
export interface Ticket {
  id: string
  stage: Stage
  action: string
  kind: Action['kind']
  error?: string
}
export interface Draft {
  completed?: boolean
  loading?: boolean
  fields: Values
  marks: Record<string, Mark>
  files: Record<string, Local[]>
  decision?: string
  ticket?: Ticket
  error?: string
}
export interface Picked {
  id: string
  name: string
  kind: AssetKind
  source?: string
  revision?: string
  mark?: Mark
  file?: File
}
export interface Decision {
  cardId: string
  title: string
  actionId: string
  label: string
  kind: Action['kind']
  values: Values
  media: Record<string, Picked[]>
}
export interface Packet {
  requestId: string
  groupId: string
  title: string
  revision: number
  items: Decision[]
}
export interface Transport {
  send: (packet: Packet, signal: AbortSignal) => Promise<'queued' | 'sent'>
  read?: (asset: Asset, signal: AbortSignal) => Promise<Blob>
  open?: (path: string) => void
}
export const emptyDraft = (): Draft => ({ fields: {}, marks: {}, files: {} })
export const markKey = (field: string, asset: Asset | Local) =>
  JSON.stringify([
    field,
    asset.id,
    'src' in asset
      ? (asset.revision ?? (asset.src.startsWith('data:') ? asset.id : asset.src))
      : (asset.digest ?? asset.id),
  ])
export function assetList(block: MediaBlock, d: Draft): (Asset | Local)[] {
  return [...(block.assets ?? []), ...(own(d.files, block.id) ?? [])]
}
export function initial(b: Field | MediaBlock): Value {
  if (b.initial !== undefined) return b.initial
  if (isMedia(b))
    return b.type !== 'files' && b.type !== 'gallery' && !b.multiple && b.assets?.length === 1
      ? [b.assets[0].id]
      : []
  switch (b.type) {
    case 'checkbox':
      return false
    case 'slider':
      return b.min ?? 0
    case 'multiselect':
      return []
    default:
      return ''
  }
}
function validDate(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const date = new Date(v + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(v + 'T')
}
export function compatible(b: Field | MediaBlock, v: Value) {
  if (isMedia(b))
    return (
      Array.isArray(v) &&
      (b.multiple || v.length <= 1) &&
      new Set(v).size === v.length &&
      v.every((s) => typeof s === 'string')
    )
  switch (b.type) {
    case 'checkbox':
      return typeof v === 'boolean'
    case 'number':
      return v === '' || (typeof v === 'number' && Number.isFinite(v))
    case 'slider':
      return typeof v === 'number' && Number.isFinite(v)
    case 'multiselect':
      return (
        Array.isArray(v) &&
        new Set(v).size === v.length &&
        v.every((x) => b.options?.some((o) => o.value === x))
      )
    case 'date':
      return typeof v === 'string' && (!v || validDate(v))
    case 'select':
    case 'radio':
      return v === '' || !!b.options?.some((o) => o.value === v)
    default:
      return typeof v === 'string' && v.length <= 16000
  }
}
export function resolveFields(c: Card, d: Draft): Values {
  const fields: Values = {}
  for (const b of flatten(c.blocks)) {
    if (!isField(b) && !isMedia(b)) continue
    const v = own(d.fields, b.id)
    fields[b.id] = v !== undefined && compatible(b, v) ? v : initial(b)
    if (isMedia(b)) {
      const legal = assetList(b, d).map((a) => a.id)
      fields[b.id] = (fields[b.id] as string[]).filter((key) => legal.includes(key))
    }
  }
  return fields
}
export const visible = (b: Block, values: Values) => !b.when || values[b.when.field] === b.when.equals
export function active(blocks: Block[], values: Values): Block[] {
  return blocks
    .filter((b) => visible(b, values))
    .flatMap((b) =>
      'children' in b ? active(b.children, values) : b.type === 'html' ? (b.fields ?? []) : [b],
    )
}
export function bind(text: string, data: Values | undefined, fields: Values) {
  return text.replace(/\{\{\s*(data\.)?([a-zA-Z][\w-]{0,63})\s*\}\}/g, (_, prefix, key) => {
    const v = own(prefix ? data : fields, key)
    return Array.isArray(v) ? v.join('、') : String(v ?? '')
  })
}
export function fieldError(b: Field | MediaBlock, v: Value) {
  if (!compatible(b, v)) return '类型不正确'
  if (b.required && (v === false || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)))
    return '不能为空'
  if (isField(b) && typeof v === 'number') {
    if (
      v < (b.min ?? (b.type === 'slider' ? 0 : -Infinity)) ||
      v > (b.max ?? (b.type === 'slider' ? 100 : Infinity))
    )
      return '数值超出范围'
    const step = b.step ?? (b.type === 'slider' ? 1 : undefined)
    if (step && Math.abs((v - (b.min ?? 0)) / step - Math.round((v - (b.min ?? 0)) / step)) > 1e-7)
      return '请使用指定的步长'
  }
  return ''
}
export function decision(card: Card, d: Draft, a: Action, files: Map<string, File>): Decision {
  const result: Decision = {
    cardId: card.id,
    title: card.title,
    kind: a.kind,
    actionId: a.id,
    label: a.label,
    values: {},
    media: {},
  }
  if (a.kind === 'reject') return result
  const fields = resolveFields(card, d)
  for (const b of active(card.blocks, fields)) {
    if (!isField(b) && !isMedia(b)) continue
    if (a.include && !a.include.includes(b.id)) continue
    if (isField(b) && (b.sensitive || b.type === 'password')) continue
    const value = fields[b.id]
    const error = fieldError(b, value)
    if (error) throw new Error((b.label || b.id) + ' · ' + error)
    if (isField(b)) {
      result.values[b.id] = value
      continue
    }
    const assets = assetList(b, d)
    result.media[b.id] = (value as string[]).map((key) => {
      const item = assets.find((v) => v.id === key)
      if (!item || ('issue' in item && item.issue)) throw new Error('请重新选择可用的素材')
      const entry: Picked = { id: key, name: item.name, kind: item.kind }
      if ('src' in item) {
        if (!item.src.startsWith('data:')) {
          entry.source = item.src
          entry.revision = item.revision
        }
      } else {
        const file = files.get(key)
        if (!file) throw new Error('请重新选择本地文件 · ' + item.name)
        entry.file = file
      }
      const mark = own(d.marks, markKey(b.id, item))
      if (b.annotate && mark) entry.mark = mark
      return entry
    })
  }
  return result
}
export function isFinal(t?: Ticket) {
  return !!t && t.kind !== 'request' && ['sending', 'queued', 'sent'].includes(t.stage)
}
export function isActionable(c: Card) {
  return !!c.actions?.some((a) => a.kind === 'submit' || a.kind === 'reject')
}
export function batchCards(group: Group) {
  return group.cards.filter(isActionable)
}
export const kindOf = (file: File): AssetKind => {
  if (/^image\/(png|jpeg|gif|webp|avif)$/i.test(file.type)) return 'image'
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  return 'file'
}
export function normalizeRect(
  x: number,
  y: number,
  u: number,
  v: number,
  w: number,
  h: number,
): Mark | undefined {
  const clamp = (n: number) => Math.max(0, Math.min(1, n))
  const left = clamp(Math.min(x, u)),
    top = clamp(Math.min(y, v))
  const width = clamp(Math.max(x, u)) - left,
    height = clamp(Math.max(y, v)) - top
  if (!(w > 0 && h > 0 && width * w >= 1 && height * h >= 1)) return undefined
  return { type: 'rect', x: left, y: top, width, height, basisWidth: w, basisHeight: h }
}
export function timeSpan(start: number, end: number, duration: number): Mark {
  const startMs = Math.round(start * 1000),
    endMs = Math.round(end * 1000)
  if (!(Number.isFinite(duration) && startMs >= 0 && endMs > startMs && endMs <= Math.round(duration * 1000)))
    throw new Error('请检查选段的起止时间')
  return { type: 'time', startMs, endMs }
}
