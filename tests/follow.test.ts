// Rolagem da conversa (= desktop, pedido do usuário 2026-12-07): a mensagem enviada sobe ao topo com
// um espaço reservado preso a ela; preso ao fim, o acompanhamento segue a regra do último bloco (tool →
// fim; texto → até o começo dele chegar ao topo); "no fim" não conta o espaço reservado.
import { describe, expect, it } from 'vitest'
import type { StoredMessage, StreamDraft } from '@shared/types'
import {
  atRealBottom,
  BOTTOM_PX,
  contentSig,
  followsToEnd,
  followTo,
  holdOf,
  HOLD_MARGIN,
  isTypedRow,
  lastTypedIndex,
  reserveHeight,
  resolveSend,
  sendDelta,
  sendRef,
  trimHeight,
  type SendRef
} from '@/chat/follow'
import { rowType, type Row } from '@/chat/viewModel'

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
const row = (m: StoredMessage): Row => ({
  kind: 'message',
  key: m.id,
  type: rowType(m, 0),
  msg: m,
  old: false,
  dayStart: false,
  switcherAbove: false
})
const user = (text = 'oi', meta: StoredMessage['meta'] = {}) =>
  row(msg({ role: 'user', content: text }, meta))
const text = (content = 'resposta') => row(msg({ role: 'assistant', content }))
const tools = () =>
  row(
    msg({
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: `t${seq}`, type: 'function', function: { name: 'shell', arguments: '{}' } }
      ]
    })
  )
const sending = (key = 's1'): Row => ({
  kind: 'sending',
  key,
  type: 'sending',
  text: 'oi',
  files: 0
})
const draft = (d: Partial<StreamDraft> = {}): Row => ({
  kind: 'draft',
  key: 'draft-s',
  type: 'draft',
  draft: { content: '', reasoning: '', toolCalls: [], ...d },
  sessionId: 's'
})

describe('qual é a mensagem que você mandou', () => {
  it('digitadas: as suas e o "enviando…"; sintéticas e de outra origem não', () => {
    expect(isTypedRow(user())).toBe(true)
    expect(isTypedRow(user('fila', { kind: 'queued' }))).toBe(true)
    expect(isTypedRow(sending())).toBe(true)
    expect(isTypedRow(user('tarefa', { synthetic: true }))).toBe(false)
    expect(isTypedRow(user('de outro chat', { kind: 'inter-chat' }))).toBe(false)
    expect(isTypedRow(text())).toBe(false)
    const rows = [user(), text(), user(), tools()]
    expect(lastTypedIndex(rows)).toBe(2)
    expect(lastTypedIndex([text()])).toBe(-1)
  })

  it('"enviando…" → a gravada (local: as duas juntas por um instante)', () => {
    const u0 = user('antes')
    const r0 = text()
    const ref = sendRef([u0, r0], [])
    expect(ref).toEqual({ prev: u0.key, key: null, sending: false })
    // ainda não apareceu: espera
    expect(resolveSend([u0, r0], ref)).toEqual({ index: -1, ref })
    // o "enviando…" apareceu: trava nele
    const s = sending()
    const a = resolveSend([u0, r0, s], ref)!
    expect(a.index).toBe(2)
    expect(a.ref).toEqual({ prev: u0.key, key: s.key, sending: true })
    // a gravada entra antes dele (as duas na lista): continua no "enviando…"
    const u1 = user('nova')
    expect(resolveSend([u0, r0, u1, s], a.ref)!.index).toBe(3)
    // o "enviando…" saiu: passa para a gravada
    const b = resolveSend([u0, r0, u1], a.ref)!
    expect(b.index).toBe(2)
    expect(b.ref).toEqual({ prev: u0.key, key: u1.key, sending: false })
    // a resposta chegando não muda a referência
    expect(resolveSend([u0, r0, u1, draft({ content: 'x' })], b.ref)!.index).toBe(2)
  })

  it('controle remoto/fila: o "enviando…" some antes da gravada chegar (espera, não acaba)', () => {
    const u0 = user()
    const ref = sendRef([u0], [])
    const s = sending()
    const a = resolveSend([u0, s], ref)!
    const gap = resolveSend([u0], a.ref)!
    expect(gap.index).toBe(-1)
    expect(gap.ref.key).toBeNull()
    const u1 = user('chegou')
    expect(resolveSend([u0, u1], gap.ref)!.index).toBe(1)
  })

  it('a gravada sumiu (outra versão, apagada): o envio acaba', () => {
    const u0 = user()
    const u1 = user()
    const ref: SendRef = { prev: u0.key, key: u1.key, sending: false }
    expect(resolveSend([u0, text()], ref)).toBeNull()
  })

  it('a referência de antes considera o "enviando…" que ainda está na tela', () => {
    const u0 = user()
    expect(sendRef([u0], [sending('s9')]).prev).toBe('s9')
    expect(sendRef([], []).prev).toBeNull()
    // conversa nova: a primeira mensagem é a do envio
    expect(resolveSend([sending()], sendRef([], []))!.index).toBe(0)
  })
})

