import { z } from 'zod'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { prepare } from './protocol.ts'
import { flatten, isMedia, namespace } from './types.ts'
import type { Projection, Result, Group } from './types.ts'

export const name = 'dsh-ui-blocks'
export const inject = ['tools', 'sessionProjections', 'fs']
type JournalEvent = {
  type: string
  data: {
    turn?: number
    message?: { toolCallId?: string; isError?: boolean }
    meta?: { [namespace]?: Result }
    source?: { rpcId?: string }
  }
}
interface HostFS {
  resolve(path: string, opts: { cwd: string; signal: AbortSignal }): Promise<unknown>
  contains(root: unknown, target: unknown): boolean
  processPath(target: unknown): string
  stat(
    target: unknown,
    signal: AbortSignal,
  ): Promise<{ version: string; size?: number; type: string } | undefined>
}
type Context = {
  fs: HostFS
  sessionProjections: {
    register(definition: unknown): Promise<{ stateOf: (session: unknown) => Projection }>
  }
  tools: { register(tool: unknown): unknown }
}
type Execution = { agent: { session: { header: { cwd?: string } } }; callId: string; signal: AbortSignal }
export const initial = (): Projection => ({ groups: [], templates: {}, delivered: [] })
export function fold(state: Projection, event: JournalEvent): Projection {
  if (event.type === 'user/message') {
    const id = event.data.source?.rpcId
    if (!id?.startsWith('uib-')) return state
    return { ...state, delivered: [...state.delivered.slice(-255), id] }
  }
  if (event.type !== 'tool/result' || event.data.message?.isError) return state
  const result = event.data.meta?.[namespace]
  if (!result?.group && !result?.templates) return state
  const group = result.group
  let groups = state.groups
  if (group) {
    const previous = groups.find((g) => g.id === group.id)
    if (previous && previous.revision >= group.revision) return state
    groups = [
      ...groups.filter((g) => g.id !== group.id),
      { ...group, turn: previous?.turn ?? event.data.turn ?? 0, updatedTurn: event.data.turn ?? 0 },
    ].slice(-40)
    let size = 0
    groups = groups
      .reverse()
      .filter((g) => (size += JSON.stringify(g).length) <= 1250000)
      .reverse()
  }
  return { groups, templates: { ...state.templates, ...result.templates }, delivered: state.delivered }
}
const groups = z.array(
  z.custom<Group>((g) => !!g && typeof g === 'object' && 'cards' in g && Array.isArray(g.cards)),
)
const view = z.object({ groups, delivered: z.array(z.string()) })
export const definition = {
  key: namespace,
  stateSchema: view.extend({ templates: z.record(z.string(), z.array(z.unknown())) }),
  stateVersion: 1,
  init: initial,
  apply: fold,
  wire: {
    viewSchema: view,
    summary: false,
    view: (p: Projection) => ({ groups: p.groups, delivered: p.delivered }),
  },
}

async function inspectAssets(result: Result, fs: HostFS, signal: AbortSignal, cwd?: string) {
  if (!result.group) return
  const root = cwd ? await fs.resolve('.', { cwd, signal }).catch(() => null) : null
  const missing: string[] = []
  for (const card of result.group.cards) {
    for (const b of flatten(card.blocks)) {
      if (!isMedia(b)) continue
      for (const asset of b.assets ?? []) {
        if (asset.src.startsWith('data:')) {
          asset.revision = createHash('sha256').update(asset.src).digest('hex')
          continue
        }
        try {
          if (!root || !cwd) throw new Error()
          const target = await fs.resolve(asset.src, { cwd, signal })
          if (
            !fs.contains(root, target) ||
            fs.processPath(target) !== resolve(fs.processPath(root), asset.src)
          )
            throw new Error()
          const info = await fs.stat(target, signal)
          if (info?.type !== 'file') throw new Error()
          asset.revision = info.version
          asset.bytes = info.size
          delete asset.issue
        } catch {
          asset.issue = '文件不可用，请检查工作区路径或权限'
          missing.push(card.id + '/' + asset.id)
        }
      }
    }
  }
  if (missing.length)
    result.text +=
      ' Unavailable workspace assets: ' + missing.slice(0, 10).join(', ') + '. Correct paths with update.'
}

export function tool(current: (session: unknown) => Projection, fs: HostFS) {
  return {
    name: 'ui_blocks',
    description:
      'Show interactive forms, lists, media previews and editable cards inline. Get the full contract with op=help. No external side effects. Use render with a fresh short id and cards [{id,title,blocks:[{type:"input",id:"note",label:"Note"}],actions:[{kind:"submit",id:"ok",label:"Apply"}]}]. Wait for a user message after rendering, never infer agreement. Use update for the same object.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['op'],
      properties: {
        op: { type: 'string', enum: ['render', 'update', 'define', 'help'] },
        id: { type: 'string', description: 'Session-local group key, required for render or update.' },
        title: { type: 'string' },
        mode: { type: 'string', enum: ['batch', 'instant'] },
        baseRevision: { type: 'integer', description: 'Expected previous revision for updates.' },
        templates: {
          type: 'object',
          additionalProperties: true,
          description: 'Named block arrays. Use op help for bindings and HTML.',
        },
        cards: {
          type: 'array',
          items: { type: 'object', additionalProperties: true },
          description:
            'Each card has id,title,blocks, optional actions and data. Include only changed cards in updates.',
        },
      },
    },
    output: {
      schema: { type: 'object', properties: { text: { type: 'string' } }, additionalProperties: true },
      render: (_args: unknown, result: Result) => [{ type: 'text', text: result.text }],
      presentationMeta: (_args: unknown, result: Result) => ({ [namespace]: result }),
    },
    async execute(args: unknown, exec: Execution) {
      exec.signal.throwIfAborted()
      try {
        const session = exec.agent.session
        const result = structuredClone(prepare(args, current(session), exec.callId))
        await inspectAssets(result, fs, exec.signal, session.header.cwd)
        exec.signal.throwIfAborted()
        return result
      } catch (error) {
        exec.signal.throwIfAborted()
        return {
          error: true,
          text:
            'UI was not displayed: ' +
            (error instanceof Error ? error.message.slice(0, 480) : 'Invalid declaration'),
        }
      }
    },
  }
}
export async function apply(ctx: Context) {
  const projection = await ctx.sessionProjections.register(definition)
  ctx.tools.register(tool((session) => projection.stateOf(session), ctx.fs))
}
