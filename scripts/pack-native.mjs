// Keep the RC candidate isolated from the supported release and its engine window.
import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const dir = resolve('lib/native')
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
const sidechat = '@deepseek-ai/dsh-client-ui-sidechat'
const version = pkg.devDependencies[sidechat]
pkg.engines.dsh = pkg.dsh.engines.dsh = pkg.peerDependencies['@deepseek-ai/dsh-client-ui-primitives'] = version
pkg.engines.node = '^24.22.3 || >=26.13.1'
pkg.peerDependencies.react = pkg.peerDependencies['react-dom'] = '^19.3.1'
pkg.dependencies = { [sidechat]: version }
pkg.dsh.client.inject = pkg.dsh.client.inject.filter(id => id !== '@deepseek-ai/dsh-client-runtime')
pkg.dsh.client.inject.push('@deepseek-ai/dsh-api-remotes', '@deepseek-ai/dsh-api-session-controller')
pkg.private = true
delete pkg.dshSupport
delete pkg.scripts
delete pkg.devDependencies
mkdirSync(resolve(dir, 'lib'), { recursive: true })
for (const file of ['src', 'docs/assets/logo.svg', 'cordis.patch.yml', 'README.md', 'LICENSE', 'lib/types']) {
  cpSync(file, resolve(dir, file), { recursive: true })
}
pkg.types = pkg.exports['.'].types = './lib/types/native.d.ts'
pkg.exports['./client'].types = './lib/types/client/host/native.d.ts'
writeFileSync(resolve(dir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
execFileSync('npm', ['pack', '--ignore-scripts', '--silent'], { cwd: dir, stdio: 'inherit' })
