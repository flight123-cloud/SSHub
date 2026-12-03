import type { ReactNode } from 'react'
import { Modal } from './Modal'
import { IS_MAC, k, kx } from '../keys'
import { formatAccel } from '../../../shared/keymap'
import { getSettings } from '../settings'
import type { SettingsTab } from './SettingsDialog'
import { IconBolt, IconCommand, IconFolderTree, IconHelp, IconPulse, IconSparkle, IconSplitRight } from './Icons'

export interface TourActions {
  openPalette: () => void
  openSettings: (tab: SettingsTab) => void
  splitRight: () => void
  openShortcuts: () => void
  /** 当前是否有已连接的 SSH 标签页（分屏需要） */
  canSplit: boolean
  showMonitor: () => void
  showSideFiles: () => void
}

interface Feature {
  title: string
  desc: ReactNode
  keys?: string[]
  icon?: ReactNode
  tag?: string
  action?: { label: string; run: () => void; disabled?: string }
}

function Keys(props: { keys: string[] }) {
  return (
    <span className="tour-keys">
      {props.keys.map((k) => (
        <kbd key={k}>{k}</kbd>
      ))}
    </span>
  )
}

export function WhatsNew(props: { version: string; actions: TourActions; onClose: () => void }) {
  const a = props.actions
  // 点「试一试」时先关闭导览，再执行
  const go = (fn: () => void) => () => {
    props.onClose()
    setTimeout(fn, 50)
  }
  const features: Feature[] = [
    {
      title: '服务器监控面板',
      icon: <IconPulse />,
      tag: '新',
      desc: 'SSH 标签页右侧实时显示 CPU（含每个核心）、内存、GPU、网络速度、磁盘和最占资源的进程，超过 60% / 85% 变黄 / 变红。服务器上不需要安装任何东西。',
      action: { label: '显示监控面板', run: go(a.showMonitor) }
    },
    {
      title: '侧边栏文件 · 跟随终端目录',
      icon: <IconFolderTree />,
      tag: '新',
      desc: '侧边栏切到「文件」查看服务器目录树：终端里 cd 到哪里，它就跟到哪里。双击文件直接编辑，右键可以「在终端 cd 到这里」，拖入文件即可上传。',
      action: { label: '打开侧边栏文件', run: go(a.showSideFiles) }
    },
    {
      title: '输出关键内容高亮',
      tag: '新',
      desc: '终端输出里的错误（红）、警告（黄）、成功（绿）、IP、网址、路径、时间、HTTP 状态码自动上色，一眼抓住重点；还可以给自己关心的关键词指定颜色。',
      action: { label: '输出高亮设置', run: go(() => a.openSettings('highlight')) }
    },
    {
      title: '选中文字工具条与智能右键',
      tag: '新',
      desc: '选中文字后旁边出现「复制 · 粘贴 · 查找 · 搜索」；选中链接可直接打开，选中路径可 cd 过去，选中 IP 可一键连接。右键菜单也会按选中内容给出对应操作。',
      action: { label: '终端行为设置', run: go(() => a.openSettings('behavior')) }
    },
    {
      title: '测试连接与分组颜色',
      tag: '新',
      desc: '新建会话时先点「测试连接」确认能连上；侧边栏分组可以设置颜色，标签页也会带上分组颜色。右键分组 / 会话有重命名、移动、复制 SSH 命令等常用操作，会话还能拖到其他分组。'
    },
    {
      title: '文件按类型上色',
      desc: '文件列表里目录、可执行文件、压缩包、图片、配置、日志、密钥各有颜色，权限 rwx 也分色显示。'
    },
    {
      title: '命令面板',
      icon: <IconCommand />,
      tag: '最常用',
      desc: '不用记菜单和快捷键：搜索服务器直接连接，或者搜索任何操作并执行，例如输入「拆分」「主题」「通知」。',
      keys: [`${k('palette-sessions')} 搜索服务器`, `${k('palette')} 搜索操作`],
      action: { label: '打开命令面板', run: go(a.openPalette) }
    },
    {
      title: '终端分屏',
      icon: <IconSplitRight />,
      desc: '一个标签页里同时开多个终端，比如一边看日志一边操作。终端上方工具栏也有拆分按钮。',
      keys: [`${k('split-right')} 向右拆分`, `${k('split-down')} 向下拆分`, `${kx('⌘⌥')}方向键 切换`, `${k('zoom-pane')} 放大`, `${k('close-tab')} 关闭分屏`],
      action: {
        label: '在当前终端向右拆分',
        run: go(a.splitRight),
        disabled: a.canSplit ? undefined : '先连接一台 SSH 服务器后可用'
      }
    },
    {
      title: 'Quick Terminal 下拉终端',
      icon: <IconBolt />,
      desc: '在任何应用里按全局快捷键，终端从屏幕顶部滑出，自动连接常用服务器；再按一次收起。需要先在设置里开启。',
      keys: [`默认 ${formatAccel(getSettings().quickTerminalHotkey, IS_MAC)}（可自定义）`],
      action: { label: '去设置开启', run: go(() => a.openSettings('quick')) }
    },
    {
      title: '快捷键与帮助',
      icon: <IconHelp />,
      desc: `按 ${k('shortcuts')} 查看全部快捷键。菜单「帮助 → 新功能介绍」可以随时再次打开这个页面。`,
      keys: [`${k('shortcuts')} 快捷键一览`, `${k('settings')} 设置`],
      action: { label: '查看快捷键', run: go(a.openShortcuts) }
    }
  ]

  return (
    <Modal
      title={`SSHub ${props.version} 新功能`}
      width={820}
      onClose={props.onClose}
      footer={
        <>
          <span className="muted small grow">以后可以在「帮助 → 新功能介绍」或标题栏右上角的 ✦ 按钮再次查看</span>
          <button className="primary" onClick={props.onClose}>
            开始使用
          </button>
        </>
      }
    >
      <div className="tour-intro">
        这个版本带来<b>服务器监控</b>、<b>侧边栏目录跟随终端</b>和<b>输出关键内容高亮</b>，新功能都默认开启，也都可以在设置里关掉。下面是一览：
      </div>
      <div className="tour-grid">
        {features.map((f) => (
          <div key={f.title} className="tour-card">
            <div className="tour-title">
              {f.icon && <span className="tour-icon">{f.icon}</span>}
              {f.title}
              {f.tag && <span className="tour-tag">{f.tag}</span>}
            </div>
            <div className="tour-desc">{f.desc}</div>
            {f.keys && <Keys keys={f.keys} />}
            {f.action && (
              <div className="tour-action">
                <button disabled={!!f.action.disabled} onClick={f.action.run} title={f.action.disabled}>
                  {f.action.label}
                </button>
                {f.action.disabled && <span className="muted small">{f.action.disabled}</span>}
              </div>
            )}
          </div>
        ))}
      </div>
    </Modal>
  )
}

