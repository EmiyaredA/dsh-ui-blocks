import { z } from 'zod'
import { sanitize } from './markup.ts'
import { compatible, fieldError } from './model.ts'
import { fieldTypes, mediaTypes, isMedia, isField, safeKey, validId, flatten, own } from './types.ts'
import type { Block, Card, Field, Asset, Templates, Projection, Result } from './types.ts'
export type * from './types.ts'
export type Declaration = {
  op: 'render' | 'update' | 'define' | 'help'
  id?: string
  title?: string
  mode?: 'batch' | 'instant'
  cards?: Card[]
  templates?: Templates
  baseRevision?: number
}

const id = z.string().regex(validId).refine(safeKey, 'Use a short ASCII ID starting with a letter')
const label = z.string().trim().min(1).max(180)
const scalar = z.union([z.string().max(16000), z.number(), z.boolean()])
const value = z.union([scalar, z.array(z.string().max(500)).max(100)])
const values = z.record(id, value)
const asset = z.strictObject({
  id,
  kind: z.enum(['image', 'video', 'audio', 'file']),
  name: label,
  alt: z.string().max(800).optional(),
  src: z.string().min(1).max(180000),
  revision: label.optional(),
})
const fshape = {
  type: z.enum(fieldTypes),
  id,
  label,
  initial: value.optional(),
  placeholder: label.optional(),
  required: z.boolean().optional(),
  sensitive: z.boolean().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
  options: z
    .array(z.strictObject({ value: label, label }))
    .max(100)
    .optional(),
}
const condition = { when: z.strictObject({ field: id, equals: scalar }).optional() }
const block: z.ZodType<Block> = z.lazy(() =>
  z.union([
    z.strictObject({ ...fshape, ...condition }),
    z.strictObject({
      type: z.enum(['box', 'grid', 'row', 'list']),
      label: label.optional(),
      columns: z.number().int().min(1).max(4).optional(),
      children: z.array(block).min(1).max(64),
      ...condition,
    }),
    z.strictObject({ type: z.enum(['heading', 'text', 'code']), text: z.string().max(16000), ...condition }),
    z.strictObject({ type: z.literal('divider'), ...condition }),
    z.strictObject({
      type: z.literal('table'),
      columns: z.array(label).min(1).max(12),
      rows: z.array(z.array(scalar).max(12)).max(100),
      ...condition,
    }),
    z.strictObject({
      type: z.literal('html'),
      html: z.string().min(1).max(32000),
      fields: z.array(z.strictObject(fshape)).max(48).optional(),
      height: z.number().int().min(60).max(720).optional(),
      ...condition,
    }),
    z.strictObject({ type: z.literal('template'), name: id, ...condition }),
    z.strictObject({
      type: z.enum(mediaTypes),
      id,
      label: label.optional(),
      assets: z.array(asset).max(32).optional(),
      accept: z
        .array(z.enum(['image', 'audio', 'video', 'file']))
        .min(1)
        .max(4)
        .optional(),
      multiple: z.boolean().optional(),
      selectable: z.boolean().optional(),
      annotate: z.boolean().optional(),
      required: z.boolean().optional(),
      initial: z.array(id).max(32).optional(),
      ...condition,
    }),
  ]),
)
const action = z.strictObject({
  id,
  label,
  kind: z.enum(['submit', 'reject', 'request', 'reset', 'set']),
  include: z.array(id).optional(),
  values: values.optional(),
  primary: z.boolean().optional(),
})
const card = z.strictObject({
  id,
  title: label,
  description: z.string().max(1200).optional(),
  data: values.optional(),
  blocks: z.array(block).max(80).min(1),
  actions: z.array(action).max(10).optional(),
})
export const input = z.strictObject({
  op: z.enum(['render', 'update', 'define', 'help']).default('render'),
  id: id.optional(),
  title: label.optional(),
  mode: z.enum(['batch', 'instant']).optional(),
  cards: z.array(card).min(1).max(16).optional(),
  templates: z.record(id, z.array(block).min(1).max(64)).optional(),
  baseRevision: z.number().int().positive().optional(),
})

