import type { Client, ClientChannel } from 'ssh2'
import type { MonitorInfo, MonitorSnapshot } from '../shared/types'
import { get, sendTo } from './connections'

/**
 * 服务器监控：在已有的 SSH 连接上开一个后台通道，每 2 秒读取 /proc、df、nvidia-smi。
 * 服务器上不需要安装任何东西；只支持 Linux。
 */
const SCRIPT = String.raw`
LC_ALL=C; export LC_ALL
if [ "$(uname -s 2>/dev/null)" != Linux ]; then echo "@@UNSUPPORTED $(uname -s 2>/dev/null)"; exit 0; fi
echo "@@INFO"
uname -r
( . /etc/os-release 2>/dev/null && echo "$PRETTY_NAME" ) || echo Linux
grep -m1 'model name' /proc/cpuinfo 2>/dev/null | cut -d: -f2- || echo
hostname 2>/dev/null || cat /proc/sys/kernel/hostname
( hostname -I 2>/dev/null || ip -4 -o addr show scope global 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | tr '\n' ' ' ) ; echo
HASGPU=0; command -v nvidia-smi >/dev/null 2>&1 && HASGPU=1
while :; do
  echo "@@TICK"
  echo "@@STAT"; grep '^cpu' /proc/stat
  echo "@@MEM"; grep -E '^(MemTotal|MemAvailable|MemFree|Buffers|Cached|SwapTotal|SwapFree):' /proc/meminfo
  echo "@@LOAD"; cat /proc/loadavg; cat /proc/uptime
  echo "@@NET"; tail -n +3 /proc/net/dev
  echo "@@DISK"; df -kPT 2>/dev/null || df -kP 2>/dev/null
  if [ $HASGPU = 1 ]; then echo "@@GPU"; nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw --format=csv,noheader,nounits 2>/dev/null; fi
  echo "@@PS"; ps -eo pid,pcpu,pmem,rss,comm --sort=-pcpu 2>/dev/null | head -n 7
  echo "@@END"
  sleep 2
done
`

interface Prev {
  t: number
  cpu: number[][]
  net: Record<string, [number, number]>
}

interface Running {
  ch: ClientChannel
  buf: string
  prev?: Prev
  info?: MonitorInfo
}

const running = new Map<string, Running>()

const SKIP_FS = new Set(['tmpfs', 'devtmpfs', 'squashfs', 'ramfs', 'efivarfs', 'proc', 'sysfs', 'cgroup', 'cgroup2', 'devpts', 'mqueue', 'debugfs', 'tracefs', 'securityfs', 'pstore', 'autofs', 'fusectl', 'configfs', 'nsfs', 'binfmt_misc', 'hugetlbfs', 'bpf'])

function sections(block: string): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  let cur = ''
  for (const line of block.split('\n')) {
    const m = /^@@(\w+)/.exec(line)
    if (m) {
      cur = m[1]
      out[cur] = []
    } else if (cur && line.trim()) out[cur].push(line)
  }
  return out
}

