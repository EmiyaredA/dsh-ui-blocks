import React, { useRef, useState } from 'react'
import { Crop, Expand, Minus, Plus, Trash2, X } from 'lucide-react'
import type { Rect } from './types.ts'
import { normalizeRect } from './model.ts'

type Props = { src: string; alt: string; rect?: Rect; change?: (mark?: Rect) => void; fail: () => void }
type Point = { x: number; y: number }
type Drag = { start: Point; op: 'create' | 'move' | 'resize'; origin?: Rect }
const clamp = (n: number, top = 1) => Math.max(0, Math.min(top, n))
function Plane({ src, alt, rect, change, fail, zoom = 1 }: { zoom?: number } & Props) {
  const image = useRef<HTMLImageElement>(null)
  const drag = useRef<Drag>()
  const [preview, draw] = useState<Rect>()
  const [working, setWorking] = useState(false)
  const selection = working ? preview : rect
  function point(e: React.PointerEvent): Point {
    const { left, top, width, height } = image.current!.getBoundingClientRect()
    return { x: clamp((e.clientX - left) / width), y: clamp((e.clientY - top) / height) }
  }
  function begin(e: React.PointerEvent<HTMLDivElement>) {
    if (!change || !e.isPrimary || e.button !== 0 || !image.current?.naturalWidth) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const start = point(e)
    const op = ((e.target as HTMLElement).dataset.drag as Drag['op']) || 'create'
    drag.current = { start, origin: rect, op }
    draw(op === 'create' ? undefined : rect)
    setWorking(true)
  }
  function move(e: React.PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (!active || !e.isPrimary || !image.current) return
    const { origin, op, start } = active
    const { x, y } = point(e)
    if (op === 'move' && origin) {
      return {
        ...origin,
        x: clamp(origin.x + x - start.x, 1 - origin.width),
        y: clamp(origin.y + y - start.y, 1 - origin.height),
      }
    }
    const anchor = op === 'resize' && origin ? origin : start
    const rect = normalizeRect(
      anchor.x,
      anchor.y,
      x,
      y,
      image.current.naturalWidth,
      image.current.naturalHeight,
    )
    return rect?.type === 'rect' ? rect : undefined
  }
  function finish(e: React.PointerEvent<HTMLDivElement>) {
    if (!drag.current || !e.isPrimary) return
    const next = move(e)
    drag.current = undefined
    setWorking(false)
    if (next) change?.(next)
  }
  function arrow(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!change || !image.current?.naturalWidth) return
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault()
      change()
      return
    }
    const w = image.current.naturalWidth,
      h = image.current.naturalHeight
    if (e.key === 'Enter' && !rect) {
      e.preventDefault()
      change({ type: 'rect', x: 0.25, y: 0.25, width: 0.5, height: 0.5, basisWidth: w, basisHeight: h })
      return
    }
    if (!rect || !['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    const dx = (Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')) / w
    const dy = (Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')) / h
    if (e.shiftKey)
      change({
        ...rect,
        width: Math.max(1 / w, clamp(rect.width + dx, 1 - rect.x)),
        height: Math.max(1 / h, clamp(rect.height + dy, 1 - rect.y)),
      })
    else change({ ...rect, x: clamp(rect.x + dx, 1 - rect.width), y: clamp(rect.y + dy, 1 - rect.height) })
  }
  return (
    <div className="uib-image-scroll">
      <div className="uib-canvas" style={{ width: zoom * 100 + '%' }}>
        <div
          className="uib-plane"
          data-draw={!!change}
          role="group"
          tabIndex={change ? 0 : undefined}
          aria-label={change ? '拖动框选，回车新建，方向键移动，Shift 加方向键调整尺寸' : undefined}
          onPointerDown={begin}
          onPointerMove={(e) => {
            if (drag.current && e.isPrimary) draw(move(e))
          }}
          onPointerUp={finish}
          onPointerCancel={() => {
            drag.current = undefined
            setWorking(false)
          }}
          onKeyDown={arrow}
        >
          <img ref={image} alt={alt} draggable={false} src={src} onError={fail} />
          {selection && (
            <div
              className="uib-rect"
              data-drag="move"
              style={{
                left: selection.x * 100 + '%',
                top: selection.y * 100 + '%',
                width: selection.width * 100 + '%',
                height: selection.height * 100 + '%',
              }}
            >
              {change && (
                <>
                  <span className="uib-grip" data-drag="resize" />
                  <i />
                  <i />
                  <i />
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function Picture(props: Props) {
  const [large, expand] = useState(false)
  const [zoom, scale] = useState(1)
  const { change, rect, alt } = props
  const dialog = useRef<HTMLDialogElement>(null)
  function show() {
    expand(true)
    dialog.current?.showModal()
  }
  const note = rect
    ? Math.round(rect.width * rect.basisWidth) + ' × ' + Math.round(rect.height * rect.basisHeight) + ' px'
    : null
  return (
    <>
      <div className="uib-image">
        <Plane {...props} />
        <div className="uib-float">
          {change && (
            <span className="uib-hint">
              <Crop />
              {note ?? '拖动框选'}
            </span>
          )}
          {rect && change && (
            <button type="button" aria-label="清除选区" title="清除选区" onClick={() => change()}>
              <Trash2 />
            </button>
          )}
          <button type="button" title="查看大图" aria-label="查看大图" onClick={show}>
            <Expand />
          </button>
        </div>
      </div>
      <dialog
        aria-label="图片预览"
        className="uib-dialog"
        ref={dialog}
        onClose={() => {
          expand(false)
          scale(1)
        }}
      >
        {large && (
          <>
            <div className="uib-line">
              <strong className="uib-ellipsis">{alt}</strong>
              <div className="uib-grow" />
              <button
                type="button"
                aria-label="缩小"
                onClick={() => scale((z) => Math.max(1, z - 0.5))}
                disabled={zoom === 1}
              >
                <Minus />
              </button>
              <button type="button" aria-label="实际比例" onClick={() => scale(1)}>
                {zoom * 100}%
              </button>
              <button
                type="button"
                aria-label="放大"
                onClick={() => scale((z) => Math.min(5, z + 0.5))}
                disabled={zoom === 5}
              >
                <Plus />
              </button>
              <button type="button" aria-label="关闭大图" onClick={() => dialog.current?.close()}>
                <X />
              </button>
            </div>
            <Plane {...props} zoom={zoom} />
            {change && (
              <div className="uib-line uib-fine">
                <Crop />
                {note ?? '拖动框选'} · 拖动选框移动，右下角调整尺寸
                {rect && (
                  <button type="button" onClick={() => change()}>
                    清除
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </dialog>
    </>
  )
}
