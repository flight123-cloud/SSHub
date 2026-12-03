import { BrowserWindow, dialog, type WebContents } from 'electron'
import { Client, type ClientChannel, type ConnectConfig } from 'ssh2'
import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ConnectRequest, ConnectResult, Encoding, TestResult } from '../shared/types'
import { encode, streamDecoder } from './encoding'
import { knownHosts, sessionStore } from './store'
import { friendlyError } from './errors'
import { SftpFs } from './sftpfs'
import { markClosed, register, sendTo, get } from './connections'

/** 每个 SSH 连接的交互式 Shell 及其字符编码 */
const shells = new Map<string, { ch: ClientChannel; enc: Encoding }>()

/** SSH Agent 地址：macOS / Linux 用 SSH_AUTH_SOCK；Windows 默认用系统 OpenSSH Agent 的命名管道 */
function agentPath(): string | undefined {
  if (process.env.SSH_AUTH_SOCK) return process.env.SSH_AUTH_SOCK
  if (process.platform === 'win32') return '\\\\.\\pipe\\openssh-ssh-agent'
  return undefined
}

/** ~/.ssh 下第一个可读的默认私钥 */
function defaultPrivateKey(): Buffer | undefined {
  for (const f of ['id_ed25519', 'id_ecdsa', 'id_rsa']) {
    try {
      return fs.readFileSync(path.join(os.homedir(), '.ssh', f))
    } catch {
      /* 不存在或不可读 */
    }
  }
  return undefined
}

function expandHome(p: string): string {
  if (p === '~') return os.homedir()
  if (p.startsWith('~/')) return path.join(os.homedir(), p.slice(2))
  return p
}

/** 主机指纹校验：首次连接询问，变更时警告 */
function makeHostVerifier(hostPort: string, owner: WebContents) {
  return (key: Buffer, verify: (ok: boolean) => void): void => {
    const fp = 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
    const known = knownHosts.get(hostPort)
    if (known === fp) return verify(true)
    const win = BrowserWindow.fromWebContents(owner) ?? undefined
    const changed = !!known
    const opts: Electron.MessageBoxOptions = changed
      ? {
          type: 'warning',
          title: '主机密钥已变更',
          message: `警告：${hostPort} 的主机密钥与之前保存的不一致！`,
          detail: `这可能意味着有人在进行中间人攻击，也可能是服务器重装了系统。\n\n旧指纹：${known}\n新指纹：${fp}\n\n确定要信任新的密钥并继续连接吗？`,
          buttons: ['取消', '信任并继续'],
          defaultId: 0,
          cancelId: 0
        }
      : {
          type: 'question',
          title: '未知主机',
          message: `首次连接 ${hostPort}`,
          detail: `服务器主机密钥指纹：\n${fp}\n\n是否信任该主机并继续连接？`,
          buttons: ['取消', '信任并连接'],
          defaultId: 1,
          cancelId: 0
        }
    const p = win ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts)
    p.then((r) => {
      if (r.response === 1) {
        knownHosts.set(hostPort, fp)
        verify(true)
      } else verify(false)
    }).catch(() => verify(false))
  }
}

/** 建立 SSH 连接所需的凭据（已保存的会话、表单里未保存的内容都可以） */
export interface SshCred {
  host: string
  port: number
  username: string
  authType: 'password' | 'key' | 'agent'
  privateKeyPath?: string
  password?: string
  passphrase?: string
}

function sshConfig(c: SshCred, owner: WebContents): ConnectConfig {
  const host = c.host.trim()
  const port = Number(c.port) || 22
  const cfg: ConnectConfig = {
    host,
    port,
    username: c.username.trim(),
    readyTimeout: 20000,
    keepaliveInterval: 30000,
    keepaliveCountMax: 4,
    tryKeyboard: true,
    hostVerifier: makeHostVerifier(`${host}:${port}`, owner)
  }
  if (c.authType === 'password') {
    cfg.password = c.password
  } else if (c.authType === 'key') {
    const keyPath = expandHome(c.privateKeyPath || '~/.ssh/id_ed25519')
    try {
      cfg.privateKey = fs.readFileSync(keyPath)
    } catch {
      throw new Error('无法读取私钥文件：' + keyPath)
    }
    if (c.passphrase) cfg.passphrase = c.passphrase
    if (c.password) cfg.password = c.password
  } else {
    // SSH Agent + ~/.ssh 下的默认私钥（与终端里直接 ssh 的行为一致）
    const agent = agentPath()
    if (agent) cfg.agent = agent
    const key = defaultPrivateKey()
    if (key) cfg.privateKey = key
    if (!cfg.agent && !cfg.privateKey)
      throw new Error('未找到可用的密钥：SSH Agent 未运行，~/.ssh 下也没有 id_ed25519 / id_ecdsa / id_rsa')
  }
  return cfg
}

async function buildConfig(
  req: ConnectRequest,
  owner: WebContents
): Promise<{ cfg: ConnectConfig; title: string; password?: string; encoding: Encoding }> {
  if (req.sessionId) {
    const s = await sessionStore.getSecret(req.sessionId)
    if (!s) throw new Error('会话不存在')
    if (s.protocol === 'ftp') throw new Error('这是 FTP 会话')
    const password = req.password || s.plainPassword
    const cfg = sshConfig({ ...s, password, passphrase: s.plainPassphrase }, owner)
    sessionStore.touch(s.id)
    return { cfg, title: s.name, password, encoding: s.encoding ?? 'utf8' }
  }
  if (req.quick) {
    const q = req.quick
    const cfg: ConnectConfig = {
      host: q.host,
      port: q.port || 22,
      username: q.username,
      password: q.password,
      readyTimeout: 20000,
      keepaliveInterval: 30000,
      keepaliveCountMax: 4,
      tryKeyboard: true,
      hostVerifier: makeHostVerifier(`${q.host}:${q.port || 22}`, owner)
    }
    // 快速连接且未填密码时，尝试系统 SSH Agent 与默认私钥
    if (!q.password) {
      const agent = agentPath()
      if (agent) cfg.agent = agent
      const key = defaultPrivateKey()
      if (key) cfg.privateKey = key
    }
    return { cfg, title: `${q.username}@${q.host}`, password: q.password, encoding: q.encoding ?? 'utf8' }
  }
  throw new Error('缺少连接参数')
}

