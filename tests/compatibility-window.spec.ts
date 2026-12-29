import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

const liveManifest = () => JSON.parse(readFileSync('package.json', 'utf8'))
function formerRollingManifest() {
  const value = liveManifest()
  value.dshSupport = { series: '0.3', pinned: ['0.2.3-alpha.4'], verified: ['0.3.0-rc.1'] }
  value.engines.dsh = value.dsh.engines.dsh = value.peerDependencies['@deepseek-ai/dsh-client-ui-primitives'] = '0.2.3-alpha.4 || >=0.3.0-0 <0.4.0-0'
  return value
}
/** Previous metadata remains a supported input to the window generator. */
function manifest() {
  const value = liveManifest()
  value.dshSupport = {
    minimum: '0.2.1-rc.2', verified: ['0.2.1-rc.2', '0.2.1-rc.3', '0.2.1-rc.4', '0.2.1-rc.5'],
    alpha: { minimum: '0.2.2-alpha.3', verified: ['0.2.2-alpha.3'] },
  }
  value.engines.dsh = value.dsh.engines.dsh = value.peerDependencies['@deepseek-ai/dsh-client-ui-primitives'] = '>=0.2.1-rc.2 <0.2.2-0 || >=0.2.2-alpha.3 <0.2.2-beta'
  return value
}
function resolve(value = manifest(), args: string[] = [], registry?: unknown) {
  const dir = mkdtempSync(join(tmpdir(), 'sidenote-window-'))
  try {
    const file = join(dir, 'package.json')
    writeFileSync(file, JSON.stringify(value))
    if (registry) {
      writeFileSync(join(dir, 'registry.json'), JSON.stringify(registry))
      args = ['--discover', join(dir, 'registry.json'), ...args]
    }
    return spawnSync(process.execPath, ['scripts/host-window.mjs', file, ...args], { encoding: 'utf8' })
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
const hosts = (result: ReturnType<typeof resolve>) => {
  expect(result.status, result.stderr).toBe(0)
  const output = JSON.parse(result.stdout)
  return (output.matrix ?? output).include.map((row: { 'dsh-version': string }) => row['dsh-version'])
}

describe('current and alpha native host windows', () => {
  it('opens only the rolling 0.4 series and retains the exact NEXT exception', () => {
    const value = liveManifest()
    expect(hosts(resolve(value))).toEqual(['0.2.3-alpha.4', '0.4.0-rc.1'])
    for (const version of ['0.4.0-alpha.1', '0.4.0-rc.1', '0.4.0', '0.4.1-beta.2', '0.4.99']) {
      expect(JSON.parse(resolve(value, ['--candidate', version]).stdout)).toEqual({ version, eligible: true, verified: false })
    }
    for (const version of ['0.3.0-rc.1', '0.3.99', '0.2.3-alpha.5', '0.5.0-alpha.1', '0.5.0']) {
      expect(JSON.parse(resolve(value, ['--candidate', version]).stdout).eligible).toBe(false)
    }
    expect(JSON.parse(resolve(value, ['--candidate', '0.2.3-alpha.4']).stdout).eligible).toBe(true)
    for (const bad of [undefined, '0.3.0-rc.1', '0.5.0', '0.4.x']) {
      const fault = liveManifest()
      fault.dshSupport.ciBaseline = bad
      expect(resolve(fault).status).not.toBe(0)
    }
    const registry = { versions: ['0.2.3-alpha.4', '0.4.0-alpha.1', '0.4.0-rc.1'], 'dist-tags': { latest: '0.4.0-rc.1' } }
    expect(hosts(resolve(value, [], registry))).toEqual(registry.versions)
    expect(resolve(value, [], { ...registry, versions: registry.versions.slice(0, 2) }).status).not.toBe(0)
  })

  it('allows the full 0.3 line with the same prerelease boundaries as DSH', () => {
    const value = formerRollingManifest()
    expect(hosts(resolve(value))).toEqual(['0.2.3-alpha.4', '0.3.0-rc.1'])
    for (const version of ['0.2.2-rc.5', '0.2.3-alpha.3', '0.2.3-alpha.5', '0.2.3-rc.1', '0.2.3', '0.4.0-alpha.1', '0.4.0', 'latest']) {
      expect(JSON.parse(resolve(value, ['--candidate', version]).stdout).eligible).toBe(false)
    }
    for (const version of ['0.3.0-alpha.1', '0.3.0-rc.1', '0.3.0', '0.3.1-alpha.1', '0.3.1-beta.2', '0.3.1-rc.1', '0.3.99']) {
      expect(JSON.parse(resolve(value, ['--candidate', version]).stdout).eligible).toBe(true)
    }
  })

  it('checks the exact NEXT core independently of the rolling 0.3 series', () => {
    const value = formerRollingManifest()
    const version = '0.2.3-alpha.4'
    expect(JSON.parse(resolve(value, ['--candidate', version]).stdout)).toEqual({ version, eligible: true, verified: false })
    const registry = { versions: [version, '0.3.0-rc.1', '0.3.1'], 'dist-tags': { latest: '0.3.1' } }
    expect(hosts(resolve(value, [], registry))).toEqual([version, '0.3.1'])
    expect(hosts(resolve(value, ['--all']))).toEqual([version, '0.3.0-rc.1'])
    expect(resolve(value, [], { ...registry, versions: ['0.3.0-rc.1'] }).status).not.toBe(0)
    for (const pin of ['0.2.x', '0.3.0-rc.2', '0.2.3-alpha.4 || 0.2.3-alpha.5']) {
      const range = pin + ' || >=0.3.0-0 <0.4.0-0'
      value.engines.dsh = value.dsh.engines.dsh = value.peerDependencies['@deepseek-ai/dsh-client-ui-primitives'] = range
      value.dshSupport.pinned = [pin]
      expect(resolve(value).status).not.toBe(0)
    }
  })

  it('records older channels after rollover and still requires admission for newer series', () => {
    const registry = {
      versions: ['0.2.2-rc.5', '0.2.3-alpha.4', '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.1-rc.1', '0.4.0-alpha.1'],
      'dist-tags': { latest: '0.2.2-rc.5', next: '0.3.0-rc.1', alpha: '0.3.0-alpha.1' },
    }
    const result = resolve(formerRollingManifest(), [], registry)
    expect(hosts(result)).toEqual(['0.2.3-alpha.4', '0.3.0-alpha.1', '0.3.0-rc.1', '0.3.1-rc.1'])
    expect(JSON.parse(result.stdout).unverified).toEqual(['0.2.3-alpha.4', '0.3.0-alpha.1', '0.3.1-rc.1'])
    const plan = JSON.parse(result.stdout)
    expect(plan.channels.filter((channel: { eligible: boolean; olderThanMinimum: boolean }) => !channel.eligible && !channel.olderThanMinimum)).toEqual([])
    registry['dist-tags'].alpha = '0.4.0-alpha.1'
    const advanced = JSON.parse(resolve(formerRollingManifest(), [], registry).stdout)
    expect(advanced.channels.filter((channel: { eligible: boolean; olderThanMinimum: boolean }) => !channel.eligible && !channel.olderThanMinimum)).toEqual([
      { channel: 'alpha', version: '0.4.0-alpha.1', eligible: false, verified: false, olderThanMinimum: false },
    ])
  })
  it.each([[], ['0.4.0-alpha.1'], ['0.3.0', '0.3.0'], ['0.3.1', '0.3.0']].map(verified => ({ verified })))('rejects invalid current evidence %#', ({ verified }) => {
    const value = formerRollingManifest()
    value.dshSupport.verified = verified
    expect(resolve(value).status).not.toBe(0)
  })

  it('bounds required PR checks while retaining the full verified inventory', () => {
    expect(hosts(resolve())).toEqual(['0.2.1-rc.2', '0.2.1-rc.5', '0.2.2-alpha.3'])
    expect(hosts(resolve(manifest(), ['--all']))).toEqual(['0.2.1-rc.2', '0.2.1-rc.3', '0.2.1-rc.4', '0.2.1-rc.5', '0.2.2-alpha.3'])
    const value = manifest()
    value.dshSupport.alpha.verified.push('0.2.2-alpha.4')
    expect(hosts(resolve(value))).toEqual(['0.2.1-rc.2', '0.2.1-rc.5', '0.2.2-alpha.3', '0.2.2-alpha.4'])
  })

  it('assigns every boundary host all four isolated shards and keeps smoke unsharded', () => {
    for (const count of [1, 4]) {
      const result = resolve(manifest(), ['--shards', String(count)])
      expect(result.status, result.stderr).toBe(0)
      const rows = JSON.parse(result.stdout).include
      expect(rows).toHaveLength(3 * count)
      for (const version of ['0.2.1-rc.2', '0.2.1-rc.5', '0.2.2-alpha.3']) {
        expect(rows.filter((row: { 'dsh-version': string }) => row['dsh-version'] === version)).toEqual(
          Array.from({ length: count }, (_, index) => ({
            'dsh-version': version, 'bs-version': 'none', 'shard-index': index + 1, 'shard-total': count,
          })),
        )
      }
    }
  })

  it('shards every discovered host after deduplicating channels', () => {
    const registry = { versions: ['0.2.3-alpha.4', '0.3.0-rc.1', '0.3.0-rc.2'], 'dist-tags': { latest: '0.3.0-rc.2', next: '0.3.0-rc.2' } }
    const result = resolve(formerRollingManifest(), ['--all', '--shards', '4'], registry)
    expect(hosts(result)).toEqual([...Array(4).fill('0.2.3-alpha.4'), ...Array(4).fill('0.3.0-rc.1'), ...Array(4).fill('0.3.0-rc.2')])
    const rows = JSON.parse(result.stdout).matrix.include
    expect(new Set(rows.map((row: { 'dsh-version': string; 'shard-index': number }) => `${row['dsh-version']}/${row['shard-index']}`)).size).toBe(12)
  })

  it.each([undefined, '0', '-1', '1.5', 'invalid'])('rejects invalid shard counts: %j', value => {
    const result = resolve(manifest(), ['--shards', ...(value === undefined ? [] : [value])])
    expect(result.status).not.toBe(0)
    expect(result.stderr).toContain('--shards must be a positive integer')
  })

  it.each([
    ['0.2.0-rc.1', false, false], ['0.2.0-rc.2', false, false],
    ['0.2.0-rc.99', false, false], ['0.2.0', false, false],
    ['0.2.1-alpha.99', false, false], ['0.2.1-beta.99', false, false], ['0.2.1-rc.1', false, false],
    ['0.2.1-rc.3', true, true], ['0.2.1-rc.4', true, true], ['0.2.1-rc.5', true, true],
    ['0.2.1-rc.100', true, false], ['0.2.1', true, false],
    ['0.2.2-alpha.2', false, false], ['0.2.2-alpha.3', true, true], ['0.2.2-alpha.100', true, false],
    ['0.2.2-beta', false, false], ['0.2.2-beta.1', false, false], ['0.2.2-rc.1', false, false], ['0.2.2', false, false],
    ['0.2.3-alpha.1', false, false], ['0.3.0', false, false], ['latest', false, false],
  ])('distinguishes install eligibility from evidence for %s', (version, eligible, verified) => {
    const result = resolve(manifest(), ['--candidate', version])
    expect(result.status, result.stderr).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual({ version, eligible, verified })
  })

  it('discovers every unseen RC even after tags advance, without admitting a new series', () => {
    const registry = { versions: ['0.2.0-rc.2', '0.2.1-rc.2', '0.2.1-rc.3', '0.2.1-rc.4', '0.2.1-rc.5', '0.2.1-rc.6', '0.2.1-rc.7', '0.2.2-alpha.3'], 'dist-tags': { latest: '0.2.1-rc.7', next: '0.2.2-beta.1', alpha: '0.2.2-alpha.3' } }
    const result = resolve(manifest(), [], registry)
    expect(hosts(result)).toEqual(['0.2.1-rc.6', '0.2.1-rc.7', '0.2.2-alpha.3'])
    const plan = JSON.parse(result.stdout)
    expect(plan.unverified).toEqual(['0.2.1-rc.6', '0.2.1-rc.7'])
    expect(plan.channels).toContainEqual({ channel: 'next', version: '0.2.2-beta.1', eligible: false, verified: false, olderThanMinimum: false })
    expect(plan.channels).toContainEqual({ channel: 'alpha', version: '0.2.2-alpha.3', eligible: true, verified: true, olderThanMinimum: false })
    expect(hosts(resolve(manifest(), ['--all'], registry))).toEqual(registry.versions.slice(1))
  })

  it('deduplicates matching latest/next channels and rejects incomplete registry evidence', () => {
    const registry = { versions: ['0.2.1-rc.2', '0.2.1-rc.3', '0.2.1-rc.4', '0.2.1-rc.5', '0.2.2-alpha.3'], 'dist-tags': { latest: '0.2.1-rc.5', next: '0.2.1-rc.5' } }
    expect(hosts(resolve(manifest(), [], registry))).toEqual(['0.2.1-rc.5', '0.2.2-alpha.3'])
    expect(resolve(manifest(), [], { ...registry, versions: [] }).status).not.toBe(0)
  })

  it('keeps each series latest host when all dist-tags have moved outside the windows', () => {
    const registry = { versions: ['0.2.1-rc.2', '0.2.1-rc.3', '0.2.1-rc.4', '0.2.1-rc.5', '0.2.2-alpha.3', '0.2.2-alpha.4', '0.2.2-alpha.5'], 'dist-tags': { latest: '0.2.2-rc.1', alpha: '0.2.3-alpha.1' } }
    const result = resolve(manifest(), [], registry)
    expect(hosts(result)).toEqual(['0.2.1-rc.5', '0.2.2-alpha.4', '0.2.2-alpha.5'])
    expect(JSON.parse(result.stdout).unverified).toEqual(['0.2.2-alpha.4', '0.2.2-alpha.5'])
    expect(hosts(resolve(manifest(), ['--all'], registry))).toEqual(registry.versions)
  })

  it('rolls the complete series while leaving the former series to historical packages', () => {
    const value = manifest()
    value.dshSupport = { minimum: '0.2.2-rc.1', verified: ['0.2.2-rc.1'] }
    value.engines.dsh = value.dsh.engines.dsh = value.peerDependencies['@deepseek-ai/dsh-client-ui-primitives'] = '>=0.2.2-rc.1 <0.2.3-0'
    expect(hosts(resolve(value))).toEqual(['0.2.2-rc.1'])
    expect(JSON.parse(resolve(value, ['--candidate', '0.2.1-rc.99']).stdout).eligible).toBe(false)
    expect(JSON.parse(resolve(value, ['--candidate', '0.2.2-rc.99']).stdout).eligible).toBe(true)
  })

  it.each(['wrong-series', 'duplicate', 'unsorted', 'missing-floor', 'alpha-floor', 'extra-series'])('rejects invalid verification metadata: %s', fault => {
    const value = manifest(), current = value.dshSupport
    if (fault === 'wrong-series') current.verified.push('0.2.2-rc.1')
    if (fault === 'duplicate') current.verified.push('0.2.1-rc.5')
    if (fault === 'unsorted') current.verified.reverse()
    if (fault === 'missing-floor') current.verified.shift()
    if (fault === 'alpha-floor') current.minimum = '0.2.1-alpha.2'
    if (fault === 'extra-series') value.dshSupport.previous = { minimum: '0.2.0-rc.2', verified: ['0.2.0-rc.2'] }
    expect(resolve(value).status).not.toBe(0)
  })

  it.each(['rc-floor', 'same-series', 'beta-evidence', 'missing-floor', 'duplicate'])('rejects invalid alpha metadata: %s', fault => {
    const value = manifest(), alpha = value.dshSupport.alpha
    if (fault === 'rc-floor') alpha.minimum = '0.2.2-rc.1'
    if (fault === 'same-series') alpha.minimum = '0.2.1-alpha.3'
    if (fault === 'beta-evidence') alpha.verified.push('0.2.2-beta.1')
    if (fault === 'missing-floor') alpha.verified = []
    if (fault === 'duplicate') alpha.verified.push(alpha.minimum)
    expect(resolve(value).status).not.toBe(0)
  })

  it.each(['engines', 'dsh', 'peerDependencies'])('rejects an inconsistent %s install declaration', field => {
    const value = manifest()
    if (field === 'engines') value.engines.dsh = '>=0.2.0-rc.2'
    if (field === 'dsh') value.dsh.engines.dsh = '>=0.2.0-rc.2'
    if (field === 'peerDependencies') value.peerDependencies['@deepseek-ai/dsh-client-ui-primitives'] = '>=0.2.0-rc.2'
    expect(resolve(value).status).not.toBe(0)
  })

  it.each([
    ['success', 'success', 'success', true],
    ['failure', 'success', 'success', false],
    ['success', 'failure', 'success', false],
    ['success', 'skipped', 'success', false],
    ['success', 'cancelled', 'success', false],
    ['skipped', 'skipped', 'skipped', false],
    ['success', 'success', 'failure', false],
    ['success', 'success', 'skipped', false],
    ['success', 'success', 'cancelled', false],
  ])('summary gate: ci=%s web=%s desktop=%s passes=%s', (ci, host, desktop, passes) => {
    const workflow = readFileSync('.github/workflows/ci.yml', 'utf8').replaceAll('\r\n', '\n')
    const gate = workflow.split('  host-compatibility:\n')[1]?.split('\n  host-discovery:')[0] ?? ''
    expect(gate).toContain('if: always()')
    expect(gate).toContain('needs: [ci, plugin-mount, desktop-mount]')
    const command = gate.match(/run: ([^\n]+)/)?.[1]
    expect(command).toBeTruthy()
    const result = spawnSync('bash', ['-c', command!], { env: { ...process.env, CI_RESULT: String(ci), HOST_RESULT: String(host), DESKTOP_RESULT: String(desktop) } })
    expect(result.status === 0).toBe(passes)
  })
})
