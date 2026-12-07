// Trilho do agente (2026-12-06, = desktop): os blocos de cada resposta e o plano a partir das linhas
// da lista — bolinha no raciocínio e nas tools, a linha da 1ª à última bolinha do trecho, faixa entre
// chamadas (tracejada quando a linha passa), rodapé no fim (regras em @vendor/renderer/rail).
import { describe, expect, it } from 'vitest'
import type { StoredMessage, StreamDraft } from '@shared/types'
import { assistantBlocks, callLines, draftBlocks, railPlanOf, toolDotTone } from '@/chat/rail'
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

  it('plano: faixa entre chamadas do turno, tracejada da 1ª à última bolinha; resposta final sem linha', () => {
    const u = msg({ role: 'user', content: 'ache o bug' })
    const a1 = msg({
      role: 'assistant',
      content: 'Vou procurar.',
      reasoning: 'r',
      tool_calls: [call('c1')]
    })
    const a2 = msg({ role: 'assistant', content: '', tool_calls: [call('c2')] })
    const a3 = msg({ role: 'assistant', content: 'Resposta final.' }, { reasoningMs: 500 })
    const rows = [row(u, 'user'), row(a1, 'assistant'), row(a2, 'assistant'), row(a3, 'assistant')]
    const plan = railPlanOf(rows, false)
    expect(plan.get(u.id)).toBeUndefined()
    const l1 = callLines(assistantBlocks(a1), plan.get(a1.id)!)
    // raciocínio (bolinha, linha para baixo) · texto (linha ao lado) · tool (linha dos dois lados)
    expect(l1.lines).toEqual([
      { dot: true, hollow: false, up: false, down: true },
      { dot: false, hollow: false, up: true, down: true },
      { dot: true, hollow: false, up: true, down: true }
    ])
    expect(plan.get(a1.id)!.after).toBe('gap')
    expect(l1.dashed).toBe(true)
    // a última chamada: o raciocínio tem bolinha (a linha termina nele); o texto final sem linha
    const l3 = callLines(assistantBlocks(a3), plan.get(a3.id)!)
    expect(l3.lines).toEqual([
      { dot: true, hollow: false, up: true, down: false },
      { dot: false, hollow: false, up: false, down: false }
    ])
    expect(plan.get(a3.id)!.after).toBe('end')
  })

  it('resposta final sem raciocínio: abre com a bolinha vazada e a linha termina nela', () => {
    const a1 = msg({ role: 'assistant', content: '', tool_calls: [call('c1')] })
    const a2 = msg({ role: 'assistant', content: 'Pronto.' })
    const plan = railPlanOf([row(a1, 'assistant'), row(a2, 'assistant')], false)
    expect(callLines(assistantBlocks(a1), plan.get(a1.id)!).dashed).toBe(true)
    expect(callLines(assistantBlocks(a2), plan.get(a2.id)!).lines).toEqual([
      { dot: true, hollow: true, up: true, down: false }
    ])
  })

  it('sem tool nenhuma: raciocínio sem bolinha; rodando: a faixa da última chamada aparece sem linha', () => {
    const a = msg({ role: 'assistant', content: 'oi', reasoning: 'r' })
    const p1 = railPlanOf([row(a, 'assistant')], false)
    expect(p1.get(a.id)!.marked).toBe(false)
    const b = msg({ role: 'assistant', content: '', tool_calls: [call('c1')] })
    const p2 = railPlanOf([row(b, 'assistant')], true)
    // rodando, nada ainda abaixo: a faixa aparece, mas a linha não desce (out = false)
    expect(p2.get(b.id)).toMatchObject({ after: 'gap', out: false })
    expect(railPlanOf([row(b, 'assistant')], false).get(b.id)).toMatchObject({ after: 'end' })
  })

  it('o rascunho liga com a chamada de cima, sem faixa; mesmo lugar = mesmo objeto (memo das linhas)', () => {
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
    const plan = railPlanOf(rows, false)
    expect(plan.get('draft-s')).toMatchObject({ into: true, after: 'none' })
    expect(plan.get(a1.id)).toMatchObject({ out: true, after: 'gap' })
    expect(railPlanOf(rows, false).get(a1.id)).toBe(plan.get(a1.id))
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
