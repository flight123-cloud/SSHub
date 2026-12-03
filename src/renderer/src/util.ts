import type { FtpSecurity, Protocol, QuickTarget } from '../../shared/types'

export function formatSize(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '-'
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let v = n / 1024
  let i = 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`
}

export function formatTime(ms: number): string {
  if (!ms) return '-'
  const d = new Date(ms)
  const p = (x: number): string => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

/**
 * 解析快速连接地址：
 *   user@host[:port]            → SSH
 *   ssh://… / sftp://…          → SSH
 *   ftp://[user[:pass]@]host[:port]   → FTP
 *   ftps://…                    → 显式 FTPS；ftpes:// 同义；ftps-implicit:// 隐式 FTPS
 */
export function parseQuick(input: string): QuickTarget | null {
  let s = input.trim().replace(/^ssh\s+/, '')
  let protocol: Protocol = 'ssh'
  let security: FtpSecurity = 'none'
  const scheme = s.match(/^([a-z-]+):\/\//i)
  if (scheme) {
    const sc = scheme[1].toLowerCase()
    s = s.slice(scheme[0].length).replace(/\/.*$/, '')
    if (sc === 'ssh' || sc === 'sftp') protocol = 'ssh'
    else if (sc === 'ftp') protocol = 'ftp'
    else if (sc === 'ftps' || sc === 'ftpes') {
      protocol = 'ftp'
      security = 'explicit'
    } else if (sc === 'ftps-implicit') {
      protocol = 'ftp'
      security = 'implicit'
    } else return null
  }
  const m = s.match(/^(?:([^@\s:]+)(?::([^@\s]*))?@)?(\[[^\]]+\]|[^:\s@/]+)(?::(\d+))?$/)
  if (!m) return null
  const defPort = protocol === 'ssh' ? 22 : security === 'implicit' ? 990 : 21
  const username = m[1] ? decodeURIComponent(m[1]) : protocol === 'ftp' ? 'anonymous' : 'root'
  return {
    protocol,
    ftp: protocol === 'ftp' ? { security, ignoreCert: false, anonymous: username === 'anonymous' } : undefined,
    username,
    password: m[2] ? decodeURIComponent(m[2]) : undefined,
    host: m[3].replace(/^\[|\]$/g, ''),
    port: m[4] ? Number(m[4]) : defPort
  }
}

export function posixJoin(dir: string, name: string): string {
  return dir.endsWith('/') ? dir + name : dir + '/' + name
}

export function posixParent(p: string): string {
  if (p === '/' || !p) return '/'
  const s = p.replace(/\/+$/, '')
  const i = s.lastIndexOf('/')
  return i <= 0 ? '/' : s.slice(0, i)
}

let seq = 0
export function uid(): string {
  return `${Date.now().toString(36)}-${(seq++).toString(36)}`
}

const TEXT_EXT = new Set(
  (
    'txt log md markdown rst csv tsv json jsonc json5 xml yaml yml toml ini cfg conf config properties env ' +
    'sh bash zsh fish ksh csh bat cmd ps1 py pyw rb pl pm php phtml js mjs cjs jsx ts tsx vue svelte ' +
    'html htm xhtml css scss sass less java kt kts scala groovy gradle c h cc cpp cxx hpp hh cs go rs swift m mm ' +
    'lua r sql psql dockerfile makefile mk cmake gitignore gitattributes editorconfig htaccess service socket timer ' +
    'tf hcl proto graphql gql nginx vhost crontab pem crt key pub csr ovpn rules lock tex srt vtt diff patch'
  ).split(' ')
)
const TEXT_NAMES = /^(\.?[a-z]*rc|\.profile|\.bash_profile|\.bash_logout|\.env(\..+)?|dockerfile|makefile|gemfile|rakefile|procfile|vagrantfile|jenkinsfile|readme|license|changelog|authors|hosts|crontab|fstab|passwd|group|shadow|sudoers|config|authorized_keys|known_hosts)$/i

/** 根据文件名判断是否适合直接用文本编辑器打开 */
export function isTextFile(name: string, size: number): boolean {
  if (size > 10 * 1024 * 1024) return false
  const lower = name.toLowerCase()
  if (TEXT_NAMES.test(lower)) return true
  const dot = lower.lastIndexOf('.')
  if (dot < 0) return size < 1024 * 1024
  const ext = lower.slice(dot + 1)
  return TEXT_EXT.has(ext) || /^(conf|log|txt|bak|old|orig|sample|dist|example)\.?\d*$/.test(ext)
}

/* ---------- 本地路径：同时支持 macOS / Linux（/）和 Windows（C:\、\\server\share） ---------- */
function isWinPath(p: string): boolean {
  return /^[a-zA-Z]:([\\/]|$)/.test(p) || p.startsWith('\\\\') || (p.includes('\\') && !p.startsWith('/'))
}

export function localJoin(dir: string, name: string): string {
  if (!dir) return name
  const sep = isWinPath(dir) ? '\\' : '/'
  return /[\\/]$/.test(dir) ? dir + name : dir + sep + name
}

/** 上级目录；已经是根目录（/、C:\、\\server\share）时返回自身 */
export function localParent(p: string): string {
  if (!isWinPath(p)) return posixParent(p)
  const drive = p.match(/^([a-zA-Z]:)[\\/]?$/)
  if (drive) return drive[1] + '\\'
  const uncRoot = p.match(/^(\\\\[^\\]+\\[^\\]+)\\?$/)
  if (uncRoot) return uncRoot[1] + '\\'
  const s = p.replace(/[\\/]+$/, '')
  const i = Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/'))
  if (i < 0) return p
  const parent = s.slice(0, i)
  if (/^[a-zA-Z]:$/.test(parent)) return parent + '\\'
  if (/^\\\\[^\\]+$/.test(parent)) return p // \\server 不是可浏览的目录
  return parent
}

export function localBase(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p
}

/** 终端中选中文字的类型，用于右键菜单 / 选区工具条给出对应操作 */
export type Selected =
  | { kind: 'url'; value: string }
  | { kind: 'path'; value: string }
  | { kind: 'host'; value: string }
  | { kind: 'text'; value: string }

export function classifySelection(raw: string): Selected {
  const t = raw.trim()
  if (!t || /[\r\n]/.test(t)) return { kind: 'text', value: raw }
  // 去掉常见的包裹符号：引号、括号、句末标点
  const v = t.replace(/^[\s'"`(<\[]+|[\s'"`)>\],;。，]+$/g, '')
  if (/^(https?|ftp):\/\/\S+$/i.test(v)) return { kind: 'url', value: v }
  // 路径（允许带 :行号，如编译错误里的 /src/app.c:42）
  if (/^(~|\.{1,2})?\/[^\s:*?"<>|]*(:\d+){0,2}$/.test(v)) return { kind: 'path', value: v.replace(/(:\d+){1,2}$/, '') }
  // IP、user@host、常见域名（不把 config.yaml 这类文件名当成域名）
  const host = v.replace(/:\d{1,5}$/, '')
  if (
    /^([\w.-]+@)?(\d{1,3}\.){3}\d{1,3}$/.test(host) ||
    /^[\w.-]+@[a-z0-9.-]+$/i.test(host) ||
    /^([a-z0-9-]+\.)+(com|net|org|cn|io|dev|app|cloud|top|xyz|info|me|co|tech|site|online|local|lan|internal|corp|hk|tw|jp|us|uk|de)$/i.test(host)
  )
    return { kind: 'host', value: v }
  return { kind: 'text', value: raw }
}

/** 生成安全的 shell 参数（单引号包裹；~/ 开头的保留 ~ 展开） */
export function shellQuote(p: string): string {
  const q = (s: string): string => "'" + s.replace(/'/g, `'\\''`) + "'"
  if (p === '~') return '~'
  if (p.startsWith('~/')) return '~/' + (p.length > 2 ? q(p.slice(2)) : '')
  return q(p)
}

/** 文件类型（决定文件列表里的颜色和图标），类似 ls --color 的分类 */
export type FileKind = 'dir' | 'link' | 'exec' | 'archive' | 'image' | 'media' | 'config' | 'code' | 'doc' | 'log' | 'key' | 'file'

const EXT_KIND: Record<string, FileKind> = {}
const addKind = (kind: FileKind, exts: string): void => exts.split(' ').forEach((e) => (EXT_KIND[e] = kind))
addKind('archive', 'zip tar gz tgz bz2 tbz xz txz 7z rar zst lz4 jar war deb rpm apk dmg iso')
addKind('image', 'png jpg jpeg gif webp svg ico bmp tif tiff heic avif')
addKind('media', 'mp3 wav flac aac ogg m4a mp4 mkv mov avi webm')
addKind('config', 'conf cfg ini yaml yml toml json xml env properties plist service timer socket rules htaccess')
addKind('code', 'sh bash zsh py js mjs cjs ts tsx jsx go rs java kt c h cc cpp hpp cs php rb pl lua sql swift vue html css scss less')
addKind('doc', 'md txt rst pdf doc docx xls xlsx ppt pptx csv')
addKind('log', 'log out err')
addKind('key', 'pem key crt cer csr pub p12 pfx gpg asc')

export function fileKind(f: { name: string; isDir: boolean; isLink?: boolean; perm?: string }): FileKind {
  if (f.isDir) return 'dir'
  if (f.isLink) return 'link'
  const lower = f.name.toLowerCase()
  if (/^id_(rsa|ed25519|ecdsa|dsa)$/.test(lower) || lower === 'authorized_keys' || lower === 'known_hosts') return 'key'
  if (/^(dockerfile|makefile|vagrantfile|jenkinsfile)$/.test(lower) || lower === '.env' || /^\.(bashrc|zshrc|profile|bash_profile|vimrc|gitconfig|gitignore|npmrc)$/.test(lower)) return 'config'
  const dot = lower.lastIndexOf('.')
  const ext = dot > 0 ? lower.slice(dot + 1) : ''
  if (/\.log\.\d+(\.gz)?$/.test(lower)) return 'log'
  const kind = EXT_KIND[ext]
  // 有执行权限的（脚本、程序）优先显示为可执行，和 ls --color 一致；压缩包、图片等除外
  if (f.perm && /^-..x|^-.....x|^-........x/.test(f.perm) && (!kind || kind === 'code' || kind === 'file')) return 'exec'
  return kind ?? 'file'
}

export const FILE_ICONS: Record<FileKind, string> = {
  dir: '📁', link: '🔗', exec: '⚙️', archive: '📦', image: '🖼️', media: '🎞️', config: '🛠️', code: '📜', doc: '📄', log: '🧾', key: '🔑', file: '📄'
}
