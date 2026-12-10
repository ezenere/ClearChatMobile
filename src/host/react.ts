// Ligações React do chat aberto: decide quem executa (este celular ou outro dispositivo — controle
// remoto) e entrega o mesmo modelo de tela (MirrorView) e as mesmas ações (`ChatDriver`) nos dois
// casos. O espelho local acompanha o runner deste aparelho.
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { ApprovalItemDecision } from '@shared/approvalPolicy'
import type { ApiMessage, AttachmentInfo, QuestionAnswer } from '@shared/types'
import type { VoiceMessageMeta } from '@shared/voiceCallMarks'
import type { OpenFileMeta } from '@shared/openFile'
import type { ChatState } from '@/data/types'
import { runnerActivity, runnerActivityKey, type RunnerActivity } from '@/chat/activity'
import { runConfigOf } from '@/data/inherit'
import { engine, store } from '@/data/native'
import type { MirrorView } from '@/remote/mirror'
import { remote } from '@/remote/native'
import type { CommandResult, HostMode } from '@/remote/types'
import { usesLocalTools } from './policy'
import { host, hostStack, onHostNotice } from './native'

/** Meta extra da mensagem do usuário no envio. */
export interface SendExtra {
  /**
   * `meta.voice` do ditado: nos chats executados aqui vai ao runner; no controle remoto vai em
   * `meta.voice` do `send`/`force` (desde 1.28.0, §8.6 — o host valida e grava; hosts < 1.28.0 a
   * descartam).
   */
  voice?: VoiceMessageMeta
  /** Arquivo selecionado (1.13.0): `meta: { openFile }` do `send`/`force` (§8.6). */
  openFile?: OpenFileMeta | null
}

/** Ações do chat aberto (os métodos do RemoteController, por kind do §8.6). */
export interface ChatDriver {
  send(
    chatId: string,
    sessionId: string,
    text: string,
    attachments: AttachmentInfo[],
    skills: string[],
    force?: boolean,
    extra?: SendExtra
  ): Promise<CommandResult>
  queueForce(chatId: string, sessionId: string, queuedId: string): Promise<CommandResult>
  queueRemove(chatId: string, sessionId: string, queuedId: string): Promise<CommandResult>
  stop(chatId: string, sessionId: string): Promise<CommandResult>
  stopSubagents(chatId: string): Promise<CommandResult>
  approve(
    chatId: string,
    requestId: string,
    decision: 'allow' | 'deny',
    items?: ApprovalItemDecision[]
  ): Promise<CommandResult>
  smartOverride(chatId: string, messageId: string): Promise<CommandResult>
  answer(chatId: string, requestId: string, answers: QuestionAnswer[]): Promise<CommandResult>
  cancelQuestion(chatId: string, requestId: string): Promise<CommandResult>
  retry(chatId: string, requestId: string, action: 'retry' | 'cancel'): Promise<CommandResult>
  regenerate(chatId: string, sessionId: string, messageId?: string): Promise<CommandResult>
  editMessage(chatId: string, messageId: string, message: ApiMessage): Promise<CommandResult>
  deleteMessage(chatId: string, messageId: string): Promise<CommandResult>
  compact(chatId: string, sessionId: string, opts?: { retry?: boolean }): Promise<CommandResult>
  extractMemory(chatId: string, sessionId: string): Promise<CommandResult>
  editBranch(chatId: string, messageId: string, message: ApiMessage): Promise<CommandResult>
  selectBranch(chatId: string, messageId: string): Promise<CommandResult>
}

/** Ações num chat executado neste celular (mesmo caminho das ações remotas, sem servidor). */
export const localDriver: ChatDriver = {
  send: (c, sessionId, text, attachments, _skills, force, extra) =>
    host.local(c, force ? 'force' : 'send', {
      sessionId,
      text,
      attachments,
      ...(extra?.voice ? { voice: extra.voice } : {}),
      ...(extra?.openFile ? { meta: { openFile: extra.openFile } } : {})
    }),
  queueForce: (c, sessionId, queuedId) => host.local(c, 'queue.force', { sessionId, queuedId }),
  queueRemove: (c, sessionId, queuedId) => host.local(c, 'queue.remove', { sessionId, queuedId }),
  stop: (c, sessionId) => host.local(c, 'stop', { sessionId }),
  stopSubagents: (c) => host.local(c, 'stop_subagents', {}),
  approve: (c, requestId, decision, items) =>
    host.local(c, 'approval', { requestId, decision, ...(items?.length ? { items } : {}) }),
  smartOverride: (c, messageId) => host.local(c, 'smart_override', { messageId }),
  answer: (c, requestId, answers) => host.local(c, 'question', { requestId, answers }),
  cancelQuestion: (c, requestId) => host.local(c, 'question', { requestId, cancel: true }),
  retry: (c, requestId, action) => host.local(c, 'retry', { requestId, action }),
  regenerate: (c, sessionId, messageId) =>
    host.local(c, 'branch.regenerate', { sessionId, ...(messageId ? { messageId } : {}) }),
  editMessage: (c, messageId, message) => host.local(c, 'message.edit', { messageId, message }),
  deleteMessage: (c, messageId) => host.local(c, 'message.delete', { messageId }),
  compact: (c, sessionId, opts) =>
    host.local(c, 'compact', { sessionId, ...(opts?.retry ? { opts: { retry: true } } : {}) }),
  extractMemory: (c, sessionId) => host.local(c, 'memory.extract', { sessionId }),
  editBranch: (c, messageId, message) => host.local(c, 'branch.edit', { messageId, message }),
  selectBranch: (c, messageId) => host.local(c, 'branch.select', { messageId })
}

