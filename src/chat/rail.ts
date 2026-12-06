// Trilho do trabalho do agente (= desktop, DESIGN.md §6 "Trilho"; pedido do usuário 2026-12-06),
// parte pura e testável: o raciocínio e as chamadas de tool são nós (bolinha · passo) ligados por uma
// linha vertical, que continua entre as respostas seguidas do turno. Texto do agente, notas (busca
// nativa de tools, fim de chamada) e erros ficam fora do trilho, "normais".
import type { StoredMessage, StreamDraft } from '@shared/types'
import { nativeSearches } from '@shared/toolSearch'
import type { ToolRun } from '@/remote/mirror'
import type { Row } from './viewModel'

export type BlockKind = 'reasoning' | 'tool' | 'text' | 'note' | 'error'

export const RAIL_KINDS: ReadonlySet<BlockKind> = new Set<BlockKind>(['reasoning', 'tool'])

/** Os blocos de uma resposta gravada, na ordem em que ela é desenhada. */
export function assistantBlocks(m: StoredMessage): BlockKind[] {
  if (m.message.role !== 'assistant') return []
  const out: BlockKind[] = []
  if (m.message.reasoning || (m.meta.reasoningMs ?? 0) > 0) out.push('reasoning')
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
  // nada ainda além do raciocínio: o "Gerando resposta…" fica fora do trilho
  if (!d.content && !d.toolCalls.length && !reasoning) out.push('note')
  return out
}

/** Pontas: começa num passo (`in`); termina num passo e o agente seguiu (`out`). */
export function railEdges(blocks: BlockKind[], hasTools: boolean): { in: boolean; out: boolean } {
  if (!blocks.length) return { in: false, out: false }
  return {
    in: RAIL_KINDS.has(blocks[0]),
    out: hasTools && RAIL_KINDS.has(blocks[blocks.length - 1])
  }
}

export interface RailLink {
  /** A linha vem da linha de cima (a 1ª bolinha não abre a linha). */
  up: boolean
  /** A linha segue para a linha de baixo (a última bolinha não fecha a linha). */
  down: boolean
}

function rowEdges(r: Row): { in: boolean; out: boolean } {
  if (r.kind === 'message' && r.type === 'assistant')
    return railEdges(assistantBlocks(r.msg), hasToolCalls(r.msg))
  if (r.kind === 'draft')
    return railEdges(
      draftBlocks(r.draft, !!r.draft.reasoning || r.clock != null),
      r.draft.toolCalls.length > 0
    )
  return { in: false, out: false }
}

const hasToolCalls = (m: StoredMessage): boolean =>
  m.message.role === 'assistant' && !!m.message.tool_calls?.length

/** Como cada linha da lista se liga às vizinhas no trilho (só as que têm alguma ligação). */
export function railLinks(rows: readonly Row[]): Map<string, RailLink> {
  const edges = rows.map(rowEdges)
  const out = new Map<string, RailLink>()
  rows.forEach((r, i) => {
    const up = edges[i].in && !!edges[i - 1]?.out
    const down = edges[i].out && !!edges[i + 1]?.in
    if (up || down) out.set(r.key, { up, down })
  })
  return out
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
