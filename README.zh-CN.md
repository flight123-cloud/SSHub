# SSHub

[English](README.md) | **简体中文**

SSHub 是一款 **macOS 和 Windows** 上的 SSH 远程连接 + SFTP / FTP 文件传输工具，相当于把 Xshell 和 Xftp 合在一个应用里。

**官网：https://flight123-cloud.github.io/SSHub/zh/**

<p align="center"><img src="build/icon.png" width="128" alt="SSHub 图标"></p>

## 功能

- **会话管理（左侧列表）**：保存服务器（协议、名称、分组、主机、端口、用户名、密码），下次**双击**、点「连接」按钮或选中后按 **Enter** 即可连接；支持搜索、分组折叠、复制、编辑、删除
  - **测试连接**：保存前先测试，显示登录耗时和服务器系统，失败时给出明确原因
  - **分组颜色**：给分组设置颜色，其中的会话和标签页都会带上；右键分组 / 会话可重命名、移动、复制 `ssh` 命令等，会话可以拖到其他分组
- **服务器监控面板**（SSH 标签页右侧，默认开启）：实时显示 CPU（含每个核心）、内存 / Swap、GPU（NVIDIA）、网络速度、磁盘和占用最高的进程，超过 60% / 85% 变黄 / 变红。通过已有连接读取 `/proc`，服务器上不需要安装任何东西（仅支持 Linux）
- **侧边栏文件树跟随终端目录**：侧边栏切到「文件」浏览服务器，终端里 `cd` 到哪里它就跟到哪里（bash / zsh，通过本次会话的提示符钩子实现，不修改服务器上的文件）。双击编辑，右键「在终端 cd 到这里」，拖入文件即可上传
- **输出关键内容高亮**（默认开启）：错误、警告、成功、IP、网址、路径、时间、HTTP 状态码自动上色，一眼抓住重点；可以添加自己的关键词和颜色。程序自己已上色的文字和 vim、top 等全屏程序不处理
- **选中文字工具条与智能右键**：选中文字后出现「复制 · 粘贴 · 查找 · 搜索」；链接可直接打开，路径可一键 cd，IP 可一键连接
- **两种协议**
  - **SSH / SFTP**：终端 + 文件传输；登录方式支持密码、私钥（含带口令的私钥）、SSH Agent / 默认密钥
  - **FTP / FTPS**：文件传输；支持明文 FTP、显式 FTPS（FTP over TLS）、隐式 FTPS、匿名登录，自签名证书可选择跳过校验
- **快速连接**：在侧边栏输入地址回车即可连接，勾选「保存到左侧会话列表」就能存下来
  - `root@1.2.3.4`、`user@host:2222`：SSH
  - `ftp://user@host`、`ftp://host`（匿名）：FTP
  - `ftps://user@host`：显式 FTPS；`ftps-implicit://user@host`：隐式 FTPS
- **多标签终端**：基于 xterm.js，支持 256 色、中文、查找（⌘F）、清屏（⌘L）、字体缩放（⌘+ / ⌘-）、链接点击
  - **GPU 加速渲染**（WebGL），大量输出（`tail -f`、`top`）时更流畅；不支持时自动退回普通渲染
  - **粘贴保护**：粘贴多行内容前弹窗确认，可「去掉末尾换行后粘贴」，防止误执行；远程程序已开启括号粘贴模式（新版 bash、vim）时不打扰
  - **服务器复制到本机剪贴板**（OSC 52）：在服务器上的 vim / tmux 里复制，内容直接到 Mac 剪贴板；服务器读取本机剪贴板始终被禁止
  - **选中即复制**、右键直接粘贴（可选，类似 PuTTY / Xshell）
  - 调整窗口大小时在终端中央显示「列 × 行」
  - **最低对比度**：自动调亮看不清的文字颜色
  - **Option 键作为 Alt**：在 bash / emacs 中使用 Alt 快捷键
  - 一键**将终端输出保存为文件**（⌘⇧S）
