import type { Controller } from './controller.ts'
import type { Asset, Card, Values } from './types.ts'
import type { Draft, Local } from './model.ts'
export type CardView = { ctl: Controller; card: Card; draft: Draft; values: Values; locked: boolean }
export type Source = Asset | Local

export async function blobFor(ctl: Controller, asset: Source, signal: AbortSignal) {
  if ('src' in asset) {
    if (asset.issue) throw new Error(asset.issue)
    if (asset.src.startsWith('data:image/')) {
      const [header, encoded] = asset.src.split(',')
      const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
      return new Blob([bytes], { type: header.slice(5, header.indexOf(';')) })
    }
    if (!ctl.transport.read) throw new Error('当前环境不支持读取素材')
    return ctl.transport.read(asset, signal)
  }
  const file = ctl.files.get(asset.id)
  if (!file) throw new Error('请重新选择本地文件')
  return file
}
export function sizeLabel(size?: number) {
  if (size === undefined) return ''
  return size < 1024
    ? size + ' B'
    : size < 1048576
      ? Math.ceil(size / 1024) + ' KB'
      : (size / 1048576).toFixed(1) + ' MB'
}
export function stamp(ms: number) {
  const t = Math.max(0, Math.round(ms))
  const seconds = (Math.floor(t / 1000) % 60).toString().padStart(2, '0')
  return (
    Math.floor(t / 60000) +
    ':' +
    seconds +
    (t % 1000 ? '.' + (t % 1000).toString().padStart(3, '0').replace(/0+$/, '') : '')
  )
}
