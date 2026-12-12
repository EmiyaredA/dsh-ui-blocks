import type { Packet, Transport } from './model.ts'
import type { Asset } from './types.ts'

type Reply<T> = Promise<{ ok: true; value: T } | { ok: false; error: { message?: string } }>
interface Receipt {
  receiptId: string
}
type Part = { type: 'text'; text: string } | { type: 'file'; receiptId: string }
interface Info {
  version: string
  bytes?: number
}
interface Bytes extends Info {
  data: Uint8Array
  offset: number
  eof: boolean
}

export interface HostServices {
  remote: {
    workspaceFiles: {
      stat: (session: string, path: string, signal: AbortSignal) => Reply<Info>
      readBytes: (
        session: string,
        path: string,
        options: { range: { offset: number; length: number } },
        signal: AbortSignal,
      ) => Reply<Bytes>
    }
    session: {
      prompt: (
        request: { sessionId: string; mode: 'queue'; requestId: string; content: Part[] },
        signal: AbortSignal,
      ) => Reply<{ accepted: boolean }>
    }
  }
  fileUpload: {
    upload: (session: string, file: Blob, name: string, signal: AbortSignal) => Reply<Receipt>
    uploadImage: (
      session: string,
      file: Blob,
      type: string,
      name: string,
      signal: AbortSignal,
    ) => Reply<Receipt>
  }
}
const mime: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  opus: 'audio/ogg',
  aac: 'audio/aac',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  ogv: 'video/ogg',
}
const cap = 128 * 1024 * 1024
const chunk = 1024 * 1024
const changed = '素材已变化，请让 AI 更新卡片后重新确认'
export async function readAsset(
  api: HostServices['remote']['workspaceFiles'],
  session: string,
  a: Asset,
  signal: AbortSignal,
): Promise<Blob> {
  if (a.issue) throw new Error(a.issue)
  if ((a.bytes ?? 0) > cap) throw new Error('超过 128 MiB 卡内预览上限，可在工作区查看')
  const parts: BlobPart[] = []
  let offset = 0
  let version = a.revision
  do {
    signal.throwIfAborted()
    const response = await api.readBytes(session, a.src, { range: { offset, length: chunk } }, signal)
    if (!response.ok) throw new Error('无法读取素材，请检查路径、大小或会话权限')
    const { data, eof, version: current, bytes, offset: start } = response.value
    version ??= current
    if (current !== version || start !== offset) throw new Error(changed)
    if ((bytes ?? 0) > cap || offset + data.byteLength > cap)
      throw new Error('超过 128 MiB 卡内预览上限，可在工作区查看')
    if (!data.byteLength && !eof) throw new Error('文件读取中断')
    parts.push(new Uint8Array(data))
    offset += data.byteLength
    if (eof) {
      if (bytes !== undefined && offset !== bytes) throw new Error(changed)
      break
    }
  } while (true)
  if (!offset) throw new Error('素材为空')
  return new Blob(parts, { type: mime[a.src.split('.').pop()!.toLowerCase()] || 'application/octet-stream' })
}

const short = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 64)
/** The model sees one readable message. File ordinals make same-name uploads unambiguous. */
export function encode(packet: Packet) {
  const files: File[] = []
  const refs: { source: string; revision?: string }[] = []
  const head = '[UI ' + packet.groupId + ' · v' + packet.revision + '] ' + short(packet.title)
  const lines = packet.items.map((item) => {
    const media: Record<string, unknown> = {}
    for (const [key, items] of Object.entries(item.media)) {
      if (!items.length) continue
      media[key] = items.map(({ id, name, kind, source, revision, mark, file }) => {
        if (source) refs.push({ source, revision })
        const attachment = file ? files.push(file) : undefined
        return { id, name, kind, source, attachment, mark }
      })
    }
    const detail = { ...item.values, ...media }
    return (
      '[' +
      packet.groupId +
      '/' +
      item.cardId +
      '] ' +
      short(item.label) +
      ' (' +
      item.kind +
      ' / ' +
      item.actionId +
      ')' +
      (Object.keys(detail).length ? ' ' + JSON.stringify(detail) : '')
    )
  })
  const body = [head, ...lines].join('\n')
  if (body.length <= 1800) return { text: body, files, refs }
  const fileName = 'ui-' + packet.groupId + '-values.txt'
  files.push(new File([body], fileName, { type: 'text/plain;charset=utf-8' }))
  return {
    text: head + '\n' + lines.length + ' 项操作，完整字段和标记见附件 ' + files.length + ' · ' + fileName,
    files,
    refs,
  }
}

async function unwrap<T>(work: Reply<T>, fallback: string): Promise<T> {
  const result = await work
  if (!result.ok) throw new Error(result.error.message?.slice(0, 200) || fallback)
  return result.value
}
export function transport(ctx: HostServices, sessionId: string, open?: (path: string) => void): Transport {
  return {
    open,
    read: (asset, signal) => readAsset(ctx.remote.workspaceFiles, sessionId, asset, signal),
    async send(packet, signal) {
      const { text, files, refs } = encode(packet)
      const content: Part[] = [{ type: 'text', text }]
      for (const ref of refs) {
        signal.throwIfAborted()
        const state = await ctx.remote.workspaceFiles.stat(sessionId, ref.source, signal)
        if (!state.ok || !ref.revision || state.value.version !== ref.revision) throw new Error(changed)
      }
      // Stage only files in this action. A receipt is scoped to this session and send attempt.
      for (const file of files) {
        signal.throwIfAborted()
        const isImage = /^image\/(png|jpeg|webp|gif)$/i.test(file.type)
        const receipt = await unwrap(
          isImage
            ? ctx.fileUpload.uploadImage(sessionId, file, file.type, file.name, signal)
            : ctx.fileUpload.upload(sessionId, file, file.name, signal),
          '附件上传失败',
        )
        content.push({ type: 'file', receiptId: receipt.receiptId })
      }
      signal.throwIfAborted()
      const ack = await unwrap(
        ctx.remote.session.prompt({ sessionId, mode: 'queue', requestId: packet.requestId, content }, signal),
        '消息发送失败',
      )
      if (!ack.accepted) throw new Error('会话未接受消息')
      // Acknowledgment is not delivery. The journal projection will advance this ticket.
      return 'queued'
    },
  }
}
