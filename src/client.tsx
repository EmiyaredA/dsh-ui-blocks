import React, { useEffect, useLayoutEffect, useState } from 'react'
import { ArrowUpRight, Check } from 'lucide-react'
import type { Group, Projection, Result } from './types.ts'
import { namespace } from './types.ts'
import { Controller } from './controller.ts'
import { Cards, anchor } from './Cards.tsx'
import { transport } from './transport.ts'
import type { HostServices } from './transport.ts'
import styles from './styles.css'

export const inject = ['slots', 'remote', 'remote.session', 'remote.workspaceFiles', 'fileUpload']
interface InboxItem {
  source?: { rpcId?: string }
}
type Inbox = Partial<Record<'next-turn' | 'next-step', InboxItem[]>>
type HostProps = {
  sessionId: string
  openFile?: (path: string) => void
  useProjection: <T, R>(key: string, select: (p: T | undefined) => R) => R
}
type TailProps = HostProps & { turn: { turn: number } }
type ToolProps = HostProps & {
  block?: { meta?: Record<string, Result>; error?: { message?: string } }
  phase?: string
}
type Cleanup = () => void
type Context = HostServices & {
  slots: {
    inject: (name: string, setup: () => Cleanup) => Cleanup
    register: <P>(
      target: { name: string; id?: string; key?: string; order?: number },
      component: React.ComponentType<P>,
    ) => Cleanup
  }
}
const selectGroups = (p?: Projection) => p?.groups
const selectDelivered = (p?: Projection) => p?.delivered
const selectInbox = (p?: Inbox) => p

/** Keep the draft alive across chat virtualization, but never share it across sessions or calls. */
export function apply(ctx: Context) {
  const style = document.createElement('style')
  style.textContent = styles
  document.head.appendChild(style)
  const stores = new Map<string, { ctl: Controller; views: number }>()
  function Hosted({ owner, group }: { owner: HostProps; group: Group }) {
    const { sessionId, useProjection } = owner
    const delivered = useProjection(namespace, selectDelivered)
    const inbox = useProjection('inbox', selectInbox)
    const key = JSON.stringify([sessionId, group.callId, group.id])
    const [entry] = useState(() => {
      let record = stores.get(key)
      if (!record) {
        record = {
          ctl: new Controller(sessionId, group, transport(ctx, sessionId, owner.openFile)),
          views: 0,
        }
        stores.set(key, record)
      }
      return record
    })
    const { ctl } = entry
    useLayoutEffect(() => {
      entry.views++
      return () => {
        entry.views--
      }
    }, [entry])
    useEffect(() => {
      for (const [id, record] of stores) {
        if (stores.size <= 32) break
        if (record.views || Object.values(record.ctl.snapshot()).some((d) => d.ticket?.stage === 'sending'))
          continue
        record.ctl.close()
        stores.delete(id)
      }
    }, [entry])
    useLayoutEffect(() => {
      ctl.transport.open = owner.openFile
      ctl.update(group)
      const pending = [...(inbox?.['next-turn'] ?? []), ...(inbox?.['next-step'] ?? [])]
      const ids = pending.flatMap((it) => (it.source?.rpcId ? [it.source.rpcId] : []))
      ctl.observe(delivered ?? [], ids)
      if (inbox && delivered) {
        // Inbox removal and delivery can travel in adjacent projection frames.
        const timer = setTimeout(() => ctl.reconcile(delivered, ids), 2500)
        return () => clearTimeout(timer)
      }
    }, [ctl, group, inbox, delivered, owner.openFile])
    return <Cards ctl={ctl} />
  }
  function Link({ owner, group }: { owner: HostProps; group: Group }) {
    const [expanded, expand] = useState(false)
    function reveal() {
      const el = document.getElementById(anchor(owner.sessionId, group.callId))
      if (!el || expanded) {
        expand((v) => !v)
        return
      }
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.animate([{ outline: '2px solid #16947d' }, { outline: '2px solid transparent' }], { duration: 1400 })
    }
    return (
      <>
        <button type="button" className="uib-jump" onClick={reveal}>
          <Check />
          {group.revision > 1 ? '已更新' : '已展示'} · {group.title ?? group.id}
          <ArrowUpRight />
        </button>
        {expanded && <Hosted owner={owner} group={group} key={owner.sessionId + group.callId} />}
      </>
    )
  }
  function Tail(props: TailProps) {
    const groups = props.useProjection(namespace, selectGroups)
    const turn = props.turn.turn
    return (
      <>
        {groups?.map((g) => {
          const key = JSON.stringify([props.sessionId, g.id, g.callId])
          if (g.turn === turn) return <Hosted key={key} owner={props} group={g} />
          if (g.updatedTurn === turn) return <Link key={key} owner={props} group={g} />
          return null
        })}
      </>
    )
  }
  function Tool(props: ToolProps) {
    const groups = props.useProjection(namespace, selectGroups)
    const result = props.block?.meta?.[namespace]
    const group = groups?.find((g) => g.callId === result?.group?.callId)
    if (group) return <Link owner={props} group={group} />
    if (result?.group) return <span>已归档 · {result.group.title ?? result.group.id}</span>
    return (
      <span className="uib-tool">
        {result?.error
          ? result.text
          : (props.block?.error?.message ??
            (result ? 'UI Blocks · ' + result.text.slice(0, 120) : 'UI Blocks'))}
      </span>
    )
  }
  const tail = ctx.slots.inject('conversation.chat.turnTail', () =>
    ctx.slots.register({ name: 'conversation.chat.turnTail', id: 'blocks-tail', order: 42 }, Tail),
  )
  const inline = ctx.slots.inject('tool.call.toolview', () =>
    ctx.slots.register({ name: 'tool.call.toolview', key: 'ui_blocks' }, Tool),
  )
  return () => {
    tail()
    inline()
    style.remove()
    stores.forEach((entry) => entry.ctl.close())
    stores.clear()
  }
}