- **终端分屏**：一个标签页里左右（⌘D）/ 上下（⌘⇧D）拆分多个终端，每个分屏是独立的 SSH 连接
  - 拖动分隔条调整大小，⌘⌥方向键在分屏间切换，⌘⇧Enter 放大 / 还原当前分屏，⌘W 关闭当前分屏
  - 未聚焦的分屏自动变暗，一眼看出正在输入的是哪一个
- **主题配色**：界面支持深色 / 浅色 / 跟随系统；内置 14 套终端配色（One Dark、Dracula、Solarized、Gruvbox、Nord、Tokyo Night、Monokai、Catppuccin 等），深色和浅色模式可以分别选择
- **Quick Terminal**：在任何应用里按全局快捷键（在设置里开启并自定义，默认 ⌃\`），终端从屏幕顶部滑出，自动连接你指定的服务器；再按一次收起，连接保持，下次呼出立即可用
- **半透明 / 毛玻璃背景**：终端背景不透明度可调（30%–100%），可开启 macOS 原生毛玻璃效果
- **终端内显示图片**：支持 Sixel 和 iTerm2 图片协议（`img2sixel`、`imgcat` 等工具）
- **连字字体**：使用 Fira Code、JetBrains Mono 等字体时，`=>`、`!=`、`->` 等显示为连字（设置中开启）
- **撤销关闭标签页**：关闭后 10 秒内按 ⌘Z 或 ⌘⇧T（或点提示里的「撤销」）恢复，连接不会断开
- **提醒**
  - **长命令完成通知**：命令运行超过设定时间（默认 10 秒）后结束，如果窗口或标签页不在前台，就发送 macOS 通知并让 Dock 图标弹跳；点击通知直接跳到对应标签页
  - 通过识别命令提示符判断命令结束；服务器配置了 shell 集成（OSC 133）时还能显示退出码
  - 服务器程序可以用 `printf '\e]9;消息\a'`（OSC 9）或 OSC 777 主动发通知，例如在构建脚本末尾提醒自己
  - 后台标签页响铃或有提醒时，标签页上会显示标记
- **命令面板**：⌘P 搜索会话 / 标签页并连接、切换；⌘⇧P 搜索并执行任何操作（支持模糊匹配，如输入 `pdb` 匹配 `prod-db`）
- **设置**（⌘,）：字体、字号、行高、光标样式、回滚行数、GPU 渲染、粘贴保护、剪贴板、右键行为、双击文件行为等，修改立即生效
- **双栏文件管理（SFTP / FTP 通用）**：左边本地、右边远程；文件名按类型上色，权限 rwx 分色显示
  - 双击文件或用 → / ← 按钮传输，也可以在两栏之间拖拽，或直接从 Finder 拖文件到远程栏上传
  - 支持整个文件夹上传和下载，显示进度和速度，传输可以取消
  - 远程文件可以新建文件 / 文件夹、重命名、删除、创建副本、移动到其他目录（也可以拖到文件夹上移动）、修改权限（chmod）
  - FTP 连接被服务器空闲断开后，下次操作会自动重连
  - 部分 FTP 服务器不支持修改权限（SITE CHMOD），这时会提示失败
- **在线编辑服务器文件**
  - **双击文本文件**（配置文件、脚本、代码、日志等）直接用内置编辑器打开，修改后 ⌘S 保存回服务器
  - 内置编辑器支持语法高亮（上百种语言和配置格式）、行号、查找替换（⌘F，支持正则）、跳转到行（⌘G）、自动换行、括号匹配、代码折叠
  - 自动识别文件编码（UTF-8 / GBK / Big5），保存时保持原编码、原换行符（LF / CRLF）和 BOM，也可以在底部状态栏手动切换
  - 任意文件都可以右键「**用本地应用打开**」：用 Mac 上的默认应用（如 VS Code、Word、预览）打开，**保存后自动上传回服务器**
- **编码设置**：会话里可以选 UTF-8 / GBK / Big5
  - 终端：服务器使用 GBK 时，中文输出和输入都会正确转换
  - FTP：Windows 或较老的 FTP 服务器上的 GBK 中文文件名能正确显示、上传、下载和改名
  - SFTP 文件名始终按 UTF-8 处理（底层库的限制）
- **终端+文件模式**：终端和文件管理上下同时显示（⌘3）
- **安全**
  - 密码和口令用 macOS 钥匙串 / Windows DPAPI 加密后保存在本机
  - 首次连接会确认服务器指纹，指纹变化时会发出警告（防止中间人攻击）
- **断线重连**：连接断开后，在终端里按 Enter 就能重新连接

## 怎么找到这些功能

- **新功能导览**：升级后第一次打开会自动显示；之后可以点标题栏右上角的 ✦ 按钮，或菜单栏「帮助 → 新功能介绍」再次查看。每项功能都有「试一试」按钮
- **标题栏右上角**：「搜索或执行命令」（命令面板）、✦ 新功能、? 快捷键一览、⚙ 设置
- **终端上方工具栏**：向右拆分、向下拆分、放大分屏、查找、更多操作（清屏、保存输出、均分分屏等）
- **欢迎页**：没有打开任何连接时，显示常用入口
- **快捷键一览**：⌘/

## 下载安装

### macOS

1. 打开本仓库的 [Releases](../../releases) 页面（或 [Actions](../../actions) 里最新一次成功构建的 Artifacts），下载安装包：
   - **Apple 芯片（M1/M2/M3/M4…）**：`SSHub-x.y.z-mac-arm64.dmg`
   - **Intel 芯片**：`SSHub-x.y.z-mac-x64.dmg`

   不知道是哪种芯片？点屏幕左上角  →「关于本机」，看「芯片」或「处理器」那一项。
2. 双击 dmg，把 SSHub 拖进「应用程序」文件夹。
3. **第一次打开**：这个应用没有经过 Apple 公证，macOS 会提示「Apple 无法验证"SSHub"是否包含恶意软件」。可以用下面任一方法解决：
   - 先点「完成」关掉提示，然后打开「系统设置 → 隐私与安全性」，拉到最下面，在"已阻止 SSHub"旁边点「仍要打开」，再确认一次；
   - macOS 14 及更早版本也可以在「应用程序」里**右键点 SSHub →「打开」→ 再点「打开」**；
   - 如果提示「已损坏，无法打开」，在「终端」里执行下面这条命令，然后再打开：

     ```bash
     xattr -cr /Applications/SSHub.app
     ```

### Windows（10 / 11）

1. 在 [Releases](../../releases) 页面下载：
   - **安装版（推荐）**：`SSHub-x.y.z-win-x64-setup.exe`；ARM 设备（如 Surface Pro X、Copilot+ PC）用 `-arm64-setup.exe`
   - **免安装版**：`SSHub-x.y.z-win-x64.zip`，解压到任意位置运行 `SSHub.exe`
2. 运行安装程序，按提示安装（可以选择安装位置，会在桌面和开始菜单创建快捷方式）。
3. **第一次运行**：应用还没有代码签名，Windows 可能提示「Windows 已保护你的电脑」。点 **更多信息 → 仍要运行** 即可，只需要一次。

Windows 上应用自己的快捷键使用 **Ctrl+Shift**（和 Windows Terminal 一样），这样 Ctrl+C、Ctrl+D、Ctrl+W、Ctrl+Z 等在终端里照常可用；有选中文字时 Ctrl+C 是复制，Ctrl+V 粘贴。应用菜单在左上角的 SSHub 图标里。

## 快捷键

| 功能 | macOS | Windows |
|---|---|---|
| 新建会话 | ⌘N | Ctrl+Shift+N |
| 搜索会话 / 标签页 | ⌘P | Ctrl+Shift+O |
| 命令面板 | ⌘⇧P | Ctrl+Shift+P |
| 设置 | ⌘, | Ctrl+, |
| 快速连接 | ⌘K | Ctrl+Shift+K |
| 关闭当前分屏（只有一个时关闭标签页） | ⌘W | Ctrl+Shift+W |
| 上一个 / 下一个标签页 | ⌘⇧[ / ⌘⇧] | Ctrl+Shift+Tab / Ctrl+Tab |
| 终端 / 文件传输 / 终端+文件 | ⌘1 / ⌘2 / ⌘3 | Ctrl+1 / Ctrl+2 / Ctrl+3 |
| 显示 / 隐藏会话列表 | ⌘B | Ctrl+Shift+B |
| 在终端中查找 | ⌘F | Ctrl+Shift+F |
| 清屏 | ⌘L | Ctrl+Shift+L |
| 终端复制 / 粘贴 | ⌘C / ⌘V | Ctrl+Shift+C / Ctrl+Shift+V（有选中时 Ctrl+C、Ctrl+V） |
| 向右 / 向下拆分终端 | ⌘D / ⌘⇧D | Alt+Shift++ / Alt+Shift+- |
| 在分屏间切换 | ⌘⌥←→↑↓ | Ctrl+Alt+←→↑↓ |
| 放大 / 还原当前分屏 | ⌘⇧Enter | Ctrl+Shift+Enter |
| 撤销关闭标签页 | ⌘Z / ⌘⇧T | Ctrl+Shift+T |
| 将终端输出保存为文件 | ⌘⇧S | Ctrl+Shift+S |
| 放大 / 缩小 / 重置字体 | ⌘+ / ⌘- / ⌘0 | Ctrl+= / Ctrl+- / Ctrl+0 |
| 快捷键一览 | ⌘/ | F1 |
| 在线编辑文件时保存 | ⌘S | Ctrl+S |
| 编辑器里查找替换 / 跳转到行 | ⌘F / ⌘G | Ctrl+F / Ctrl+G |

## 数据存放位置

数据目录：macOS 是 `~/Library/Application Support/SSHub/`，Windows 是 `%APPDATA%\SSHub\`：

- `sessions.json`：会话（密码用 macOS 钥匙串 / Windows DPAPI 加密后保存）
- `known_hosts.json`：已信任的 SSH 主机指纹
- `settings.json`：设置

## 开发

技术栈：Electron + React + TypeScript；SSH/SFTP 用 [ssh2](https://github.com/mscdex/ssh2)，FTP/FTPS 用 [basic-ftp](https://github.com/patrickjuchli/basic-ftp)，终端用 [xterm.js](https://xtermjs.org/)，打包用 electron-builder。

```bash
npm install
npm run dev        # 开发模式运行
npm run typecheck  # 类型检查
npm run dist:mac   # 打包 macOS dmg（需要在 Mac 上执行）
npm run dist:win   # 打包 Windows 安装程序和 zip（需要在 Windows 上执行）
```

每次推送代码后，GitHub Actions 会自动构建 macOS 的 dmg 和 Windows 的安装程序。推送 `v*` 格式的标签（例如 `v0.1.0`）时，还会自动发布 Release。

```
site/         官网（GitHub Pages，推送到 main 后自动部署）
  index.html    英文版（默认）
  zh/           中文版
src/
  main/       主进程
    ssh.ts          SSH 连接与终端
    ftp.ts          FTP / FTPS 连接
    sftpfs.ts       SFTP 文件操作
    ftpfs.ts        FTP 文件操作
    connections.ts  连接管理与传输队列（两种协议共用）
    store.ts        会话存储（密码加密）
  shared/keymap.ts  macOS / Windows 两套快捷键（菜单和界面共用一张表）
  preload/    安全桥接（contextBridge）
  renderer/   界面（React）
  shared/     共享类型
```

## 许可证

[Apache-2.0](LICENSE)
