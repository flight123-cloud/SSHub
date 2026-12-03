import { useEffect, useMemo, useState } from 'react'
import { k } from '../keys'
import type { SessionInfo, SessionInput } from '../../../shared/types'
import { ContextMenu, type MenuItem } from './ContextMenu'
import type { PromptOptions } from './Modal'
import { GROUP_COLORS, groupColor } from '../groupColors'
import { errMsg } from '../util'

export type OpenView = 'terminal' | 'files' | 'split'

const DRAG_TYPE = 'application/x-sshub-session'
const COLLAPSE_KEY = 'sshub-collapsed-groups'

function loadCollapsed(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '{}')
  } catch {
    return {}
  }
}

/** 会话信息 → 保存用的输入（不带密码字段，保存时保留原密码） */
function toInput(s: SessionInfo, patch: Partial<SessionInput>): SessionInput {
  return {
    id: s.id,
    protocol: s.protocol,
    ftp: s.ftp,
    encoding: s.encoding,
    name: s.name,
    group: s.group,
    host: s.host,
    port: s.port,
    username: s.username,
    authType: s.authType,
    privateKeyPath: s.privateKeyPath,
    ...patch
  }
}

function ago(t?: number): string {
  if (!t) return '从未连接'
  const m = Math.floor((Date.now() - t) / 60000)
  if (m < 1) return '刚刚连接过'
  if (m < 60) return `${m} 分钟前连接过`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小时前连接过`
  return `${Math.floor(h / 24)} 天前连接过`
}

export function Sidebar(props: {
  sessions: SessionInfo[]
  /** 当前有已连接标签页的会话 */
  connectedIds: Set<string>
  groupColors: Record<string, string>
  onConnect: (s: SessionInfo, view?: OpenView) => void
  onNew: (group?: string) => void
  onEdit: (s: SessionInfo) => void
  onDuplicate: (s: SessionInfo) => void
  onDelete: (s: SessionInfo) => void
  onQuick: (text: string) => void
  /** 会话列表在外部被修改后重新加载 */
  onChanged: () => void
  onSetGroupColor: (group: string, color: string | null) => void
  ask: (opts: PromptOptions) => Promise<{ value: string | null; checked: boolean }>
  confirm: (message: string, detail?: string) => Promise<boolean>
  notify: (msg: string, error?: boolean) => void
}) {
  const [filter, setFilter] = useState('')
  const [quick, setQuick] = useState('')
  const [collapsed, setCollapsedState] = useState<Record<string, boolean>>(loadCollapsed)
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [dropGroup, setDropGroup] = useState<string | null>(null)

  const setCollapsed = (c: Record<string, boolean>): void => {
    setCollapsedState(c)
    try {
      localStorage.setItem(COLLAPSE_KEY, JSON.stringify(c))
    } catch {
      /* ignore */
    }
  }

  const allGroups = useMemo(
    () => [...new Set(props.sessions.map((s) => s.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN')),
    [props.sessions]
  )

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase()
    const list = props.sessions
      .filter(
        (s) =>
          !f ||
          s.name.toLowerCase().includes(f) ||
          s.host.toLowerCase().includes(f) ||
          s.username.toLowerCase().includes(f) ||
          s.group.toLowerCase().includes(f)
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    const map = new Map<string, SessionInfo[]>()
    for (const s of list) {
      const g = s.group || ''
      if (!map.has(g)) map.set(g, [])
      map.get(g)!.push(s)
    }
    return [...map.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, 'zh-CN')))
  }, [props.sessions, filter])

  // 搜索时自动展开所有分组
  const isCollapsed = (g: string): boolean => !filter.trim() && !!collapsed[g]

  useEffect(() => {
    if (selected && !props.sessions.some((s) => s.id === selected)) setSelected(null)
  }, [props.sessions, selected])

  /* ---------------- 操作 ---------------- */

  const moveTo = async (ids: string[], group: string): Promise<void> => {
    try {
      await window.api.sessions.setGroup(ids, group)
      props.onChanged()
      if (group && collapsed[group]) setCollapsed({ ...collapsed, [group]: false })
    } catch (e) {
      props.notify(errMsg(e), true)
    }
  }

  const askNewGroup = async (): Promise<string | null> => {
    const r = await props.ask({ title: '新建分组', label: '分组名称，例如：生产环境、测试环境', okText: '确定' })
    const name = r.value?.trim()
    return name || null
  }

  const testSession = async (s: SessionInfo): Promise<void> => {
    props.notify(`正在测试 ${s.name}…`)
    try {
      const r = await window.api.sessions.test(toInput(s, {}))
      props.notify(`✓ ${s.name} 连接成功 · ${r.ms} ms${r.server ? ' · ' + r.server : ''}`)
    } catch (e) {
      props.notify(`${s.name}：${errMsg(e)}`, true)
    }
  }

  const renameSession = async (s: SessionInfo): Promise<void> => {
    const r = await props.ask({ title: '重命名会话', defaultValue: s.name, okText: '重命名' })
    const name = r.value?.trim()
    if (!name || name === s.name) return
    try {
      await window.api.sessions.save(toInput(s, { name }))
      props.onChanged()
    } catch (e) {
      props.notify(errMsg(e), true)
    }
  }

  const renameGroup = async (g: string): Promise<void> => {
    const r = await props.ask({ title: '重命名分组', defaultValue: g, okText: '重命名' })
    const name = r.value?.trim()
    if (!name || name === g) return
    await window.api.sessions.renameGroup(g, name)
    const color = props.groupColors[g]
    if (color) {
      props.onSetGroupColor(g, null)
      props.onSetGroupColor(name, color)
    }
    props.onChanged()
  }

  const deleteGroup = async (g: string, list: SessionInfo[]): Promise<void> => {
    const ok = await props.confirm(`删除分组「${g}」？`, `分组里的 ${list.length} 个会话会移到「未分组」，不会被删除。`)
    if (!ok) return
    await moveTo(
      props.sessions.filter((s) => s.group === g).map((s) => s.id),
      ''
    )
    props.onSetGroupColor(g, null)
  }

  const copy = (text: string, what: string): void => {
    void window.api.ui.copyText(text).then(() => props.notify(`已复制${what}：${text}`))
  }

  const groupSubmenu = (s: SessionInfo): MenuItem[] => [
    ...allGroups.map(
      (g): MenuItem => ({
        label: g,
        checked: s.group === g,
        swatch: groupColor(props.groupColors[g]),
        icon: '📁',
        disabled: s.group === g,
        onClick: () => void moveTo([s.id], g)
      })
    ),
    ...(allGroups.length ? [{ type: 'separator' } as MenuItem] : []),
    { label: '未分组', checked: !s.group, disabled: !s.group, onClick: () => void moveTo([s.id], '') },
    {
      label: '新建分组…',
      icon: '＋',
      onClick: async () => {
        const g = await askNewGroup()
        if (g) void moveTo([s.id], g)
      }
    }
  ]

  const colorSubmenu = (g: string): MenuItem[] => [
    ...GROUP_COLORS.map(
      (c): MenuItem => ({
        label: c.label,
        swatch: c.color,
        hint: props.groupColors[g] === c.key ? '✓' : undefined,
        onClick: () => props.onSetGroupColor(g, c.key)
      })
    ),
    { type: 'separator' },
    { label: '无颜色', checked: !props.groupColors[g], onClick: () => props.onSetGroupColor(g, null) }
  ]

  const expandAll = (v: boolean): void => setCollapsed(Object.fromEntries(groups.map(([g]) => [g, !v])))

  const openSessionMenu = (e: React.MouseEvent, s: SessionInfo): void => {
    e.preventDefault()
    e.stopPropagation()
    setSelected(s.id)
    const isSsh = s.protocol === 'ssh'
    const target = `${s.username}@${s.host}`
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { type: 'header', label: `${s.name} · ${isSsh ? 'SSH' : 'FTP'}` },
        { label: '连接', icon: '▶', hint: 'Enter', onClick: () => props.onConnect(s) },
        ...(isSsh
          ? ([
              { label: '只打开文件传输', icon: '⇅', onClick: () => props.onConnect(s, 'files') },
              { label: '终端 + 文件传输', icon: '⊟', onClick: () => props.onConnect(s, 'split') }
            ] as MenuItem[])
          : []),
        { label: '测试连接', icon: '⚡', onClick: () => void testSession(s) },
        { type: 'separator' },
        { label: '编辑…', icon: '✎', onClick: () => props.onEdit(s) },
        { label: '重命名…', onClick: () => void renameSession(s) },
        { label: '复制会话', icon: '⧉', onClick: () => props.onDuplicate(s) },
        { label: '移动到分组', icon: '📁', submenu: groupSubmenu(s) },
        { type: 'separator' },
        { label: '复制地址', hint: target, onClick: () => copy(target, '地址') },
        { label: '复制主机', hint: s.host, onClick: () => copy(s.host, '主机') },
        ...(isSsh
          ? ([
              {
                label: '复制 SSH 命令',
                onClick: () => copy(`ssh ${s.port !== 22 ? `-p ${s.port} ` : ''}${target}`, ' SSH 命令')
              }
            ] as MenuItem[])
          : []),
        { type: 'separator' },
        { label: '删除', icon: '🗑', danger: true, onClick: () => props.onDelete(s) }
      ]
    })
  }

  const openGroupMenu = (e: React.MouseEvent, g: string, list: SessionInfo[]): void => {
    e.preventDefault()
    e.stopPropagation()
    const name = g || '未分组'
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { type: 'header', label: `${name} · ${list.length} 个会话` },
        { label: '在此分组新建会话…', icon: '＋', onClick: () => props.onNew(g) },
        {
          label: `全部连接（${list.length}）`,
          icon: '▶',
          disabled: list.length === 0,
          onClick: async () => {
            if (list.length > 5 && !(await props.confirm(`同时连接「${name}」里的 ${list.length} 台服务器？`))) return
            list.forEach((s) => props.onConnect(s))
          }
        },
        { type: 'separator' },
        ...(g
          ? ([
              { label: '重命名分组…', icon: '✎', onClick: () => void renameGroup(g) },
              { label: '分组颜色', swatch: groupColor(props.groupColors[g]) ?? 'transparent', submenu: colorSubmenu(g) },
              { type: 'separator' }
            ] as MenuItem[])
          : []),
        { label: isCollapsed(g) ? '展开' : '收起', onClick: () => setCollapsed({ ...collapsed, [g]: !collapsed[g] }) },
        { label: '全部展开', onClick: () => expandAll(true) },
        { label: '全部收起', onClick: () => expandAll(false) },
        ...(g
          ? ([
              { type: 'separator' },
              { label: '删除分组（会话移到未分组）', icon: '🗑', danger: true, onClick: () => void deleteGroup(g, list) }
            ] as MenuItem[])
          : [])
      ]
    })
  }

  const openBlankMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: '新建会话…', icon: '＋', hint: k('new-session'), onClick: () => props.onNew() },
        {
          label: '新建分组…',
          icon: '📁',
          onClick: async () => {
            const g = await askNewGroup()
            if (g) props.onNew(g)
          }
        },
        { type: 'separator' },
        { label: '全部展开', onClick: () => expandAll(true) },
        { label: '全部收起', onClick: () => expandAll(false) }
      ]
    })
  }

  /* ---------------- 拖动会话到分组 ---------------- */
  const dropProps = (g: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (dropGroup !== g) setDropGroup(g)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setDropGroup(null)
    },
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData(DRAG_TYPE)
      setDropGroup(null)
      if (!id) return
      e.preventDefault()
      const s = props.sessions.find((x) => x.id === id)
      if (s && (s.group || '') !== g) void moveTo([id], g)
    }
  })

  const showHeaders = groups.length > 1 || groups.some(([g]) => g)

  return (
    <div className="sidebar">
      <div className="sidebar-head">
        <input
          className="input full"
          placeholder="快速连接：user@host 或 ftp://host"
          value={quick}
          onChange={(e) => setQuick(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && quick.trim()) {
              props.onQuick(quick)
              setQuick('')
            }
          }}
          data-quick-connect
        />
        <div className="row">
          <input className="input grow" placeholder="搜索会话" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button className="icon-btn" title={`新建会话 (${k('new-session')})`} onClick={() => props.onNew()}>
            ＋
          </button>
        </div>
      </div>
      <div
        className="session-list"
        tabIndex={0}
        onContextMenu={openBlankMenu}
        onKeyDown={(e) => {
          const flat = groups.flatMap(([g, l]) => (isCollapsed(g) ? [] : l))
          const i = flat.findIndex((x) => x.id === selected)
          if (e.key === 'Enter' && i >= 0) props.onConnect(flat[i])
          else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            const n = Math.max(0, Math.min(flat.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))
            if (flat[n]) setSelected(flat[n].id)
          }
        }}
      >
        {props.sessions.length === 0 && (
          <div className="empty-hint">
            还没有保存的服务器
            <br />
            <button className="link" onClick={() => props.onNew()}>
              新建会话
            </button>
            <div className="small">保存后会出现在这里，双击即可连接</div>
          </div>
        )}
        {groups.map(([g, list]) => {
          const color = groupColor(props.groupColors[g])
          const open = !isCollapsed(g)
          const online = list.filter((s) => props.connectedIds.has(s.id)).length
          return (
            <div
              key={g || '__none'}
              className={'group' + (dropGroup === g ? ' drop-target' : '') + (color ? ' colored' : '')}
              style={color ? ({ '--group-color': color } as React.CSSProperties) : undefined}
              {...dropProps(g)}
            >
              {showHeaders && (
                <div
                  className={'group-title' + (open ? ' open' : '')}
                  onClick={() => setCollapsed({ ...collapsed, [g]: open })}
                  onContextMenu={(e) => openGroupMenu(e, g, list)}
                  title="右键查看分组操作，可把会话拖到这里"
                  data-group={g}
                >
                  <span className="caret">{open ? '▾' : '▸'}</span>
                  <svg className="group-icon" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M1.5 4.2c0-.8.6-1.4 1.4-1.4h3.3l1.5 1.6h5.4c.8 0 1.4.6 1.4 1.4v6.6c0 .8-.6 1.4-1.4 1.4H2.9c-.8 0-1.4-.6-1.4-1.4z" />
                  </svg>
                  <span className="group-name">{g || '未分组'}</span>
                  {online > 0 && (
                    <span className="group-online" title={`${online} 个已连接`}>
                      ● {online}
                    </span>
                  )}
                  <span className="count">{list.length}</span>
                </div>
              )}
              {open &&
                list.map((s) => {
                  const connected = props.connectedIds.has(s.id)
                  return (
                    <div
                      key={s.id}
                      className={'session-item' + (selected === s.id ? ' selected' : '') + (connected ? ' connected' : '')}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData(DRAG_TYPE, s.id)
                        e.dataTransfer.effectAllowed = 'move'
                      }}
                      onClick={() => setSelected(s.id)}
                      onDoubleClick={() => props.onConnect(s)}
                      onContextMenu={(e) => openSessionMenu(e, s)}
                      title={`${s.protocol === 'ftp' ? 'FTP' : 'SSH'} ${s.username}@${s.host}:${s.port}\n${ago(s.lastUsedAt)}\n双击或按 Enter 连接，右键查看更多操作`}
                    >
                      <div className={'session-icon ' + s.protocol}>
                        {s.protocol === 'ftp' ? 'FTP' : 'SSH'}
                        {connected && <i className="online-dot" title="已连接" />}
                      </div>
                      <div className="session-text">
                        <div className="session-name">{s.name}</div>
                        <div className="session-sub">
                          {s.username}@{s.host}
                          {s.port !== (s.protocol === 'ftp' ? 21 : 22) ? `:${s.port}` : ''}
                        </div>
                      </div>
                      <button
                        className="connect-btn"
                        title="连接"
                        onClick={(e) => {
                          e.stopPropagation()
                          props.onConnect(s)
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        连接
                      </button>
                    </div>
                  )
                })}
            </div>
          )
        })}
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}
