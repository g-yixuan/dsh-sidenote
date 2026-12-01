import { readFileSync } from 'node:fs'
import semver from 'semver'

const range = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.dsh
const baselines = ['0.2.2-rc.3', '0.2.2-rc.5']
const versions = new Set(baselines)
const supported = version => semver.satisfies(version, range, { includePrerelease: true })
if (baselines.some(version => !supported(version))) throw new Error('Update Desktop baselines when rolling the host support window')

if (process.argv.includes('--discover')) {
  for (const channel of ['stable', 'nightly']) {
    const response = await fetch(`https://download.deepseek.com/dsh-desk/feeds/mac-arm64/${channel}-mac.yml`, { signal: AbortSignal.timeout(30_000) })
    if (!response.ok) throw new Error(`Desktop ${channel} feed returned ${response.status}`)
    const version = (await response.text()).match(/^version:\s*(\S+)\s*$/m)?.[1]
    if (!version || !semver.valid(version)) throw new Error(`Invalid Desktop ${channel} feed version`)
    if (supported(version)) versions.add(version)
    else console.error(`Desktop ${channel}: ${version} is outside ${range}; explicit admission is required`)
  }
}
const native = [...versions].sort(semver.compare).map(version => ({ version, scenario: 'native' }))
console.log(JSON.stringify({ include: [...native, { version: baselines[0], scenario: 'dedicated-status' }] }))
