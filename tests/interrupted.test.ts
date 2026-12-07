// Protocolo 1.21.0 no host do celular (= desktop): o aviso de interrupção (§4.3.8 "Interrupção pelo
// usuário" — parar pensando grava o MARCADOR, a request seguinte leva "[Interrompido manualmente pelo
// usuário]" no começo da mensagem do usuário e o marcador não vai; paradas quietas não gravam), o
// `meta.providerName` gravado nas respostas, o separador da troca de modelo/provedor no modelo da
// tela (`buildSessionView` → `modelSwitch`, e o trilho fechando o trecho nele) e o limite próprio da
// compactação automática (`autoCompactThreshold`, §4.3.6) no runner.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CHAT_CONFIG } from '../src/vendor/shared/defaults'
import { INTERRUPT_NOTICE } from '../src/vendor/shared/interrupted'
import type { ChatConfig, Session, StoredMessage } from '../src/vendor/shared/types'
import type { LoadedChat } from '../src/data/store'
import { isPreviewable } from '../src/data/decode'
import { buildSessionView } from '../src/chat/viewModel'
import { railPlanOf } from '../src/chat/rail'
import { makeHarness, until, type Harness } from './hostHarness'

type Body = { messages?: { role: string; content?: unknown }[] }

const textOf = (c: unknown): string =>
  typeof c === 'string'
    ? c
    : Array.isArray(c)
      ? c.map((p: { text?: string }) => p.text ?? '').join('\n')
      : ''

