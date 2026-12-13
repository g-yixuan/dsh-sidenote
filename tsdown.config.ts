/**
 * tsdown build for dsh-sidenote: the host-half ESM bundle (lib/index.js) plus
 * the browser client bundle (lib/client.js, CJS closure factory) for the
 * official profile channel (bundle id = package name).
 *
 * The client bundle only depends on the shared platform module table entries
 * (react, react-dom, cordis, ui-primitives) — everything else is inlined or
 * provided at runtime through injected cordis services (betterSidebar,
 * sessions, workspaces, slots, ...). A purity gate rejects any @deepseek-ai
 * value import: cross-plugin collaboration goes through cordis services,
 * never value imports (type-only imports are erased and never reach the gate).
 * CSS Modules compile to hashed class maps and inject <style data-plugin>
 * tags at factory execution. The RC candidate alone admits the generated sidechat RPC schema.
 *
 * Registry channel (dsh.plugin.json + client-registry.js) is deferred until
 * the plugin is published to a registry.
 */
import { readFile } from 'node:fs/promises'
import { basename, dirname, relative, resolve as resolvePath, sep } from 'node:path'
import { builtinModules } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { UserConfig } from 'tsdown'
import { transform } from 'lightningcss'

const packageVersion = JSON.parse(await readFile(new URL('package.json', import.meta.url), 'utf8')).version as string

/** Node builtins must never survive into the browser module-loader factory. */
const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map(id => `node:${id}`),
])

/** Module specifiers the web shell shares into the frozen module table. */
const CLIENT_EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'cordis',
  '@deepseek-ai/dsh-client-ui-primitives',
]

/** Virtual-id wrapper keeping module CSS away from tsdown's own css pipeline. */
const CSS_VIRTUAL_PREFIX = '\0dsh-css:'
const CSS_VIRTUAL_SUFFIX = '.mjs'

const REPOSITORY_ROOT = fileURLToPath(new URL('.', import.meta.url))

/** The style-injection prologue shared by module css and plain css loads. */
function injectTag(pluginId: string, fileId: string, cssText: string): string {
  const tagId = `${pluginId}/${basename(fileId)}`
  return [
    `const css = ${JSON.stringify(cssText)};`,
    `const tagId = ${JSON.stringify(tagId)};`,
    `if (typeof document !== 'undefined' && document.querySelector('style[data-plugin-css=' + JSON.stringify(tagId) + ']') === null) {`,
    `  const tag = document.createElement('style');`,
    `  tag.dataset.plugin = ${JSON.stringify(pluginId)};`,
    `  tag.dataset.pluginCss = tagId;`,
    `  tag.textContent = css;`,
    `  document.head.appendChild(tag);`,
    `}`,
  ].join('\n')
}

/** Rebase a physical lib-relative source onto the repository-shaped URL tree. */
function browserSourcePath(source: string, sourcemapPath: string): string {
  if (!source.startsWith('.')) return source
  const physicalSource = resolvePath(dirname(sourcemapPath), source)
  const repositoryPath = relative(REPOSITORY_ROOT, physicalSource).split(sep).join('/')
  return `../../../${repositoryPath}`
}

/** One client bundle build for the profile channel (bundle id = package name). */
function clientBundle(pluginId: string, native = false): UserConfig {
  const shared = native ? [...CLIENT_EXTERNALS, 'zod'] : CLIENT_EXTERNALS
  return {
    entry: { client: native ? 'src/client/host/native.ts' : 'src/client/index.tsx' },
    outDir: native ? 'lib/native/lib' : 'lib',
    format: 'cjs',
    platform: 'browser',
    dts: false,
    sourcemap: true,
    clean: false,
    external: shared,
    define: {
      __SIDENOTE_VERSION__: JSON.stringify(packageVersion),
      'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env.MODE': JSON.stringify(process.env.NODE_ENV ?? 'production'),
      'import.meta.env': JSON.stringify({ MODE: process.env.NODE_ENV ?? 'production' }),
    },
    inputOptions: {
      resolve: {
        conditionNames: ['browser', 'import', 'require', 'default'],
      },
    },
    noExternal: (id: string) => (shared.includes(id) ? undefined : true),
    plugins: [purityGatePlugin(native), makeCssPlugin(pluginId)],
    outputOptions: {
      entryFileNames: 'client.js',
      sourcemapPathTransform: browserSourcePath,
      banner: `window.__ModuleLoader__.load({ id: ${JSON.stringify(pluginId)}, factory: (require) => {`,
      footer: `return module.exports; } });`,
      intro: 'var module = { exports: {} }; var exports = module.exports;',
      codeSplitting: false,
    },
  }
}

