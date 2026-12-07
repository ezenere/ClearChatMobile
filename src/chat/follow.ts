// Rolagem da conversa (= desktop, `MessageList`: `holdTop`/`follow`, `sendReserve`/`trimSpacer`,
// `onScroll`; pedido do usuário 2026-12-07). Puro (testes em tests/follow.test.ts); quem mede e rola é
// `useMessageWindow`.
//
// 1. Enviar: a sua mensagem sobe até o TOPO da tela e um espaço reservado no fim (o rodapé da lista)
//    garante o lugar da resposta. O espaço é preso à MENSAGEM: encolhe conforme a resposta o ocupa
//    (`reserveHeight`), não conforme você rola. Mensagem alta (> meia tela): o fim dela fica na metade
//    de cima (`sendDelta`).
// 2. Preso ao fim, o conteúdo crescendo leva a tela pela regra do ÚLTIMO BLOCO da resposta (`holdOf`):
//    tool, cartão, "Gerando…" → segue o fim; TEXTO (escrevendo ou pronto) → segue só até o começo dele
//    chegar ao topo e para ali. Texto como 1ª coisa da resposta ao que você acabou de mandar: a
//    referência é a sua mensagem (a tela não se mexe; a resposta ocupa o espaço reservado). Texto
//    depois de uma tool é um bloco novo. Nunca rola para cima sozinha (`followTo`).
// 3. "No fim" = o fim do CONTEÚDO, sem o espaço reservado (`atRealBottom`).
import { isTypedUserMessage } from '@shared/smartApproveContext'
import type { Row } from './viewModel'

/** Margem do topo quando o acompanhamento para num bloco de texto / na mensagem enviada (= desktop). */
export const HOLD_MARGIN = 20
/** "No fim" (px do fim do conteúdo, sem o espaço reservado). */
export const BOTTOM_PX = 80
/** Respiro da lista em cima e embaixo (`contentContainerStyle`): o fim do conteúdo inclui o de baixo. */
export const LIST_PAD_TOP = 12
export const LIST_PAD_END = 16

/** Mensagem que você digitou (ou mandando agora, "enviando…"). */
export function isTypedRow(r: Row): boolean {
  return r.kind === 'sending' || (r.kind === 'message' && isTypedUserMessage(r.msg))
}

/** Índice da última mensagem que você digitou (-1 = nenhuma). */
export function lastTypedIndex(rows: readonly Row[]): number {
  for (let i = rows.length - 1; i >= 0; i--) if (isTypedRow(rows[i])) return i
  return -1
}

/**
 * Qual linha é "a mensagem que você mandou". Ela troca de chave no caminho ("enviando…" → a gravada),
 * então a referência é: a última digitada que não é a de antes do envio (`prev`). Achada, trava na
 * chave; se a travada era o "enviando…" e sumiu, procura de novo (a gravada chegou, ou ainda vai
 * chegar — controle remoto, fila); se era uma gravada e sumiu (outra versão, apagada), acabou.
 */
export interface SendRef {
  /** A última digitada antes do envio (null = nenhuma). */
  prev: string | null
  /** A linha achada (null = ainda não apareceu). */
  key: string | null
  /** A achada é o "enviando…" (pode ser trocada pela gravada). */
  sending: boolean
}

/** Chave da última mensagem que você digitou (null = nenhuma). */
export function lastTypedKey(rows: readonly Row[]): string | null {
  const i = lastTypedIndex(rows)
  return i >= 0 ? rows[i].key : null
}

/** A referência no momento do envio: a última digitada até agora (as "enviando…" contam). */
export function sendRef(all: readonly Row[], tail: readonly Row[]): SendRef {
  const t = lastTypedIndex(tail)
  const a = t >= 0 ? -1 : lastTypedIndex(all)
  return { prev: t >= 0 ? tail[t].key : a >= 0 ? all[a].key : null, key: null, sending: false }
}

/**
 * Onde está a mensagem do envio nas linhas da lista. `index` -1 = ainda não está (espera); null = não
 * existe mais (o envio acabou). `ref` = a referência atualizada (travada na linha achada).
 */
export function resolveSend(
  rows: readonly Row[],
  ref: SendRef
): { index: number; ref: SendRef } | null {
  if (ref.key !== null) {
    const i = rows.findIndex((r) => r.key === ref.key)
    if (i >= 0) return { index: i, ref }
    if (!ref.sending) return null
  }
  const free: SendRef = ref.key === null ? ref : { prev: ref.prev, key: null, sending: false }
  const ti = lastTypedIndex(rows)
  if (ti < 0 || rows[ti].key === free.prev) return { index: -1, ref: free }
  return {
    index: ti,
    ref: { prev: free.prev, key: rows[ti].key, sending: rows[ti].kind === 'sending' }
  }
}

