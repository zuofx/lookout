import os from 'os'
import fs from 'fs'
import { execFileSync, spawn } from 'child_process'

let prevCpu = null
let prevNet = null
let prevSampleAt = 0
let cachedHostInfo = null

function readFileSafe(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8')
  } catch {
    return ''
  }
}

function firstMatch(text, regex) {
  const m = text.match(regex)
  return m ? m[1].trim() : ''
}

function readHostInfo() {
  if (cachedHostInfo) return cachedHostInfo

  const osRelease = readFileSafe('/etc/os-release')
  const cpuInfo = readFileSafe('/proc/cpuinfo')
  const version = readFileSafe('/proc/version')
  const cpus = os.cpus()
  const user = os.userInfo()

  let gpu = ''
  try {
    gpu = execFileSync('sh', ['-c', "lspci 2>/dev/null | grep -iE 'vga|3d|display' | head -1 | cut -d: -f3-"], {
      encoding: 'utf8',
      timeout: 2000,
    }).trim()
  } catch {
    gpu = ''
  }

  let desktop = process.env.XDG_CURRENT_DESKTOP || process.env.DESKTOP_SESSION || ''
  let resolution = ''
  try {
    resolution = execFileSync(
      'sh',
      ['-c', "xdpyinfo 2>/dev/null | awk '/dimensions:/ {print $2; exit}'"],
      { encoding: 'utf8', timeout: 1500 },
    ).trim()
  } catch {
    resolution = ''
  }

  const prettyName = firstMatch(osRelease, /^PRETTY_NAME="?([^"\n]+)"?/m)
  const model =
    firstMatch(cpuInfo, /^model name\s*:\s*(.+)$/m) ||
    (cpus[0]?.model ? String(cpus[0].model) : 'Unknown CPU')

  cachedHostInfo = {
    user: user.username || '',
    hostname: os.hostname(),
    os: prettyName || `${os.type()} ${os.release()}`,
    host: firstMatch(readFileSafe('/sys/devices/virtual/dmi/id/product_name'), /^(.+)$/m) ||
      firstMatch(readFileSafe('/sys/class/dmi/id/product_name'), /^(.+)$/m) ||
      '',
    kernel: os.release(),
    arch: os.arch(),
    platform: os.platform(),
    cpuModel: model.replace(/\s+/g, ' '),
    cores: cpus.length,
    gpu: gpu.replace(/\s+/g, ' '),
    shell: process.env.SHELL || user.shell || '',
    terminal: process.env.TERM || '',
    desktop: desktop.replace(/:/g, ', '),
    resolution,
    node: process.version,
    machineId: firstMatch(readFileSafe('/etc/machine-id'), /^([a-f0-9]+)/m),
    kernelBuild: firstMatch(version, /^Linux version \S+ \(([^)]+)\)/) || '',
  }

  return cachedHostInfo
}

function readCpuTimes() {
  try {
    const lines = fs.readFileSync('/proc/stat', 'utf8').split('\n')
    const all = []
    for (const line of lines) {
      if (!/^cpu(\d+)? /.test(line)) continue
      const parts = line.trim().split(/\s+/)
      const name = parts[0]
      const nums = parts.slice(1).map(Number)
      const [user, nice, system, idle, iowait = 0, irq = 0, softirq = 0, steal = 0] = nums
      const idleAll = idle + iowait
      const total = user + nice + system + idle + iowait + irq + softirq + steal
      all.push({ name, idle: idleAll, total })
    }
    return all
  } catch {
    const cpus = os.cpus()
    return [
      {
        name: 'cpu',
        idle: cpus.reduce((s, c) => s + c.times.idle, 0),
        total: cpus.reduce(
          (s, c) => s + c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq,
          0,
        ),
      },
      ...cpus.map((c, i) => ({
        name: `cpu${i}`,
        idle: c.times.idle,
        total: c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq,
      })),
    ]
  }
}

function cpuUsage(prev, curr) {
  if (!prev || !curr) return 0
  const idleDelta = curr.idle - prev.idle
  const totalDelta = curr.total - prev.total
  if (totalDelta <= 0) return 0
  const usage = (1 - idleDelta / totalDelta) * 100
  return Math.max(0, Math.min(100, usage))
}

function readNetwork() {
  try {
    const lines = fs.readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2)
    let rx = 0
    let tx = 0
    const interfaces = []
    for (const line of lines) {
      const [iface, rest] = line.split(':')
      if (!rest) continue
      const name = iface.trim()
      if (name === 'lo') continue
      const nums = rest.trim().split(/\s+/).map(Number)
      const rxBytes = nums[0] || 0
      const txBytes = nums[8] || 0
      rx += rxBytes
      tx += txBytes
      if (rxBytes > 0 || txBytes > 0) {
        interfaces.push({ name, rx: rxBytes, tx: txBytes })
      }
    }
    return { rx, tx, interfaces }
  } catch {
    return { rx: 0, tx: 0, interfaces: [] }
  }
}