type BuildPlugin = NonNullable<UserConfig['plugins']>

/** The client-bundle purity gate. */
function purityGatePlugin(native: boolean): BuildPlugin {
  return {
    name: 'dsh-client-bundle-purity',
    resolveId(source: string, importer?: string) {
      // Only the generated sidechat RPC schema and its schema factory. Never the UI.
      if (native && source === '@deepseek-ai/dsh-client-ui-sidechat/remote' && importer?.replaceAll('\\', '/').endsWith('/src/client/host/native.ts')) return null
      if (native && source === '@deepseek-ai/dsh-typert-protocol/remote-info' && importer?.replaceAll('\\', '/').endsWith('/dsh-client-ui-sidechat/lib/typert.remote-client.js')) return null
      if (NODE_BUILTINS.has(source)) {
        throw new Error(
          `client bundle purity: Node builtin "${source}" cannot run in the browser module table — `
          + 'select the dependency browser export or add an explicit browser implementation',
        )
      }
      if (!source.startsWith('@deepseek-ai/')) return null
      throw new Error(
        `client bundle purity: "${source}" is a platform package — cross-plugin value imports are forbidden; `
        + 'collaborate through cordis services (type-only imports are erased and never reach this gate)',
      )
    },
  }
}

/** The CSS-inline virtual-module plugin (one <style data-plugin> per file). */
function makeCssPlugin(pluginId: string): BuildPlugin {
  return {
    name: 'dsh-css-inline',
    resolveId(source: string, importer: string | undefined) {
      if (!source.endsWith('.css')) return null
      let abs: string
      if (source.startsWith('.') || source.startsWith('/') || /^[A-Za-z]:[\\/]/.test(source)) {
        abs = importer === undefined ? source : resolvePath(dirname(importer), source)
      } else {
        abs = resolvePath(REPOSITORY_ROOT, 'node_modules', source)
      }
      return CSS_VIRTUAL_PREFIX + abs + CSS_VIRTUAL_SUFFIX
    },
    async load(virtualId: string) {
      if (!virtualId.startsWith(CSS_VIRTUAL_PREFIX)) return null
      const fileId = virtualId.slice(CSS_VIRTUAL_PREFIX.length, -CSS_VIRTUAL_SUFFIX.length)
      this.addWatchFile(fileId)
      const source = await readFile(fileId)
      if (fileId.endsWith('.module.css')) {
        const { code, exports: cssExports } = transform({
          filename: fileId,
          code: source,
          cssModules: { pattern: `[hash]_[local]` },
          minify: true,
        })
        const classMap: Record<string, string> = {}
        for (const [local, exp] of Object.entries(cssExports ?? {})) classMap[local] = exp.name
        return [
          injectTag(pluginId, fileId, code.toString()),
          `export default ${JSON.stringify(classMap)};`,
        ].join('\n')
      }
      return [
        injectTag(pluginId, fileId, source.toString('utf8')),
        'export default "";',
      ].join('\n')
    },
  }
}

function hostBundle(native: boolean): UserConfig {
  return {
    entry: { index: native ? 'src/native.ts' : 'src/index.ts' },
    outDir: native ? 'lib/native/lib' : 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    external: native ? [/^@deepseek-ai\/dsh-client-ui-sidechat(?:\/|$)/] : [],
    fixedExtension: false,
    dts: false,
    clean: false,
  }
}

export default [false, true].flatMap(native => [hostBundle(native), clientBundle('dsh-sidenote', native)])