/** Até onde o acompanhamento vai: o fim, a mensagem enviada (exata) ou o topo de uma linha de texto. */
export type Hold =
  { kind: 'end' } | { kind: 'send'; index: number } | { kind: 'row'; index: number }

const isAssistant = (r: Row): boolean => r.kind === 'message' && r.msg.message.role === 'assistant'
const hasTools = (r: Row): boolean =>
  r.kind === 'message' && r.msg.message.role === 'assistant' && !!r.msg.message.tool_calls?.length

/**
 * A regra do último bloco (= desktop `holdTop`). `sent` = índice da mensagem do envio que ainda
 * segura a tela (-1 = nenhuma: você já mexeu, ou ela não está na lista).
 */
export function holdOf(rows: readonly Row[], sent: number): Hold {
  const ti = lastTypedIndex(rows)
  const after = ti >= 0 ? rows.slice(ti + 1) : rows
  // texto depois de uma tool é um bloco novo: a referência deixa de ser a sua mensagem
  const toolsBefore = after.some(hasTools)
  const fromSend = sent >= 0 && ti === sent && !toolsBefore
  const lastIdx = rows.length - 1
  const last = rows[lastIdx]
  if (last?.kind === 'draft') {
    if (last.draft.toolCalls.length) return { kind: 'end' }
    if (fromSend) return { kind: 'send', index: sent }
    return { kind: 'row', index: lastIdx }
  }
  // acabou de mandar e nada respondido ainda: a mensagem segura a posição
  if (fromSend && !after.some(isAssistant)) return { kind: 'send', index: sent }
  if (
    !last ||
    last.kind !== 'message' ||
    last.msg.message.role !== 'assistant' ||
    hasTools(last) ||
    last.msg.meta.kind
  )
    return { kind: 'end' }
  if (fromSend) return { kind: 'send', index: sent }
  return { kind: 'row', index: lastIdx }
}

/**
 * Para onde o acompanhamento leva a tela agora (null = fica onde está). `y` = rolagem atual; `end` =
 * fim do conteúdo de verdade; `top` = topo da linha da regra (mesma origem de `y`); `delta` = o
 * deslocamento do envio. A mensagem enviada fica exatamente onde foi posta (enquanto você não mexe);
 * o resto só desce.
 */
export function followTo(
  hold: Hold,
  y: number,
  viewport: number,
  end: number,
  top: number | null,
  delta: number
): number | null {
  if (hold.kind === 'send') {
    if (top === null) return null
    const t = Math.max(0, top + delta)
    return Math.abs(t - y) > 0.5 ? t : null
  }
  let t = end - viewport
  if (hold.kind === 'row' && top !== null) t = Math.min(t, top - HOLD_MARGIN)
  t = Math.max(0, t)
  return t > y + 0.5 ? t : null
}

/** O acompanhamento iria até o fim (nenhum texto segura a tela antes dele). */
export function followsToEnd(
  hold: Hold,
  viewport: number,
  end: number,
  top: number | null
): boolean {
  if (hold.kind === 'end') return true
  if (hold.kind === 'send' || top === null) return false
  return top - HOLD_MARGIN >= end - viewport - 1
}

/** Deslocamento do topo da mensagem enviada: no topo (com margem) ou, alta, o fim dela no meio da tela. */
export function sendDelta(height: number, viewport: number): number {
  return height > viewport * 0.5 ? height - viewport * 0.5 : -HOLD_MARGIN
}

/**
 * Espaço reservado para a mensagem enviada ficar no alvo: `rowY` = topo dela e `endY` = fim do
 * conteúdo (sem o espaço), na mesma origem. Não depende da rolagem (rolar para cima não o apara).
 */
export function reserveHeight(rowY: number, delta: number, viewport: number, endY: number): number {
  return Math.max(0, Math.ceil(rowY + delta + viewport - endY))
}

/** Sem reserva: o espaço só encolhe, até o que mantém a tela onde está. */
export function trimHeight(current: number, y: number, viewport: number, end: number): number {
  if (current <= 0) return 0
  const need = Math.max(0, Math.ceil(y + viewport - end))
  return need < current ? need : current
}

/** No fim de verdade do conteúdo (o espaço reservado não conta). */
export function atRealBottom(y: number, viewport: number, end: number): boolean {
  return end - y - viewport < BOTTOM_PX
}

/**
 * O que muda quando a conversa cresce de verdade (linha nova no fim, resposta chegando) — e não só
 * quando as linhas são medidas. Ao abrir/ir para o fim, a tela fica no fim até isto mudar.
 */
export function contentSig(rows: readonly Row[]): string {
  const last = rows[rows.length - 1]
  if (!last) return ''
  if (last.kind !== 'draft') return last.key
  const d = last.draft
  return `${last.key}:${d.content.length}:${d.reasoning.length}:${d.toolCalls.length}`
}
