import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { WebglAddon } from '@xterm/addon-webgl'
import { ClipboardAddon } from '@xterm/addon-clipboard'
import { ImageAddon } from '@xterm/addon-image'
import { LigaturesAddon } from '@xterm/addon-ligatures'
import type { ITheme } from '@xterm/xterm'
import type { AppSettings, ConnectRequest, ConnectResult } from '../../../shared/types'
import { bindConnection, onCommand, onTermInput } from '../bus'
import { classifySelection, errMsg, shellQuote, type Selected } from '../util'
import { runAppCommand } from '../keybindings'
import { OutputHighlighter, buildMatcher } from '../highlight'
import { ContextMenu, type MenuItem } from './ContextMenu'
import { Modal } from './Modal'
import { IS_MAC, k } from '../keys'

export type ConnStatus = 'connecting' | 'connected' | 'closed' | 'error'

/** 需要提醒用户的事件 */
export type AttentionKind = 'bell' | 'command' | 'osc'

export interface TerminalViewProps {
  /** 所在标签页处于前台，且本面板是该标签页中聚焦的面板 */
  active: boolean
  visible: boolean
  /** 点击或聚焦本面板 */
  onFocus?: () => void
  /** 响铃、长命令完成、服务器发来的通知 */
  onAttention?: (kind: AttentionKind, message: string) => void
  title: string
  settings: AppSettings
  theme: ITheme
  /** 每次（重新）连接前调用，返回 null 表示用户取消 */
  prepare: (retryAuth: boolean) => Promise<Omit<ConnectRequest, 'cols' | 'rows'> | null>
  onStatus: (status: ConnStatus, info?: ConnectResult, error?: string) => void
  /** 用选中的地址快速连接（user@host / IP） */
  onQuickConnect?: (target: string) => void
  /** 终端当前目录变化（OSC 7） */
  onCwd?: (path: string) => void
}

const READY = '\x1b]1337;SSHubReady\x07'
/** 让 shell 在每次显示提示符前报告当前目录（OSC 7），只对本次登录生效，不改服务器上的任何文件 */
const HOOKS: Record<string, string> = {
  bash: `__sshub_cwd(){ printf '\\e]7;file://%s%s\\a' "$HOSTNAME" "$PWD"; }; PROMPT_COMMAND="__sshub_cwd\${PROMPT_COMMAND:+;$PROMPT_COMMAND}"; printf '\\e]1337;SSHubReady\\a'`,
  zsh: `__sshub_cwd(){ printf '\\e]7;file://%s%s\\a' "$HOST" "$PWD" }; autoload -Uz add-zsh-hook && add-zsh-hook precmd __sshub_cwd; printf '\\e]1337;SSHubReady\\a'`
}

interface SyncState {
  phase: 'idle' | 'wait' | 'hide'
  kind?: string
  buf: string
  decoder?: TextDecoder
  quiet?: number
  giveUp?: number
}

/** 选中区域用更醒目的蓝色（覆盖配色方案里较淡的选区颜色） */
function withSelection(theme: ITheme): ITheme {
  const bg = theme.background ?? '#000000'
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i.exec(bg)
  const lum = m ? (0.299 * parseInt(m[1], 16) + 0.587 * parseInt(m[2], 16) + 0.114 * parseInt(m[3], 16)) / 255 : 0
  return lum > 0.5
    ? { ...theme, selectionBackground: '#2f6fe44d', selectionInactiveBackground: '#2f6fe426' }
    : { ...theme, selectionBackground: '#4f8cff66', selectionInactiveBackground: '#4f8cff33' }
}

const FIND_OPTS = {
  decorations: { matchOverviewRuler: '#e5c07b', activeMatchColorOverviewRuler: '#f07178', matchBackground: '#5a4a1a', activeMatchBackground: '#8a5a1a' }
}

