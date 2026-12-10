// Tipos do controle remoto (SYNC_PROTOCOL.md §8.2, §8.6).
import type { ChatState } from '@/data/types'

/**
 * Como o celular trata o chat (§8):
 * - none: chat sem host (executar no celular chega na fase 4)
 * - local: este aparelho é o host (fase 4)
 * - remote: outro dispositivo online é o host → controle remoto
 * - host-offline: o host é outro dispositivo e está offline/caiu (ou reconectando)
 * - offline: sem conexão com o servidor
 * - diverged: versões divergentes (§9)
 */
export type HostMode = 'none' | 'local' | 'remote' | 'host-offline' | 'offline' | 'diverged'

export interface Handover {
  to_device_id: string
  to_name: string
  mode: 'next_turn' | 'force'
  requested_at?: string
}

export interface Diverged {
  divergence_id: string
  device_id: string
  device_name: string
  base: number
  head: number
  since: string
}

export const handoverOf = (s: ChatState | null): Handover | null =>
  (s?.handover as Handover | null | undefined) ?? null

export const divergedOf = (s: ChatState | null): Diverged | null =>
  (s?.diverged as Diverged | null | undefined) ?? null

/** Kinds de comando do §8.6 (o servidor recusa qualquer outro com `invalid_request`). */
export const COMMAND_KINDS = [
  'send',
  'force',
  'queue.force',
  'queue.remove',
  'stop',
  'stop_subagents',
  'approval',
  'smart_override',
  'question',
  'retry',
  'regenerate',
  'message.edit',
  'message.delete',
  'compact',
  'memory.extract',
  'branch.edit',
  'branch.regenerate',
  'branch.select',
  'fs.list',
  'fs.read',
  // 1.28.0 — ambiente do host no controle remoto (§8.6, "Ambiente do host"): leituras sem janela
  'host.env',
  'models.list',
  'fs.dirs',
  'chat.root',
  // 1.8.0 — só chats só ao vivo (§23.5, §23.7)
  'history.list',
  'history.changes',
  'history.item',
  'chat.update',
  'attach.put',
  'attach.get'
] as const
export type CommandKind = (typeof COMMAND_KINDS)[number]

/** Leitura/transferência (sem janela, sem dedupe): no máximo 3 em voo por visualizador (§23.5). */
export const TRANSFER_KINDS: ReadonlySet<string> = new Set([
  'fs.list',
  'fs.read',
  // 1.28.0: no mesmo limite de leituras em voo (§8.6)
  'host.env',
  'models.list',
  'fs.dirs',
  'chat.root',
  'history.list',
  'history.changes',
  'history.item',
  'attach.put',
  'attach.get'
])

/**
 * O host de um chat que roda em OUTRO dispositivo, como o controle remoto o conhece (`ChatState.host`
 * ou o anúncio ao vivo). `online`: pode receber comandos (§8.6 "só com o host online").
 */
export interface HostRef {
  deviceId: string
  name: string
  /** `android`/`ios`/`linux`/`windows`/`macos` (vazio = servidor antigo, tratado como computador). */
  platform: string
  online: boolean
}

export interface CommandResult {
  status: 'accepted' | 'duplicate'
  queued?: boolean
  [k: string]: unknown
}

export interface RemoteNotice {
  chatId: string
  tone: 'info' | 'danger' | 'success'
  text: string
}