describe('aviso de interrupção (host do celular, Messages API)', () => {
  let h: Harness
  beforeEach(async () => {
    h = await makeHarness({ kind: 'anthropic' })
  })
  afterEach(async () => {
    await h?.close()
  })

  const newChat = (cfg: Partial<ChatConfig> = {}) => {
    const { chat, session } = h.stack.repo.createChat({
      config: {
        ...DEFAULT_CHAT_CONFIG(''),
        providerId: h.providerId,
        model: 'claude-opus-5-5',
        enabledTools: [],
        ...cfg
      }
    })
    return { chatId: chat.id, sid: session.id }
  }
  const idle = (sid: string) =>
    until(() => !h.stack.runner.isRunning(sid), 10_000, 'turno terminar')
  const send = (chatId: string, sid: string, text: string) =>
    h.stack.host.local(chatId, 'send', { sessionId: sid, text })
  const path = (sid: string) => h.stack.repo.path(sid)
  /** O bloco de raciocínio do `/omitted` abriu (a resposta ainda não tem texto). */
  const thinking = (chatId: string, sid: string) =>
    until(() => h.stack.host.view(chatId)?.reasoningClocks[sid] != null, 8000, 'pensando')

  it('parar pensando grava o marcador; a próxima request leva o aviso e não o marcador', async () => {
    const { chatId, sid } = newChat()
    h.stack.host.setActive(chatId)
    await send(chatId, sid, '/omitted 3000')
    await thinking(chatId, sid)
    await h.stack.host.local(chatId, 'stop', { sessionId: sid })
    await idle(sid)
    const marker = path(sid).at(-1)!
    expect(marker.message).toMatchObject({ role: 'assistant', content: INTERRUPT_NOTICE })
    expect(marker.meta).toMatchObject({
      interrupted: true,
      kind: 'interrupt-notice',
      model: 'claude-opus-5-5'
    })
    // nem na prévia da lista nem na busca
    expect(isPreviewable(marker)).toBe(false)

    const before = h.llm.requests.length
    await send(chatId, sid, 'e agora?')
    await idle(sid)
    const turn = h.llm.requests
      .slice(before)
      .map((r) => r.body as Body)
      .find((b) => b.messages?.some((m) => textOf(m.content).includes('e agora?')))!
    const msgs = turn.messages!
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user')!
    // sem o marcador, as duas mensagens do usuário ficam seguidas (a Messages API as junta): o aviso
    // fica no começo do texto da que foi digitada depois da parada
    const parts = Array.isArray(lastUser.content)
      ? (lastUser.content as { text?: string }[]).map((p) => p.text ?? '')
      : [textOf(lastUser.content)]
    expect(parts.at(-1)).toBe(`${INTERRUPT_NOTICE}\n\ne agora?`)
    expect(parts.filter((t) => t.includes(INTERRUPT_NOTICE))).toHaveLength(1)
    // o marcador não vai como mensagem: nenhuma resposta do assistente com o texto do aviso
    expect(
      msgs.some((m) => m.role === 'assistant' && textOf(m.content).includes(INTERRUPT_NOTICE))
    ).toBe(false)
    // o histórico salvo não muda: a mensagem do usuário é a que foi digitada
    const user = path(sid)
      .filter((m) => m.message.role === 'user')
      .at(-1)!
    expect(textOf(user.message.content)).toBe('e agora?')
  })

  it('a prévia da request avisa que a próxima mensagem leva o aviso', async () => {
    const { chatId, sid } = newChat()
    h.stack.host.setActive(chatId)
    await send(chatId, sid, '/omitted 3000')
    await thinking(chatId, sid)
    await h.stack.host.local(chatId, 'stop', { sessionId: sid })
    await idle(sid)
    const { buildRequest } = await import('../src/agent/request')
    const chat = h.stack.repo.chat(chatId)!
    const session = h.stack.repo.session(sid)!
    const provider = h.stack.providers().find((p) => p.id === h.providerId)!
    const req = buildRequest(chat, { ...session, model: 'claude-opus-5-5' }, path(sid), provider)
    expect(req.notes?.some((n) => n.includes(INTERRUPT_NOTICE))).toBe(true)
  })

  it('parada quieta (app indo para o segundo plano) não grava o marcador', async () => {
    const { chatId, sid } = newChat()
    h.stack.host.setActive(chatId)
    await send(chatId, sid, '/omitted 3000')
    await thinking(chatId, sid)
    await h.stack.runner.stopChat(chatId, true, 'interrupted', true)
    await idle(sid)
    expect(path(sid).some((m) => m.meta.kind === 'interrupt-notice')).toBe(false)
    expect(path(sid).at(-1)!.message.role).toBe('user')
  })

  it('a parada no meio do texto continua sendo a resposta parcial (sem marcador)', async () => {
    const { chatId, sid } = newChat()
    h.stack.host.setActive(chatId)
    await send(chatId, sid, '/slow')
    await until(
      () => (h.stack.host.view(chatId)?.drafts[sid]?.content.length ?? 0) > 20,
      8000,
      'escrevendo'
    )
    await h.stack.host.local(chatId, 'stop', { sessionId: sid })
    await idle(sid)
    const last = path(sid).at(-1)!
    expect(last.meta.interrupted).toBe(true)
    expect(last.meta.kind).toBeUndefined()
    expect(textOf(last.message.content).length).toBeGreaterThan(0)
  })

  it('grava meta.providerName (o nome do provedor que atendeu) nas respostas', async () => {
    const { chatId, sid } = newChat()
    await send(chatId, sid, 'oi')
    await idle(sid)
    const name = h.stack.providers().find((p) => p.id === h.providerId)!.name
    expect(name).toBeTruthy()
    const answers = path(sid).filter((m) => m.message.role === 'assistant')
    expect(answers.length).toBeGreaterThan(0)
    expect(answers.every((m) => m.meta.providerName === name)).toBe(true)
    // regravar a mesma mensagem (mesmo `model`) preserva o nome
    const a = answers[0]
    const { providerName: _drop, ...rest } = a.meta
    const updated = h.stack.repo.update(a.id, a.message, rest)
    expect(updated.meta.providerName).toBe(name)
  })

  it('compactação automática pelo limite próprio (autoCompactThreshold), não pelo da sugestão', async () => {
    // a sugestão (0,99) nunca dispararia com a janela de 150; a automática em 0,5 dispara
    const { chatId, sid } = newChat({
      autoCompact: true,
      contextWindow: 150,
      compactThreshold: 0.99,
      autoCompactThreshold: 0.5
    })
    await send(chatId, sid, 'um')
    await idle(sid)
    await send(chatId, sid, 'dois')
    await idle(sid)
    expect(path(sid).some((m) => m.meta.kind === 'compaction')).toBe(true)
    const info = await h.stack.runner.contextInfo(sid)
    expect(info.threshold).toBe(0.99)
    expect(info.autoThreshold).toBe(0.5)
  })

  it('sem o limite próprio, a automática usa o da sugestão (o comportamento de antes)', async () => {
    const { chatId, sid } = newChat({
      autoCompact: true,
      contextWindow: 150,
      compactThreshold: 0.99
    })
    await send(chatId, sid, 'um')
    await idle(sid)
    await send(chatId, sid, 'dois')
    await idle(sid)
    expect(path(sid).some((m) => m.meta.kind === 'compaction')).toBe(false)
    expect((await h.stack.runner.contextInfo(sid)).autoThreshold).toBe(0.99)
  })
})

