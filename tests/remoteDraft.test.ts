// Rascunho de um chat que roda em OUTRO dispositivo no celular (= e2e/remoteDraft.test.ts do
// desktop): o "host" gera o stream com as funções do desktop (diffDraft vendorado), a partir de
// drafts como os do motor Claude Code com raciocínio omitido (bloco sem texto → texto → tool); o
// espelho (LiveMirror) é o que a tela mostra. Cobre as ordens de chegada da mensagem gravada (depois
// /antes do `draft.end`, como atualização, sintética atualizada), o snapshot atrasado de um host
// antigo (antes/depois da mensagem), a resposta seguinte que repete o texto, o "Pensando…" pelo
// `thinking` do stream (relógio de quem recebe) e a mensagem atualizada nos registros (rev).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoredMessage, StreamDraft } from '../src/vendor/shared/types'
import { diffDraft, draftMatchesMessage, type DraftState } from '../src/vendor/desktop/sync/stream'
import { LiveMirror } from '../src/remote/mirror'
import { RemoteController } from '../src/remote/controller'
import { draftReasoningUi } from '../src/chat/reasoningUi'
import { deriveSubkeys, randomBytes } from '../src/crypto'
import type { ChatState } from '../src/data/types'

const SID = 's1'
const CALL = { id: 'toolu_A', name: 'shell', arguments: '{"command":"git log -1"}' }
const TEXT = 'Achei. O Thiago fez merge de um PR na sua branch:'

/** Drafts do runner do host (com as marcas do relógio dele), na ordem em que o motor os produz. */
const runnerDrafts = (): StreamDraft[] => [
  { content: '', reasoning: '', toolCalls: [] },
  { content: '', reasoning: '', toolCalls: [], reasoningStartedAt: 100 },
  { content: '', reasoning: '', toolCalls: [], reasoningStartedAt: 100, reasoningEndedAt: 900 },
  {
    content: 'Achei.',
    reasoning: '',
    toolCalls: [],
    reasoningStartedAt: 100,
    reasoningEndedAt: 900
  },
  { content: TEXT, reasoning: '', toolCalls: [], reasoningStartedAt: 100, reasoningEndedAt: 900 },
  {
    content: TEXT,
    reasoning: '',
    toolCalls: [{ ...CALL, arguments: '{"command":' }],
    reasoningStartedAt: 100,
    reasoningEndedAt: 900
  },
  {
    content: TEXT,
    reasoning: '',
    toolCalls: [CALL],
    reasoningStartedAt: 100,
    reasoningEndedAt: 900
  }
]

function stored(
  id: string,
  content: string | null,
  calls: (typeof CALL)[] = [],
  meta: StoredMessage['meta'] = {}
): StoredMessage {
  return {
    id,
    sessionId: SID,
    seq: 2,
    parentId: null,
    message: {
      role: 'assistant',
      content,
      ...(calls.length
        ? {
            tool_calls: calls.map((c) => ({
              id: c.id,
              type: 'function' as const,
              function: { name: c.name, arguments: c.arguments }
            }))
          }
        : {})
    },
    meta,
    createdAt: 0
  } as StoredMessage
}

const persisted = (): StoredMessage => stored('m1', TEXT, [CALL], { reasoningMs: 800 })