function readDisks() {
  const mounts = ['/']
  try {
    const mtab = fs.readFileSync('/proc/mounts', 'utf8').split('\n')
    for (const line of mtab) {
      const [dev, mount, fstype] = line.split(' ')
      if (!dev || !mount) continue
      if (!dev.startsWith('/dev/')) continue
      if (['tmpfs', 'devtmpfs', 'squashfs', 'overlay'].includes(fstype)) continue
      if (mounts.includes(mount)) continue
      if (mount.startsWith('/boot') || mount.startsWith('/snap')) continue
      mounts.push(mount)
    }
  } catch {
    // keep /
  }

  const disks = []
  const seen = new Set()
  for (const mount of mounts.slice(0, 4)) {
    try {
      const s = fs.statfsSync(mount)
      const total = Number(s.blocks) * Number(s.bsize)
      const free = Number(s.bavail) * Number(s.bsize)
      const used = total - free
      const key = `${total}:${used}`
      if (seen.has(key)) continue
      seen.add(key)
      disks.push({
        mount,
        total,
        used,
        free,
        usedPct: total > 0 ? (used / total) * 100 : 0,
      })
    } catch {
      // skip
    }
  }
  return disks
}

function memInfo() {
  const total = os.totalmem()
  const free = os.freemem()
  let available = free
  let buffers = 0
  let cached = 0
  let swapTotal = 0
  let swapFree = 0

  try {
    const text = fs.readFileSync('/proc/meminfo', 'utf8')
    const get = (key) => {
      const m = text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'))
      return m ? Number(m[1]) * 1024 : 0
    }
    available = get('MemAvailable') || free
    buffers = get('Buffers')
    cached = get('Cached') + get('SReclaimable')
    swapTotal = get('SwapTotal')
    swapFree = get('SwapFree')
  } catch {
    // fallbacks already set
  }

  const used = total - available
  return {
    total,
    used,
    available,
    free,
    buffers,
    cached,
    usedPct: total > 0 ? (used / total) * 100 : 0,
    swapTotal,
    swapUsed: Math.max(0, swapTotal - swapFree),
    swapFree,
    swapPct: swapTotal > 0 ? ((swapTotal - swapFree) / swapTotal) * 100 : 0,
  }
}

export function getSystemStats() {
  const now = Date.now()
  const cpuTimes = readCpuTimes()
  const net = readNetwork()
  const mem = memInfo()
  const disks = readDisks()
  const load = os.loadavg()
  const cores = os.cpus().length

  let cpu = { overall: 0, cores: [] }
  if (prevCpu) {
    const byName = Object.fromEntries(prevCpu.map((c) => [c.name, c]))
    const overallCurr = cpuTimes.find((c) => c.name === 'cpu')
    const overallPrev = byName.cpu
    cpu.overall = cpuUsage(overallPrev, overallCurr)
    cpu.cores = cpuTimes
      .filter((c) => c.name !== 'cpu')
      .map((c, i) => ({
        id: i,
        usage: cpuUsage(byName[c.name], c),
      }))
  } else {
    cpu.cores = cpuTimes.filter((c) => c.name !== 'cpu').map((_, i) => ({ id: i, usage: 0 }))
  }

  let network = { rxPerSec: 0, txPerSec: 0, rx: net.rx, tx: net.tx }
  if (prevNet && prevSampleAt > 0) {
    const dt = (now - prevSampleAt) / 1000
    if (dt > 0) {
      network.rxPerSec = Math.max(0, (net.rx - prevNet.rx) / dt)
      network.txPerSec = Math.max(0, (net.tx - prevNet.tx) / dt)
    }
  }

  prevCpu = cpuTimes
  prevNet = net
  prevSampleAt = now

  const host = readHostInfo()

  return {
    hostname: host.hostname || os.hostname(),
    platform: os.platform(),
    uptime: os.uptime(),
    load: { one: load[0], five: load[1], fifteen: load[2] },
    cores,
    cpu,
    memory: mem,
    network,
    disks,
    host,
    sampledAt: now,
  }
}

/** Schedule a host reboot via sudo systemctl (detached so the API can respond). */
export function rebootSystem() {
  return new Promise((resolve, reject) => {
    const child = spawn('sudo', ['-n', 'systemctl', 'reboot'], {
      detached: true,
      stdio: 'ignore',
    })
    let settled = false
    const fail = (err) => {
      if (settled) return
      settled = true
      reject(err instanceof Error ? err : new Error(String(err)))
    }
    child.on('error', fail)
    // Immediate exit with non-zero usually means missing NOPASSWD sudo or systemctl failure
    child.on('exit', (code) => {
      if (settled) return
      if (code && code !== 0) {
        settled = true
        reject(
          new Error(
            'Reboot failed (need passwordless sudo for systemctl reboot, or systemctl unavailable)',
          ),
        )
      }
    })
    child.unref()
    setTimeout(() => {
      if (settled) return
      settled = true
      resolve({ ok: true })
    }, 150)
  })
}
