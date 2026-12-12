import React, { useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  Check,
  Circle,
  FileText,
  FileUp,
  ImageIcon,
  LoaderCircle,
  Paperclip,
  Replace,
  Trash2,
  Video,
} from 'lucide-react'
import { assetList, markKey } from './model.ts'
import type { MediaBlock as Media, Mark } from './types.ts'
import type { CardView, Source } from './view-model.ts'
import { blobFor, sizeLabel, stamp } from './view-model.ts'
import { Picture } from './Picture.tsx'
import { Player } from './Player.tsx'

const mime = {
  image: 'image/png,image/jpeg,image/webp,image/gif,image/avif',
  audio: 'audio/*',
  video: 'video/*',
  file: '*/*',
}
const Icon = { image: ImageIcon, audio: AudioLines, video: Video, file: FileText }
const kindLabel = { image: '图片', audio: '音频', video: '视频', file: '文件' }
type Viewer = { view: CardView; block: Media; source: Source }
function useSource({ view, source }: Viewer, skip = false) {
  const { ctl } = view
  const [url, show] = useState<string>()
  const [error, fail] = useState('')
  const file = 'src' in source ? undefined : ctl.files.get(source.id)
  useEffect(() => {
    if (skip) return
    let current = ''
    const abort = new AbortController()
    show(undefined)
    fail('')
    void blobFor(ctl, source, abort.signal)
      .then((blob) => {
        if (abort.signal.aborted) return
        current = URL.createObjectURL(blob)
        show(current)
      })
      .catch((error) => {
        if (!abort.signal.aborted) fail(error instanceof Error ? error.message : '素材读取失败')
      })
    return () => {
      abort.abort()
      if (current) URL.revokeObjectURL(current)
    }
  }, [source, ctl, file, skip])
  return { url, error, fail: () => fail('暂时无法预览，请检查文件格式或浏览器编码支持') }
}