describe('regra do último bloco', () => {
  it('tool (gravada ou chegando) → segue o fim', () => {
    expect(holdOf([user(), tools()], -1)).toEqual({ kind: 'end' })
    expect(
      holdOf([user(), draft({ toolCalls: [{ id: 'a', name: 'shell', arguments: '' }] })], -1)
    ).toEqual({ kind: 'end' })
    // cartão/erro/marcador no fim também
    expect(
      holdOf([user(), row(msg({ role: 'assistant', content: 'x' }, { kind: 'error' }))], -1)
    ).toEqual({
      kind: 'end'
    })
    expect(holdOf([], -1)).toEqual({ kind: 'end' })
  })

  it('texto (escrevendo ou pronto) → até o começo dele chegar ao topo', () => {
    expect(holdOf([user(), draft({ content: 'escrevendo' })], -1)).toEqual({
      kind: 'row',
      index: 1
    })
    expect(holdOf([user(), tools(), text()], -1)).toEqual({ kind: 'row', index: 2 })
    // só raciocínio ainda (pensando): a mesma linha
    expect(holdOf([user(), draft({ reasoning: 'hmm' })], -1)).toEqual({ kind: 'row', index: 1 })
  })

  it('resposta ao que você acabou de mandar: a referência é a sua mensagem', () => {
    const rows = [text(), user(), draft({ content: 'oi' })]
    expect(holdOf(rows, 1)).toEqual({ kind: 'send', index: 1 })
    // pronta, ainda é a sua mensagem
    expect(holdOf([text(), user(), text()], 1)).toEqual({ kind: 'send', index: 1 })
    // nada respondido ainda ("enviando…")
    expect(holdOf([text(), sending()], 1)).toEqual({ kind: 'send', index: 1 })
    // a tool da resposta segue o fim; o texto depois dela é um bloco novo
    expect(
      holdOf([text(), user(), draft({ toolCalls: [{ id: 'a', name: 'x', arguments: '' }] })], 1)
    ).toEqual({ kind: 'end' })
    expect(holdOf([text(), user(), tools(), draft({ content: 'depois' })], 1)).toEqual({
      kind: 'row',
      index: 3
    })
    // a âncora não é a última digitada (outra mensagem sua chegou depois): regra normal
    expect(holdOf([user(), text(), user(), text()], 0)).toEqual({ kind: 'row', index: 3 })
  })

  it('envio durante o turno ("enviando…" antes do rascunho que já vinha)', () => {
    const rows = [user(), sending(), draft({ content: 'continua' })]
    expect(holdOf(rows, 1)).toEqual({ kind: 'send', index: 1 })
  })
})

