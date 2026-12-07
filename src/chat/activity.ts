// Estado de um chat para a bolinha da lista e do cabeçalho (ui/StatusDot): em execução, pedindo algo
// ao usuário (aprovação, questionário, falha de conexão) ou parado. Pedido do usuário 2026-12-07, no
// lugar dos textos "rodando", "ocioso", "aguardando você". A conexão do host não entra aqui: ela
// aparece no nome do dispositivo (esmaecido) e no "Reconectando <dispositivo>". Puro.
import type { ChatState } from '@/data/types'

export type ChatActivity = 'running' | 'waiting' | null

const WAITING = new Set(['awaiting_approval', 'awaiting_input', 'awaiting_retry'])
/** `waiting` = sessão dormindo até os subagentes em segundo plano: o chat segue em execução. */
const RUNNING = new Set(['running', 'waiting'])

/** Junta os status (já os exibidos) das sessões de um chat: pedindo algo > em execução > parado. */
export function activityOf(statuses: Iterable<string>, pending = 0): ChatActivity {
  if (pending > 0) return 'waiting'
  let running = false
  for (const s of statuses) {
    if (WAITING.has(s)) return 'waiting'
    if (RUNNING.has(s)) running = true
  }
  return running ? 'running' : null
}

/** O que o runner DESTE aparelho está fazendo, por chat. */
export interface RunnerActivity {
  busy: ReadonlySet<string>
  waiting: ReadonlySet<string>
}

interface RunnerLike {
  busyChats(): Set<string>
  approvals: { list(): { chatId: string }[] }
  questions: { list(): { chatId: string }[] }
  retries: { list(): { chatId: string }[] }
}

export function runnerActivity(r: RunnerLike): RunnerActivity {
  const waiting = new Set<string>()
  for (const x of r.approvals.list()) waiting.add(x.chatId)
  for (const x of r.questions.list()) waiting.add(x.chatId)
  for (const x of r.retries.list()) waiting.add(x.chatId)
  return { busy: r.busyChats(), waiting }
}

/** Chave estável (a tela só redesenha quando algum chat muda de estado). */
export const runnerActivityKey = (a: RunnerActivity): string =>
  `${[...a.busy].sort().join(',')}|${[...a.waiting].sort().join(',')}`

/**
 * Estado de um chat da lista: o runner daqui primeiro; executado em outro dispositivo, a janela de
 * escrita aberta (§8.2 — o host a fecha ~1 s depois de ficar ocioso) com o status que ele grava nas
 * sessões (§4.3.7: transitórios só valem com a janela aberta).
 */
export function listActivity(
  chatId: string,
  state: ChatState | null | undefined,
  me: string,
  runner: RunnerActivity,
  sessionStatuses: (chatId: string) => string[]
): ChatActivity {
  if (runner.waiting.has(chatId)) return 'waiting'
  if (runner.busy.has(chatId)) return 'running'
  const w = state?.window
  if (!w || !state?.host || state.host.device_id === me) return null
  return activityOf(sessionStatuses(chatId)) ?? (w.purpose === 'run' ? 'running' : null)
}

/** Chat só ao vivo (§23.4): o status do anúncio; com o host reconectando, sem bolinha. */
export function liveActivity(
  status: 'idle' | 'running' | 'waiting',
  reconnecting: boolean
): ChatActivity {
  if (reconnecting) return null
  return status === 'running' ? 'running' : status === 'waiting' ? 'waiting' : null
}

/** Texto para o leitor de tela (null = parado). */
export const activityLabel = (a: ChatActivity): string | null =>
  a === 'running' ? 'em execução' : a === 'waiting' ? 'esperando você' : null