describe('LiveMirror: rascunho × mensagem gravada (ordens de chegada)', () => {
  let m: LiveMirror
  let n: number
  let t: number
  let resyncs: number
  /** O "host": a diferença entre os drafts do runner, como o HostController publica. */
  let pub: DraftState | null
  /** Mensagens que a tela já mostra. */
  let shown: StoredMessage[]

  beforeEach(() => {
    vi.useFakeTimers()
    n = 0
    t = 1000
    resyncs = 0
    pub = null
    shown = []
    m = new LiveMirror(3, { resync: () => resyncs++, changed: () => {}, now: () => t })
    m.onEvent(++n, snapshot(null))
  })
  afterEach(() => vi.useRealTimers())

  function snapshot(draft: unknown): Record<string, unknown> {
    return {
      kind: 'snapshot',
      sessions: { [SID]: { status: 'running', draft, tools: {}, compaction: null } },
      queues: {},
      approvals: [],
      questions: [],
      retries: [],
      processes: [],
      skills: []
    }
  }
  function send(d: StreamDraft): void {
    const { delta, state } = diffDraft(SID, pub, d)
    pub = state
    if (delta) m.onEvent(++n, { kind: 'draft.delta', ...delta })
  }
  function end(): void {
    if (pub) m.onEvent(++n, { kind: 'draft.end', sessionId: SID, streamId: pub.streamId })
    pub = null
  }
  function arrive(msg: StoredMessage, fresh = true): void {
    shown = [...shown.filter((x) => x.id !== msg.id), msg]
    m.onPersistedAssistant(msg, fresh)
  }
  const draft = (): StreamDraft | undefined => m.view.drafts[SID]
  /** Rascunho duplicado: o mostrado repete uma mensagem que já está na tela. */
  const dup = (): boolean => {
    const d = draft()
    return !!d && shown.some((x) => draftMatchesMessage(d, x.message))
  }

  it('mensagem DEPOIS do draft.end: o rascunho fica até ela e sai junto', () => {
    for (const d of runnerDrafts()) send(d)
    end()
    expect(draft()?.toolCalls[0]?.name).toBe('shell')
    arrive(persisted())
    expect(draft()).toBeUndefined()
    expect(dup()).toBe(false)
  })

  it('mensagem ANTES do draft.end: some na hora; o resto da resposta (delta, snapshot, draft.end) não volta', () => {
    const ds = runnerDrafts()
    for (const d of ds.slice(0, -1)) send(d)
    arrive(persisted())
    expect(draft()).toBeUndefined()
    send(ds.at(-1)!) // o último pedaço chega depois da mensagem
    expect(draft()).toBeUndefined()
    expect(resyncs).toBe(0)
    m.onEvent(++n, snapshot({ content: TEXT, reasoning: '', toolCalls: [CALL] }))
    expect(draft()).toBeUndefined()
    end()
    expect(draft()).toBeUndefined()
    vi.advanceTimersByTime(10_000)
    expect(draft()).toBeUndefined()
    // a resposta seguinte aparece normalmente
    send({ content: 'Li o log', reasoning: '', toolCalls: [] })
    expect(draft()?.content).toBe('Li o log')
  })

  it('a mensagem chega numa versão que não é a do rascunho e depois ATUALIZADA: a atualização troca', () => {
    for (const d of runnerDrafts()) send(d)
    end()
    arrive(stored('m1', 'Achei.'))
    expect(draft()?.toolCalls[0]?.id).toBe('toolu_A')
    arrive(persisted(), false)
    expect(draft()).toBeUndefined()
  })

  it('sintética ATUALIZADA (não nova) não apaga o rascunho de outra resposta', () => {
    for (const d of runnerDrafts()) send(d)
    end()
    m.onPersistedAssistant(stored('m0', '', [], { synthetic: true }), false)
    expect(draft()?.content).toBe(TEXT)
    m.onPersistedAssistant(stored('m9', '', [], { synthetic: true }))
    expect(draft()).toBeUndefined()
  })

  for (const when of ['depois', 'antes'] as const)
    it(`snapshot atrasado (host antigo) com o draft encerrado chegando ${when} da mensagem: não volta`, () => {
      for (const d of runnerDrafts()) send(d)
      end()
      const stale = { content: TEXT, reasoning: '', toolCalls: [CALL] }
      if (when === 'antes') m.onEvent(++n, snapshot(stale))
      arrive(persisted())
      if (when === 'depois') m.onEvent(++n, snapshot(stale))
      expect(draft()).toBeUndefined()
      expect(dup()).toBe(false)
      m.onEvent(++n, snapshot(null))
      expect(draft()).toBeUndefined()
    })

  it('a resposta seguinte que repete o texto da anterior ("Ok.") não some', () => {
    send({ content: 'Ok.', reasoning: '', toolCalls: [] })
    end()
    send({ content: 'Ok', reasoning: '', toolCalls: [] })
    arrive(stored('m1', 'Ok.'))
    expect(draft()?.content).toBe('Ok')
    send({ content: 'Ok.', reasoning: '', toolCalls: [] })
    end()
    expect(draft()?.content).toBe('Ok.')
    arrive(stored('m2', 'Ok.'))
    expect(draft()).toBeUndefined()
  })

  it('"Pensando…" pelo `thinking` do stream (bloco sem texto): relógio de quem recebe, depois "Raciocínio · N s"', () => {
    const ds = runnerDrafts()
    send(ds[0])
    expect(m.view.reasoningClocks[SID]).toBeUndefined()
    t = 5000
    send(ds[1]) // o host abriu o bloco: 'open'
    expect(draft()).toEqual({ content: '', reasoning: '', toolCalls: [], thinking: 'open' })
    expect(m.view.reasoningClocks[SID]).toEqual({ start: 5000 })
    expect(draftReasoningUi(draft()!, m.view.reasoningClocks[SID], 7500)).toMatchObject({
      show: true,
      live: true,
      label: 'Pensando…',
      details: ['2 s'],
      typing: false
    })
    t = 8000
    send(ds[2]) // fechou: 'closed' (ainda sem texto)
    expect(m.view.reasoningClocks[SID]).toEqual({ start: 5000, end: 8000 })
    expect(draftReasoningUi(draft()!, m.view.reasoningClocks[SID], 9000)).toMatchObject({
      live: false,
      label: 'Raciocínio',
      details: ['3 s']
    })
    t = 9000
    for (const d of ds.slice(3)) send(d)
    expect(m.view.reasoningClocks[SID]).toEqual({ start: 5000, end: 8000 })
    // as marcas do relógio do host nunca chegam ao celular
    expect(draft()?.reasoningStartedAt).toBeUndefined()
    // encerrado esperando a mensagem: o relógio parado continua com ele
    end()
    expect(m.view.reasoningClocks[SID]).toEqual({ start: 5000, end: 8000 })
  })

  it('snapshot com `thinking` (resync no meio do raciocínio): relógio a partir de agora; marcas do host descartadas', () => {
    t = 2000
    m.onEvent(
      ++n,
      snapshot({
        content: '',
        reasoning: '',
        toolCalls: [],
        thinking: 'open',
        reasoningStartedAt: 5
      })
    )
    expect(draft()).toEqual({ content: '', reasoning: '', toolCalls: [], thinking: 'open' })
    expect(m.view.reasoningClocks[SID]).toEqual({ start: 2000 })
  })
})

