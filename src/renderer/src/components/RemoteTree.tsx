import { useCallback, useEffect, useRef, useState } from 'react'
import type { FileEntry } from '../../../shared/types'
import { onTransfer } from '../bus'
import { FILE_ICONS, errMsg, fileKind, shellQuote } from '../util'
import { ContextMenu, type MenuItem } from './ContextMenu'
import type { PromptOptions } from './Modal'

type Listing = FileEntry[] | 'loading' | { error: string }

const HIDDEN_KEY = 'sshub-tree-hidden'

function parentOf(p: string): string {
  if (p === '/' || !p) return '/'
  const i = p.replace(/\/+$/, '').lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}
function join(dir: string, name: string): string {
  return dir === '/' ? '/' + name : dir.replace(/\/+$/, '') + '/' + name
}
function sortEntries(list: FileEntry[]): FileEntry[] {
  return [...list].sort((a, b) => (a.isDir !== b.isDir ? (a.isDir ? -1 : 1) : a.name.localeCompare(b.name, 'zh-CN', { numeric: true })))
}

/**
 * 侧边栏的服务器目录树：默认跟随终端的当前目录（终端里 cd 后自动切换）。
 */
export function RemoteTree(props: {
  /** 当前标签页的连接；未连接时为空 */
  connId?: string
  title?: string
  homeDir?: string
  /** 聚焦终端的当前目录（来自 OSC 7）；不支持同步时为空 */
  cwd?: string
  syncEnabled: boolean
  onOpenFile: (path: string) => void
  onCd: (path: string) => void
  ask: (opts: PromptOptions) => Promise<{ value: string | null; checked: boolean }>
  confirm: (message: string, detail?: string) => Promise<boolean>
  notify: (msg: string, error?: boolean) => void
}) {
  const { connId, cwd } = props
  const [root, setRoot] = useState<string>(cwd ?? props.homeDir ?? '/')
  const [follow, setFollow] = useState(true)
  const [lists, setLists] = useState<Record<string, Listing>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  const [showHidden, setShowHiddenState] = useState(() => {
    try {
      return localStorage.getItem(HIDDEN_KEY) === '1'
    } catch {
      return false
    }
  })
  const setShowHidden = (v: boolean): void => {
    setShowHiddenState(v)
    try {
      localStorage.setItem(HIDDEN_KEY, v ? '1' : '0')
    } catch {
      /* ignore */
    }
  }
  const listsRef = useRef(lists)
  listsRef.current = lists

  const load = useCallback(
    async (dir: string, quiet = false): Promise<void> => {
      if (!connId) return
      if (!quiet || !listsRef.current[dir]) setLists((l) => ({ ...l, [dir]: 'loading' }))
      try {
        const list = await window.api.remote.list(connId, dir)
        setLists((l) => ({ ...l, [dir]: sortEntries(list) }))
      } catch (e) {
        setLists((l) => ({ ...l, [dir]: { error: errMsg(e) } }))
      }
    },
    [connId]
  )

  // 换了连接：重置
  useEffect(() => {
    setLists({})
    setExpanded(new Set())
    setSelected(null)
    setFollow(true)
    setRoot(cwd ?? props.homeDir ?? '/')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connId])

  // 跟随终端目录
  useEffect(() => {
    if (follow && cwd) setRoot(cwd)
  }, [cwd, follow])

  useEffect(() => {
    if (connId) void load(root, true)
  }, [root, connId, load])

  // 上传完成后刷新目标目录
  useEffect(
    () =>
      onTransfer((t) => {
        if (t.connId !== connId || t.direction !== 'upload' || t.status !== 'done') return
        const dir = parentOf(t.dest)
        if (listsRef.current[dir] || listsRef.current[t.dest]) void load(listsRef.current[t.dest] ? t.dest : dir, true)
      }),
    [connId, load]
  )

  const refreshAll = (): void => {
    void load(root, true)
    expanded.forEach((d) => void load(d, true))
  }

  const navigate = (dir: string): void => {
    setFollow(false)
    setRoot(dir)
  }

  const toggle = (dir: string): void => {
    const next = new Set(expanded)
    if (next.has(dir)) next.delete(dir)
    else {
      next.add(dir)
      if (!lists[dir] || typeof lists[dir] === 'object' && 'error' in (lists[dir] as object)) void load(dir)
    }
    setExpanded(next)
  }

  const copy = (text: string, label: string): void => {
    void window.api.ui.copyText(text).then(() => props.notify(`已复制${label}：${text}`))
  }

  const mkdirIn = async (dir: string): Promise<void> => {
    if (!connId) return
    const r = await props.ask({ title: '新建文件夹', label: `在 ${dir} 中创建`, okText: '创建' })
    const name = r.value?.trim()
    if (!name) return
    try {
      await window.api.remote.mkdir(connId, join(dir, name))
      if (dir !== root && !expanded.has(dir)) setExpanded(new Set([...expanded, dir]))
      void load(dir, true)
    } catch (e) {
      props.notify('创建失败：' + errMsg(e), true)
    }
  }

  const rename = async (f: FileEntry): Promise<void> => {
    if (!connId) return
    const r = await props.ask({ title: '重命名', defaultValue: f.name, okText: '重命名' })
    const name = r.value?.trim()
    if (!name || name === f.name) return
    try {
      await window.api.remote.rename(connId, f.path, join(parentOf(f.path), name))
      void load(parentOf(f.path), true)
    } catch (e) {
      props.notify('重命名失败：' + errMsg(e), true)
    }
  }

  const remove = async (f: FileEntry): Promise<void> => {
    if (!connId) return
    if (!(await props.confirm(`删除「${f.name}」？`, f.isDir ? '文件夹及其中所有内容都会被删除，无法恢复。' : '删除后无法恢复。'))) return
    try {
      await window.api.remote.remove(connId, [f.path])
      void load(parentOf(f.path), true)
      props.notify(`已删除 ${f.name}`)
    } catch (e) {
      props.notify('删除失败：' + errMsg(e), true)
    }
  }

  const upload = (e: React.DragEvent, dir: string): void => {
    e.preventDefault()
    e.stopPropagation()
    setDropTarget(null)
    if (!connId) return
    const paths = [...e.dataTransfer.files].map((f) => window.api.local.pathForFile(f)).filter(Boolean)
    if (!paths.length) return
    void window.api.transfer
      .enqueue(connId, 'upload', paths, dir)
      .then(() => props.notify(`正在上传 ${paths.length} 个项目到 ${dir}`))
      .catch((err) => props.notify('上传失败：' + errMsg(err), true))
  }
  const dragOver = (e: React.DragEvent, dir: string): void => {
    if (!connId || ![...e.dataTransfer.types].includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
    if (dropTarget !== dir) setDropTarget(dir)
  }

  const cdItem = (dir: string): MenuItem => ({ label: '在终端 cd 到这里', icon: '›_', onClick: () => props.onCd(dir) })

  const entryMenu = (e: React.MouseEvent, f: FileEntry): void => {
    e.preventDefault()
    e.stopPropagation()
    setSelected(f.path)
    const dir = f.isDir ? f.path : parentOf(f.path)
    const items: MenuItem[] = [
      { type: 'header', label: f.name },
      ...(f.isDir
        ? [{ label: '打开此文件夹', icon: '📂', onClick: () => navigate(f.path) } as MenuItem]
        : [{ label: '编辑', icon: '✎', onClick: () => props.onOpenFile(f.path) } as MenuItem]),
      cdItem(dir),
      { type: 'separator' },
      { label: '复制路径', icon: '⧉', onClick: () => copy(f.path, '路径') },
      { label: '复制文件名', onClick: () => copy(f.name, '文件名') },
      { type: 'separator' },
      { label: '重命名…', onClick: () => void rename(f) },
      { label: '新建文件夹…', onClick: () => void mkdirIn(dir) },
      { label: '删除…', danger: true, onClick: () => void remove(f) },
      { type: 'separator' },
      { label: '刷新', onClick: () => void load(dir, true) }
    ]
    setMenu({ x: e.clientX, y: e.clientY, items })
  }

  const blankMenu = (e: React.MouseEvent): void => {
    e.preventDefault()
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        cdItem(root),
        { label: '复制当前路径', icon: '⧉', onClick: () => copy(root, '路径') },
        { label: '新建文件夹…', onClick: () => void mkdirIn(root) },
        { type: 'separator' },
        { label: '显示隐藏文件', checked: showHidden, onClick: () => setShowHidden(!showHidden) },
        { label: '刷新', onClick: refreshAll }
      ]
    })
  }

  if (!connId) {
    return (
      <div className="rtree">
        <div className="rtree-empty">
          打开一个 SSH 标签页后，这里会显示服务器上的文件
          <div className="small">终端里 cd 到哪里，这里就跟到哪里</div>
        </div>
      </div>
    )
  }

  const renderList = (dir: string, depth: number): React.ReactNode => {
    const l = lists[dir]
    if (!l || l === 'loading')
      return (
        <div className="rtree-note" style={{ paddingLeft: 10 + depth * 14 }}>
          加载中…
        </div>
      )
    if (!Array.isArray(l))
      return (
        <div className="rtree-note error" style={{ paddingLeft: 10 + depth * 14 }} title={l.error}>
          {l.error}
        </div>
      )
    const items = showHidden ? l : l.filter((f) => !f.name.startsWith('.'))
    if (!items.length)
      return (
        <div className="rtree-note" style={{ paddingLeft: 10 + depth * 14 }}>
          （空）
        </div>
      )
    return items.map((f) => {
      const kind = fileKind(f)
      const open = f.isDir && expanded.has(f.path)
      return (
        <div key={f.path}>
          <div
            className={'rtree-row' + (selected === f.path ? ' selected' : '') + (dropTarget === f.path ? ' drop' : '') + (f.name.startsWith('.') ? ' hidden-file' : '')}
            style={{ paddingLeft: 6 + depth * 14 }}
            title={f.path}
            data-tree-path={f.path}
            onClick={() => {
              setSelected(f.path)
              if (f.isDir) toggle(f.path)
            }}
            onDoubleClick={() => (f.isDir ? navigate(f.path) : props.onOpenFile(f.path))}
            onContextMenu={(e) => entryMenu(e, f)}
            onDragOver={f.isDir ? (e) => dragOver(e, f.path) : undefined}
            onDragLeave={f.isDir ? () => setDropTarget(null) : undefined}
            onDrop={f.isDir ? (e) => upload(e, f.path) : undefined}
          >
            <span className={'rtree-arrow' + (f.isDir ? '' : ' none') + (open ? ' open' : '')}>
              <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
                <path d="M2.5 1.2 5.8 4 2.5 6.8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </span>
            <span className="rtree-icon">{FILE_ICONS[kind]}</span>
            <span className={'rtree-name fname k-' + kind}>{f.name}</span>
          </div>
          {open && renderList(f.path, depth + 1)}
        </div>
      )
    })
  }

  const crumbs = root === '/' ? [''] : root.split('/')
  const following = follow && props.syncEnabled && !!cwd

  return (
    <div className="rtree" data-remote-tree>
      <div className="rtree-bar">
        <button className="icon-btn" title="上一级" disabled={root === '/'} onClick={() => navigate(parentOf(root))}>
          ↑
        </button>
        <button className="icon-btn" title="回到主目录" onClick={() => navigate(props.homeDir ?? '/')}>
          ⌂
        </button>
        <button className="icon-btn" title="刷新" onClick={refreshAll}>
          ⟳
        </button>
        <span className="grow" />
        <button
          className={'rtree-follow' + (following ? ' on' : '')}
          disabled={!props.syncEnabled || !cwd}
          title={
            !props.syncEnabled
              ? '目录同步已在设置中关闭'
              : !cwd
                ? '这个终端暂时无法同步目录（只支持 bash / zsh）'
                : following
                  ? '正在跟随终端的当前目录，点击停止跟随'
                  : '点击跟随终端的当前目录'
          }
          onClick={() => {
            if (following) setFollow(false)
            else {
              setFollow(true)
              if (cwd) setRoot(cwd)
            }
          }}
          data-tree-follow
        >
          <i />
          跟随终端
        </button>
      </div>
      <div className="rtree-crumbs" title={root} data-tree-root={root}>
        {crumbs.map((c, i) => {
          const p = i === 0 ? '/' : crumbs.slice(0, i + 1).join('/')
          return (
            <span key={i}>
              <button className="crumb" onClick={() => navigate(p)}>
                {i === 0 ? '/' : c}
              </button>
              {i > 0 && i < crumbs.length - 1 && <span className="crumb-sep">/</span>}
            </span>
          )
        })}
      </div>
      <div
        className={'rtree-list' + (dropTarget === root ? ' drop' : '')}
        onContextMenu={blankMenu}
        onDragOver={(e) => dragOver(e, root)}
        onDragLeave={(e) => e.currentTarget === e.target && setDropTarget(null)}
        onDrop={(e) => upload(e, root)}
      >
        {renderList(root, 0)}
      </div>
      <div className="rtree-foot muted small">双击文件夹进入 · 双击文件编辑 · 拖入文件上传</div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}