export interface ChatRuntime {
  mode: HostMode
  /** Este celular executa (ou vai executar, no 1º envio) o chat. */
  local: boolean
  /**
   * O chat usa ferramentas locais (§8.9): o celular o executa SEM elas (§4.3.6) — só muda os
   * avisos (assumir pede confirmação forte).
   */
  localTools: boolean
  view: MirrorView | null
  driver: ChatDriver
  connected: boolean
}

/** Chat aberto: inscrição no stream (controle remoto) ou espelho local (executado aqui). */
export function useChatRuntime(
  chatId: string,
  state: ChatState | null,
  config: Record<string, unknown> | undefined
): ChatRuntime {
  useEffect(() => {
    remote.setActive(chatId)
    host.setActive(chatId)
    return () => {
      if (remote.activeChat === chatId) remote.setActive(null)
      host.setActive(null)
    }
  }, [chatId])
  const rv = useSyncExternalStore(remote.subscribe, remote.getVersion)
  const hv = useSyncExternalStore(host.subscribe, host.getVersion)
  // `rv`/`hv`/`state`/`config` são os gatilhos de releitura (o React Compiler memoiza chamadas a objetos externos)
  return useMemo(() => {
    const st = host.state(chatId) ?? state
    const mode = remote.mode(chatId)
    // a config com que o chat roda: efetiva (herança ao vivo da persona) com a voz em camadas
    const raw = store.getPlain('chat', chatId)?.config
    const localTools = usesLocalTools(raw !== undefined ? runConfigOf(store, raw) : config)
    // sem conta / "Só neste aparelho": todo chat roda aqui, sem servidor (as ferramentas locais
    // ficam de fora — o celular só manda ao modelo as tools que executa, §4.3.6)
    if (host.localOnlyChat(chatId))
      return {
        mode: 'local' as HostMode,
        local: true,
        localTools,
        view: host.view(chatId),
        driver: localDriver,
        connected: true
      }
    const mine = !!st?.host && st.host.device_id === host.deviceId
    // sem servidor, um chat que este celular executa continua local: o turno em andamento termina
    // aqui (a outbox sobe depois); começar outro turno espera a conexão
    const local =
      mode === 'local' || (mode === 'none' && !st?.host) || (mine && mode !== 'diverged')
    return {
      mode: mine && mode !== 'diverged' ? 'local' : mode,
      local,
      localTools,
      view: local ? host.view(chatId) : remote.view(chatId),
      driver: local ? localDriver : remote,
      connected: remote.isConnected
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatId, state, config, rv, hv])
}

/**
 * Renomear/apagar um chat da lista ou do menu: com conta vai ao servidor (motor, online); sem conta
 * fica só neste aparelho (outbox local, sobe no merge do primeiro login).
 */
export const chatActions = {
  rename: async (chatId: string, title: string): Promise<void> => {
    if (host.localOnlyChat(chatId)) hostStack.renameChatLocal(chatId, title)
    else await engine.renameChat(chatId, title)
  },
  remove: async (chatId: string): Promise<void> => {
    if (host.localOnlyChat(chatId)) await hostStack.deleteChatLocal(chatId)
    else await engine.deleteChat(chatId)
  }
}

// ---------------- estado dos chats executados aqui (bolinha da lista) ----------------

let activity: RunnerActivity = { busy: new Set(), waiting: new Set() }
let activityKey = runnerActivityKey(activity)
const activityListeners = new Set<() => void>()
let offActivity: (() => void) | null = null
let activityTimer: ReturnType<typeof setTimeout> | null = null
let activityPoll: ReturnType<typeof setInterval> | null = null

function readActivity(): void {
  const a = runnerActivity(hostStack.runner)
  const k = runnerActivityKey(a)
  // o fim de uma execução nem sempre emite evento depois de sair do mapa de execuções: enquanto
  // algum chat roda, relê de tempos em tempos
  if (a.busy.size && !activityPoll) activityPoll = setInterval(readActivity, 1500)
  else if (!a.busy.size && activityPoll) {
    clearInterval(activityPoll)
    activityPoll = null
  }
  if (k === activityKey) return
  activity = a
  activityKey = k
  for (const fn of activityListeners) fn()
}

function subscribeActivity(fn: () => void): () => void {
  activityListeners.add(fn)
  if (!offActivity) {
    readActivity()
    // eventos do runner (o draft chega a cada ~50 ms): relê no máximo a cada 80 ms
    offActivity = hostStack.runner.bus.on(() => {
      if (activityTimer) return
      activityTimer = setTimeout(() => {
        activityTimer = null
        readActivity()
      }, 80)
    })
  }
  return () => {
    activityListeners.delete(fn)
    if (activityListeners.size || !offActivity) return
    offActivity()
    offActivity = null
    if (activityTimer) clearTimeout(activityTimer)
    if (activityPoll) clearInterval(activityPoll)
    activityTimer = activityPoll = null
  }
}

/** Chats que o runner deste aparelho está executando / com pedido aberto ao usuário. */
export function useRunnerActivity(): RunnerActivity {
  return useSyncExternalStore(subscribeActivity, () => activity)
}

export { host, hostStack, onHostNotice }
