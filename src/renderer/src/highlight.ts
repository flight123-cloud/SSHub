/**
 * 终端输出关键词高亮。
 *
 * 在数据写入 xterm 之前，给「没有颜色的普通文字」里的关键内容插入 ANSI 颜色：
 * error / warning / success、日志级别、IP、网址、时间、HTTP 状态码，以及用户自定义的关键词。
 *
 * 安全原则：
 * - 只插入颜色控制码，不改动任何字符，所以不会影响排版和光标位置；
 * - 程序自己已经设置了颜色的文字不处理（ls --color、git、journalctl 等保持原样）；
 * - 全屏程序（vim、top、htop、less 等使用备用屏幕）里完全不处理；
 * - 控制序列被拆在两次数据之间时，原样拼接后再解析。
 */
import type { AppSettings, HighlightRule } from '../../shared/types'

/** 颜色名 → SGR 参数（使用终端配色方案里的颜色，跟随主题） */
export const HL_COLORS: Record<string, { label: string; sgr: string; css: string }> = {
  red: { label: '红色', sgr: '31', css: '#f0616d' },
  green: { label: '绿色', sgr: '32', css: '#3fb96b' },
  yellow: { label: '黄色', sgr: '33', css: '#e0b33a' },
  blue: { label: '蓝色', sgr: '34', css: '#4f8cff' },
  magenta: { label: '紫色', sgr: '35', css: '#a371f7' },
  cyan: { label: '青色', sgr: '36', css: '#2bb5c8' },
  gray: { label: '灰色', sgr: '90', css: '#8b919c' },
  'red-bg': { label: '红底白字', sgr: '41;97', css: '#d9363e' },
  'yellow-bg': { label: '黄底黑字', sgr: '43;30', css: '#e0b33a' },
  'green-bg': { label: '绿底白字', sgr: '42;97', css: '#2e9b57' }
}

/** 内置规则分类（可在设置里分别开关） */
export const HL_CATEGORIES: { key: string; label: string; example: string; color: string }[] = [
  { key: 'error', label: '错误', example: 'error  failed  fatal  denied  错误  失败', color: 'red' },
  { key: 'warn', label: '警告', example: 'warning  deprecated  警告', color: 'yellow' },
  { key: 'ok', label: '成功', example: 'ok  success  done  active  running  成功', color: 'green' },
  { key: 'level', label: '日志级别', example: 'INFO  DEBUG  TRACE', color: 'blue' },
  { key: 'ip', label: 'IP 地址', example: '192.168.1.10:8080  10.0.0.0/8', color: 'cyan' },
  { key: 'url', label: '网址', example: 'https://example.com/path', color: 'blue' },
  { key: 'path', label: '文件路径', example: '/etc/nginx/nginx.conf', color: 'magenta' },
  { key: 'time', label: '日期时间（淡化）', example: '2024-05-01 12:30:45  Nov 27 05:51:01', color: 'gray' },
  { key: 'http', label: 'HTTP 状态码', example: '"GET / HTTP/1.1" 200  404  502', color: 'green' }
]

interface Rule {
  re: string
  /** 固定样式，或根据匹配内容决定样式 */
  sgr: string | ((m: string) => string)
}

const W = '(?<![\\w-])'
const E = '(?![\\w-])'

/** 不区分大小写：把正则里的英文字母写成 [eE] 的形式（不依赖较新的正则修饰符语法） */
function ci(re: string): string {
  let out = ''
  let inClass = false
  for (let i = 0; i < re.length; i++) {
    const c = re[i]
    if (c === '\\') {
      out += c + (re[i + 1] ?? '')
      i++
      continue
    }
    if (c === '[') inClass = true
    else if (c === ']') inClass = false
    if (/[a-z]/i.test(c)) {
      const pair = c.toLowerCase() + c.toUpperCase()
      out += inClass ? pair : `[${pair}]`
    } else out += c
  }
  return out
}

