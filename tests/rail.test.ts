// Trilho do agente (2026-12-06, = desktop): os blocos de cada resposta (raciocínio e tools no trilho;
// texto, notas e erros fora), as pontas de cada linha e como a lista liga as vizinhas — a linha
// segue entre respostas seguidas do turno que terminam e começam num passo.
import { describe, expect, it } from 'vitest'
import type { StoredMessage, StreamDraft } from '@shared/types'
import { assistantBlocks, draftBlocks, railEdges, railLinks, toolDotTone } from '@/chat/rail'
import type { Row, RowType } from '@/chat/viewModel'

let seq = 0
const msg = (
  message: StoredMessage['message'],
  meta: StoredMessage['meta'] = {}
): StoredMessage => ({
  id: `m${++seq}`,
  sessionId: 's',
  seq,
  message,
  meta,
  createdAt: 1_000 + seq
})
const call = (id: string, name = 'shell') => ({
  id,
  type: 'function' as const,
  function: { name, arguments: '{}' }
})
const row = (m: StoredMessage, type: RowType): Row => ({
  kind: 'message',
  key: m.id,
  type,
  msg: m,
  old: false,
  dayStart: false,
  switcherAbove: false
})

describe('trilho do agente', () => {
  it('blocos: raciocínio e tools no trilho; texto, busca nativa, fim de chamada e erro fora', () => {
    const m = msg(
      {
        role: 'assistant',
        content: 'Vou ver.',
        reasoning: 'pensando',
        tool_calls: [call('a'), call('b', 'end_call')]
      },
      { error: 'falhou' }
    )
    expect(assistantBlocks(m)).toEqual(['reasoning', 'text', 'tool', 'note', 'error'])
    // raciocínio sem texto (bloco omitido) conta pelo tempo
    expect(
      assistantBlocks(msg({ role: 'assistant', content: 'ok' }, { reasoningMs: 900 }))
    ).toEqual(['reasoning', 'text'])
    expect(assistantBlocks(msg({ role: 'user', content: 'oi' }))).toEqual([])
  })

  it('pontas: começa num passo; segue só se termina num passo e chamou tools', () => {
    expect(railEdges(['reasoning', 'tool'], true)).toEqual({ in: true, out: true })
    expect(railEdges(['text', 'tool'], true)).toEqual({ in: false, out: true })
    expect(railEdges(['reasoning', 'text'], false)).toEqual({ in: true, out: false })
    expect(railEdges(['tool', 'error'], true)).toEqual({ in: true, out: false })
    expect(railEdges([], false)).toEqual({ in: false, out: false })
  })

  it('a lista liga respostas seguidas do turno; texto e mensagens do usuário quebram a linha', () => {
    const u = msg({ role: 'user', content: 'ache o bug' })
    const a1 = msg({ role: 'assistant', content: '', reasoning: 'r', tool_calls: [call('c1')] })
    const a2 = msg({ role: 'assistant', content: '', tool_calls: [call('c2')] })
    const a3 = msg({ role: 'assistant', content: 'Achei; vou conferir.', tool_calls: [call('c3')] })
    const a4 = msg({ role: 'assistant', content: 'Resposta final.' }, { reasoningMs: 500 })
    const rows = [
      row(u, 'user'),
      row(a1, 'assistant'),
      row(a2, 'assistant'),
      row(a3, 'assistant'),
      row(a4, 'assistant')
    ]
    const links = railLinks(rows)
    expect(links.get(u.id)).toBeUndefined()
    expect(links.get(a1.id)).toEqual({ up: false, down: true })
    // a2 termina num passo, mas a3 começa com texto: a linha para em a2
    expect(links.get(a2.id)).toEqual({ up: true, down: false })
    // a3 termina num passo e a4 começa com o raciocínio: continua
    expect(links.get(a3.id)).toEqual({ up: false, down: true })
    expect(links.get(a4.id)).toEqual({ up: true, down: false })
  })

  it('o rascunho continua o trilho da resposta gravada logo acima', () => {
    const a1 = msg({ role: 'assistant', content: '', tool_calls: [call('c1')] })
    const draft: StreamDraft = {
      content: '',
      reasoning: 'pensando',
      toolCalls: []
    } as unknown as StreamDraft
    const rows: Row[] = [
      row(a1, 'assistant'),
      { kind: 'draft', key: 'draft-s', type: 'draft', draft, sessionId: 's' }
    ]
    expect(draftBlocks(draft, true)).toEqual(['reasoning'])
    expect(railLinks(rows).get('draft-s')).toEqual({ up: true, down: false })
    expect(railLinks(rows).get(a1.id)).toEqual({ up: false, down: true })
  })

  it('cor da bolinha da tool pelo estado', () => {
    const ok = msg({ role: 'tool', tool_call_id: 'x', content: 'ok' }, { toolStatus: 'ok' })
    const err = msg({ role: 'tool', tool_call_id: 'x', content: 'x' }, { toolStatus: 'error' })
    expect(toolDotTone(undefined, { awaiting: 'approval' })).toBe('warning')
    expect(toolDotTone(undefined, { run: { running: true } })).toBe('live')
    expect(toolDotTone(undefined, { streaming: true })).toBe('faint')
    expect(toolDotTone(ok, undefined)).toBe('success')
    expect(toolDotTone(err, undefined)).toBe('danger')
  })
})