// ---------------- separador da troca de modelo (modelo da tela) ----------------

const msg = (
  id: string,
  seq: number,
  role: 'user' | 'assistant',
  meta: StoredMessage['meta'] = {},
  extra: Partial<StoredMessage['message']> = {}
): StoredMessage =>
  ({
    id,
    sessionId: 's',
    seq,
    parentId: null,
    message: { role, content: `${role} ${id}`, ...extra },
    meta,
    createdAt: 1_000 + seq
  }) as StoredMessage

const loadedOf = (msgs: StoredMessage[]): { loaded: LoadedChat; session: Session } => {
  // pais em cadeia (caminho único)
  msgs.forEach((m, i) => (m.parentId = i ? msgs[i - 1].id : null))
  const session = {
    id: 's',
    chatId: 'c',
    parentSessionId: null,
    parentToolCallId: null,
    depth: 0,
    model: 'a/x',
    providerId: null,
    title: '',
    task: null,
    status: 'idle',
    createdAt: 0,
    branchSel: {}
  } as unknown as Session
  const loaded = {
    chat: { id: 'c', mainSessionId: 's' },
    sessions: [session],
    messages: new Map([['s', msgs]])
  } as unknown as LoadedChat
  return { loaded, session }
}

describe('separador da troca de modelo/provedor (viewModel)', () => {
  it('marca a 1ª resposta do par novo; nunca a 1ª; o marcador da interrupção não conta', () => {
    const { loaded, session } = loadedOf([
      msg('u1', 1, 'user'),
      msg('a1', 2, 'assistant', { model: 'a/x', providerName: 'P1' }),
      msg('u2', 3, 'user'),
      msg('a2', 4, 'assistant', { model: 'a/x', providerName: 'P1' }),
      msg('u3', 5, 'user'),
      // marcador: guarda o id pedido — fora da comparação
      msg(
        'i1',
        6,
        'assistant',
        { model: 'b/y', interrupted: true, kind: 'interrupt-notice' },
        { content: INTERRUPT_NOTICE }
      ),
      msg('u4', 7, 'user'),
      msg('a3', 8, 'assistant', { model: 'b/y', modelName: 'Modelo Y', providerName: 'P1' }),
      msg('u5', 9, 'user'),
      // mesmo modelo, outro provedor
      msg('a4', 10, 'assistant', { model: 'b/y', modelName: 'Modelo Y', providerName: 'P2' }),
      msg('u6', 11, 'user'),
      // sem providerName (mensagem antiga): o provedor não conta
      msg('a5', 12, 'assistant', { model: 'b/y', modelName: 'Modelo Y' })
    ])
    const view = buildSessionView(loaded, session, null, false)
    const switched = view.rows
      .filter((r) => r.kind === 'message' && r.modelSwitch)
      .map((r) => r.key)
    expect(switched).toEqual(['a3', 'a4'])
    // dentro da linha da resposta: nenhuma linha a mais
    expect(view.rows).toHaveLength(12)
  })

  it('o separador fecha o trecho do trilho (a linha não passa por cima)', () => {
    const call = (id: string, seq: number, model: string) =>
      msg(
        id,
        seq,
        'assistant',
        { model },
        {
          content: null,
          tool_calls: [
            { id: `t${id}`, type: 'function', function: { name: 'datetime', arguments: '{}' } }
          ]
        }
      )
    const { loaded, session } = loadedOf([
      msg('u1', 1, 'user'),
      call('a1', 2, 'a/x'),
      call('a2', 3, 'b/y'),
      msg('a3', 4, 'assistant', { model: 'b/y' })
    ])
    const view = buildSessionView(loaded, session, null, false)
    expect(view.rows.find((r) => r.key === 'a2')).toMatchObject({ modelSwitch: true })
    const plan = railPlanOf(view.rows, false)
    // a1 termina o trecho dele (sem linha descendo); a2 começa outro
    expect(plan.get('a1')).toMatchObject({ out: false, after: 'end' })
    expect(plan.get('a2')).toMatchObject({ into: false })
    expect(plan.get('a3')).toMatchObject({ into: true })
  })
})
