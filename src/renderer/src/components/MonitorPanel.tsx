import { useEffect, useState } from 'react'
import type { MonitorSnapshot } from '../../../shared/types'
import { useMonitor } from '../monitorStore'
import { formatSize } from '../util'

/** 使用率 → 颜色等级 */
function level(p: number): 'ok' | 'warn' | 'bad' {
  return p >= 85 ? 'bad' : p >= 60 ? 'warn' : 'ok'
}

function pct(used: number, total: number): number {
  return total > 0 ? (used / total) * 100 : 0
}

function fmtUptime(sec: number): string {
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return d > 0 ? `${d} 天 ${h} 小时` : h > 0 ? `${h} 小时 ${m} 分` : `${m} 分钟`
}

function rate(b: number): string {
  return formatSize(Math.round(b)) + '/s'
}

/** 走势小图 */
function Spark(props: { values: number[]; max?: number; cls: string; values2?: number[] }) {
  const n = 60
  const max = props.max ?? Math.max(1, ...props.values, ...(props.values2 ?? []))
  const pts = (vals: number[]): string =>
    vals
      .slice(-n)
      .map((v, i, a) => `${((n - a.length + i) / (n - 1)) * 100},${30 - (Math.min(v, max) / max) * 28}`)
      .join(' ')
  const area = (vals: number[]): string => {
    const p = pts(vals)
    if (!p) return ''
    const first = p.split(' ')[0].split(',')[0]
    const last = p.split(' ').slice(-1)[0].split(',')[0]
    return `M${first},30 L${p.replace(/ /g, ' L')} L${last},30 Z`
  }
  return (
    <svg className={'spark ' + props.cls} viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">
      <path className="spark-area" d={area(props.values)} />
      <polyline className="spark-line" points={pts(props.values)} />
      {props.values2 && <polyline className="spark-line2" points={pts(props.values2)} />}
    </svg>
  )
}

function Bar(props: { value: number; second?: number; title?: string }) {
  const lv = level(props.value)
  return (
    <div className="mbar" title={props.title}>
      <div className={'mbar-fill ' + lv} style={{ width: `${Math.min(100, props.value)}%` }} />
      {props.second !== undefined && (
        <div className="mbar-fill second" style={{ left: `${Math.min(100, props.value)}%`, width: `${Math.max(0, Math.min(100 - props.value, props.second))}%` }} />
      )}
    </div>
  )
}

