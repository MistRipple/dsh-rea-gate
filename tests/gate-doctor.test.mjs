import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// A slow `rea doctor` must not hold the first paint. The route answers with the
// cached view and `checks: 'pending'`; the browser asks again once the run ends.
const directory = mkdtempSync(join(tmpdir(), 'dsh-rea-gate-doctor-test-'))
const reaScript = join(directory, 'rea')
const registration = join(directory, 'registration.yml')
const configuredEnv = { GHIDRA_INSTALL_DIR: join(directory, 'ghidra') }
const writeRegistration = (env) => writeFileSync(registration, `config: {serverName: rea, env: ${JSON.stringify(env)}}`)
writeRegistration(configuredEnv)
writeFileSync(`${reaScript}.json`, JSON.stringify({
  identity: {
    cli_package_version: '9.9.9',
    registrations: [{ client: 'dsh', state: 'aligned', config_path: registration }],
    live_server: { state: 'unknown' },
  },
}))
writeFileSync(reaScript, '#!/bin/sh\nsleep 1.2\ncat "$0.json"\n')
chmodSync(reaScript, 0o755)

process.env.DSH_HOME = join(directory, 'home')
mkdirSync(process.env.DSH_HOME)
const stateFile = join(process.env.DSH_HOME, 'rea-gate.json')
writeFileSync(stateFile, JSON.stringify({ env: configuredEnv }))
process.env.REA_BIN = reaScript
process.env.REA_GATE_DOCTOR_WAIT_MS = '50'
delete process.env.REA_GATE_SKIP_DOCTOR
process.on('exit', () => rmSync(directory, { recursive: true, force: true }))

const { apply } = await import('../index.js')

const routes = new Map()
let toolNames = ['mcp__rea__fixture']
const ctx = {
  tools: { schemas: () => toolNames, register: () => {} },
  on: () => {},
  effect: (effect) => effect(),
  inject: (services, callback) => {
    if (services.includes('agents')) {
      callback({ effect: (effect) => effect(), agents: { list: () => [], get: () => undefined } })
      return
    }
    assert.deepEqual(services, ['connection'])
    callback({
      effect: (effect) => effect(),
      connection: { fetch: { register: (route) => routes.set(route.path, route) } },
      get: () => undefined,
    })
  },
}
apply(ctx)

const readState = async (query = '') => {
  const started = Date.now()
  const response = await routes.get('/api/dsh-rea-gate/state').fetch(
    new Request(`http://harness.test/api/dsh-rea-gate/state${query}`),
  )
  return { body: await response.json(), elapsed: Date.now() - started }
}

const first = await readState()
assert.equal(first.body.checks, 'pending')
assert.equal(first.body.version, null)
assert.ok(first.elapsed < 900, `first paint waited ${first.elapsed}ms`)

let settled = first.body
for (let attempt = 0; settled.checks !== 'done' && attempt < 40; attempt += 1) {
  await new Promise((resolve) => setTimeout(resolve, 100))
  settled = (await readState()).body
}
assert.equal(settled.checks, 'done')
assert.equal(settled.version, '9.9.9')
assert.equal(settled.installed, true)
assert.equal(settled.registeredTools, 1)
assert.equal(settled.envSync.status, 'registered')
assert.equal(settled.doctor.liveServer, 'unknown')
assert.equal(Object.hasOwn(settled, 'engineActivation'), false)

// A reader that opts out of checks uses the cached diagnosis and current tool list.
toolNames = []
const { body: awaitingTools } = await readState('?checks=0')
assert.equal(awaitingTools.checks, 'done')
assert.equal(awaitingTools.registeredTools, 0)
assert.equal(awaitingTools.envSync.status, 'registered')

toolNames = ['mcp__rea__fixture']
writeRegistration({})
const { body: unsynced } = await readState('?checks=0')
assert.equal(unsynced.envSync.status, 'out-of-sync')
assert.equal(unsynced.envSync.retryable, true)
const ghidra = unsynced.engines.find(({ id }) => id === 'ghidra')
assert.equal(ghidra.variables.find(({ name }) => name === 'GHIDRA_INSTALL_DIR').sync, 'missing')
assert.equal(ghidra.variables.find(({ name }) => name === 'JAVA_HOME').sync, undefined)

writeFileSync(stateFile, '{}')
const { body: noSavedPaths } = await readState('?checks=0')
assert.equal(noSavedPaths.registration.healthy, true)
assert.equal(noSavedPaths.envSync, null)