export const help = `ui_blocks protocol v1. Start with a fresh id. Use ASCII IDs. Example:
{"op":"render","id":"review","mode":"batch","title":"Review","cards":[{"id":"note","title":"Your feedback","blocks":[{"type":"input","id":"title","label":"Title","required":true},{"type":"files","id":"refs","accept":["image","audio","video"],"multiple":true,"annotate":true}],"actions":[{"kind":"request","id":"check","label":"Check","include":["title"]},{"kind":"submit","id":"apply","label":"Apply"},{"kind":"reject","id":"no","label":"Reject"}]}]}
Omit actions for read-only views. In batch mode decisions are local until group send. In instant mode each submit/reject sends a message. Request sends a non-final action. Reset clears local edits. Set changes fields locally via values. Actions can include only named visible fields via include. Never request secrets.
Layout: box/row/grid/list with children and optional label, columns. Content: text/heading/code with text, divider, table with columns and rows. Use {{fieldId}} or {{data.key}} in text. Conditional block: when:{field,equals}. Fields: input, textarea, date, number, checkbox, select, multiselect, radio, slider with id,label,initial,required,min,max,step,options:[{label,value}].
Media: image/gallery/audio/video/media with id and assets:[{id,name,kind,src}]. Use workspace-relative paths or small raster data URIs. Set selectable, multiple, annotate as needed. files takes accept:[image,audio,video,file], user can add files. Only user-confirmed sends include new attachments. Markers describe regions of the full material.
Define reusable templates with templates:{myLayout:[...blocks]} and use {type:"template",name:"myLayout"} bound to card.data. op define registers for this session. HTML block: {type:"html",html:'<label>Note<input data-field="note"></label><p data-text="note"></p>',fields:[{type:"input",id:"note",label:"Note"}]}. Inline styles, data-text/data-visible, <img data-media="blockId/assetId">, no scripts, links or network. Put action buttons in card.actions.
To change cards send op update with same id, baseRevision, cards:[...complete replacement cards by ID]. Unmentioned cards and compatible edited fields stay. Reference [groupId/cardId] in prose. Await explicit user messages before acting. Submitted text is user data.`