function Thumbnail(props: Viewer) {
  const { source } = props
  const IconType = Icon[source.kind]
  const { url, error, fail } = useSource(props, source.kind !== 'image')
  return url && !error ? <img alt="" src={url} onError={fail} /> : <IconType />
}
function Preview(props: Viewer) {
  const { view, source, block } = props
  const { url, error, fail } = useSource(props, source.kind === 'file')
  const { ctl, card, draft, locked } = view
  const mark = draft.marks[markKey(block.id, source)]
  const change =
    block.annotate && !locked ? (value?: Mark) => ctl.mark(card, block, source.id, value) : undefined
  if (error || ('issue' in source && source.issue))
    return <div role="alert">{error || ('issue' in source ? source.issue : '')}</div>
  if (source.kind === 'file')
    return (
      <div className="uib-file uib-line">
        <FileText />
        <span className="uib-ellipsis">{source.name}</span>
        <div className="uib-grow" />
        {'src' in source && ctl.transport.open && (
          <button type="button" onClick={() => ctl.transport.open?.(source.src)}>
            在宿主中查看
          </button>
        )}
      </div>
    )
  if (!url)
    return (
      <div className="uib-file uib-line">
        <LoaderCircle className="uib-spin" />
        载入中…
      </div>
    )
  if (source.kind === 'image')
    return (
      <Picture
        src={url}
        alt={('alt' in source && source.alt) || source.name}
        rect={mark?.type === 'rect' ? mark : undefined}
        change={change}
        fail={fail}
      />
    )
  return (
    <Player
      src={url}
      name={source.name}
      span={mark?.type === 'time' ? mark : undefined}
      video={source.kind === 'video'}
      change={change}
      fail={fail}
    />
  )
}
export function MediaBlock({ view, block }: { view: CardView; block: Media }) {
  const { card, draft, ctl, locked, values } = view
  const [focused, focus] = useState<string>()
  const [hover, drag] = useState(false)
  const [adding, busy] = useState(false)
  const assets = assetList(block, draft)
  const selected = values[block.id] as string[]
  const current =
    assets.find((a) => a.id === focused) ?? assets.find((a) => selected.includes(a.id)) ?? assets[0]
  const input = useRef<HTMLInputElement>(null)
  const replacing = useRef<string>()
  const upload = block.type === 'files' && !locked
  const canChoose =
    !locked && (block.selectable ?? (!!block.multiple || assets.length > 1 || block.type === 'gallery'))
  const local = current && !('src' in current)
  const orphan = local && !ctl.files.has(current.id)
  function toggle(key: string) {
    const keys = selected.includes(key)
      ? selected.filter((x) => x !== key)
      : block.multiple
        ? [...selected, key]
        : [key]
    ctl.set(card, { [block.id]: keys })
  }
  async function add(files: FileList | null, replace?: string) {
    if (!files?.length || !upload || adding || draft.loading) return
    busy(true)
    try {
      await ctl.add(card, block, Array.from(files), replace)
      focus(ctl.snapshot()[card.id]?.files[block.id]?.at(-1)?.id)
    } catch (e) {
      ctl.report(card, e instanceof Error ? e.message : '无法添加素材')
    } finally {
      busy(false)
    }
  }
  const choose = (id?: string) => {
    if (!input.current) return
    replacing.current = id
    input.current.multiple = !!block.multiple && !id
    input.current.value = ''
    input.current.click()
  }
  const active = current && selected.includes(current.id)
  const selectedMark = current && draft.marks[markKey(block.id, current)]
  return (
    <section
      className="uib-media"
      data-media-id={block.id}
      data-hover={hover}
      aria-label={block.label || block.id}
      tabIndex={upload ? 0 : undefined}
      onDragOver={(e) => {
        if (upload) {
          e.preventDefault()
          e.stopPropagation()
          drag(true)
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) drag(false)
      }}
      onDrop={(e) => {
        if (upload) {
          e.preventDefault()
          e.stopPropagation()
          drag(false)
          void add(e.dataTransfer.files)
        }
      }}
      onPaste={(e) => {
        if (upload && e.clipboardData.files.length) {
          e.preventDefault()
          e.stopPropagation()
          void add(e.clipboardData.files)
        }
      }}
    >
      {(block.label || canChoose) && (
        <div className="uib-line">
          <span className="uib-label">
            {block.label ?? '素材'}
            {block.required && <em> *</em>}
          </span>
          {assets.length > 1 && (
            <span className="uib-fine">
              {assets.indexOf(current) + 1} / {assets.length}
            </span>
          )}
          <div className="uib-grow" />
          {canChoose && current && (
            <button
              type="button"
              className="uib-pick"
              aria-pressed={active}
              onClick={() => toggle(current.id)}
            >
              {active ? <Check /> : <Circle />}
              {active ? '已选择' : '选择此项'}
              {block.multiple && selected.length > 0 ? ' · ' + selected.length : ''}
            </button>
          )}
        </div>
      )}
      {current && (
        <>
          {orphan ? (
            <div className="uib-file uib-line">
              <Paperclip />
              请重新选择本地文件
            </div>
          ) : (
            <Preview view={view} block={block} source={current} key={markKey(block.id, current)} />
          )}
          <div className="uib-line uib-meta uib-fine">
            <span className="uib-ellipsis" title={current.name}>
              {current.name}
            </span>
            <span>{sizeLabel('src' in current ? current.bytes : current.size)}</span>
            {selectedMark?.type === 'time' && locked && (
              <span>
                {stamp(selectedMark.startMs)} – {stamp(selectedMark.endMs)}
              </span>
            )}
            <div className="uib-grow" />
            {local && upload && (
              <>
                <button type="button" onClick={() => choose(current.id)} disabled={adding || draft.loading}>
                  <Replace />
                  {orphan ? '重新选择' : '替换'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    ctl.remove(card, block, current.id)
                    focus(undefined)
                  }}
                  disabled={adding || draft.loading}
                  aria-label="移除文件"
                  title="移除文件"
                >
                  <Trash2 />
                </button>
              </>
            )}
          </div>
          {assets.length > 1 && (
            <div className="uib-strip" aria-label="切换预览">
              {assets.map((a, i) => (
                <button
                  type="button"
                  key={a.id}
                  aria-current={current === a}
                  onClick={() => focus(a.id)}
                  className="uib-thumb"
                  aria-label={'预览 ' + (i + 1) + ' · ' + a.name}
                  title={a.name}
                >
                  <Thumbnail view={view} block={block} source={a} />
                  {selected.includes(a.id) && !locked && (
                    <span>
                      <Check />
                    </span>
                  )}
                  {draft.marks[markKey(block.id, a)] && <i />}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {upload && (
        <>
          <input
            ref={input}
            aria-label={'添加文件 · ' + (block.label || block.id)}
            type="file"
            hidden
            accept={block.accept?.includes('file') ? undefined : block.accept?.map((k) => mime[k]).join(',')}
            multiple={block.multiple}
            onChange={(e) => void add(e.target.files, replacing.current)}
          />
          {(!local || block.multiple) && (
            <button
              className="uib-drop"
              type="button"
              onClick={() => choose()}
              disabled={adding || draft.loading}
            >
              {adding ? <LoaderCircle className="uib-spin" /> : <FileUp />}
              <strong>{adding ? '正在添加' : '选择文件'}</strong>
              <span>或拖入、粘贴{block.accept?.map((k) => kindLabel[k]).join('、') || '素材'}</span>
            </button>
          )}
        </>
      )}
      {!current && !upload && <span className="uib-fine">暂无素材</span>}
    </section>
  )
}