export function TerminalView(props: TerminalViewProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const connIdRef = useRef<string | null>(null)
  const statusRef = useRef<ConnStatus>('connecting')
  const unbindRef = useRef<(() => void) | null>(null)
  const propsRef = useRef(props)
  propsRef.current = props
  const [findOpen, setFindOpen] = useState(false)
  const [findText, setFindText] = useState('')
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  /** 选中文字后的浮动工具条 */
  const [selBar, setSelBar] = useState<{ x: number; y: number; below: boolean; sel: Selected; text: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const copiedTimer = useRef<number | undefined>(undefined)
  const wrapRef = useRef<HTMLDivElement>(null)
  /** 每次右键 +1：右键之后不再弹出之前排队的选区工具条 */
  const ctxSeq = useRef(0)
  /** 输出关键词高亮 */
  const hlRef = useRef<OutputHighlighter | null>(null)
  const syncRef = useRef<SyncState>({ phase: 'idle', buf: '' })
  const osc7Ref = useRef(false)
  const hlKey = useRef('')
  const [pasteAsk, setPasteAsk] = useState<string | null>(null)
  const [overlay, setOverlay] = useState<string | null>(null)
  const webglRef = useRef<WebglAddon | null>(null)
  const imageRef = useRef<ImageAddon | null>(null)
  const ligRef = useRef<LigaturesAddon | null>(null)
  const sizeRef = useRef<{ cols: number; rows: number } | null>(null)
  const overlayTimer = useRef<number | undefined>(undefined)
  const settingsRef = useRef(props.settings)
  settingsRef.current = props.settings

  /** 粘贴：多行内容且远程程序没开括号粘贴模式时，先确认 */
  const pasteText = (text: string): void => {
    const term = termRef.current
    if (!term || !text) return
    if (settingsRef.current.pasteProtection && /[\r\n]/.test(text) && !term.modes.bracketedPasteMode) {
      setPasteAsk(text)
      return
    }
    term.paste(text)
  }
  const pasteFromClipboard = (): void => {
    void navigator.clipboard.readText().then(pasteText)
  }

  /** 复制并在终端底部短暂提示 */
  const copyText = (text: string, label = '已复制'): void => {
    if (!text) return
    void window.api.ui.copyText(text)
    const n = [...text].length
    setCopied(`✓ ${label} ${n} 个字符${text.includes('\n') ? `（${text.split('\n').length} 行）` : ''}`)
    window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied(null), 1400)
  }

  /** 把文字直接发送到终端（相当于粘贴，但不经过剪贴板） */
  const sendText = (text: string): void => {
    pasteText(text)
    termRef.current?.focus()
  }

  const findInTerminal = (text: string): void => {
    setFindText(text)
    setFindOpen(true)
    setTimeout(() => searchRef.current?.findNext(text, FIND_OPTS), 0)
  }

  const webSearch = (text: string): void =>
    void window.api.app.openUrl('https://www.bing.com/search?q=' + encodeURIComponent(text.trim().slice(0, 200)))

  /** 针对选中内容类型的操作（链接 / 路径 / 地址） */
  const smartActions = (sel: Selected): MenuItem[] => {
    if (sel.kind === 'url') return [{ label: '打开链接', icon: '↗', hint: sel.value.replace(/^https?:\/\//, '').slice(0, 28), onClick: () => void window.api.app.openUrl(sel.value) }]
    if (sel.kind === 'path')
      return [
        { label: 'cd 到这个目录', icon: '📂', hint: sel.value.slice(-28), onClick: () => sendText(`cd ${shellQuote(sel.value)}\r`) },
        { label: '用 less 查看', icon: '📄', onClick: () => sendText(`less ${shellQuote(sel.value)}\r`) },
        { label: '用 vim 编辑', icon: '✎', onClick: () => sendText(`vim ${shellQuote(sel.value)}\r`) }
      ]
    if (sel.kind === 'host' && props.onQuickConnect) {
      const v = sel.value
      const target = v.includes('@') ? v : 'root@' + v
      return [
        { label: `连接 ${target}`, icon: '▶', onClick: () => props.onQuickConnect?.(target) },
        { label: `ping ${v.replace(/^.*@/, '').replace(/:\d+$/, '')}`, icon: '◎', onClick: () => sendText(`ping -c 4 ${v.replace(/^.*@/, '').replace(/:\d+$/, '')}\r`) }
      ]
    }
    return []
  }

  /** GPU 渲染：WebGL 不可用或上下文丢失时自动退回普通渲染 */
  const applyRenderer = (gpu: boolean): void => {
    const term = termRef.current
    if (!term) return
    if (gpu && !webglRef.current) {
      try {
        const addon = new WebglAddon()
        addon.onContextLoss(() => {
          addon.dispose()
          webglRef.current = null
        })
        term.loadAddon(addon)
        webglRef.current = addon
      } catch {
        webglRef.current = null
      }
    } else if (!gpu && webglRef.current) {
      webglRef.current.dispose()
      webglRef.current = null
    }
  }

  /** 终端内图片（Sixel / iTerm2 图片协议） */
  const applyImages = (on: boolean): void => {
    const term = termRef.current
    if (!term) return
    if (on && !imageRef.current) {
      try {
        const addon = new ImageAddon({ sixelSupport: true, iipSupport: true, storageLimit: 64, pixelLimit: 16777216 })
        term.loadAddon(addon)
        imageRef.current = addon
      } catch {
        imageRef.current = null
      }
    } else if (!on && imageRef.current) {
      imageRef.current.dispose()
      imageRef.current = null
    }
  }

  /** 连字：需要在 WebGL 渲染器之前加载，所以切换时先卸下 WebGL 再装回去 */
  const applyLigatures = (on: boolean): void => {
    const term = termRef.current
    if (!term || on === !!ligRef.current) return
    const hadGpu = !!webglRef.current
    if (hadGpu) applyRenderer(false)
    if (on) {
      try {
        const addon = new LigaturesAddon()
        term.loadAddon(addon)
        ligRef.current = addon
      } catch {
        ligRef.current = null
      }
    } else {
      ligRef.current?.dispose()
      ligRef.current = null
    }
    if (hadGpu) applyRenderer(true)
  }

  const showSize = (cols: number, rows: number): void => {
    const prev = sizeRef.current
    sizeRef.current = { cols, rows }
    // 首次布局不提示，之后尺寸变化才显示（与 Ghostty 的 after-first 一致）
    if (!prev || (prev.cols === cols && prev.rows === rows) || !settingsRef.current.resizeOverlay) return
    setOverlay(`${cols} × ${rows}`)
    window.clearTimeout(overlayTimer.current)
    overlayTimer.current = window.setTimeout(() => setOverlay(null), 900)
  }

  const saveOutput = async (): Promise<void> => {
    const term = termRef.current
    if (!term) return
    const buf = term.buffer.active
    const lines: string[] = []
    for (let i = 0; i < buf.length; i++) {
      const line = buf.getLine(i)
      if (!line) continue
      // 软换行的行拼接回同一行
      if (line.isWrapped && lines.length) lines[lines.length - 1] += line.translateToString(true)
      else lines.push(line.translateToString(true))
    }
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
    const d = new Date()
    const p = (x: number): string => String(x).padStart(2, '0')
    const stamp = `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
    const name = `${propsRef.current.title.replace(/[\\/:*?"<>|]/g, '_')}-${stamp}.txt`
    await window.api.ui.saveText(name, lines.join('\n') + '\n')
  }

  const setStatus = (s: ConnStatus, info?: ConnectResult, err?: string): void => {
    statusRef.current = s
    propsRef.current.onStatus(s, info, err)
  }

  const doFit = (): void => {
    const el = hostRef.current
    const term = termRef.current
    if (!el || !term || el.clientWidth < 20 || el.clientHeight < 20) return
    try {
      fitRef.current?.fit()
    } catch {
      return
    }
    if (connIdRef.current) window.api.ssh.resize(connIdRef.current, term.cols, term.rows)
    showSize(term.cols, term.rows)
  }

  const connect = async (retryAuth = false): Promise<void> => {
    const term = termRef.current!
    setStatus('connecting')
    const req = await propsRef.current.prepare(retryAuth)
    if (!req) {
      term.writeln('\r\n\x1b[33m已取消连接。按 Enter 重新连接。\x1b[0m')
      setStatus('closed')
      return
    }
    term.writeln(`\x1b[90m正在连接…\x1b[0m`)
    try {
      const res = await window.api.ssh.connect({ ...req, cols: term.cols, rows: term.rows })
      connIdRef.current = res.connId
      unbindRef.current?.()
      unbindRef.current = bindConnection(res.connId, {
        data: (d) => {
          const sy = syncRef.current
          if (sy.phase === 'hide') {
            // 注入目录同步命令期间：隐藏命令回显，直到收到完成标记
            sy.buf += typeof d === 'string' ? d : sy.decoder!.decode(d, { stream: true })
            const i = sy.buf.indexOf(READY)
            if (i < 0) return
            const rest = sy.buf.slice(i + READY.length)
            endSync()
            writeOut('\r\x1b[2K' + rest)
            return
          }
          if (sy.phase === 'wait') armQuiet()
          writeOut(d)
        },
        close: () => {
          endSync()
          connIdRef.current = null
          term.writeln('\r\n\x1b[33m[连接已断开] 按 Enter 重新连接。\x1b[0m')
          setStatus('closed')
        },
        error: (msg) => term.writeln(`\r\n\x1b[31m${msg}\x1b[0m`)
      })
      setStatus('connected', res)
      doFit()
      term.focus()
      startSync(res.connId)
    } catch (e) {
      const msg = errMsg(e)
      term.writeln(`\x1b[31m连接失败：${msg}\x1b[0m`)
      term.writeln('\x1b[33m按 Enter 重新连接。\x1b[0m')
      authFailedRef.current = /认证失败/.test(msg)
      setStatus('error', undefined, msg)
    }
  }
  const authFailedRef = useRef(false)

  const writeOut = (d: Uint8Array | string): void => {
    const h = hlRef.current
    termRef.current?.write(h?.enabled ? h.process(d) : d)
  }

  // ---- 目录同步：登录后提示符安静下来、用户还没输入时，悄悄注入一个提示符钩子 ----
  const endSync = (): void => {
    const sy = syncRef.current
    window.clearTimeout(sy.quiet)
    window.clearTimeout(sy.giveUp)
    syncRef.current = { phase: 'idle', buf: '' }
  }
  const startSync = (connId: string): void => {
    endSync()
    osc7Ref.current = false
    if (!settingsRef.current.syncTerminalDir || !propsRef.current.onCwd) return
    const sy: SyncState = { phase: 'wait', buf: '' }
    syncRef.current = sy
    // 最多等 10 秒，还没出现提示符就放弃
    sy.giveUp = window.setTimeout(() => sy.phase === 'wait' && endSync(), 10000)
    void window.api.ssh
      .shellKind(connId)
      .catch(() => '')
      .then((kind) => {
        if (syncRef.current !== sy) return
        sy.kind = kind
        if (!HOOKS[kind]) endSync()
        else armQuiet()
      })
  }
  const armQuiet = (): void => {
    const sy = syncRef.current
    window.clearTimeout(sy.quiet)
    sy.quiet = window.setTimeout(() => {
      const term = termRef.current
      const id = connIdRef.current
      if (syncRef.current !== sy || sy.phase !== 'wait' || !sy.kind || !term || !id) return
      const b = term.buffer.active
      const line = b.getLine(b.baseY + b.cursorY)?.translateToString(true).trimEnd() ?? ''
      // 服务器自己已经在报告目录，或者光标所在行不像提示符（例如还在显示欢迎信息、要求输入），都不注入
      if (osc7Ref.current) return endSync()
      if (b.type !== 'normal' || !/[$#%>❯➜»]$/.test(line)) return
      sy.phase = 'hide'
      sy.decoder = new TextDecoder()
      window.clearTimeout(sy.giveUp)
      // 2.5 秒内没收到完成标记：把隐藏的输出原样显示出来
      sy.giveUp = window.setTimeout(() => {
        if (syncRef.current !== sy) return
        const buf = sy.buf
        endSync()
        if (buf) writeOut(buf)
      }, 2500)
      // 开头加空格：在默认配置下不进入命令历史
      window.api.ssh.write(id, ' ' + HOOKS[sy.kind] + '\r')
    }, 700)
  }

  useEffect(() => {
    const st = props.settings
    const term = new Terminal({
      fontFamily: st.fontFamily,
      fontSize: st.fontSize,
      lineHeight: st.lineHeight,
      cursorStyle: st.cursorStyle,
      cursorBlink: st.cursorBlink,
      scrollback: st.scrollback,
      minimumContrastRatio: st.minimumContrast,
      macOptionIsMeta: st.optionAsAlt,
      allowProposedApi: true,
      // 半透明背景需要；对性能影响很小
      allowTransparency: true,
      macOptionClickForcesSelection: true,
      theme: withSelection(props.theme)
    })
    const fit = new FitAddon()
    const search = new SearchAddon()
    const unicode = new Unicode11Addon()
    term.loadAddon(fit)
    term.loadAddon(search)
    term.loadAddon(unicode)
    // 链接：按住 ⌘（Windows / Linux 按 Ctrl）点击才打开，避免选择文字时误触
    term.loadAddon(
      new WebLinksAddon((e, uri) => {
        if (IS_MAC ? e.metaKey : e.ctrlKey) void window.api.app.openUrl(uri)
      }, { hover: (e, text) => {
        const el = e.target as HTMLElement | null
        if (el) el.title = `${IS_MAC ? '⌘' : 'Ctrl'}+点击打开 ${text}`
      }, leave: (e) => {
        const el = e.target as HTMLElement | null
        if (el) el.removeAttribute('title')
      } })
    )
    // OSC 52：允许服务器程序（vim / tmux）写入本机剪贴板；读取一律拒绝
    term.loadAddon(
      new ClipboardAddon(undefined, {
        readText: () => '',
        writeText: (_sel, text) => {
          if (settingsRef.current.osc52Write && text) void window.api.ui.copyText(text)
        }
      })
    )
    term.unicode.activeVersion = '11'
    // Windows / Linux：有选中文字时 Ctrl+C 复制（否则照常发送中断），Ctrl+V 粘贴
    if (!IS_MAC) {
      term.attachCustomKeyEventHandler((e) => {
        if (e.type !== 'keydown' || !e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return true
        if (e.code === 'KeyC' && term.hasSelection()) {
          copyText(term.getSelection())
          term.clearSelection()
          e.preventDefault()
          return false
        }
        // 交给浏览器触发原生粘贴事件，走下面的粘贴保护
        if (e.code === 'KeyV') return false
        return true
      })
    }
    termRef.current = term
    hlRef.current = new OutputHighlighter(buildMatcher(st), (s) => term.write(s))
    hlKey.current = JSON.stringify([st.outputHighlight, st.highlightCategories, st.customHighlights])
    fitRef.current = fit
    searchRef.current = search
    term.open(hostRef.current!)
    applyLigatures(st.fontLigatures)
    applyRenderer(st.gpuRendering)
    applyImages(st.terminalImages)
    doFit()

    // 选中即复制
    let selTimer: number | undefined
    term.onSelectionChange(() => {
      if (!settingsRef.current.copyOnSelect) return
      window.clearTimeout(selTimer)
      selTimer = window.setTimeout(() => {
        const text = term.getSelection()
        if (text) void window.api.ui.copyText(text)
      }, 120)
    })

    // 选中文字后显示浮动工具条（松开鼠标时）
    const hideBar = (): void => setSelBar((b) => (b ? null : b))
    term.onSelectionChange(() => {
      if (!term.hasSelection()) hideBar()
    })
    term.onScroll(hideBar)
    const onMouseUp = (e: MouseEvent): void => {
      if (e.button !== 0) return
      const seq = ctxSeq.current
      setTimeout(() => {
        if (seq !== ctxSeq.current) return
        const text = term.getSelection()
        const wrap = wrapRef.current
        if (!text.trim() || !wrap || !settingsRef.current.selectionToolbar) return
        const r = wrap.getBoundingClientRect()
        const x = Math.max(8, Math.min(e.clientX - r.left, r.width - 8))
        const yTop = e.clientY - r.top
        const below = yTop < 56
        setSelBar({ x, y: below ? yTop + 18 : yTop - 14, below, sel: classifySelection(text), text })
      }, 0)
    }
    const onMouseDown = (e: MouseEvent): void => {
      if (e.button === 0) hideBar()
    }
    // ⌘C / 编辑菜单复制时也给出提示
    const onCopy = (): void => {
      const t = term.getSelection()
      if (t) setTimeout(() => copyText(t), 0)
    }
    hostRef.current!.addEventListener('copy', onCopy)
    hostRef.current!.addEventListener('mouseup', onMouseUp)
    hostRef.current!.addEventListener('mousedown', onMouseDown)

    /* ---------- 提醒：响铃 / 长命令完成 / OSC 通知 ---------- */
    const attention = (kind: AttentionKind, msg: string): void => propsRef.current.onAttention?.(kind, msg)
    term.onBell(() => {
      if (settingsRef.current.bellNotify) attention('bell', '终端响铃')
    })
    // OSC 9（iTerm2 通知；9;4 是进度条，忽略）与 OSC 777;notify;标题;内容
    term.parser.registerOscHandler(9, (data) => {
      if (!/^\d+;/.test(data) && data.trim()) attention('osc', data.trim())
      return true
    })
    term.parser.registerOscHandler(777, (data) => {
      const [kind, title, ...body] = data.split(';')
      if (kind === 'notify') attention('osc', [title, body.join(';')].filter(Boolean).join('：'))
      return true
    })
    // 命令完成检测：优先使用 OSC 133（服务器 shell 集成），否则根据命令提示符推断
    const cmd = { start: 0, text: '', osc133: false }
    /** 本地记录的键入内容：回显还没到达时用它作为命令文本 */
    let typed = ''
    const formatDuration = (ms: number): string => {
      const sec = Math.round(ms / 1000)
      return sec < 60 ? `${sec} 秒` : `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`
    }
    const finishCommand = (exitCode?: number): void => {
      if (!cmd.start) return
      const took = Date.now() - cmd.start
      const text = cmd.text
      cmd.start = 0
      const st = settingsRef.current
      if (st.notifyOnCommandFinish === 'never' || took < st.notifyAfterSeconds * 1000) return
      const status = exitCode === undefined ? '已完成' : exitCode === 0 ? '执行成功' : `执行失败（退出码 ${exitCode}）`
      attention('command', `${text ? `「${text}」` : '命令'}${status}，用时 ${formatDuration(took)}`)
    }
    term.parser.registerOscHandler(7, (data) => {
      const m = /^file:\/\/[^/]*(\/.*)$/.exec(data)
      if (m) {
        let path = m[1]
        try {
          path = decodeURIComponent(path)
        } catch {
          /* 路径里有 % 时保持原样 */
        }
        osc7Ref.current = true
        propsRef.current.onCwd?.(path)
      }
      return true
    })
    term.parser.registerOscHandler(1337, (data) => data === 'SSHubReady')
    term.parser.registerOscHandler(133, (data) => {
      cmd.osc133 = true
      if (data.startsWith('C')) {
        cmd.start = Date.now()
        cmd.text = currentLine().replace(/^.*?[$#%>❯➜]\s/, '').trim().slice(0, 80)
      } else if (data.startsWith('D')) {
        const code = Number(data.split(';')[1])
        finishCommand(Number.isFinite(code) ? code : undefined)
      }
      return true
    })
    const currentLine = (): string => {
      const b = term.buffer.active
      return b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? ''
    }
    const PROMPT_END = /[$#%>❯➜»]$/
    let quietTimer: number | undefined
    term.onWriteParsed(() => {
      if (!cmd.start || cmd.osc133) return
      window.clearTimeout(quietTimer)
      // 输出停下来 400ms 后，光标所在行看起来像命令提示符 → 认为命令结束
      quietTimer = window.setTimeout(() => {
        if (term.buffer.active.type === 'normal' && PROMPT_END.test(currentLine().trimEnd())) finishCommand()
      }, 400)
    })

    // 拦截粘贴（⌘V / 编辑菜单），在 xterm 处理之前做安全检查
    const onPaste = (e: ClipboardEvent): void => {
      const text = e.clipboardData?.getData('text/plain') ?? ''
      e.preventDefault()
      e.stopImmediatePropagation()
      pasteText(text)
    }
    const hostEl = hostRef.current!
    hostEl.addEventListener('paste', onPaste, true)

    term.onData((d) => {
      hideBar()
      // 用户已经开始输入：不再注入目录同步
      if (syncRef.current.phase === 'wait') endSync()
      const id = connIdRef.current
      // 在提示符处按下回车：记录命令开始（全屏程序如 vim 中按回车不算）
      if (d.includes('\r') && !cmd.osc133 && term.buffer.active.type === 'normal') {
        const line = currentLine()
        if (PROMPT_END.test(line.replace(/\s+\S.*$/, '').trimEnd()) || /[$#%>❯➜»]\s/.test(line)) {
          cmd.start = Date.now()
          const fromLine = /[$#%>❯➜»]\s/.test(line) ? line.replace(/^.*?[$#%>❯➜»]\s/, '').trim() : ''
          const local = (typed + d.split('\r')[0]).trim()
          // 回显可能还没完全到达：本地记录更完整时用本地记录（用 ↑ 调出历史命令时本地记录为空，用屏幕上的）
          cmd.text = (local.startsWith(fromLine) && local.length > fromLine.length ? local : fromLine || local).slice(0, 80)
        }
      }
      if (d.includes('\r') || d === '\x03') typed = ''
      else if (d === '\x7f') typed = typed.slice(0, -1)
      else if (!d.startsWith('\x1b')) typed += d.replace(/[\x00-\x1f]/g, '')
      if (id && statusRef.current === 'connected') window.api.ssh.write(id, d)
      else if ((statusRef.current === 'closed' || statusRef.current === 'error') && d === '\r') {
        void connect(authFailedRef.current)
      }
    })

    const ro = new ResizeObserver(() => doFit())
    ro.observe(hostRef.current!)
    void connect()

    return () => {
      ro.disconnect()
      hostEl.removeEventListener('paste', onPaste, true)
      hostEl.removeEventListener('mouseup', onMouseUp)
      hostEl.removeEventListener('copy', onCopy)
      hostEl.removeEventListener('mousedown', onMouseDown)
      window.clearTimeout(copiedTimer.current)
      hlRef.current?.dispose()
      window.clearTimeout(quietTimer)
      window.clearTimeout(overlayTimer.current)
      unbindRef.current?.()
      if (connIdRef.current) void window.api.ssh.disconnect(connIdRef.current)
      term.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = withSelection(props.theme)
  }, [props.theme])

  // 设置变化时实时生效
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    const st = props.settings
    const o = term.options
    if (o.fontFamily !== st.fontFamily) o.fontFamily = st.fontFamily
    if (o.fontSize !== st.fontSize) o.fontSize = st.fontSize
    if (o.lineHeight !== st.lineHeight) o.lineHeight = st.lineHeight
    if (o.cursorStyle !== st.cursorStyle) o.cursorStyle = st.cursorStyle
    if (o.cursorBlink !== st.cursorBlink) o.cursorBlink = st.cursorBlink
    if (o.scrollback !== st.scrollback) o.scrollback = st.scrollback
    if (o.minimumContrastRatio !== st.minimumContrast) o.minimumContrastRatio = st.minimumContrast
    if (o.macOptionIsMeta !== st.optionAsAlt) o.macOptionIsMeta = st.optionAsAlt
    applyLigatures(st.fontLigatures)
    applyRenderer(st.gpuRendering)
    applyImages(st.terminalImages)
    const key = JSON.stringify([st.outputHighlight, st.highlightCategories, st.customHighlights])
    if (key !== hlKey.current) {
      hlKey.current = key
      hlRef.current?.setMatcher(buildMatcher(st))
    }
    doFit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.settings])

  useEffect(() => {
    if (props.visible) {
      requestAnimationFrame(() => {
        doFit()
        if (props.active) termRef.current?.focus()
      })
    }
  }, [props.visible, props.active])

  useEffect(
    () =>
      onTermInput((text) => {
        const id = connIdRef.current
        if (!propsRef.current.active || !id || statusRef.current !== 'connected') return
        window.api.ssh.write(id, text)
        termRef.current?.focus()
      }),
    []
  )
  useEffect(
    () =>
      onCommand((cmd) => {
        if (!propsRef.current.active || !propsRef.current.visible) return
        if (cmd === 'clear') termRef.current?.clear()
        if (cmd === 'find') setFindOpen(true)
        if (cmd === 'save-output') void saveOutput()
        if (cmd === 'term-copy') {
          const text = termRef.current?.getSelection()
          if (text) copyText(text)
        }
        if (cmd === 'term-paste') pasteFromClipboard()
      }),
    []
  )

  const findNext = (back = false): void => {
    if (!findText) return
    if (back) searchRef.current?.findPrevious(findText, FIND_OPTS)
    else searchRef.current?.findNext(findText, FIND_OPTS)
  }

  const reconnect = (): void => {
    if (connIdRef.current) void window.api.ssh.disconnect(connIdRef.current)
    connIdRef.current = null
    setTimeout(() => void connect(), 200)
  }

  /** 右键菜单：根据是否选中了文字、选中的是什么，给出不同的操作 */
  const buildMenu = (): MenuItem[] => {
    const term = termRef.current
    const text = term?.getSelection() ?? ''
    const has = !!text
    const sel = classifySelection(text)
    const short = text.trim().replace(/\s+/g, ' ')
    const preview = short.length > 18 ? short.slice(0, 18) + '…' : short
    const multi = text.includes('\n')
    const items: MenuItem[] = []
    if (has) items.push({ type: 'header', label: `已选中 ${[...text].length} 个字符${multi ? ` · ${text.split('\n').length} 行` : ''}` })
    items.push(
      { label: '复制', icon: '⧉', hint: IS_MAC ? '⌘C' : k('term-copy'), disabled: !has, onClick: () => copyText(text) },
      ...(multi
        ? ([{ label: '复制为单行', onClick: () => copyText(text.split('\n').map((l) => l.trim()).filter(Boolean).join(' '), '已复制（单行）') }] as MenuItem[])
        : []),
      { label: '粘贴', icon: '📋', hint: IS_MAC ? '⌘V' : k('term-paste'), onClick: pasteFromClipboard },
      ...(has ? ([{ label: '粘贴选中内容', icon: '↵', hint: '不经过剪贴板', onClick: () => sendText(text) }] as MenuItem[]) : [])
    )
    const smart = has ? smartActions(sel) : []
    if (smart.length) items.push({ type: 'separator' }, ...smart)
    if (has && !multi && short)
      items.push(
        { type: 'separator' },
        { label: `在终端中查找「${preview}」`, icon: '🔍', onClick: () => findInTerminal(short) },
        { label: `在浏览器中搜索「${preview}」`, icon: '🌐', onClick: () => webSearch(short) }
      )
    items.push(
      { type: 'separator' },
      { label: '全选', hint: IS_MAC ? '⌘A' : '', onClick: () => term?.selectAll() },
      { label: '查找…', icon: '🔍', hint: k('find'), onClick: () => setFindOpen(true) },
      { label: '清屏', hint: k('clear'), onClick: () => term?.clear() },
      { label: '将终端输出保存为文件…', hint: k('save-output'), onClick: () => void saveOutput() },
      { type: 'separator' },
      { label: '向右拆分', icon: '◫', hint: k('split-right'), onClick: () => runAppCommand('split-right') },
      { label: '向下拆分', icon: '⊟', hint: k('split-down'), onClick: () => runAppCommand('split-down') },
      { type: 'separator' },
      { label: '重新连接', icon: '↻', onClick: reconnect }
    )
    return items
  }

  /** 工具条上的按钮 */
  const barActions = (bar: NonNullable<typeof selBar>): { label: string; icon: string; title: string; run: () => void; primary?: boolean }[] => {
    const out: { label: string; icon: string; title: string; run: () => void; primary?: boolean }[] = [
      { label: '复制', icon: '⧉', title: '复制到剪贴板', run: () => copyText(bar.text), primary: true },
      { label: '粘贴', icon: '↵', title: '把选中的文字发送到终端（不经过剪贴板）', run: () => sendText(bar.text) }
    ]
    const smart = smartActions(bar.sel)[0]
    if (smart && smart.type !== 'separator' && smart.type !== 'header')
      out.push({ label: smart.label.replace(/ \S+@\S+$/, ''), icon: smart.icon ?? '', title: smart.label, run: () => smart.onClick?.() })
    if (!bar.text.includes('\n')) {
      out.push({ label: '查找', icon: '🔍', title: '在终端里查找这段文字', run: () => findInTerminal(bar.text.trim()) })
      out.push({ label: '搜索', icon: '🌐', title: '在浏览器中搜索', run: () => webSearch(bar.text) })
    }
    return out
  }

  return (
    <div
      ref={wrapRef}
      className="terminal-wrap"
      onMouseDown={() => props.onFocus?.()}
      onFocus={() => props.onFocus?.()}
      onContextMenu={(e) => {
        e.preventDefault()
        ctxSeq.current++
        setSelBar(null)
        if (props.settings.rightClick === 'paste' && !e.ctrlKey) pasteFromClipboard()
        else setMenu({ x: e.clientX, y: e.clientY, items: buildMenu() })
      }}
    >
      <div ref={hostRef} className="terminal-host" />
      {overlay && <div className="resize-overlay">{overlay}</div>}
      {pasteAsk !== null && (
        <PasteConfirm
          text={pasteAsk}
          onCancel={() => {
            setPasteAsk(null)
            termRef.current?.focus()
          }}
          onPaste={(t) => {
            setPasteAsk(null)
            termRef.current?.paste(t)
            termRef.current?.focus()
          }}
        />
      )}
      {findOpen && (
        <div className="find-bar">
          <input
            className="input"
            autoFocus
            placeholder="查找"
            value={findText}
            onChange={(e) => setFindText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') findNext(e.shiftKey)
              if (e.key === 'Escape') {
                setFindOpen(false)
                searchRef.current?.clearDecorations()
                termRef.current?.focus()
              }
            }}
          />
          <button onClick={() => findNext(true)}>↑</button>
          <button onClick={() => findNext(false)}>↓</button>
          <button
            onClick={() => {
              setFindOpen(false)
              searchRef.current?.clearDecorations()
              termRef.current?.focus()
            }}
          >
            ✕
          </button>
        </div>
      )}
      {selBar && (
        <div
          className={'sel-bar' + (selBar.below ? ' below' : '')}
          style={{ left: selBar.x, top: selBar.y }}
          onMouseDown={(e) => {
            e.preventDefault()
            e.stopPropagation()
          }}
          data-sel-bar
        >
          {barActions(selBar).map((a) => (
            <button
              key={a.label}
              className={a.primary ? 'primary' : ''}
              title={a.title}
              onClick={() => {
                a.run()
                setSelBar(null)
              }}
            >
              <span className="sel-icon">{a.icon}</span>
              {a.label}
            </button>
          ))}
        </div>
      )}
      {copied && <div className="copied-chip">{copied}</div>}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

/** 粘贴确认框：显示将要粘贴的内容，可以去掉末尾换行（避免立即执行） */
function PasteConfirm(props: { text: string; onCancel: () => void; onPaste: (text: string) => void }) {
  const lines = props.text.split(/\r\n|\r|\n/)
  const trailingNewline = /[\r\n]$/.test(props.text)
  const lineCount = trailingNewline ? lines.length - 1 : lines.length
  return (
    <Modal
      title="确认粘贴多行内容"
      width={560}
      onClose={props.onCancel}
      footer={
        <>
          <button onClick={props.onCancel}>取消</button>
          {trailingNewline && (
            <button onClick={() => props.onPaste(props.text.replace(/[\r\n]+$/, ''))}>去掉末尾换行后粘贴</button>
          )}
          <button className="primary" autoFocus onClick={() => props.onPaste(props.text)}>
            粘贴
          </button>
        </>
      }
    >
      <div className="warn-note small" style={{ marginTop: 0 }}>
        要粘贴的内容有 {lineCount} 行{trailingNewline ? '，且以换行结尾' : ''}。粘贴到终端后，每一行都可能被当作命令立即执行。
      </div>
      <pre className="paste-preview">{lines.slice(0, 30).join('\n')}{lines.length > 30 ? '\n…' : ''}</pre>
    </Modal>
  )
}