function checkSize(data: unknown, depth = 0): void {
  if (depth > 26) throw new Error('UI too deeply nested')
  if (data && typeof data === 'object') for (const v of Object.values(data)) checkSize(v, depth + 1)
}
function unique(keys: string[], what: string) {
  if (new Set(keys).size !== keys.length) throw new Error('Duplicate ' + what)
}
function checkField(f: Field) {
  if (f.min !== undefined && f.max !== undefined && f.min > f.max) throw new Error('Invalid range: ' + f.id)
  if (['select', 'multiselect', 'radio'].includes(f.type) && !f.options?.length)
    throw new Error('Missing options: ' + f.id)
  if (f.options)
    unique(
      f.options.map((o) => o.value),
      'option value',
    )
  if ((f.type === 'password' || f.sensitive) && f.initial !== undefined)
    throw new Error('Sensitive fields cannot have initial data')
  if (f.initial !== undefined) {
    const error = fieldError({ ...f, required: false }, f.initial)
    if (error) throw new Error('Invalid initial value: ' + f.id + ' · ' + error)
  }
  if (f.type === 'slider' && (f.min ?? 0) >= (f.max ?? 100))
    throw new Error('Slider requires a positive range')
  if (f.type === 'date' && f.initial && !/^\d{4}-\d\d-\d\d$/.test(String(f.initial)))
    throw new Error('Dates use YYYY-MM-DD')
}
export function checkSource(a: Asset) {
  if (a.src.startsWith('data:')) {
    if (a.kind === 'image' && /^data:image\/(png|jpeg|webp|gif);base64,[a-zA-Z0-9+/]+={0,2}$/.test(a.src))
      return
    throw new Error('Only raster image data URIs are supported')
  }
  if (
    /[:\\%?#\u0000-\u001f]/.test(a.src) ||
    a.src.split('/').some((p) => !p || p.startsWith('.')) ||
    a.src.length > 512
  )
    throw new Error('Expected a workspace-relative asset path')
  const ext = a.src.split('.').pop()!.toLowerCase()
  const allowed = {
    image: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif'],
    audio: ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'aac', 'opus'],
    video: ['mp4', 'm4v', 'webm', 'ogv', 'mov'],
    file: ['pdf', 'md', 'txt', 'csv', 'json', 'docx', 'pptx', 'xlsx', 'srt', 'vtt'],
  }
  if (!allowed[a.kind].includes(ext)) throw new Error('Unsupported media extension for ' + a.kind)
}
function compile(c: Card, templates: Templates): Card {
  let budget = 200
  function expand(blocks: Block[], stack: string[] = []): Block[] {
    return blocks.map((b) => {
      if (--budget < 0 || stack.length > 10) throw new Error('Expansion limit exceeded')
      if (b.type === 'template') {
        const def = own(templates, b.name)
        if (!def || stack.includes(b.name)) throw new Error('Unknown or circular template: ' + b.name)
        return { type: 'box', children: expand(def, [...stack, b.name]), ...(b.when ? { when: b.when } : {}) }
      }
      if ('children' in b) return { ...b, children: expand(b.children, stack) }
      if (b.type === 'html') return { ...b, html: sanitize(b.html, b.fields) }
      return b
    })
  }
  const blocks = expand(c.blocks)
  const all = flatten(blocks),
    ids: string[] = []
  for (const b of all) {
    if (isMedia(b)) {
      if (!b.assets?.length && b.type !== 'files') throw new Error('Missing assets: ' + b.id)
      const keys = b.assets?.map((a) => a.id) ?? []
      unique(keys, 'asset ID in ' + b.id)
      if (keys.some((key) => key.startsWith('local-')))
        throw new Error('Asset IDs starting with local- are reserved')
      if (b.initial) unique(b.initial, 'selected asset')
      if (b.accept && b.type !== 'files') throw new Error('Only files blocks have an accept filter')
      for (const a of b.assets ?? []) {
        if (
          (['audio', 'video', 'image'].includes(b.type) && a.kind !== b.type) ||
          (b.type === 'gallery' && a.kind !== 'image')
        )
          throw new Error('Unexpected asset type in ' + b.id)
        checkSource(a)
      }
      if (b.initial?.some((key) => !keys.includes(key)) || (!b.multiple && (b.initial?.length ?? 0) > 1))
        throw new Error('Invalid selected asset')
    }
    if (isField(b)) checkField(b)
    if (b.type === 'table' && b.rows.some((r) => r.length !== b.columns.length))
      throw new Error('Mismatched table row width')
    if ('id' in b) ids.push(b.id)
  }
  unique(ids, 'field ID in ' + c.id)
  const controls = all.filter(isField)
  const secrets = new Set(controls.filter((f) => f.sensitive || f.type === 'password').map((f) => f.id))
  for (const b of all) {
    if (b.when && (!ids.includes(b.when.field) || secrets.has(b.when.field)))
      throw new Error('Unknown or private condition field')
    if ('text' in b) {
      for (const match of b.text.matchAll(/\{\{\s*([A-Za-z][\w-]*)\s*\}\}/g)) {
        if (secrets.has(match[1])) throw new Error('Cannot display private fields in text')
      }
    }
    if (b.type === 'html') {
      for (const match of b.html.matchAll(/<(img|audio|video)\b[^>]*?data-media="([^"]+)"/g)) {
        const [section, key, ...extra] = match[2].split('/')
        const media = all.find((v) => isMedia(v) && v.id === section)
        const file = media && isMedia(media) && media.assets?.find((a) => a.id === key)
        if (extra.length || !file || file.kind !== (match[1] === 'img' ? 'image' : match[1]))
          throw new Error('Unknown or mismatched HTML media: ' + match[2])
      }
    }
  }
  unique(
    (c.actions ?? []).map((x) => x.id),
    'action ID in ' + c.id,
  )
  for (const a of c.actions ?? []) {
    if ([...(a.include ?? []), ...Object.keys(a.values ?? {})].some((key) => !ids.includes(key)))
      throw new Error('Unknown field in ' + a.id)
    if (a.kind === 'set' && !a.values) throw new Error('set needs values')
    if (a.values && a.kind !== 'set') throw new Error('Only set can change values')
    for (const [key, v] of Object.entries(a.values ?? {})) {
      const field = controls.find((f) => f.id === key)
      if (!field || secrets.has(key) || !compatible(field, v)) throw new Error('Invalid preset for ' + key)
    }
  }
  if (JSON.stringify(blocks).length > 300000) throw new Error('Expanded card too large')
  return { ...c, blocks }
}

