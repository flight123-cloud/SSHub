import { useEffect, useLayoutEffect, useRef, useState } from 'react'

export type MenuItem =
  | {
      type?: 'item'
      label: string
      onClick?: () => void
      disabled?: boolean
      danger?: boolean
      /** 右侧显示的快捷键 / 说明 */
      hint?: string
      /** 左侧的小图标（字符） */
      icon?: string
      /** 左侧的颜色圆点（CSS 颜色） */
      swatch?: string
      checked?: boolean
      /** 子菜单 */
      submenu?: MenuItem[]
    }
  | { type: 'separator' }
  | { type: 'header'; label: string }

function MenuList(props: { items: MenuItem[]; onClose: () => void; className?: string; style?: React.CSSProperties; menuRef?: React.Ref<HTMLDivElement> }) {
  const [openSub, setOpenSub] = useState<{ i: number; x: number; y: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <div ref={props.menuRef} className={'context-menu ' + (props.className ?? '')} style={props.style} role="menu">
      {props.items.map((it, i) => {
        if (it.type === 'separator') return <div key={i} className="menu-sep" />
        if (it.type === 'header') return <div key={i} className="menu-header">{it.label}</div>
        const hasSub = !!it.submenu?.length
        return (
          <div
            key={i}
            role="menuitem"
            className={
              'menu-item' +
              (it.disabled ? ' disabled' : '') +
              (it.danger ? ' danger' : '') +
              (hasSub ? ' has-sub' : '') +
              (openSub?.i === i ? ' sub-open' : '')
            }
            onMouseEnter={(e) => {
              clearTimeout(timer.current)
              const r = e.currentTarget.getBoundingClientRect()
              timer.current = setTimeout(() => setOpenSub(hasSub && !it.disabled ? { i, x: r.right - 2, y: r.top - 5 } : null), hasSub ? 80 : 150)
            }}
            onClick={(e) => {
              if (it.disabled) return
              if (hasSub) {
                const r = e.currentTarget.getBoundingClientRect()
                setOpenSub({ i, x: r.right - 2, y: r.top - 5 })
                return
              }
              props.onClose()
              it.onClick?.()
            }}
          >
            <span className="menu-icon">
              {it.swatch ? <i className="menu-swatch" style={{ background: it.swatch }} /> : it.checked ? '✓' : (it.icon ?? '')}
            </span>
            <span className="menu-label">{it.label}</span>
            {it.hint && <span className="menu-hint">{it.hint}</span>}
            {hasSub && <span className="menu-arrow">›</span>}
            {hasSub && openSub?.i === i && <SubMenu x={openSub.x} y={openSub.y} items={it.submenu!} onClose={props.onClose} />}
          </div>
        )
      })}
    </div>
  )
}

function SubMenu(props: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: props.x, y: props.y })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const parentLeft = props.x - (el.parentElement?.getBoundingClientRect().width ?? 0)
    setPos({
      x: props.x + r.width > window.innerWidth - 4 ? Math.max(4, parentLeft - r.width + 4) : props.x,
      y: Math.max(4, Math.min(props.y, window.innerHeight - r.height - 4))
    })
  }, [props.x, props.y])
  return (
    <div onClick={(e) => e.stopPropagation()}>
      <MenuList menuRef={ref} items={props.items} onClose={props.onClose} className="submenu" style={{ left: pos.x, top: pos.y }} />
    </div>
  )
}

export function ContextMenu(props: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ x: props.x, y: props.y })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    setPos({
      x: Math.max(4, Math.min(props.x, window.innerWidth - r.width - 4)),
      y: Math.max(4, Math.min(props.y, window.innerHeight - r.height - 4))
    })
  }, [props.x, props.y])

  useEffect(() => {
    const close = (e: Event): void => {
      if (e.target instanceof Element && e.target.closest('.context-menu')) return
      props.onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') props.onClose()
    }
    window.addEventListener('mousedown', close, true)
    window.addEventListener('blur', props.onClose)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close, true)
      window.removeEventListener('blur', props.onClose)
      window.removeEventListener('keydown', onKey)
    }
  }, [props.onClose])

  return <MenuList menuRef={ref} items={props.items} onClose={props.onClose} style={{ left: pos.x, top: pos.y }} />
}
