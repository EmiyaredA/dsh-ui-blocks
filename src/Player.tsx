import React, { useEffect, useRef, useState } from 'react'
import { AudioLines, Play, Pause, RotateCcw } from 'lucide-react'
import type { Span } from './types.ts'
import { timeSpan } from './model.ts'
import { stamp } from './view-model.ts'

type Props = {
  src: string
  name: string
  video: boolean
  span?: Span
  change?: (span?: Span) => void
  fail: () => void
}
export function Player({ src, name, video, span, change, fail }: Props) {
  const [duration, measure] = useState(0)
  const [playing, playingSegment] = useState(false)
  const [warning, warn] = useState('')
  const player = useRef<HTMLMediaElement | null>(null)
  const start = span?.startMs ?? 0,
    end = span?.endMs ?? duration
  const reset = () => {
    if (playing) player.current?.pause()
    playingSegment(false)
    warn('')
  }
  function modify(a: number, b: number) {
    reset()
    try {
      const mark = timeSpan(a / 1000, b / 1000, duration / 1000)
      if (mark.type === 'time') change?.(mark)
    } catch {
      warn('选段超出时长或起点不早于终点，已保留上一次有效范围')
    }
  }
  useEffect(() => {
    const node = player.current
    if (!playing || !node) return
    let handle = 0
    function check() {
      if (!node) return
      if (node.currentTime * 1000 >= end || node.ended) {
        node.pause()
        node.currentTime = end / 1000
        playingSegment(false)
        return
      }
      handle = requestAnimationFrame(check)
    }
    check()
    return () => cancelAnimationFrame(handle)
  }, [playing, end])
  const controls = {
    src,
    controls: true,
    preload: 'metadata',
    'aria-label': name,
    ref: (node: HTMLMediaElement | null) => {
      player.current = node
    },
    onDurationChange: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      const seconds = e.currentTarget.duration
      if (Number.isFinite(seconds) && seconds > 0) measure(Math.round(seconds * 1000))
    },
    onPause: () => playingSegment(false),
    onError: fail,
  }
  async function play() {
    if (!player.current) return
    reset()
    if (playing) return
    try {
      player.current.currentTime = start / 1000
      await player.current.play()
      playingSegment(true)
    } catch {
      warn('无法播放此片段，请检查媒体编码')
    }
  }
  function input(label: string, value: number, isStart: boolean) {
    return (
      <div className="uib-time">
        {label}
        <input
          aria-label={label + '（秒）'}
          type="number"
          min={0}
          step={0.001}
          max={duration / 1000}
          key={value}
          defaultValue={value / 1000}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              e.currentTarget.blur()
            }
          }}
          onBlur={(e) => {
            const n = Math.round(e.currentTarget.valueAsNumber * 1000)
            if (n !== value) modify(isStart ? n : start, isStart ? end : n)
            e.currentTarget.value = String(value / 1000)
          }}
        />
        <button
          type="button"
          title={'设当前播放位置为' + label}
          onClick={() => {
            const pos = Math.round((player.current?.currentTime ?? 0) * 1000)
            modify(isStart ? pos : start, isStart ? end : pos)
          }}
        >
          当前
        </button>
      </div>
    )
  }
  return (
    <div className="uib-player">
      {video ? (
        <video {...controls} playsInline />
      ) : (
        <div className="uib-sound">
          <AudioLines />
          <audio {...controls} />
        </div>
      )}
      {change && duration > 0 && (
        <>
          <div className="uib-timeline">
            <div className="uib-rail">
              <div
                style={{
                  left: (start / duration) * 100 + '%',
                  width: ((end - start) / duration) * 100 + '%',
                }}
              />
            </div>
            <input
              aria-label="拖动起点"
              type="range"
              min={0}
              max={duration}
              value={start}
              onChange={(e) => modify(Math.min(end - 1, +e.target.value), end)}
            />
            <input
              aria-label="拖动终点"
              type="range"
              min={0}
              max={duration}
              value={end}
              onChange={(e) => modify(start, Math.max(start + 1, +e.target.value))}
            />
          </div>
          <div className="uib-line uib-wrap uib-time-controls">
            {input('起点', start, true)}
            {input('终点', end, false)}
            <button type="button" className="uib-soft" onClick={play}>
              {playing ? <Pause /> : <Play />}
              {playing ? '暂停' : '回放选段'}
            </button>
            {span && (
              <button
                type="button"
                title="清除选段"
                aria-label="清除选段"
                onClick={() => {
                  reset()
                  change()
                }}
              >
                <RotateCcw />
              </button>
            )}
          </div>
          <div className="uib-fine">
            {span ? '已标记 ' + stamp(start) + ' – ' + stamp(end) + ' · ' : ''}完整时长 {stamp(duration)} ·
            时间输入单位为秒
          </div>
          {warning && <div role="alert">{warning}</div>}
        </>
      )}
    </div>
  )
}
