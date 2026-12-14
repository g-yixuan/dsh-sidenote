type ReadProjections = (session: unknown, keys: readonly string[]) => unknown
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
