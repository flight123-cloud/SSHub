import { useSyncExternalStore } from 'react'
import type { MonitorInfo, MonitorSnapshot } from '../../shared/types'

/** 每个连接最近 2 分钟的监控数据（切换标签页回来时走势图还在） */
export interface MonitorState {
  snaps: MonitorSnapshot[]
  info?: MonitorInfo
  error?: string
}

const HISTORY = 60
const states = new Map<string, MonitorState>()
const listeners = new Set<() => void>()
let started = false

function emit(): void {
  listeners.forEach((l) => l())
}

function patch(id: string, p: (s: MonitorState) => MonitorState): void {
  states.set(id, p(states.get(id) ?? { snaps: [] }))
  emit()
}

function start(): void {
  if (started) return
  started = true
  window.api.monitor.onData((id, s) => patch(id, (st) => ({ ...st, error: undefined, snaps: [...st.snaps, s].slice(-HISTORY) })))
  window.api.monitor.onInfo((id, info) => patch(id, (st) => ({ ...st, info })))
  window.api.monitor.onError((id, error) => patch(id, (st) => ({ ...st, error })))
}

const EMPTY: MonitorState = { snaps: [] }

export function useMonitor(connId: string): MonitorState {
  start()
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => states.get(connId) ?? EMPTY
  )
}

export function forgetMonitor(connId: string): void {
  states.delete(connId)
}