describe('RemoteController: mensagem assistant ATUALIZADA nos registros (rev) troca o rascunho', () => {
  it('nova versão do registro (rev maior) chega ao espelho como atualização', async () => {
    const sk = await deriveSubkeys(randomBytes(32))
    const ws = { request: async (): Promise<Record<string, unknown>> => ({}) }
    const rows: { msg: StoredMessage; rev: number }[] = []
    const state: ChatState = {
      chat_id: 'c1',
      ssq: 1,
      epoch: 3,
      head: 10,
      pinned: false,
      host: { device_id: 'pc', name: 'PC', platform: 'windows', status: 'online' },
      window: null,
      handover: null,
      diverged: null
    }
    const rc = new RemoteController({
      ws,
      keys: () => ({ userId: 'u', sk }),
      deviceId: () => 'phone',
      chatState: (id) => (id === 'c1' ? state : null),
      post: async () => ({}),
      assistantIds: () => rows.map((r) => r.msg.id),
      assistantRevs: () => rows.map((r) => ({ id: r.msg.id, rev: r.rev })),
      loadMessage: (id) => rows.find((r) => r.msg.id === id)?.msg ?? null,
      timing: { commandMs: 200, fsMs: 200, resyncGapMs: 0 }
    })
    rc.onWelcome({})
    rc.setActive('c1')
    const mirror = (
      rc as unknown as { ensureMirror: (c: string, e: number) => LiveMirror }
    ).ensureMirror('c1', 3)
    const calls: [string, boolean][] = []
    const orig = mirror.onPersistedAssistant.bind(mirror)
    mirror.onPersistedAssistant = (msg, fresh = true) => {
      calls.push([msg.id, fresh])
      orig(msg, fresh)
    }
    rows.push({ msg: stored('m1', 'Achei.'), rev: 1 })
    rc.onChatData('c1')
    rc.onChatData('c1') // nada mudou
    rows[0] = { msg: persisted(), rev: 2 }
    rc.onChatData('c1')
    expect(calls).toEqual([
      ['m1', true],
      ['m1', false]
    ])
  })
})
