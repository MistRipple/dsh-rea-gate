/**
 * Analysis-engine knowledge: which environment variables each engine reads,
 * how to probe the local machine when `rea doctor` has nothing to say, and how
 * to validate a value before it is saved.
 */
import { accessSync, constants, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { DOWNLOAD_SOURCES, GHIDRA_MIN_JAVA_MAJOR, canDownload, enginesRoot, jdkMajor } from './engine-download.js'
import { effectiveEnv, findBinary } from './rea-cli.js'

export { GHIDRA_MIN_JAVA_MAJOR, ghidraJavaRequirements } from './engine-download.js'

// The caller-supplied engine settings REA reads from the harness environment
// or from the DSH registration.
export const ENGINE_ENV = {
  ghidra: ['GHIDRA_INSTALL_DIR', 'JAVA_HOME'],
  hopper: ['HOPPER_LAUNCHER_PATH'],
  ida: ['REA_IDA_MCP_CONFIG'],
  jadx: ['REA_JADX_MCP_JAR', 'JAVA_HOME'],
  apktool: ['REA_APKTOOL_COMMAND'],
  adb: ['REA_ADB_PATH'],
  kuna: ['REA_KUNA_COMMAND'],
  java: ['JAVA_HOME'],
}
export const ALLOWED_ENGINE_ENV = new Set(Object.values(ENGINE_ENV).flat())

/**
 * What each variable must point at. REA itself rejects relative paths for
 * these, so the plugin refuses them up front instead of saving a value that
 * `rea doctor` will only complain about later.
 */
const ENV_KIND = {
  GHIDRA_INSTALL_DIR: 'dir',
  JAVA_HOME: 'dir',
  HOPPER_LAUNCHER_PATH: 'any',
  REA_IDA_MCP_CONFIG: 'file',
  REA_JADX_MCP_JAR: 'file',
  REA_APKTOOL_COMMAND: 'file',
  REA_ADB_PATH: 'file',
  REA_KUNA_COMMAND: 'file',
}

export const ENGINE_INSTALLERS = {
  ghidra: { args: ['install', 'ghidra'], label: 'brew install ghidra' },
  java: { args: ['install', 'openjdk@25'], label: 'brew install openjdk@25' },
  apktool: { args: ['install', 'apktool'], label: 'brew install apktool' },
  adb: { args: ['install', '--cask', 'android-platform-tools'], label: 'brew install --cask android-platform-tools' },
}

/**
 * Clean and validate one value for `key`. An empty value clears the setting.
 * `tr(zh, en)` picks the message language.
 */
export function normalizeEnvValue(key, raw, tr) {
  let value = String(raw).trim().replace(/^(['"])(.*)\1$/, '$2').trim()
  if (value === '') return { ok: true, value: '' }
  if (value === '~' || value.startsWith('~/') || value.startsWith('~\\')) value = join(homedir(), value.slice(1))
  if (/[\0\r\n]/.test(value)) {
    return { ok: false, message: tr(`${key} 含有非法字符。`, `${key} contains invalid characters.`) }
  }
  if (!isAbsolute(value)) {
    return { ok: false, message: tr(`${key} 必须是绝对路径：${value}`, `${key} must be an absolute path: ${value}`) }
  }
  let stat
  try {
    stat = statSync(value)
  } catch {
    return { ok: false, message: tr(`路径不存在：${value}`, `Path does not exist: ${value}`) }
  }
  const kind = ENV_KIND[key]
  if (kind === 'dir' && !stat.isDirectory()) {
    return { ok: false, message: tr(`${key} 需要指向目录：${value}`, `${key} must point to a directory: ${value}`) }
  }
  if (kind === 'file' && !stat.isFile()) {
    return { ok: false, message: tr(`${key} 需要指向文件：${value}`, `${key} must point to a file: ${value}`) }
  }
  return { ok: true, value }
}

function isExecutable(path, platform = process.platform) {
  if (!isAbsolute(path)) return false
  try {
    if (!statSync(path).isFile()) return false
    if (platform === 'win32') return /\.(?:exe|com|cmd|bat)$/i.test(path)
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function hasJava(home, platform) {
  const name = platform === 'win32' ? 'java.exe' : 'java'
  return isExecutable(join(home, 'bin', name), platform)
}

/**
 * Directories that hold one JDK per sub-directory, newest layout first.
 * `suffix` is the path from a JDK directory to its JAVA_HOME.
 */
function jdkRoots(platform, env, brewPrefix) {
  // A JDK the one-click installer downloaded (macOS keeps it under Contents/Home).
  const downloaded = [
    { dir: join(enginesRoot(), 'java'), suffix: '' },
    { dir: join(enginesRoot(), 'java'), suffix: 'Contents/Home' },
  ]
  return [...jdkRootsFor(platform, env, brewPrefix), ...downloaded]
}

function jdkRootsFor(platform, env, brewPrefix) {
  if (platform === 'darwin') {
    return [
      ...(brewPrefix
        ? [{
            dir: join(brewPrefix, 'opt'),
            accept: (name) => name === 'openjdk' || /^openjdk@\d+$/.test(name),
            suffix: 'libexec/openjdk.jdk/Contents/Home',
          }]
        : []),
      { dir: '/Library/Java/JavaVirtualMachines', suffix: 'Contents/Home' },
    ]
  }
  if (platform === 'win32') {
    const bases = [env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432].filter(Boolean)
    const vendors = ['Java', 'Eclipse Adoptium', 'Microsoft', 'Zulu', 'Amazon Corretto', 'BellSoft', 'Semeru']
    return bases.flatMap((base) => vendors.map((vendor) => ({ dir: join(base, vendor), suffix: '' })))
  }
  return [{ dir: '/usr/lib/jvm', suffix: '' }, { dir: '/usr/java', suffix: '' }]
}

/**
 * Find a usable JDK: `JAVA_HOME` first, then the places each platform installs
 * one (Homebrew and the system JVM folder on macOS, `/usr/lib/jvm` on Linux,
 * the Program Files vendor folders on Windows). `options.platform` exists for
 * tests.
 */
export function probeJavaHome(env, brewPrefix, options = {}) {
  const platform = options.platform ?? process.platform
  const minimumMajor = Number.isInteger(options.minimumMajor) ? options.minimumMajor : null
  const maximumMajor = Number.isInteger(options.maximumMajor) ? options.maximumMajor : null
  const constrained = minimumMajor !== null || maximumMajor !== null
  const compatible = (home) => {
    if (!hasJava(home, platform)) return constrained ? { available: false, major: null, reason: 'missing' } : { available: false }
    if (!constrained) return { available: true }
    const major = jdkMajor(home, platform)
    if (minimumMajor !== null && (major === null || major < minimumMajor)) return { available: false, major, reason: 'incompatible' }
    if (maximumMajor !== null && (major === null || major > maximumMajor)) return { available: false, major, reason: 'incompatible' }
    return { available: true, major, reason: null }
  }
  const configured = env.JAVA_HOME?.trim()
  if (configured) {
    const result = compatible(configured)
    return { ...result, home: configured, configured: true }
  }
  let sawIncompatible = false
  const byVersion = (a, b) => b.localeCompare(a, undefined, { numeric: true })
  for (const { dir, accept = () => true, suffix } of jdkRoots(platform, env, brewPrefix)) {
    let names = []
    try {
      names = readdirSync(dir).filter(accept).sort(byVersion)
    } catch {}
    for (const name of names) {
      const home = suffix ? join(dir, name, suffix) : join(dir, name)
      const result = compatible(home)
      if (result.reason === 'incompatible') sawIncompatible = true
      if (result.available) return { ...result, home, configured: false }
    }
  }
  return {
    available: false,
    home: null,
    configured: false,
    ...(constrained ? { major: null, reason: sawIncompatible ? 'incompatible' : 'missing' } : {}),
  }
}

function engineState(state, brewPrefix) {
  const savedEnv = state?.env ?? {}
  return Object.entries(ENGINE_ENV).map(([id, names]) => {
    const variables = names.map((varName) => {
      const savedValue = savedEnv[varName] ?? null
      const hostSet = Boolean(process.env[varName]?.trim())
      return {
        name: varName,
        set: Boolean(savedValue || hostSet),
        value: savedValue,
        fromHostEnv: Boolean(!savedValue && hostSet),
      }
    })
    const installer = ENGINE_INSTALLERS[id]
    return {
      id,
      configured: variables[0].set,
      // Who judged this engine: 'rea' (rea doctor), 'local' (the plugin found the
      // program), 'path' (the plugin only saw that the saved path exists), or
      // 'none' (nobody yet).
      verdict: 'none',
      variables,
      canInstall: Boolean(installer && (brewPrefix || canDownload(id))),
      installCommand: installer ? (brewPrefix ? installer.label : DOWNLOAD_SOURCES[id]) : null,
    }
  })
}

/**
 * Merge `rea doctor`'s provider inspections into the engine list. Doctor owns
 * the verdict when it has one; the local probes below only fill in for engines
 * it did not cover (and never run when doctor is disabled).
 */
export function doctorEngineState(doctor, state, brewPrefix, tr) {
  const skipLocalProbe = process.env.REA_GATE_SKIP_DOCTOR === '1'
  const merged = effectiveEnv(state)
  const inspections = new Map((doctor?.providerInspections ?? []).map((item) => [item.id, item]))
  return engineState(state, brewPrefix).map((engine) => {
    const inspection = inspections.get(engine.id)
    const checks = inspection?.checks ?? doctor?.checks?.filter((item) => item.name === engine.id) ?? []
    if (typeof inspection?.available === 'boolean' || checks.length > 0) {
      return {
        ...engine,
        verdict: 'rea',
        checked: true,
        configured: inspection?.configured ?? engine.configured,
        available: inspection?.available ?? checks.every((item) => item.ok === true),
        version: inspection?.providerVersion ?? null,
        checks: checks.map(({ name, ok, detail, remediation }) => ({ name, ok: ok === true, detail, remediation })),
      }
    }
    if (skipLocalProbe) return engine
    if (engine.id === 'java') {
      const probed = probeJavaHome(merged, brewPrefix)
      return {
        ...engine,
        verdict: 'local',
        checked: true,
        configured: probed.configured || probed.available,
        available: probed.available,
        checks: probed.available
          ? [{ name: 'java', ok: true, detail: probed.home, remediation: null }]
          : [{
            name: 'java',
            ok: false,
            detail: tr(
              '未检测到可用的 JDK（JAVA_HOME 与各平台常见安装位置均未找到）。',
              'No usable JDK found (neither JAVA_HOME nor the usual install locations for this platform).',
            ),
            remediation: null,
          }],
      }
    }
    if (engine.id === 'apktool' || engine.id === 'adb') {
      const envKey = ENGINE_ENV[engine.id][0]
      const configuredCmd = merged[envKey]?.trim()
      const candidate = configuredCmd || findBinary(engine.id)
      const found = isExecutable(candidate)
      return {
        ...engine,
        verdict: 'local',
        checked: true,
        configured: Boolean(configuredCmd) || found,
        available: found,
        checks: found
          ? [{ name: engine.id, ok: true, detail: candidate, remediation: null }]
          : configuredCmd
            ? [{
              name: engine.id,
              ok: false,
              detail: tr(`指定路径不是可执行文件：${configuredCmd}`, `The configured path is not an executable file: ${configuredCmd}`),
              remediation: null,
            }]
            : [],
      }
    }
    // Engines `rea doctor` gave no verdict for (it failed, timed out, or does not
    // cover them): check the configured path ourselves so a saved value is not
    // left "unverified". This confirms the file is there, not that REA can run it.
    const local = localPathCheck(engine, merged, tr)
    return local ?? engine
  })
}

const LOCAL_PATH_ENGINES = {
  jadx: { key: 'REA_JADX_MCP_JAR', kind: 'file', ext: '.jar' },
  hopper: { key: 'HOPPER_LAUNCHER_PATH', kind: 'any' },
  ida: { key: 'REA_IDA_MCP_CONFIG', kind: 'file' },
  kuna: { key: 'REA_KUNA_COMMAND', kind: 'file' },
}

function localPathCheck(engine, env, tr) {
  const spec = LOCAL_PATH_ENGINES[engine.id]
  if (!spec) return null
  const configured = env[spec.key]?.trim()
  if (!configured) return null
  let problem = null
  if (!isAbsolute(configured)) {
    problem = tr(`${spec.key} 必须是绝对路径：${configured}`, `${spec.key} must be an absolute path: ${configured}`)
  } else {
    let stat = null
    try { stat = statSync(configured) } catch {}
    if (!stat) problem = tr(`未找到指定路径：${configured}`, `The configured path was not found: ${configured}`)
    else if (spec.kind === 'file' && !stat.isFile()) problem = tr(`${spec.key} 需要指向文件：${configured}`, `${spec.key} must point to a file: ${configured}`)
    else if (spec.ext && !configured.toLowerCase().endsWith(spec.ext)) problem = tr(`${spec.key} 需要是 ${spec.ext} 文件：${configured}`, `${spec.key} must be a ${spec.ext} file: ${configured}`)
  }
  const checks = [problem
    ? { name: engine.id, ok: false, detail: problem, remediation: null }
    : { name: engine.id, ok: true, detail: configured, remediation: null }]
  if (!problem && engine.id === 'jadx') {
    const java = probeJavaHome(env, null)
    checks.push(java.available
      ? { name: 'java', ok: true, detail: java.home, remediation: null }
      : {
        name: 'java',
        ok: false,
        detail: tr('jadx 需要 Java：未找到可用的 JDK，请先安装或配置 JAVA_HOME。', 'jadx needs Java: no usable JDK was found. Install one or set JAVA_HOME.'),
        remediation: null,
      })
  }
  return { ...engine, verdict: 'path', checked: true, configured: true, available: checks.every((check) => check.ok), checks }
}