function builtin(key: string): Rule[] {
  switch (key) {
    case 'error':
      return [
        {
          re: `${W}${ci("(?:errors?|err|fatal|fail(?:ed|ure|s)?|panic(?:ked)?|exception|critical|crit|emerg(?:ency)?|alert|denied|refused|unreachable|timed? ?out|traceback|segfault|segmentation fault|killed|oom|abort(?:ed)?|corrupt(?:ed)?|invalid|not found|no such file or directory|permission denied|cannot|can't|unable to)")}${E}|错误|失败|异常|拒绝|超时|无法|未找到`,
          sgr: '1;31'
        }
      ]
    case 'warn':
      return [{ re: `${W}${ci('(?:warn(?:ing|ings)?|deprecated|caution|retry(?:ing)?|skipp(?:ed|ing))')}${E}|警告|注意`, sgr: '33' }]
    case 'ok':
      return [
        {
          re: `${W}${ci('(?:ok|okay|success(?:ful(?:ly)?)?|succeeded|done|passed|active|running|enabled|started|completed?|ready|healthy|online|accepted|listening|established)')}${E}|成功|完成|已启动|运行中`,
          sgr: '32'
        }
      ]
    case 'level':
      return [
        { re: `${W}(?:INFO|NOTICE)${E}`, sgr: '34' },
        { re: `${W}(?:DEBUG|TRACE|VERBOSE)${E}`, sgr: '90' }
      ]
    case 'ip':
      return [{ re: '(?<![\\w.])(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)(?:\\/\\d{1,2}|:\\d{1,5})?(?![\\w.])', sgr: '36' }]
    case 'url':
      return [{ re: ci('(?:https?|ftps?|ssh|wss?)') + ':\\/\\/[^\\s"\'<>`]+[^\\s"\'<>`.,;:!?)\\]]', sgr: '4;34' }]
    case 'path':
      // 至少两级的绝对路径或 ~/ 路径（单独的 / 或 /tmp 太常见，不着色）
      return [{ re: '(?<![\\w.:/~-])~?(?:\\/[\\w.@+-]+){2,}\\/?(?![\\w/])', sgr: '35' }]
    case 'time':
      return [
        { re: '\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2}(?::\\d{2}(?:[.,]\\d+)?)?(?:Z|[+-]\\d{2}:?\\d{2})?)?', sgr: '90' },
        { re: '(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) +\\d{1,2} \\d{2}:\\d{2}:\\d{2}', sgr: '90' },
        { re: '(?<![\\d:.])\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d{1,6})?(?![\\d:])', sgr: '90' }
      ]
    case 'http':
      return [
        {
          // 访问日志里 "GET /x HTTP/1.1" 后面的状态码，或响应行 HTTP/1.1 404
          re: '(?<=" |HTTP\\/\\d(?:\\.\\d)? )[1-5]\\d{2}(?= |$)',
          sgr: (m) => (m[0] === '2' ? '1;32' : m[0] === '3' ? '36' : m[0] === '4' ? '1;33' : m[0] === '5' ? '1;31' : '90')
        }
      ]
  }
  return []
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function customRule(r: HighlightRule): Rule | null {
  const text = r.text.trim()
  if (!text) return null
  let re: string
  if (r.regex) {
    try {
      // 用户写的正则里的捕获组改为非捕获，避免打乱分组编号
      re = text.replace(/\((?!\?)/g, '(?:')
      new RegExp(re, 'u')
    } catch {
      return null
    }
  } else {
    re = escapeRe(text)
    if (r.wholeWord !== false && /^\w/.test(text) && /\w$/.test(text)) re = `${W}${re}${E}`
  }
  if (r.ignoreCase) re = ci(re)
  const c = HL_COLORS[r.color] ?? HL_COLORS.red
  return { re, sgr: (r.bold ? '1;' : '') + c.sgr }
}

/** 根据设置生成匹配器；关闭或没有规则时返回 null */
export function buildMatcher(st: Pick<AppSettings, 'outputHighlight' | 'highlightCategories' | 'customHighlights'>): Matcher | null {
  if (!st.outputHighlight) return null
  // 自定义规则优先
  const rules: Rule[] = [...st.customHighlights.map(customRule).filter((r): r is Rule => !!r)]
  for (const c of HL_CATEGORIES) if (st.highlightCategories[c.key] !== false) rules.push(...builtin(c.key))
  if (!rules.length) return null
  try {
    return { re: new RegExp(rules.map((r) => `(${r.re})`).join('|'), 'gu'), rules }
  } catch {
    return null
  }
}

export interface Matcher {
  re: RegExp
  rules: Rule[]
}

/** 撤销某个 SGR 样式，回到默认（只在原本没有颜色的文字上使用） */
function resetFor(sgr: string, boldActive: boolean): string {
  const parts = sgr.split(';')
  const out: string[] = []
  if (parts.some((p) => /^(3\d|9\d)$/.test(p))) out.push('39')
  if (parts.some((p) => /^(4\d|10\d)$/.test(p))) out.push('49')
  if (parts.includes('1') && !boldActive) out.push('22')
  if (parts.includes('4')) out.push('24')
  return out.join(';') || '0'
}

export function colorize(text: string, m: Matcher, boldActive: boolean): string {
  if (!text) return text
  m.re.lastIndex = 0
  let out = ''
  let last = 0
  for (const match of text.matchAll(m.re)) {
    const s = match[0]
    if (!s) continue
    let gi = 1
    while (gi < match.length && match[gi] === undefined) gi++
    const rule = m.rules[gi - 1]
    if (!rule) continue
    let sgr = typeof rule.sgr === 'function' ? rule.sgr(s) : rule.sgr
    if (boldActive) sgr = sgr.replace(/(^|;)1(;|$)/, '$1').replace(/^;|;$/g, '') || sgr
    out += text.slice(last, match.index) + `\x1b[${sgr}m` + s + `\x1b[${resetFor(sgr, boldActive)}m`
    last = match.index! + s.length
  }
  return last === 0 ? text : out + text.slice(last)
}

/**
 * 每个终端一个：维护跨数据块的解析状态。
 * flush 用于把为了完整匹配而暂时留住的末尾单词在短暂延迟后写出。
 */
export class OutputHighlighter {
  private decoder = new TextDecoder('utf-8')
  /** 不完整的控制序列（原样保留，下次拼接） */
  private carry = ''
  /** 为了匹配完整单词暂时留住的末尾文字 */
  private held = ''
  private heldTimer: ReturnType<typeof setTimeout> | undefined
  /** 当前是否有程序设置的前景 / 背景色 */
  private fg = false
  private bg = false
  private bold = false
  /** 是否在备用屏幕（全屏程序） */
  private alt = false

  constructor(
    private matcher: Matcher | null,
    private flush: (s: string) => void
  ) {}

  setMatcher(m: Matcher | null): void {
    this.matcher = m
  }

  get enabled(): boolean {
    return !!this.matcher
  }

  dispose(): void {
    clearTimeout(this.heldTimer)
  }

  /** 处理一块数据，返回要写入终端的内容 */
  process(data: Uint8Array | string): string {
    let s = typeof data === 'string' ? data : this.decoder.decode(data, { stream: true })
    clearTimeout(this.heldTimer)
    s = this.carry + this.held + s
    this.carry = ''
    this.held = ''
    let out = ''
    let run = ''
    const plain = (): boolean => !!this.matcher && !this.fg && !this.bg && !this.alt
    const emitRun = (): void => {
      if (run) out += plain() ? colorize(run, this.matcher!, this.bold) : run
      run = ''
    }
    let i = 0
    const n = s.length
    while (i < n) {
      const ch = s.charCodeAt(i)
      if (ch !== 0x1b) {
        // 普通字符（包括 \r \n \t 等）放进当前文字段
        const next = s.indexOf('\x1b', i)
        const end = next < 0 ? n : next
        run += s.slice(i, end)
        i = end
        continue
      }
      // 控制序列
      const len = this.seqLength(s, i)
      if (len < 0) {
        // 不完整：留到下一块
        emitRun()
        this.carry = s.slice(i)
        return out
      }
      emitRun()
      const seq = s.slice(i, i + len)
      this.track(seq)
      out += seq
      i += len
    }
    // 末尾是单词的一部分时（大段输出被切开），先留住，等下一块或 30ms 后再写
    if (run && plain() && n > 48) {
      const m = /[\w.:/~@-]{1,64}$/u.exec(run)
      if (m && m.index > 0) {
        this.held = run.slice(m.index)
        run = run.slice(0, m.index)
        this.heldTimer = setTimeout(() => {
          const h = this.held
          this.held = ''
          if (h) this.flush(plain() ? colorize(h, this.matcher!, this.bold) : h)
        }, 30)
      }
    }
    emitRun()
    return out
  }

  /** 控制序列长度；不完整时返回 -1 */
  private seqLength(s: string, i: number): number {
    if (i + 1 >= s.length) return -1
    const c = s[i + 1]
    if (c === '[') {
      for (let j = i + 2; j < s.length; j++) {
        const code = s.charCodeAt(j)
        if (code >= 0x40 && code <= 0x7e) return j - i + 1
      }
      return s.length - i > 256 ? s.length - i : -1
    }
    if (c === ']' || c === 'P' || c === '_' || c === '^' || c === 'X') {
      for (let j = i + 2; j < s.length; j++) {
        if (s[j] === '\x07') return j - i + 1
        if (s[j] === '\x1b' && s[j + 1] === '\\') return j - i + 2
        if (s[j] === '\x1b' && j + 1 >= s.length) return -1
      }
      // 图片等超长序列：不完整就继续等（上限 8MB，防止异常数据卡住）
      return s.length - i > 8 * 1024 * 1024 ? s.length - i : -1
    }
    if ('()*+-./#%'.includes(c)) return i + 2 < s.length ? 3 : -1
    return 2
  }

  /** 跟踪颜色和备用屏幕状态 */
  private track(seq: string): void {
    if (seq[1] !== '[') return
    const final = seq[seq.length - 1]
    const body = seq.slice(2, -1)
    if (final === 'm') {
      const ps = body === '' ? ['0'] : body.split(/[;:]/)
      for (let k = 0; k < ps.length; k++) {
        const p = ps[k] === '' ? 0 : Number(ps[k])
        if (p === 0) {
          this.fg = this.bg = this.bold = false
        } else if (p === 1) this.bold = true
        else if (p === 22) this.bold = false
        else if ((p >= 30 && p <= 37) || (p >= 90 && p <= 97)) this.fg = true
        else if (p === 39) this.fg = false
        else if ((p >= 40 && p <= 47) || (p >= 100 && p <= 107)) this.bg = true
        else if (p === 49) this.bg = false
        else if (p === 38 || p === 48) {
          if (p === 38) this.fg = true
          else this.bg = true
          // 跳过 5;n 或 2;r;g;b
          k += ps[k + 1] === '5' ? 2 : ps[k + 1] === '2' ? 4 : 0
        } else if (p === 7) this.fg = true // 反色视为有颜色
      }
    } else if ((final === 'h' || final === 'l') && body.startsWith('?')) {
      if (/(^|;)(1049|1047|47)(;|$)/.test(body.slice(1))) {
        this.alt = final === 'h'
        if (this.alt) this.fg = this.bg = false
      }
    }
  }
}