/** 连接并登录，成功后立即断开；返回耗时与服务器信息 */
export async function testSsh(c: SshCred, owner: WebContents): Promise<TestResult> {
  const cfg = sshConfig(c, owner)
  cfg.readyTimeout = 12000
  const client = new Client()
  client.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => finish(prompts.map(() => c.password ?? '')))
  const t0 = Date.now()
  try {
    await new Promise<void>((resolve, reject) => {
      client.once('ready', () => resolve())
      client.once('error', (err) => reject(new Error(friendlyError(err))))
      client.once('close', () => reject(new Error('连接已关闭')))
      client.connect(cfg)
    })
    const ms = Date.now() - t0
    // 顺便读一下系统信息（失败也不影响结果）
    const info = await new Promise<string>((resolve) => {
      const timer = setTimeout(() => resolve(''), 4000)
      client.exec(
        'uname -sm 2>/dev/null; (. /etc/os-release 2>/dev/null && echo "$PRETTY_NAME") || sw_vers -productName 2>/dev/null',
        (err, ch) => {
          if (err) return resolve('')
          let out = ''
          ch.on('data', (d: Buffer) => (out += d.toString()))
          ch.on('close', () => {
            clearTimeout(timer)
            resolve(out)
          })
        }
      )
    })
    const lines = info.split('\n').map((l) => l.trim()).filter(Boolean)
    return { ms, server: lines[1] || lines[0] || '' }
  } finally {
    client.end()
  }
}

export async function connect(req: ConnectRequest, owner: WebContents): Promise<ConnectResult> {
  const { cfg, title, password, encoding } = await buildConfig(req, owner)
  const client = new Client()

  client.on('keyboard-interactive', (_name, _instr, _lang, prompts, finish) => {
    // 常见的 keyboard-interactive 只问密码
    finish(prompts.map(() => password ?? ''))
  })

  await new Promise<void>((resolve, reject) => {
    let settled = false
    client.once('ready', () => {
      settled = true
      resolve()
    })
    client.once('error', (err) => {
      if (!settled) {
        settled = true
        reject(new Error(friendlyError(err)))
      }
    })
    client.once('close', () => {
      if (!settled) {
        settled = true
        reject(new Error('连接已关闭'))
      }
    })
    try {
      client.connect(cfg)
    } catch (err) {
      settled = true
      reject(new Error(friendlyError(err)))
    }
  })

  const sftpFs = new SftpFs(client)
  const conn = register({
    protocol: 'ssh',
    title,
    homeDir: '/',
    encoding,
    owner,
    fs: sftpFs,
    xfer: new SftpFs(client),
    end: () => client.end(),
    client
  })
  const id = conn.id

  client.on('error', (err) => sendTo(owner, 'ssh:error', id, friendlyError(err)))
  client.on('close', () => {
    shells.delete(id)
    const c = get(id)
    if (c) markClosed(c)
    sendTo(owner, 'ssh:closed', id)
  })

  // 打开交互式 Shell
  const shell = await new Promise<ClientChannel>((resolve, reject) => {
    client.shell(
      { term: 'xterm-256color', cols: req.cols || 80, rows: req.rows || 24 },
      {
        env:
          encoding === 'utf8'
            ? { LANG: 'en_US.UTF-8', LC_CTYPE: 'UTF-8' }
            : { LANG: encoding === 'gbk' ? 'zh_CN.GBK' : 'zh_TW.Big5' }
      },
      (err, stream) => (err ? reject(new Error(friendlyError(err))) : resolve(stream))
    )
  })
  shells.set(id, { ch: shell, enc: encoding })
  if (encoding === 'utf8') {
    // UTF-8 直接传字节，xterm 自己解码
    shell.on('data', (d: Buffer) => sendTo(owner, 'ssh:data', id, new Uint8Array(d)))
    shell.stderr.on('data', (d: Buffer) => sendTo(owner, 'ssh:data', id, new Uint8Array(d)))
  } else {
    const out = streamDecoder(encoding)
    const err = streamDecoder(encoding)
    shell.on('data', (d: Buffer) => sendTo(owner, 'ssh:data', id, out.write(d)))
    shell.stderr.on('data', (d: Buffer) => sendTo(owner, 'ssh:data', id, err.write(d)))
  }
  shell.on('close', () => client.end())

  // 预先获取远程 home 目录
  try {
    conn.homeDir = await sftpFs.realpath('.')
  } catch {
    /* 部分服务器不支持 SFTP，忽略 */
  }

  return { connId: id, protocol: 'ssh', encoding, title, homeDir: conn.homeDir }
}

export function write(connId: string, data: string): void {
  const sh = shells.get(connId)
  if (!sh) return
  sh.ch.write(sh.enc === 'utf8' ? data : encode(data, sh.enc))
}

export function resize(connId: string, cols: number, rows: number): void {
  const sh = shells.get(connId)
  if (sh && cols > 0 && rows > 0) sh.ch.setWindow(rows, cols, 0, 0)
}
