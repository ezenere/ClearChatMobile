// Trilho do trabalho do agente (= desktop, DESIGN.md §6 "Trilho"; pedido do usuário 2026-12-06). As
// regras são as do desktop (`@vendor/renderer/rail`: bolinha cheia no raciocínio e nas tools, vazada
// na chamada que começa com texto, a linha da primeira à última bolinha do trecho, faixa entre
// chamadas com as informações da de cima, tracejada quando a linha passa); aqui fica a ponte com a
// lista do celular: os blocos de cada resposta e o plano a partir das linhas (`Row`).
import type { StoredMessage, StreamDraft } from '@shared/types'
import { nativeSearches } from '@shared/toolSearch'
import { planRail, type BlockKind, type CallRail, type RailEntry } from '@vendor/renderer/rail'
import type { ToolRun } from '@/remote/mirror'
import type { Row } from './viewModel'

export {
  callLines,
  dotOf,
  SOLO_RAIL,
  type BlockKind,
  type BlockLine,
  type CallRail
} from '@vendor/renderer/rail'

/**
 * Os blocos de uma resposta gravada, na ordem em que ela é desenhada (no celular o present_file é um
 * passo de tool comum — sem os cards de arquivo do desktop).
 */
export function assistantBlocks(m: StoredMessage): BlockKind[] {
  if (m.message.role !== 'assistant') return []
  const out: BlockKind[] = []
  if (m.message.reasoning || (m.meta.reasoningMs ?? 0) > 0) out.push('reasoning')
  // o marcador da interrupção (§4.3.8) também é um bloco de texto: só a marca, nunca o `content`
  if (m.message.content || m.meta.voice?.unheard || m.meta.interrupted) out.push('text')
  if (nativeSearches(m.message.native).length) out.push('note')
  for (const tc of m.message.tool_calls ?? [])
    out.push(tc.function.name === 'end_call' ? 'note' : 'tool')
  if (m.meta.error) out.push('error')
  return out
}

/** Os blocos da resposta chegando (`reasoning`: o raciocínio aparece — texto ou relógio). */
export function draftBlocks(d: StreamDraft, reasoning: boolean): BlockKind[] {
  const out: BlockKind[] = []
  if (reasoning) out.push('reasoning')
  if (d.content) out.push('text')
  for (const tc of d.toolCalls) out.push(tc.name === 'end_call' ? 'note' : 'tool')
  // nada ainda além do raciocínio: o "Gerando resposta…"
  if (!d.content && !d.toolCalls.length && !reasoning) out.push('note')
  return out
}

const hasToolCalls = (m: StoredMessage): boolean =>
  m.message.role === 'assistant' && !!m.message.tool_calls?.length

/** Uma linha da lista no plano do trilho: resposta do agente, rascunho ou outra coisa (fecha o trecho). */
function entryOf(r: Row): RailEntry {
  if (r.kind === 'message' && r.type === 'assistant')
    return { id: r.key, blocks: assistantBlocks(r.msg), tools: hasToolCalls(r.msg) }
  if (r.kind === 'draft')
    return {
      id: r.key,
      blocks: draftBlocks(r.draft, !!r.draft.reasoning || r.clock != null),
      tools: r.draft.toolCalls.length > 0,
      draft: true
    }
  return { id: r.key, blocks: null, tools: false }
}

// o mesmo objeto para o mesmo lugar no trilho: as linhas (memo) só redesenham quando ele muda
const interned = new Map<string, CallRail>()
function intern(c: CallRail): CallRail {
  const k = `${+c.marked}${+c.into}${+c.out}${c.after}`
  let v = interned.get(k)
  if (!v) interned.set(k, (v = Object.freeze({ ...c })))
  return v
}

/**
 * O lugar de cada resposta da lista no trilho (chave da linha). `pending` = o agente segue depois da
 * última resposta gravada (rodando, ainda sem rascunho): a faixa dela aparece, sem linha nem tracejado
 * até a próxima chamada chegar.
 */
export function railPlanOf(rows: readonly Row[], pending: boolean): Map<string, CallRail> {
  // o separador da troca de modelo (1.21.0) fecha o trecho: a linha não passa por cima dele (= desktop)
  const entries = rows.flatMap((r): RailEntry[] =>
    r.kind === 'message' && r.modelSwitch
      ? [{ id: '', blocks: null, tools: false }, entryOf(r)]
      : [entryOf(r)]
  )
  const plan = planRail(entries, pending)
  for (const [k, v] of plan) plan.set(k, intern(v))
  return plan
}

/** Resposta gravada com tools: o trecho continua na linha seguinte. */
const continues = (r: Row): boolean =>
  r.kind === 'message' && r.type === 'assistant' && hasToolCalls(r.msg)
const isCall = (r: Row): boolean => r.kind === 'message' && r.type === 'assistant'

/**
 * O plano só das linhas montadas (`rows[start, end)` + `tail` — envio e rascunho, que só entram com a
 * janela no fim). O trecho cortado pela janela entra inteiro (de onde ele começa acima a onde termina
 * abaixo), para a linha e o tracejado continuarem certos nas pontas; o custo fica no tamanho da
 * janela, não no da conversa.
 */
export function railPlanWindow(
  rows: readonly Row[],
  start: number,
  end: number,
  tail: readonly Row[],
  pending: boolean
): Map<string, CallRail> {
  let a = start
  while (a > 0 && continues(rows[a - 1])) a--
  let b = end
  while (b < rows.length && b > 0 && continues(rows[b - 1]) && isCall(rows[b])) b++
  const atEnd = b >= rows.length
  return railPlanOf(atEnd ? [...rows.slice(a, b), ...tail] : rows.slice(a, b), atEnd && pending)
}

export type DotTone = 'faint' | 'live' | 'success' | 'danger' | 'warning'

/** Cor da bolinha de um passo de tool: pedindo algo, rodando, ok, erro/negada, pendente. */
export function toolDotTone(
  result: StoredMessage | undefined,
  live:
    { run?: ToolRun; awaiting?: 'approval' | 'question' | null; streaming?: boolean } | undefined
): DotTone {
  if (!result && live?.awaiting) return 'warning'
  if (!result && (live?.run?.running || live?.run?.judging)) return 'live'
  if (!result) return 'faint'
  const s = result.meta.toolStatus ?? 'ok'
  return s === 'ok' ? 'success' : s === 'error' || s === 'denied' ? 'danger' : 'faint'
}