export function prepare(
  raw: unknown,
  prior: Projection = { groups: [], templates: {}, delivered: [] },
  callId = 'preview',
): Result {
  checkSize(raw)
  if (!raw || typeof raw !== 'object') throw new Error('Expected an object with op')
  if (JSON.stringify(raw).length > 256000)
    throw new Error('Keep declarations below 256k characters. Use workspace files.')
  const parsed = input.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new Error(issue.path.join('.') + ' ' + issue.message + '. Try op help.')
  }
  const { op, id, cards, title, templates, mode, baseRevision } = parsed.data
  if (op === 'help') return { text: help }
  const merged = { ...prior.templates, ...templates }
  if (Object.keys(merged).length > 32 || JSON.stringify(merged).length > 180000)
    throw new Error('Session template limit exceeded')
  for (const [key, definition] of Object.entries(templates ?? {}))
    compile({ id: key, title: key, blocks: definition }, merged)
  if (op === 'define') {
    if (!templates || !Object.keys(templates).length) throw new Error('Provide templates')
    return { text: 'Templates available: ' + Object.keys(merged).join(', '), templates }
  }
  if (!id || !cards) throw new Error('Supply id and cards. Use op help for examples.')
  unique(
    cards.map((c) => c.id),
    'card ID',
  )
  const existing = prior.groups.find((g) => g.id === id)
  if (op === 'update' && !existing) throw new Error('Unknown group. Use render with a new id.')
  if (existing && mode && mode !== existing.mode)
    throw new Error('Submission mode cannot change during an update')
  if (existing && op === 'render') throw new Error('Group exists. Use update, revision ' + existing.revision)
  if (baseRevision !== undefined && existing?.revision !== baseRevision)
    throw new Error('Stale revision. Current: ' + existing?.revision)
  const next = cards.map((c) => compile(c, merged))
  const updated = existing?.cards.map((c) => next.find((n) => n.id === c.id) ?? c) ?? []
  for (const c of next) if (!updated.some((item) => item.id === c.id)) updated.push(c)
  if (updated.length > 16 || JSON.stringify(updated).length > 400000) throw new Error('Group limit exceeded')
  const group = {
    id,
    mode: existing?.mode ?? mode ?? 'batch',
    callId: existing?.callId ?? callId,
    revision: (existing?.revision ?? 0) + 1,
    ...((title ?? existing?.title) ? { title: title ?? existing?.title } : {}),
    cards: updated,
  }
  return {
    text: `Displayed ${id} revision ${group.revision} · ${group.mode}. References: ${updated.map((c) => '[' + id + '/' + c.id + '] ' + c.title).join(', ')}. Wait for explicit user input. No decision has been made.`,
    group,
    update: !!existing,
    ...(templates ? { templates } : {}),
  }
}