describe('para onde a tela vai', () => {
  const vp = 800
  it('fim: só desce, nunca sobe sozinha', () => {
    // conteúdo acaba em 3000: alvo 2200
    expect(followTo({ kind: 'end' }, 2000, vp, 3000, null, 0)).toBe(2200)
    expect(followTo({ kind: 'end' }, 2200, vp, 3000, null, 0)).toBeNull()
    expect(followTo({ kind: 'end' }, 2500, vp, 3000, null, 0)).toBeNull()
    // conteúdo menor que a tela
    expect(followTo({ kind: 'end' }, 0, vp, 500, null, 0)).toBeNull()
  })

  it('texto: para com o começo dele no topo (com a margem)', () => {
    const hold = { kind: 'row' as const, index: 3 }
    // começo do texto em 2100 → para em 2080, mesmo com o fim mais embaixo
    expect(followTo(hold, 1500, vp, 4000, 2100, 0)).toBe(2100 - HOLD_MARGIN)
    expect(followTo(hold, 2080, vp, 4000, 2100, 0)).toBeNull()
    // texto curto: o fim vem antes
    expect(followTo(hold, 1500, vp, 2500, 2100, 0)).toBe(1700)
    // você está abaixo do começo (voltou ao fim lendo o texto): não puxa para cima
    expect(followTo(hold, 3000, vp, 4000, 2100, 0)).toBeNull()
  })

  it('mensagem enviada: exatamente onde foi posta (para os dois lados, enquanto você não mexe)', () => {
    const hold = { kind: 'send' as const, index: 1 }
    expect(followTo(hold, 900, vp, 1200, 1000, -HOLD_MARGIN)).toBe(980)
    expect(followTo(hold, 990, vp, 1200, 1000, -HOLD_MARGIN)).toBe(980)
    expect(followTo(hold, 980, vp, 1200, 1000, -HOLD_MARGIN)).toBeNull()
    // primeira mensagem da conversa: não passa do começo
    expect(followTo(hold, 0, vp, 1200, 12, -HOLD_MARGIN)).toBeNull()
  })

  it('desmontar em cima só quando a regra iria até o fim', () => {
    expect(followsToEnd({ kind: 'end' }, vp, 3000, null)).toBe(true)
    expect(followsToEnd({ kind: 'send', index: 0 }, vp, 3000, 2900)).toBe(false)
    // texto que começa abaixo do alvo do fim: o fim vence
    expect(followsToEnd({ kind: 'row', index: 2 }, vp, 3000, 2900)).toBe(true)
    // texto longo: a tela pararia no começo dele
    expect(followsToEnd({ kind: 'row', index: 2 }, vp, 3000, 1000)).toBe(false)
  })
})

describe('espaço reservado', () => {
  const vp = 800
  it('a mensagem no topo; alta (> meia tela): o fim dela na metade de cima', () => {
    expect(sendDelta(100, vp)).toBe(-HOLD_MARGIN)
    expect(sendDelta(400, vp)).toBe(-HOLD_MARGIN)
    expect(sendDelta(1000, vp)).toBe(600)
  })

  it('garante o alvo e encolhe conforme a resposta ocupa (preso à mensagem)', () => {
    // mensagem em 1000 (altura 80), conteúdo acaba em 1096: precisa de 1000-20+800-1096
    const s0 = reserveHeight(1000, -HOLD_MARGIN, vp, 1096)
    expect(s0).toBe(684)
    // com o espaço, a rolagem máxima chega exatamente ao alvo
    expect(1096 + s0 - vp).toBe(1000 - HOLD_MARGIN)
    // a resposta cresceu 300: o espaço encolhe 300
    expect(reserveHeight(1000, -HOLD_MARGIN, vp, 1396)).toBe(384)
    // passou da tela: nada reservado
    expect(reserveHeight(1000, -HOLD_MARGIN, vp, 2500)).toBe(0)
    // conteúdo encolheu (raciocínio recolhendo): volta a crescer
    expect(reserveHeight(1000, -HOLD_MARGIN, vp, 1200)).toBe(580)
  })

  it('sem a mensagem: só encolhe, até o que mantém a tela onde está', () => {
    // fim do conteúdo em 2000, tela em 1500..2300: precisa de 300 dos 500
    expect(trimHeight(500, 1500, vp, 2000)).toBe(300)
    // subiu: menos ainda
    expect(trimHeight(300, 1100, vp, 2000)).toBe(0)
    // nunca cresce
    expect(trimHeight(100, 1500, vp, 2000)).toBe(100)
    expect(trimHeight(0, 1500, vp, 2000)).toBe(0)
  })

  it('"no fim" é o fim do conteúdo, sem o espaço reservado', () => {
    // conteúdo acaba em 2000; o espaço deixa rolar até 2400 — mas o fim é 1200
    expect(atRealBottom(1200, vp, 2000)).toBe(true)
    expect(atRealBottom(1200 - BOTTOM_PX + 1, vp, 2000)).toBe(true)
    expect(atRealBottom(1200 - BOTTOM_PX - 1, vp, 2000)).toBe(false)
    // dentro do espaço reservado (depois do envio): também é o fim
    expect(atRealBottom(1600, vp, 2000)).toBe(true)
  })
})

describe('ao abrir: no fim até a conversa crescer de verdade', () => {
  it('muda com linha nova ou resposta chegando, não com medida', () => {
    const u = user()
    const t = text()
    expect(contentSig([])).toBe('')
    expect(contentSig([u, t])).toBe(t.key)
    expect(contentSig([u])).not.toBe(contentSig([u, t]))
    const d1 = contentSig([u, draft({ content: 'a' })])
    const d2 = contentSig([u, draft({ content: 'ab' })])
    expect(d1).not.toBe(d2)
    expect(contentSig([u, draft({ content: 'ab' })])).toBe(d2)
  })
})
