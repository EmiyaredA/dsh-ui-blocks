import React, { useState, useSyncExternalStore } from 'react'
import {
  ArrowUp,
  Blocks as BlocksIcon,
  Check,
  ChevronDown,
  CircleCheck,
  Clock3,
  LoaderCircle,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react'
import { Blocks } from './Blocks.tsx'
import type { Controller } from './controller.ts'
import type { Action, Card } from './types.ts'
import { isMedia, isField } from './types.ts'
import type { Draft } from './model.ts'
import { active, assetList, batchCards, isFinal, markKey, resolveFields } from './model.ts'
import type { CardView } from './view-model.ts'
import { stamp } from './view-model.ts'

function outgoing(view: CardView, action: Action) {
  const { draft, card, values } = view
  if (action.kind === 'reject') return { note: '只发送拒绝决定', media: [] }
  if (action.kind === 'set' || action.kind === 'reset') return { note: '仅在本地修改', media: [] }
  const fields: string[] = [],
    media: string[] = []
  for (const b of active(card.blocks, values)) {
    if ((!isField(b) && !isMedia(b)) || (action.include && !action.include.includes(b.id))) continue
    if (isField(b)) {
      if (b.type !== 'password' && !b.sensitive) fields.push(b.label)
    } else {
      const selected = values[b.id] as string[]
      for (const a of assetList(b, draft)) {
        if (!selected.includes(a.id)) continue
        const mark = b.annotate && draft.marks[markKey(b.id, a)]
        media.push(
          a.name +
            (mark
              ? mark.type === 'time'
                ? '（' + stamp(mark.startMs) + ' – ' + stamp(mark.endMs) + '）'
                : '（含框选）'
              : ''),
        )
      }
    }
  }
  const note = [
    fields.length ? '字段 ' + fields.join('、') : '',
    media.length ? '完整素材 ' + media.join('、') : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return { note: note ? '将发送' + note : '只发送操作', media }
}
function Icon({ kind }: { kind: Action['kind'] }) {
  switch (kind) {
    case 'submit':
      return <Check />
    case 'request':
      return <Sparkles />
    case 'reject':
      return <X />
    case 'reset':
      return <RotateCcw />
    default:
      return null
  }
}
function Status({ view }: { view: CardView }) {
  const {
    draft: { ticket: t },
    ctl,
    card,
  } = view
  if (!t) return null
  const label = card.actions?.find((a) => a.id === t.action)?.label
  if (t.stage === 'removed')
    return <div role="alert">消息已离开队列，未找到送达记录。请核对会话后重新提交。</div>
  if (t.stage === 'failed') return <div role="alert">发送失败 · {t.error}，草稿已保留</div>
  return (
    <div className="uib-line uib-status" role="status" data-stage={t.stage}>
      {t.stage === 'sent' ? (
        <CircleCheck />
      ) : t.stage === 'queued' ? (
        <Clock3 />
      ) : (
        <LoaderCircle className="uib-spin" />
      )}
      {label} ·{' '}
      {t.stage === 'sent' ? '已发送至当前会话' : t.stage === 'sending' ? '正在发送' : '已排队，等待会话接收'}
      {t.stage === 'sending' && (
        <button type="button" onClick={() => ctl.cancel(t.id)}>
          取消发送
        </button>
      )}
    </div>
  )
}

function Actions({ view }: { view: CardView }) {
  const { draft, card, ctl, locked } = view
  const batch = ctl.group.mode === 'batch'
  const actions = card.actions ?? []
  const explicit = actions.some((a) => a.primary)
  const hints = actions.map((a) => outgoing(view, a))
  const cues = actions.map((a, i) => ({ a, media: hints[i].media })).filter(({ media }) => media.length > 0)
  const distinct = new Set(cues.map((c) => c.media.join('、')))
  const edited = !!(Object.keys(draft.fields).length || draft.decision || Object.keys(draft.files).length)
  return (
    <>
      {draft.error && <div role="alert">{draft.error}</div>}
      {!locked && cues.length > 0 && (
        <div className="uib-fine uib-attachments" aria-live="polite">
          {distinct.size === 1 ? (
            <>
              {cues.map(({ a }) => '「' + a.label + '」').join('')}将发送完整素材 · {cues[0].media.join('、')}
            </>
          ) : (
            cues.map(({ a, media }) => (
              <div key={a.id}>
                「{a.label}」将发送完整素材 · {media.join('、')}
              </div>
            ))
          )}
        </div>
      )}
      <Status view={view} />
      {!locked && (
        <div className="uib-line uib-wrap uib-buttons">
          {edited && !actions.some((a) => a.kind === 'reset') && (
            <button
              type="button"
              className="uib-clear"
              disabled={draft.loading}
              onClick={() => ctl.reset(card)}
            >
              清除草稿
            </button>
          )}
          <div className="uib-grow" />
          {actions.map((a, i) => {
            const picking = batch && ['submit', 'reject'].includes(a.kind)
            const picked = draft.decision === a.id
            const primary = a.primary ?? (!explicit && a.kind === 'submit')
            const local = a.kind === 'set' || a.kind === 'reset'
            const hint = (local ? '' : picking ? '统一提交时，' : '现在发送至当前会话，') + hints[i].note
            return (
              <button
                type="button"
                key={a.id}
                title={hint}
                aria-description={hint}
                aria-pressed={picking ? picked : undefined}
                data-action={a.id}
                data-kind={a.kind}
                disabled={draft.loading || (a.kind === 'request' && draft.ticket?.stage === 'queued')}
                className={picked ? 'uib-picked' : primary ? 'uib-primary' : local ? '' : 'uib-secondary'}
                onClick={() => void ctl.act(card, a)}
              >
                {picked ? <CircleCheck /> : <Icon kind={a.kind} />}
                {a.label}
              </button>
            )
          })}
        </div>
      )}
    </>
  )
}
function SingleCard({
  ctl,
  card,
  draft,
  index,
}: {
  ctl: Controller
  card: Card
  draft: Draft
  index: number
}) {
  const closed = isFinal(draft.ticket) && draft.ticket?.stage !== 'sending'
  const [expanded, expand] = useState(!closed)
  const editable = !!card.actions?.length
  const locked = !editable || closed || draft.ticket?.stage === 'sending'
  const view = { ctl, card, draft, values: resolveFields(card, draft), locked }
  return (
    <article className="uib-card" data-card={card.id} id={anchor(ctl.session, ctl.group.callId, card.id)}>
      <button
        type="button"
        className="uib-card-head"
        aria-expanded={expanded}
        onClick={() => expand(!expanded)}
      >
        {ctl.group.cards.length > 1 && (
          <span className="uib-index">{String(index + 1).padStart(2, '0')}</span>
        )}
        <strong>{card.title}</strong>
        <span title={'[' + ctl.group.id + '/' + card.id + ']'} className="uib-ref">
          {card.id}
        </span>
        <div className="uib-grow" />
        {draft.decision && !closed && (
          <span className="uib-ready">
            <Check />
            {card.actions?.find((a) => a.id === draft.decision)?.label}
          </span>
        )}
        <ChevronDown className="uib-chevron" />
      </button>
      {!expanded && <Status view={view} />}
      {expanded && (
        <div className="uib-body">
          {card.description && <div className="uib-desc">{card.description}</div>}
          {draft.completed ? (
            <div className="uib-fine">提交详情请查看会话中的回传消息。</div>
          ) : (
            <Blocks view={view} blocks={card.blocks} />
          )}
          {editable && <Actions view={view} />}
        </div>
      )}
    </article>
  )
}
export function anchor(session: string, callId: string, card = '') {
  return 'uib-' + session + '-' + callId + '-' + card
}
class Boundary extends React.Component<{ children: React.ReactNode }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  render() {
    return this.state.error ? (
      <div role="alert">此卡片暂时无法显示，请让 AI 更新内容。</div>
    ) : (
      this.props.children
    )
  }
}
export function Cards({ ctl }: { ctl: Controller }) {
  const drafts = useSyncExternalStore(ctl.subscribe, ctl.snapshot)
  const group = ctl.group
  const actionable = batchCards(group)
  const required = actionable.filter((c) => !isFinal(drafts[c.id].ticket))
  const decided = required.filter((c) => !!drafts[c.id].decision)
  const pending = actionable.some((c) => drafts[c.id].loading || drafts[c.id].ticket?.stage === 'sending')
  const batch = group.mode === 'batch'
  return (
    <section
      className="uib"
      data-uib={group.id}
      data-rev={group.revision}
      id={anchor(ctl.session, group.callId)}
      aria-label={group.title ?? group.id}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="uib-top uib-line">
        <BlocksIcon />
        <strong>{group.title ?? group.id}</strong>
        <div className="uib-grow" />
        <span className="uib-mode">
          {actionable.length
            ? batch
              ? '统一提交'
              : '逐项发送'
            : group.cards.some((c) => c.actions?.length)
              ? '交互卡片'
              : '只读'}
        </span>
      </div>
      <div className="uib-listing">
        {group.cards.map((card, i) => (
          <Boundary key={card.id + '-' + group.revision}>
            <SingleCard ctl={ctl} card={card} draft={drafts[card.id]} index={i} />
          </Boundary>
        ))}
      </div>
      {batch && required.length > 0 && (
        <div className="uib-bottom uib-line">
          <span className="uib-fine">
            已决定 {decided.length} / {required.length} · 合并为一条消息
          </span>
          <div className="uib-grow" />
          <button
            type="button"
            className="uib-primary"
            onClick={() => void ctl.batch()}
            disabled={decided.length !== required.length || pending}
          >
            <ArrowUp />
            统一提交
          </button>
        </div>
      )}
      {ctl.persistenceWarning && <div role="alert">本地存储不可用，重启后草稿可能丢失</div>}
    </section>
  )
}