function shortcuts(): [string, [string, string][]][] {
  const join = (...xs: string[]): string => xs.join(' / ')
  return [
    [
      '连接与标签页',
      [
        [k('new-session'), '新建会话'],
        [k('quick-connect'), '快速连接'],
        [k('palette-sessions'), '搜索服务器 / 标签页'],
        [k('palette'), '命令面板（搜索任何操作）'],
        [k('close-tab'), '关闭分屏 / 标签页'],
        [IS_MAC ? join('⌘Z', k('reopen-tab')) : k('reopen-tab'), '撤销关闭标签页'],
        [join(k('prev-tab'), k('next-tab')), '上一个 / 下一个标签页'],
        [k('toggle-sidebar'), '显示 / 隐藏会话列表']
      ]
    ],
    [
      '终端',
      [
        [join(k('view-terminal'), k('view-files'), k('view-split')), '终端 / 文件传输 / 终端+文件'],
        [k('find'), '查找'],
        [k('clear'), '清屏'],
        [k('save-output'), '将终端输出保存为文件'],
        [join(k('font-bigger'), k('font-smaller'), k('font-reset')), '放大 / 缩小 / 重置字体'],
        ...(IS_MAC
          ? []
          : ([
              [join(k('term-copy'), 'Ctrl+C（有选中文字时）'), '复制'],
              [join(k('term-paste'), 'Ctrl+V'), '粘贴']
            ] as [string, string][]))
      ]
    ],
    [
      '分屏',
      [
        [k('split-right'), '向右拆分'],
        [k('split-down'), '向下拆分'],
        [kx('⌘⌥') + ' 方向键', '切换到相邻分屏'],
        [join(k('pane-prev'), k('pane-next')), '上一个 / 下一个分屏'],
        [k('zoom-pane'), '放大 / 还原当前分屏'],
        [k('equalize-panes'), '均分所有分屏']
      ]
    ],
    [
      '文件与编辑器',
      [
        ['双击文本文件', '在线编辑'],
        [kx('⌘S'), '保存到服务器'],
        [join(kx('⌘F'), kx('⌘G')), '查找替换 / 跳转到行'],
        [kx('⌘A'), '全选文件'],
        [kx('⌘⌫'), '删除选中文件']
      ]
    ],
    [
      '其他',
      [
        [k('settings'), '设置'],
        [k('shortcuts'), '快捷键一览'],
        [`自定义（当前 ${formatAccel(getSettings().quickTerminalHotkey, IS_MAC)}）`, 'Quick Terminal（需在设置中开启）']
      ]
    ]
  ]
}

export function ShortcutsDialog(props: { onClose: () => void }) {
  return (
    <Modal
      title="快捷键一览"
      width={720}
      onClose={props.onClose}
      footer={
        <button className="primary" onClick={props.onClose}>
          关闭
        </button>
      }
    >
      <div className="shortcut-grid">
        {shortcuts().map(([group, items]) => (
          <div key={group} className="shortcut-group">
            <div className="shortcut-title">{group}</div>
            {items.map(([k, d]) => (
              <div key={k} className="shortcut-row">
                <kbd>{k}</kbd>
                <span>{d}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </Modal>
  )
}

