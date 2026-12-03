import { useState } from 'react'
import { KEYCHAIN } from '../keys'
import { ENCODING_LABELS, type AuthType, type Encoding, type FtpSecurity, type Protocol, type SessionInfo, type SessionInput } from '../../../shared/types'
import { Modal } from './Modal'
import { errMsg } from '../util'

export function SessionDialog(props: {
  session?: SessionInfo
  /** 新建时预填的分组 */
  defaultGroup?: string
  groups: string[]
  onClose: () => void
  onSaved: (s: SessionInfo, connect: boolean) => void
}) {
  const s = props.session
  const [protocol, setProtocol] = useState<Protocol>(s?.protocol ?? 'ssh')
  const [security, setSecurity] = useState<FtpSecurity>(s?.ftp?.security ?? 'none')
  const [ignoreCert, setIgnoreCert] = useState(s?.ftp?.ignoreCert ?? false)
  const [anonymous, setAnonymous] = useState(s?.ftp?.anonymous ?? false)
  const [encoding, setEncoding] = useState<Encoding>(s?.encoding ?? 'utf8')
  const [name, setName] = useState(s?.name ?? '')
  const [group, setGroup] = useState(s?.group ?? props.defaultGroup ?? '')
  const [host, setHost] = useState(s?.host ?? '')
  const [port, setPort] = useState(String(s?.port ?? 22))
  const [username, setUsername] = useState(s?.username ?? 'root')
  const [authType, setAuthType] = useState<AuthType>(s?.authType ?? 'password')
  const [password, setPassword] = useState('')
  const [keyPath, setKeyPath] = useState(s?.privateKeyPath ?? '~/.ssh/id_ed25519')
  const [passphrase, setPassphrase] = useState('')
  const [clearPassword, setClearPassword] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [test, setTest] = useState<{ state: 'running' | 'ok' | 'fail'; text: string } | null>(null)
  const isFtp = protocol === 'ftp'

  /** 切换协议 / 加密方式时，如果端口还是默认值就跟着改 */
  const defaultPort = (pr: Protocol, sec: FtpSecurity): string => (pr === 'ssh' ? '22' : sec === 'implicit' ? '990' : '21')
  const switchProtocol = (pr: Protocol): void => {
    if (['22', '21', '990'].includes(port)) setPort(defaultPort(pr, security))
    if (pr === 'ftp' && username === 'root') setUsername('')
    if (pr === 'ssh' && !username) setUsername('root')
    setProtocol(pr)
  }
  const switchSecurity = (sec: FtpSecurity): void => {
    if (['21', '990'].includes(port)) setPort(defaultPort('ftp', sec))
    setSecurity(sec)
  }

  /** 校验表单并生成提交内容；有错误时显示错误并返回 null */
  const buildInput = (): SessionInput | null => {
    setError('')
    if (!host.trim()) return setError('请填写主机地址'), null
    if (!username.trim() && !(isFtp && anonymous)) return setError('请填写用户名'), null
    const p = Number(port)
    if (!Number.isInteger(p) || p < 1 || p > 65535) return setError('端口应为 1-65535'), null
    const input: SessionInput = {
      id: s?.id,
      protocol,
      ftp: isFtp ? { security, ignoreCert, anonymous } : undefined,
      encoding,
      name,
      group,
      host,
      port: p,
      username: isFtp && anonymous ? username.trim() || 'anonymous' : username,
      authType: isFtp ? 'password' : authType,
      privateKeyPath: !isFtp && authType === 'key' ? keyPath : undefined
    }
    if (password) input.password = password
    else if (clearPassword) input.password = ''
    if (passphrase) input.passphrase = passphrase
    return input
  }

  const runTest = async (): Promise<void> => {
    const input = buildInput()
    if (!input) return
    setTest({ state: 'running', text: `正在连接 ${input.host}:${input.port}…` })
    try {
      const r = await window.api.sessions.test(input)
      setTest({ state: 'ok', text: `连接成功 · ${r.ms} ms${r.server ? ' · ' + r.server : ''}` })
    } catch (e) {
      setTest({ state: 'fail', text: errMsg(e) })
    }
  }

  const save = async (connect: boolean): Promise<void> => {
    const input = buildInput()
    if (!input) return
    setSaving(true)
    try {
      const saved = await window.api.sessions.save(input)
      props.onSaved(saved, connect)
    } catch (e) {
      setError(errMsg(e))
      setSaving(false)
    }
  }

  const pickKey = async (): Promise<void> => {
    const f = await window.api.ui.pickFile('选择私钥文件')
    if (f) setKeyPath(f)
  }

  return (
    <Modal
      title={s ? '编辑会话' : '新建会话'}
      width={520}
      onClose={props.onClose}
      footer={
        <>
          <button className="test-btn" disabled={test?.state === 'running'} onClick={() => void runTest()} data-test-connection>
            {test?.state === 'running' ? <span className="spinner" /> : <span className="test-dot" />}
            测试连接
          </button>
          <span className="grow" />
          {error && <span className="form-error">{error}</span>}
          <button onClick={props.onClose}>取消</button>
          <button disabled={saving} onClick={() => save(false)}>
            保存
          </button>
          <button className="primary" disabled={saving} onClick={() => save(true)}>
            保存并连接
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label>协议</label>
        <div className="segmented">
          <button className={!isFtp ? 'active' : ''} onClick={() => switchProtocol('ssh')}>
            SSH / SFTP
          </button>
          <button className={isFtp ? 'active' : ''} onClick={() => switchProtocol('ftp')}>
            FTP / FTPS
          </button>
        </div>

        <label>名称</label>
        <input className="input" value={name} placeholder="可选，例如：生产服务器" onChange={(e) => setName(e.target.value)} />

        <label>分组</label>
        <input
          className="input"
          value={group}
          list="session-groups"
          placeholder="可选，例如：公司"
          onChange={(e) => setGroup(e.target.value)}
        />
        <datalist id="session-groups">
          {props.groups.map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>

        <label>主机</label>
        <div className="row">
          <input
            className="input grow"
            value={host}
            autoFocus
            placeholder="IP 或域名"
            onChange={(e) => setHost(e.target.value)}
          />
          <span className="muted">端口</span>
          <input className="input port" value={port} onChange={(e) => setPort(e.target.value)} />
        </div>

        {isFtp && (
          <>
            <label>加密</label>
            <select className="input" value={security} onChange={(e) => switchSecurity(e.target.value as FtpSecurity)}>
              <option value="none">无（明文 FTP）</option>
              <option value="explicit">显式 FTPS（FTP over TLS，推荐）</option>
              <option value="implicit">隐式 FTPS（通常 990 端口）</option>
            </select>
            {security !== 'none' && (
              <>
                <label />
                <label className="checkbox" style={{ marginTop: 0 }}>
                  <input type="checkbox" checked={ignoreCert} onChange={(e) => setIgnoreCert(e.target.checked)} />
                  跳过证书校验（服务器使用自签名证书时勾选）
                </label>
              </>
            )}
            <label />
            <label className="checkbox" style={{ marginTop: 0 }}>
              <input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} />
              匿名登录
            </label>
          </>
        )}

        {!(isFtp && anonymous) && (
          <>
            <label>用户名</label>
            <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} />
          </>
        )}

        {!isFtp && (
          <>
            <label>认证方式</label>
            <div className="segmented">
              {(
                [
                  ['password', '密码'],
                  ['key', '私钥'],
                  ['agent', 'Agent / 默认密钥']
                ] as [AuthType, string][]
              ).map(([v, l]) => (
                <button key={v} className={authType === v ? 'active' : ''} onClick={() => setAuthType(v)}>
                  {l}
                </button>
              ))}
            </div>
          </>
        )}

        {(isFtp ? !anonymous : authType === 'password') && (
          <>
            <label>密码</label>
            <div>
              <input
                className="input full"
                type="password"
                value={password}
                placeholder={s?.hasPassword ? '已保存（留空则不修改）' : '填写后会记住；留空则每次连接时询问'}
                onChange={(e) => setPassword(e.target.value)}
              />
              {s?.hasPassword && (
                <label className="checkbox">
                  <input type="checkbox" checked={clearPassword} onChange={(e) => setClearPassword(e.target.checked)} />
                  清除已保存的密码
                </label>
              )}
            </div>
          </>
        )}

        {!isFtp && authType === 'key' && (
          <>
            <label>私钥文件</label>
            <div className="row">
              <input className="input grow" value={keyPath} onChange={(e) => setKeyPath(e.target.value)} />
              <button onClick={pickKey}>浏览…</button>
            </div>
            <label>私钥口令</label>
            <input
              className="input"
              type="password"
              value={passphrase}
              placeholder={s?.hasPassphrase ? '已保存（留空则不修改）' : '没有口令可留空'}
              onChange={(e) => setPassphrase(e.target.value)}
            />
          </>
        )}

        <label>编码</label>
        <div>
          <select className="input full" value={encoding} onChange={(e) => setEncoding(e.target.value as Encoding)}>
            {(Object.keys(ENCODING_LABELS) as Encoding[]).map((k) => (
              <option key={k} value={k}>
                {ENCODING_LABELS[k]}
              </option>
            ))}
          </select>
          <div className="muted small field-hint">
            {isFtp
              ? '服务器上中文文件名显示为乱码时，改为 GBK（常见于 Windows 和较老的 FTP 服务器）。'
              : '终端中文显示为乱码时，改为与服务器一致的编码（服务器 locale 为 zh_CN.GBK 时选 GBK）。SFTP 文件名始终按 UTF-8 处理。'}
          </div>
        </div>

        {!isFtp && authType === 'agent' && (
          <>
            <label />
            <div className="muted small">使用系统 SSH Agent 中的密钥，以及 ~/.ssh 下的默认私钥（id_ed25519 / id_ecdsa / id_rsa），和终端里直接 ssh 的行为一致。</div>
          </>
        )}
      </div>
      {test && (
        <div className={'test-result ' + test.state} role="status" data-test-result>
          <span className="test-icon">{test.state === 'ok' ? '✓' : test.state === 'fail' ? '✕' : ''}</span>
          {test.state === 'running' && <span className="spinner" />}
          <span>{test.text}</span>
        </div>
      )}
      {isFtp && security === 'none' && (
        <div className="warn-note small">明文 FTP 不加密，密码和文件内容在网络上可被截获。服务器支持的话建议选择 FTPS。</div>
      )}
      <div className="muted small" style={{ marginTop: 12 }}>
        密码和口令使用 {KEYCHAIN} 加密后保存在本机。
      </div>
    </Modal>
  )
}