export function MonitorPanel(props: { connId: string; active: boolean; onClose: () => void; notify: (msg: string) => void }) {
  const { connId, active } = props
  const st = useMonitor(connId)
  const [showCores, setShowCores] = useState(false)

  // 只给前台标签页取数据，后台标签页暂停（数据和走势保留）
  useEffect(() => {
    if (!active) return
    void window.api.monitor.start(connId).catch(() => {})
    return () => void window.api.monitor.stop(connId).catch(() => {})
  }, [connId, active])

  const s: MonitorSnapshot | undefined = st.snaps[st.snaps.length - 1]
  const hist = <K extends keyof MonitorSnapshot>(k: K): number[] => st.snaps.map((x) => x[k] as number)

  return (
    <aside className="monitor" data-monitor>
      <div className="monitor-head">
        <span className="monitor-title">
          <i className={'live-dot' + (s && !st.error ? ' on' : '')} />
          服务器监控
        </span>
        <button className="icon-btn" title="收起监控面板（可在终端工具栏重新打开）" onClick={props.onClose}>
          ✕
        </button>
      </div>
      <div className="monitor-body">
        {st.error ? (
          <div className="monitor-msg">{st.error}</div>
        ) : !s ? (
          <div className="monitor-msg">
            <span className="spinner" /> 正在读取服务器状态…
          </div>
        ) : (
          <>
            {st.info && (
              <div className="m-sys">
                <div className="m-host" title={st.info.hostname}>
                  {st.info.hostname}
                </div>
                <div className="m-sub" title={`${st.info.os} · ${st.info.kernel}`}>
                  {st.info.os}
                </div>
                <div className="m-kv">
                  <span>运行</span>
                  <b>{fmtUptime(s.uptime)}</b>
                  <span>负载</span>
                  <b className={'lv-' + level((s.load[0] / Math.max(1, s.cores.length)) * 100)}>{s.load.map((x) => x.toFixed(2)).join('  ')}</b>
                  {st.info.ips.length > 0 && (
                    <>
                      <span>IP</span>
                      <b
                        className="m-copy"
                        title="点击复制"
                        onClick={() => void window.api.ui.copyText(st.info!.ips[0]).then(() => props.notify('已复制 IP：' + st.info!.ips[0]))}
                      >
                        {st.info.ips[0]}
                        {st.info.ips.length > 1 ? ` +${st.info.ips.length - 1}` : ''}
                      </b>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* CPU */}
            <section className="m-card">
              <div className="m-row">
                <span className="m-label">CPU</span>
                <span className="m-meta" title={st.info?.cpuModel}>
                  {s.cores.length} 核
                </span>
                <span className={'m-big lv-' + level(s.cpu)}>{s.cpu.toFixed(0)}%</span>
              </div>
              <Spark values={hist('cpu')} max={100} cls={'lv-' + level(s.cpu)} />
              {s.cores.length > 1 && (
                <>
                  <button className="m-toggle" onClick={() => setShowCores(!showCores)}>
                    {showCores ? '▾' : '▸'} 每个核心
                  </button>
                  {showCores && (
                    <div className="m-cores">
                      {s.cores.slice(0, 128).map((c, i) => (
                        <div key={i} className="m-core" title={`CPU ${i}: ${c.toFixed(0)}%`}>
                          <div className={'m-core-fill lv-' + level(c)} style={{ height: `${Math.max(4, c)}%` }} />
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>

            {/* 内存 */}
            <section className="m-card">
              <div className="m-row">
                <span className="m-label">内存</span>
                <span className="m-meta">
                  {formatSize(s.memUsed)} / {formatSize(s.memTotal)}
                </span>
                <span className={'m-big lv-' + level(pct(s.memUsed, s.memTotal))}>{pct(s.memUsed, s.memTotal).toFixed(0)}%</span>
              </div>
              <Bar
                value={pct(s.memUsed, s.memTotal)}
                second={pct(Math.min(s.memCache, s.memTotal - s.memUsed), s.memTotal)}
                title={`已用 ${formatSize(s.memUsed)}，缓存 ${formatSize(s.memCache)}`}
              />
              {s.swapTotal > 0 && (
                <div className="m-sub-row">
                  <span>Swap</span>
                  <Bar value={pct(s.swapUsed, s.swapTotal)} />
                  <span className="m-meta">
                    {formatSize(s.swapUsed)} / {formatSize(s.swapTotal)}
                  </span>
                </div>
              )}
            </section>

            {/* GPU */}
            {s.gpus.map((g) => (
              <section key={g.index} className="m-card">
                <div className="m-row">
                  <span className="m-label">GPU {s.gpus.length > 1 ? g.index : ''}</span>
                  <span className="m-meta" title={g.name}>
                    {g.name.replace(/^NVIDIA /, '')}
                  </span>
                  <span className={'m-big lv-' + level(g.util)}>{g.util.toFixed(0)}%</span>
                </div>
                <Bar value={g.util} title="GPU 使用率" />
                <div className="m-sub-row">
                  <span>显存</span>
                  <Bar value={pct(g.memUsed, g.memTotal)} />
                  <span className="m-meta">
                    {formatSize(g.memUsed)} / {formatSize(g.memTotal)}
                  </span>
                </div>
                <div className="m-chips">
                  {g.temp !== undefined && <span className={'lv-' + (g.temp >= 85 ? 'bad' : g.temp >= 70 ? 'warn' : 'ok')}>🌡 {g.temp}°C</span>}
                  {g.power !== undefined && <span>⚡ {g.power.toFixed(0)} W</span>}
                </div>
              </section>
            ))}

            {/* 网络 */}
            <section className="m-card">
              <div className="m-row">
                <span className="m-label">网络</span>
                <span className="m-net">
                  <span className="down">↓ {rate(s.rx)}</span>
                  <span className="up">↑ {rate(s.tx)}</span>
                </span>
              </div>
              <Spark values={hist('rx')} values2={hist('tx')} cls="net" />
            </section>

            {/* 磁盘 */}
            {s.disks.length > 0 && (
              <section className="m-card">
                <div className="m-row">
                  <span className="m-label">磁盘</span>
                </div>
                {s.disks.slice(0, 8).map((d) => {
                  const p = pct(d.used, d.total)
                  return (
                    <div key={d.mount} className="m-disk" title={`${d.mount}（${d.fs}）：已用 ${formatSize(d.used)} / ${formatSize(d.total)}`}>
                      <div className="m-disk-head">
                        <span className="m-mount">{d.mount}</span>
                        <span className="m-meta">
                          {formatSize(d.used)} / {formatSize(d.total)}
                        </span>
                        <b className={'lv-' + level(p)}>{p.toFixed(0)}%</b>
                      </div>
                      <Bar value={p} />
                    </div>
                  )
                })}
              </section>
            )}

            {/* 进程 */}
            {s.top.length > 0 && (
              <section className="m-card">
                <div className="m-row">
                  <span className="m-label">进程</span>
                  <span className="m-meta">{s.procs ? `运行 ${s.procs.split('/')[0]} / 共 ${s.procs.split('/')[1]}` : ''}</span>
                </div>
                <table className="m-procs">
                  <thead>
                    <tr>
                      <th>名称</th>
                      <th>CPU</th>
                      <th>内存</th>
                    </tr>
                  </thead>
                  <tbody>
                    {s.top.map((p) => (
                      <tr
                        key={p.pid}
                        title={`PID ${p.pid} · 内存 ${formatSize(p.rss)}，点击复制 PID`}
                        onClick={() => void window.api.ui.copyText(String(p.pid)).then(() => props.notify(`已复制 PID ${p.pid}（${p.name}）`))}
                      >
                        <td className="m-pname">{p.name}</td>
                        <td className={'lv-' + level(p.cpu)}>{p.cpu.toFixed(1)}%</td>
                        <td>{p.mem.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
          </>
        )}
      </div>
    </aside>
  )
}
