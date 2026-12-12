/** Wire data is JSON. No React elements, executable functions or file handles cross it. */
export type Scalar = string | boolean | number
export type Value = Scalar | string[]
export type Values = Record<string, Value>
export type Choice = { value: string; label: string }
export type AssetKind = 'image' | 'audio' | 'video' | 'file'
export interface Asset {
  id: string
  kind: AssetKind
  name: string
  src: string
  alt?: string
  revision?: string
  bytes?: number
  issue?: string
}
export interface Rect {
  type: 'rect'
  x: number
  y: number
  width: number
  height: number
  basisWidth: number
  basisHeight: number
}
export interface Span {
  type: 'time'
  startMs: number
  endMs: number
}
export type Mark = Rect | Span
export type FieldKind =
  | 'input'
  | 'textarea'
  | 'number'
  | 'select'
  | 'checkbox'
  | 'radio'
  | 'slider'
  | 'date'
  | 'password'
  | 'multiselect'
export interface Field {
  type: FieldKind
  id: string
  label: string
  placeholder?: string
  initial?: Value
  required?: boolean
  sensitive?: boolean
  min?: number
  max?: number
  step?: number
  options?: Choice[]
}
export type Condition = { field: string; equals: Scalar }
export type MediaBlock = {
  type: 'image' | 'gallery' | 'audio' | 'video' | 'media' | 'files'
  id: string
  label?: string
  assets?: Asset[]
  accept?: AssetKind[]
  multiple?: boolean
  selectable?: boolean
  annotate?: boolean
  required?: boolean
  initial?: string[]
}
export type Block = (
  | Field
  | MediaBlock
  | { type: 'box' | 'row' | 'grid' | 'list'; label?: string; columns?: number; children: Block[] }
  | { type: 'text' | 'heading' | 'code'; text: string }
  | { type: 'divider' }
  | { type: 'table'; columns: string[]; rows: Scalar[][] }
  | { type: 'html'; html: string; fields?: Field[]; height?: number }
  | { type: 'template'; name: string }
) & { when?: Condition }
export type Action = {
  id: string
  label: string
  kind: 'submit' | 'reject' | 'request' | 'reset' | 'set'
  include?: string[]
  values?: Values
  primary?: boolean
}
export interface Card {
  id: string
  title: string
  description?: string
  blocks: Block[]
  data?: Values
  actions?: Action[]
}
export type Mode = 'batch' | 'instant'
export type Templates = Record<string, Block[]>
export interface Group {
  id: string
  title?: string
  mode: Mode
  cards: Card[]
  callId: string
  revision: number
  turn?: number
  updatedTurn?: number
}
export interface Result {
  text: string
  group?: Group
  templates?: Templates
  update?: boolean
  error?: boolean
}
export type Projection = { groups: Group[]; templates: Templates; delivered: string[] }
export const fieldTypes = [
  'input',
  'textarea',
  'number',
  'select',
  'checkbox',
  'radio',
  'slider',
  'date',
  'password',
  'multiselect',
] as const
export const mediaTypes = ['image', 'gallery', 'audio', 'video', 'media', 'files'] as const
export const isMedia = (b: Block): b is MediaBlock & { when?: Condition } =>
  (mediaTypes as readonly string[]).includes(b.type)
export const isField = (b: Block): b is Field & { when?: Condition } =>
  (fieldTypes as readonly string[]).includes(b.type)
export const own = <T>(obj: Record<string, T> | undefined, key: string): T | undefined =>
  obj && Object.hasOwn(obj, key) ? obj[key] : undefined
export function flatten(blocks: Block[]): Block[] {
  return blocks.flatMap((b) =>
    'children' in b ? [b, ...flatten(b.children)] : b.type === 'html' ? [b, ...(b.fields ?? [])] : [b],
  )
}
export const validId = /^[A-Za-z][\w-]{0,63}$/
export const safeKey = (s: string) => validId.test(s) && !(s in Object.prototype) && s !== 'prototype'
export const namespace = 'dshUIBlocksV1'
