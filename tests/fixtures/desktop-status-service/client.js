// DSH 0.3 provides the dedicated service itself. Observe it without replacing it.
window.__ModuleLoader__.load({ id: 'sidenote-desktop-status-fixture', factory: () => ({
  inject: ['uiSession.sessionStatus'],
  apply(ctx) {
    const status = ctx.get('uiSession.sessionStatus')
    const root = document.documentElement.dataset
    root.sidenoteStatusActive = String(typeof status.subscribe === 'function' && typeof status.getSnapshot === 'function')
    ctx.effect(() => status.subscribe(() => {
      root.sidenoteStatusUpdates = String(Number(root.sidenoteStatusUpdates ?? 0) + 1)
    }), 'sidenote: observe native status')
  },
}) })
