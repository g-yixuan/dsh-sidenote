window.__ModuleLoader__.load({ id: 'sidenote-desktop-status-fixture', factory: require => {
  const { Service } = require('@deepseek-ai/cordis')
  return { inject: ['uiSession'], apply(ctx) {
    const source = ctx.get('uiSession').sessionStatus
    class DedicatedStatus extends Service {
      constructor(scope) { super(scope, 'uiSession.sessionStatus') }
      getSnapshot() { return source.getSnapshot() }
      subscribe(listener) { return source.subscribe(listener) }
    }
    new DedicatedStatus(ctx)
    ctx.inject(['uiSession.sessionStatus'], injected => {
      const status = injected.get('uiSession.sessionStatus')
      document.documentElement.dataset.sidenoteStatusActive = String(typeof status.subscribe === 'function' && typeof status.getSnapshot === 'function')
      return status.subscribe(() => {
        const root = document.documentElement.dataset
        root.sidenoteStatusUpdates = String(Number(root.sidenoteStatusUpdates ?? 0) + 1)
      })
    })
  } }
} })
