type ReadProjections = (session: unknown, keys: readonly string[]) => unknown

interface ForkEvent {
  seq: number
  type: string
  data: { turn?: number | null; commandId?: string; sourceCommandId?: string }
}
interface Observation {
  header: { id: string }
  cursor: number
  persistedEventCount?: number
  data: { readEvents(start: number, end: number): Promise<readonly ForkEvent[]> }
}
interface Plan {
  cut: { kind: string; seq?: number }
  meta?: { origin?: string; parentSession?: string }
}
type Planner = (source: Observation) => Plan | Promise<Plan>
export interface SessionController {
  forkSession(id: string, plan: Planner): Promise<unknown>
  resolveAgent(id: string): Promise<unknown>
}

/** Only the 0.4 side controller sees this scope. Resolve the cut from the
 * controller's own observation, so a queued fork cannot inherit an open
 * standalone compaction or its command. Keep both native setup hooks. */
export function withSideCut(controller: SessionController): SessionController {
  return {
    resolveAgent: id => controller.resolveAgent(id),
    forkSession: (id, plan) => controller.forkSession(id, async source => {
      const chosen = await plan(source)
      if (source.header.id !== id || chosen.meta?.parentSession !== id || chosen.meta.origin !== 'side') {
        throw new Error('Side conversation source mismatch')
      }
      if (chosen.cut.kind !== 'latest-started') return chosen
      const events = await source.data.readEvents(0, source.persistedEventCount ?? source.cursor + 1)
      const lock = events.findLast(e => e.type === 'compaction/start' || e.type === 'compaction/end')
      if (lock?.type !== 'compaction/start' || lock.data.turn !== null) return chosen
      const command = lock.data.sourceCommandId
      const run = command === undefined ? undefined : events.findLast(e =>
        e.seq < lock.seq && e.type === 'command/run' && e.data.commandId === command)
      const seq = (run ?? lock).seq - 1
      if ((command !== undefined && !run) || !events.some(e => e.seq <= seq && e.type === 'turn/start')) {
        throw new Error('No safe side conversation boundary before compaction')
      }
      return { ...chosen, cut: { kind: 'exact', seq } }
    }),
  }
}
interface SessionScope {
  sessionProjections: { snapshot: ReadProjections; getProjections?: ReadProjections }
  extend(properties: object): this
}

interface Creation {
  setup(scope: SessionScope, agent: unknown): unknown
}

export interface ForkScope extends SessionScope {
  agents: { create(options: Creation): unknown }
}

/** DSH 0.2.3-alpha.4 calls the session read snapshot(). Only the controller's
 * child setup needs the new spelling when clearing inherited todos, plan and
 * goal. Keep both the host registry and ordinary agent creation untouched. */
export function sidechatScope<T extends ForkScope>(ctx: T): T {
  if (ctx.sessionProjections.getProjections) return ctx
  return ctx.extend({
    agents: {
      create(options: Creation) {
        return ctx.agents.create({
          ...options,
          setup(scope, agent) {
            const registry = scope.sessionProjections
            const sessionProjections = Object.create(registry, {
              getProjections: { value: registry.snapshot.bind(registry) },
            })
            return options.setup(scope.extend({ sessionProjections }), agent)
          },
        })
      },
    },
  })
}