function parseTick(r: Running, block: string): MonitorSnapshot {
  const s = sections(block)
  const now = Date.now()
  // CPU
  const cpu = (s.STAT ?? []).map((l) => l.trim().split(/\s+/).slice(1).map(Number))
  const usage = (cur: number[], prev?: number[]): number => {
    if (!prev) return 0
    const idle = (cur[3] ?? 0) + (cur[4] ?? 0)
    const pidle = (prev[3] ?? 0) + (prev[4] ?? 0)
    const total = cur.slice(0, 8).reduce((a, b) => a + b, 0)
    const ptotal = prev.slice(0, 8).reduce((a, b) => a + b, 0)
    const dt = total - ptotal
    return dt > 0 ? Math.max(0, Math.min(100, (100 * (dt - (idle - pidle))) / dt)) : 0
  }
  const cpuTotal = usage(cpu[0] ?? [], r.prev?.cpu[0])
  const cores = cpu.slice(1).map((c, i) => usage(c, r.prev?.cpu[i + 1]))
  // 内存（kB）
  const mem: Record<string, number> = {}
  for (const l of s.MEM ?? []) {
    const m = /^(\w+):\s+(\d+)/.exec(l)
    if (m) mem[m[1]] = Number(m[2]) * 1024
  }
  const memTotal = mem.MemTotal ?? 0
  const memAvail = mem.MemAvailable ?? (mem.MemFree ?? 0) + (mem.Buffers ?? 0) + (mem.Cached ?? 0)
  const cache = (mem.Buffers ?? 0) + (mem.Cached ?? 0)
  // 负载 / 运行时间
  const load = (s.LOAD?.[0] ?? '').split(/\s+/).slice(0, 3).map(Number)
  const procs = (s.LOAD?.[0] ?? '').split(/\s+/)[3] ?? ''
  const uptime = Number((s.LOAD?.[1] ?? '0').split(/\s+/)[0]) || 0
  // 网络（排除回环和容器虚拟网卡）
  const net: Record<string, [number, number]> = {}
  let rx = 0
  let tx = 0
  for (const l of s.NET ?? []) {
    const [name, rest] = l.split(':')
    if (!rest) continue
    const iface = name.trim()
    const f = rest.trim().split(/\s+/).map(Number)
    net[iface] = [f[0], f[8]]
    if (iface === 'lo' || /^(veth|docker|br-|virbr|cni|flannel|cali|tunl|kube)/.test(iface)) continue
    const p = r.prev?.net[iface]
    const dt = r.prev ? (now - r.prev.t) / 1000 : 0
    if (p && dt > 0) {
      rx += Math.max(0, (f[0] - p[0]) / dt)
      tx += Math.max(0, (f[8] - p[1]) / dt)
    }
  }
  // 磁盘
  const disks: MonitorSnapshot['disks'] = []
  const dl = s.DISK ?? []
  const typed = /Type/.test(dl[0] ?? '')
  for (const l of dl.slice(1)) {
    const f = l.trim().split(/\s+/)
    const [dev, type, size, used, , , mount] = typed ? f : [f[0], '', f[1], f[2], f[3], f[4], f[5]]
    if (!mount || !Number(size)) continue
    if (type && SKIP_FS.has(type)) continue
    if (type === 'overlay' && mount !== '/') continue
    if (/^\/(proc|sys|dev|run|snap)(\/|$)/.test(mount) || mount.startsWith('/var/lib/docker')) continue
    if (/^(tmpfs|devtmpfs|udev|none|shm)$/.test(dev)) continue
    disks.push({ mount, fs: type || dev, total: Number(size) * 1024, used: Number(used) * 1024 })
  }
  // GPU
  const gpus = (s.GPU ?? []).map((l) => {
    const [index, name, util, memUsed, memTotal, temp, power] = l.split(',').map((x) => x.trim())
    const num = (v: string): number | undefined => (v && !/N\/A|\[/.test(v) ? Number(v) : undefined)
    return {
      index: Number(index),
      name,
      util: num(util) ?? 0,
      memUsed: (num(memUsed) ?? 0) * 1048576,
      memTotal: (num(memTotal) ?? 0) * 1048576,
      temp: num(temp),
      power: num(power)
    }
  })
  // 进程
  const top = (s.PS ?? [])
    .slice(1)
    .map((l) => {
      const f = l.trim().split(/\s+/)
      return { pid: Number(f[0]), cpu: Number(f[1]), mem: Number(f[2]), rss: Number(f[3]) * 1024, name: f.slice(4).join(' ') }
    })
    .filter((p) => p.pid && !/^(ps|head|sleep|sh)$/.test(p.name))
    .slice(0, 5)

  r.prev = { t: now, cpu, net }
  return {
    t: now,
    cpu: cpuTotal,
    cores,
    load,
    procs,
    uptime,
    memTotal,
    memUsed: Math.max(0, memTotal - memAvail),
    memCache: cache,
    swapTotal: mem.SwapTotal ?? 0,
    swapUsed: Math.max(0, (mem.SwapTotal ?? 0) - (mem.SwapFree ?? 0)),
    rx,
    tx,
    disks,
    gpus,
    top
  }
}

function clientOf(connId: string): Client | undefined {
  return get(connId)?.client
}

export function startMonitor(connId: string): void {
  if (running.has(connId)) {
    // 已在运行：把最新的系统信息再发一次（例如切换回标签页）
    const r = running.get(connId)!
    if (r.info) sendTo(get(connId)?.owner, 'monitor:info', connId, r.info)
    return
  }
  const client = clientOf(connId)
  const owner = get(connId)?.owner
  if (!client || !owner) return
  client.exec(SCRIPT, (err, ch) => {
    if (err) {
      sendTo(owner, 'monitor:error', connId, '无法打开监控通道：' + err.message)
      return
    }
    const r: Running = { ch, buf: '' }
    running.set(connId, r)
    ch.on('data', (d: Buffer) => {
      r.buf += d.toString('utf8')
      if (r.buf.length > 2_000_000) r.buf = r.buf.slice(-200_000)
      let i: number
      // 第一段：系统信息
      if (!r.info) {
        const un = /@@UNSUPPORTED ?(.*)/.exec(r.buf)
        if (un) {
          sendTo(owner, 'monitor:error', connId, `服务器监控暂只支持 Linux（这台服务器是 ${un[1].trim() || '未知系统'}）`)
          return
        }
        const a = r.buf.indexOf('@@INFO\n')
        const b = r.buf.indexOf('@@TICK')
        if (a < 0 || b < 0) return
        const lines = r.buf.slice(a + 7, b).split('\n').map((l) => l.trim())
        r.info = { kernel: lines[0] ?? '', os: lines[1] ?? '', cpuModel: (lines[2] ?? '').replace(/\s+/g, ' '), hostname: lines[3] ?? '', ips: (lines[4] ?? '').split(/\s+/).filter(Boolean) }
        sendTo(owner, 'monitor:info', connId, r.info)
        r.buf = r.buf.slice(b)
      }
      while ((i = r.buf.indexOf('@@END')) >= 0) {
        const block = r.buf.slice(0, i)
        r.buf = r.buf.slice(i + 5)
        try {
          const first = !r.prev
          const snap = parseTick(r, block)
          // 第一次没有可对比的数据，CPU / 网络为 0，不发
          if (!first) sendTo(owner, 'monitor:data', connId, snap)
        } catch {
          /* 解析失败的一次忽略 */
        }
      }
    })
    ch.stderr.on('data', () => {})
    ch.on('close', () => {
      running.delete(connId)
    })
  })
}

export function stopMonitor(connId: string): void {
  const r = running.get(connId)
  if (!r) return
  running.delete(connId)
  try {
    r.ch.signal?.('TERM')
    r.ch.close()
  } catch {
    /* ignore */
  }
}

/** 登录 shell 类型（用于决定是否、以及如何注入目录同步） */
export function shellKind(connId: string): Promise<string> {
  const client = clientOf(connId)
  if (!client) return Promise.resolve('')
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(''), 5000)
    client.exec('printf %s "$SHELL"', (err, ch) => {
      if (err) {
        clearTimeout(timer)
        return resolve('')
      }
      let out = ''
      ch.on('data', (d: Buffer) => (out += d.toString()))
      ch.stderr.on('data', () => {})
      ch.on('close', () => {
        clearTimeout(timer)
        resolve(out.trim().split('/').pop() ?? '')
      })
    })
  })
}
