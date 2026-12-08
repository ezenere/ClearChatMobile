// Textos dos avisos da conversa (puros; tests/chatNotices.test.ts), = MessageList/ShellDoneCard do
// desktop:
// - erro com falha classificada (protocolo 1.23.0, §4.3.8 "Falha do provedor"): a frase curta
//   (`failurePhrase`) no lugar do texto cru, que fica em "Erro original" (recolhido);
// - comando em segundo plano terminado (1.24.0, §4.3.8, `kind: 'shell-done'` com `meta.shellJob`):
//   o comando, como terminou (código/sinal), a duração e as últimas linhas da saída. Sem o `meta`
//   (outro escritor), só o texto.
import { contentText } from '@shared/attachments'
import { failurePhrase } from '@shared/modelNotices'
import {
  fmtJobDuration,
  shellDoneOutput,
  shellJobEndText,
  type ShellJobMeta
} from '@shared/shellJobs'
import type { StoredMessage } from '@shared/types'

/** O texto de uma mensagem de erro (`meta.kind: 'error'`) para a tela. */
export function errorView(
  msg: Pick<StoredMessage, 'message' | 'meta'>,
  timeZone?: string
): { text: string; detail: string | null } {
  const raw = msg.meta.error ?? contentText(msg.message.content)
  const phrase = failurePhrase(msg.meta, timeZone)
  if (phrase) return { text: phrase, detail: raw || null }
  return { text: raw || 'Erro', detail: null }
}

/** Tom do resultado: verde = código 0; neutro = parado pelo usuário; aviso = o app fechou; vermelho. */
export type ShellDoneTone = 'success' | 'subtle' | 'warning' | 'danger'

export interface ShellDoneView {
  /** O `meta.shellJob` (null = sem ele: só o texto). */
  job: ShellJobMeta | null
  /** "código 1", "encerrado pelo usuário (sinal SIGTERM)"… */
  status: string
  tone: ShellDoneTone
  /** "17 min 12 s". */
  duration: string
  /** O trecho da saída do `content` (null = não tem o bloco). */
  output: string | null
  /** O fim da saída (fechado): até 3 linhas. */
  tail: string
  /** O `content` inteiro (o texto exato que vai ao modelo). */
  text: string
}

/** Fechado, o card mostra só o fim da saída (o que costuma dizer como terminou). */
export const lastLines = (s: string, n: number): string => s.trim().split('\n').slice(-n).join('\n')

export function shellDoneView(msg: Pick<StoredMessage, 'message' | 'meta'>): ShellDoneView {
  const text = msg.message.role === 'user' ? contentText(msg.message.content) : ''
  const j = isShellJob(msg.meta.shellJob) ? msg.meta.shellJob : null
  const output = shellDoneOutput(text)
  const tone: ShellDoneTone = !j
    ? 'subtle'
    : j.endedBy === 'user'
      ? 'subtle'
      : j.endedBy === 'app-closed'
        ? 'warning'
        : j.exitCode === 0
          ? 'success'
          : 'danger'
  return {
    job: j,
    status: j ? shellJobEndText(j) : '',
    tone,
    duration: j ? fmtJobDuration(j.durationMs) : '',
    output,
    tail: output === null ? '' : lastLines(output, 3) || '(sem saída)',
    text
  }
}

/** `meta.shellJob` utilizável (outro escritor pode mandar algo torto: a tela não quebra). */
function isShellJob(j: unknown): j is ShellJobMeta {
  if (!j || typeof j !== 'object') return false
  const o = j as Record<string, unknown>
  return (
    typeof o.id === 'string' &&
    typeof o.command === 'string' &&
    (o.exitCode === null || typeof o.exitCode === 'number') &&
    typeof o.durationMs === 'number'
  )
}
