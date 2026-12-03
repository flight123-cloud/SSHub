import { useMemo, useState, type ReactNode } from 'react'
import type { ITheme } from '@xterm/xterm'
import type { AppSettings, HighlightRule } from '../../../shared/types'
import { HL_CATEGORIES, HL_COLORS, buildMatcher, colorize } from '../highlight'

const SAMPLE = [
  '2024-05-01 12:30:45 INFO  nginx: worker process started, listening on 0.0.0.0:80',
  '2024-05-01 12:30:46 WARN  config: option "ssl_protocols" is deprecated',
  '2024-05-01 12:30:47 ERROR db: connection refused to 10.0.3.21:5432 (timeout after 5s)',
  '192.168.1.20 - - "GET /api/orders HTTP/1.1" 200 512  "POST /login HTTP/1.1" 502 0',
  'Nov 27 05:51:01 web01 kernel: Out of memory: Killed process 4211 (java) OOM',
  '● nginx.service - Active: active (running) · see https://nginx.org/en/docs/',
  'Deploy myapp to /srv/myapp/releases/42 ... done. 部署成功'
]

/** 把带 SGR 颜色的文字转成网页上的彩色片段（用于预览） */
function renderAnsi(text: string, theme: ITheme): ReactNode[] {
  const pal: Record<number, string | undefined> = {
    30: theme.black, 31: theme.red, 32: theme.green, 33: theme.yellow, 34: theme.blue, 35: theme.magenta, 36: theme.cyan, 37: theme.white,
    90: theme.brightBlack, 91: theme.brightRed, 92: theme.brightGreen, 93: theme.brightYellow, 94: theme.brightBlue, 95: theme.brightMagenta, 96: theme.brightCyan, 97: theme.brightWhite
  }
  const out: ReactNode[] = []
  let fg: string | undefined
  let bg: string | undefined
  let bold = false
  let ul = false
  let key = 0
  for (const part of text.split(/(\x1b\[[\d;]*m)/)) {
    const m = /^\x1b\[([\d;]*)m$/.exec(part)
    if (m) {
      for (const p of (m[1] || '0').split(';').map(Number)) {
        if (p === 0) (fg = bg = undefined), (bold = ul = false)
        else if (p === 1) bold = true
        else if (p === 22) bold = false
        else if (p === 4) ul = true
        else if (p === 24) ul = false
        else if (p === 39) fg = undefined
        else if (p === 49) bg = undefined
        else if (pal[p]) fg = pal[p]
        else if (pal[p - 10]) bg = pal[p - 10]
      }
      continue
    }
    if (!part) continue
    out.push(
      <span key={key++} style={{ color: fg, background: bg, fontWeight: bold ? 700 : undefined, textDecoration: ul ? 'underline' : undefined }}>
        {part}
      </span>
    )
  }
  return out
}

export function HighlightSettings(props: {
  s: AppSettings
  set: (patch: Partial<AppSettings>) => void
  theme: ITheme
  Row: (p: { label: string; hint?: string; children: ReactNode }) => ReactNode
  Toggle: (p: { checked: boolean; onChange: (v: boolean) => void; label?: string }) => ReactNode
}) {
  const { s, set, theme, Row, Toggle } = props
  const [draft, setDraft] = useState<HighlightRule>({ text: '', color: 'red', bold: true, ignoreCase: true })
  const [draftError, setDraftError] = useState('')
  const matcher = useMemo(() => buildMatcher(s), [s])
  const preview = useMemo(
    () => SAMPLE.map((line) => (matcher ? colorize(line, matcher, false) : line)),
    [matcher]
  )

  const setRules = (list: HighlightRule[]): void => set({ customHighlights: list })
  const add = (): void => {
    const text = draft.text.trim()
    if (!text) return setDraftError('请输入关键词')
    if (draft.regex) {
      try {
        new RegExp(text, 'u')
      } catch (e) {
        return setDraftError('正则表达式有误：' + (e as Error).message)
      }
    }
    setDraftError('')
    setRules([...s.customHighlights, { ...draft, text }])
    setDraft({ ...draft, text: '' })
  }

  return (
    <div className="set-list">
      <Row label="输出高亮" hint="自动给终端输出中的关键内容上色，方便快速抓重点。程序自己已上色的文字、vim / top 等全屏程序里不处理">
        <Toggle checked={s.outputHighlight} onChange={(v) => set({ outputHighlight: v })} />
      </Row>

      <div className="hl-preview" style={{ background: theme.background, color: theme.foreground }} data-hl-preview>
        {preview.map((line, i) => (
          <div key={i}>{renderAnsi(line, theme)}</div>
        ))}
      </div>

      <div className={'hl-cats' + (s.outputHighlight ? '' : ' disabled')}>
        {HL_CATEGORIES.map((c) => {
          const on = s.highlightCategories[c.key] !== false
          return (
            <label key={c.key} className="hl-cat">
              <input
                type="checkbox"
                checked={on}
                disabled={!s.outputHighlight}
                onChange={(e) => set({ highlightCategories: { ...s.highlightCategories, [c.key]: e.target.checked } })}
              />
              <i className="hl-dot" style={{ background: HL_COLORS[c.color].css }} />
              <span className="hl-cat-label">{c.label}</span>
              <span className="hl-cat-ex">{c.example}</span>
            </label>
          )
        })}
      </div>

      <div className="set-row" style={{ alignItems: 'flex-start' }}>
        <div className="set-label">
          自定义关键词
          <div className="set-hint">给你关心的词指定颜色，例如把 OOM 设成红底白字、给项目名一个专属颜色。自定义规则优先于内置规则</div>
        </div>
      </div>
      <div className="hl-rules">
        {s.customHighlights.length === 0 && <div className="muted small">还没有自定义关键词</div>}
        {s.customHighlights.map((r, i) => (
          <div key={i} className="hl-rule">
            <span
              className="hl-chip"
              style={
                r.color.endsWith('-bg')
                  ? { background: HL_COLORS[r.color]?.css, color: r.color === 'yellow-bg' ? '#000' : '#fff', fontWeight: r.bold ? 700 : 400 }
                  : { color: HL_COLORS[r.color]?.css, fontWeight: r.bold ? 700 : 400 }
              }
            >
              {r.text}
            </span>
            <span className="muted small">
              {[HL_COLORS[r.color]?.label, r.bold && '加粗', r.regex && '正则', r.ignoreCase && '不区分大小写'].filter(Boolean).join(' · ')}
            </span>
            <span className="grow" />
            <button className="icon-btn" title="删除" onClick={() => setRules(s.customHighlights.filter((_, j) => j !== i))}>
              ✕
            </button>
          </div>
        ))}
        <div className="hl-add">
          <input
            className="input grow"
            placeholder={draft.regex ? '正则表达式，例如 order-\\d+' : '关键词，例如 OOM、myapp'}
            value={draft.text}
            onChange={(e) => setDraft({ ...draft, text: e.target.value })}
            onKeyDown={(e) => e.key === 'Enter' && add()}
            data-hl-input
          />
          <select className="input" value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value })} data-hl-color>
            {Object.entries(HL_COLORS).map(([k, c]) => (
              <option key={k} value={k}>
                {c.label}
              </option>
            ))}
          </select>
          <button className="primary" onClick={add}>
            添加
          </button>
        </div>
        <div className="hl-add-opts">
          <label className="checkbox">
            <input type="checkbox" checked={!!draft.bold} onChange={(e) => setDraft({ ...draft, bold: e.target.checked })} />
            加粗
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={!!draft.ignoreCase} onChange={(e) => setDraft({ ...draft, ignoreCase: e.target.checked })} />
            不区分大小写
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={!!draft.regex} onChange={(e) => setDraft({ ...draft, regex: e.target.checked })} />
            正则表达式
          </label>
          {draftError && <span className="form-error">{draftError}</span>}
        </div>
      </div>
    </div>
  )
}
