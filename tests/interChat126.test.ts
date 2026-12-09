// Protocolo 1.26.0 — mensagens entre chats de dispositivos diferentes (§8.6 "Origem entre chats",
// "Destinos entre dispositivos", "Celular como destino", "Pode responder?"; §23.7, §23.10):
//  - RECEBER: o `send` com `meta` `inter-chat` num chat que este celular executa vira mensagem entre
//    chats local (ocioso → turno; rodando → fila), só em primeiro plano, com dedupe pelo `cmd_id`; sem
//    meta válido, em segundo plano ou outro kind: recusa com o motivo (como antes);
//  - MANDAR: a um chat só ao vivo de um computador (sessão principal e epoch ao vivo conferidos no
//    host; relé e host falsos) e a um chat online em outro dispositivo; destino remoto NUNCA espera
//    (wait_for_reply vira texto sem tom de erro); sem fila: offline, em tolerância ou sumido → erro;
//  - list_chats: os dados das duas seções (`device` = o outro dispositivo; offline/divergente fora);
//  - "Pode responder?": a dica só quando o chat de ORIGEM é alcançável pelo destino.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_CHAT_CONFIG } from '../src/vendor/shared/defaults'
import type { ChatConfig } from '../src/vendor/shared/types'
import type { ChatState } from '../src/data/types'
import type { InterChatSendMeta } from '@shared/interChat'
import { interChatHeader, interChatRates } from '@shared/interChat'
import { deriveSubkeys, randomBytes, type Subkeys } from '../src/crypto'
import { openResult, sealCommand, type Envelope } from '../src/remote/crypto'
import { RemoteController } from '../src/remote/controller'
import { LiveService } from '../src/live/service'
import { liveDestinations, liveStatusOf } from '../src/live/destinations'
import { INTER_CHAT_BACKGROUND_TEXT, REMOTE_REFUSAL } from '../src/host/host'
import { chatSummaries } from '../src/host/chatList'
import { InterChatBridge } from '../src/host/interChat'
import { headerChoice } from '../src/agent/interChatHeader'
import { remoteDeliveredText } from '../src/agent/runner'
import { chatTitle } from '../src/data/decode'
import { FakeLiveRelay } from './fakeServer'
import { makeHarness, until, type Harness } from './hostHarness'

// o espião deixa ver COM QUE opções o runner monta o cabeçalho (a dica forte `waitedRemote` vem do
// interChatHeader do desktop 1.26.0; o vendorado de antes a ignora)
vi.mock('@shared/interChat', async (importOriginal) => {
  const m = await importOriginal<typeof import('@shared/interChat')>()
  return { ...m, interChatHeader: vi.fn(m.interChatHeader) }
})
const headerSpy = vi.mocked(interChatHeader)

const ME = 'dev-mobile'
const USER = 'user-1126'
const HOST_PC = 'dev-pc'

let h: Harness

const newChat = (cfg: Partial<ChatConfig> = {}, storage?: 'live') => {
  const { chat, session } = h.stack.repo.createChat({
    ...(storage ? { storage } : {}),
    config: {
      ...DEFAULT_CHAT_CONFIG(''),
      providerId: h.providerId,
      model: 'fake/agent',
      enabledTools: ['send_to_chat', 'list_chats'],
      ...cfg
    }
  })
  return { chatId: chat.id, sid: session.id }
}
const idle = (sid: string, ms = 10_000) =>
  until(() => !h.stack.runner.isRunning(sid), ms, 'turno terminar')
const send = (chatId: string, sid: string, text: string) =>
  h.stack.host.local(chatId, 'send', { sessionId: sid, text })
const path = (sid: string) => h.stack.repo.path(sid)
const lastTool = (sid: string) => [...path(sid)].reverse().find((m) => m.message.role === 'tool')!

// ---------------- receber ----------------

describe('celular como destino (§8.6, 1.26.0)', () => {
  beforeEach(async () => {
    h = await makeHarness()
  })
  afterEach(async () => {
    await h.close()
  })

  const keys = () => ({ userId: h.server.userId, sk: h.desk.sk })
  const HEADER =
    '[Mensagem do chat "Projeto no PC" (id chat-pc) — se precisar responder, use send_to_chat com chat_id "chat-pc"]'
  const BODY = 'O deploy terminou?'
  const meta = (o: Record<string, unknown> = {}) => ({
    kind: 'inter-chat',
    fromChatId: 'chat-pc',
    fromSessionId: 'sess-pc',
    fromChatTitle: 'Projeto no PC',
    interChatHops: 1,
    ...o
  })

  /** Um `remote.command` como o servidor o entrega (cifrado pelo outro dispositivo). */
  async function command(
    chatId: string,
    cmdId: string,
    payload: Record<string, unknown>,
    o: { kind?: string } = {}
  ): Promise<void> {
    const kind = o.kind ?? 'send'
    const env = await sealCommand(keys().sk.stream, keys().userId, chatId, cmdId, {
      sv: 1,
      kind,
      attachments: [],
      skills: [],
      createdAt: 1,
      ...payload
    })
    h.stack.host.onEvent({
      t: 'remote.command',
      chat_id: chatId,
      cmd_id: cmdId,
      kind,
      env,
      from_device_id: HOST_PC,
      created_at: '2026-12-08T00:00:00Z'
    })
  }
  async function resultOf(
    chatId: string,
    cmdId: string,
    nth = 0
  ): Promise<Record<string, unknown>> {
    await until(
      () =>
        h.ws.requests.filter((r) => r.t === 'remote.result' && r.fields.cmd_id === cmdId).length >
        nth,
      8000,
      `resultado de ${cmdId}`
    )
    const res = h.ws.requests.filter((r) => r.t === 'remote.result' && r.fields.cmd_id === cmdId)[
      nth
    ]
    return openResult(keys().sk.stream, keys().userId, chatId, cmdId, res.fields.env as Envelope)
  }
  const deliver = async (
    chatId: string,
    sid: string,
    cmdId: string,
    extra: Record<string, unknown> = {}
  ) => {
    await command(chatId, cmdId, {
      sessionId: sid,
      text: `${HEADER}\n${BODY}`,
      meta: meta(),
      ...extra
    })
    return resultOf(chatId, cmdId)
  }
  const hostedHere = (chatId: string) =>
    h.store.upsertChatState({
      chat_id: chatId,
      ssq: 3,
      epoch: 1,
      head: 0,
      pinned: false,
      host: { device_id: ME, name: 'Pixel de teste', platform: 'android', status: 'online' },
      window: null,
      handover: null,
      diverged: null
    })

  it('ocioso → turno: grava a mensagem entre chats (meta e bolha "De:"), abre a janela e o agente responde', async () => {
    const { chatId, sid } = newChat()
    hostedHere(chatId)
    const r = await deliver(chatId, sid, 'c1')
    expect(r).toMatchObject({ sv: 1, status: 'accepted', queued: false })
    await until(() => h.ws.count('host.begin') > 0, 4000, 'janela')
    await idle(sid)
    const users = path(sid).filter((m) => m.message.role === 'user')
    expect(users).toHaveLength(1)
    // o texto fica com o cabeçalho de origem; o meta é o da entrega local (a bolha "De: <chat>")
    expect(users[0].message.content).toBe(`${HEADER}\n${BODY}`)
    expect(users[0].meta).toEqual({
      kind: 'inter-chat',
      fromChatId: 'chat-pc',
      fromSessionId: 'sess-pc',
      fromChatTitle: 'Projeto no PC',
      interChatHops: 1
    })
    expect(path(sid).some((m) => m.message.role === 'assistant')).toBe(true)
    expect(h.ws.count('host.begin')).toBe(1)
  })

  it('rodando → fila: entra no próximo passo, ainda como mensagem entre chats (não "queued")', async () => {
    const { chatId, sid } = newChat()
    await send(chatId, sid, '/sleep 700 primeiro')
    await until(() => h.stack.runner.isRunning(sid), 4000, 'rodando')
    const r = await deliver(chatId, sid, 'c2')
    expect(r).toMatchObject({ status: 'accepted', queued: true })
    expect(h.stack.runner.getQueue(sid)[0].meta?.kind).toBe('inter-chat')
    await idle(sid, 15_000)
    const got = path(sid).find((m) => m.meta.kind === 'inter-chat')!
    expect(got.message.content).toBe(`${HEADER}\n${BODY}`)
    expect(got.meta).toMatchObject({ fromChatId: 'chat-pc', interChatHops: 1 })
    // uma janela só: o turno já a tinha aberta
    expect(h.ws.count('host.begin')).toBe(1)
  })

  it('saltos sem teto (1.27.0): o meta com 2 e com 120 saltos passa; o agente que responder conta a partir dele', async () => {
    const { chatId, sid } = newChat()
    expect(await deliver(chatId, sid, 'h2', { meta: meta({ interChatHops: 2 }) })).toMatchObject({
      status: 'accepted'
    })
    await idle(sid)
    expect(path(sid).find((m) => m.meta.kind === 'inter-chat')!.meta.interChatHops).toBe(2)
    expect(
      await deliver(chatId, sid, 'h120', { meta: meta({ interChatHops: 120 }) })
    ).toMatchObject({ status: 'accepted' })
    await idle(sid)
    expect(
      path(sid)
        .filter((m) => m.meta.kind === 'inter-chat')
        .at(-1)!.meta.interChatHops
    ).toBe(120)
  })

  it('janela por par (1.27.0): a recebida aceita entra na contagem do par remetente ↔ este chat', async () => {
    interChatRates.clear()
    const { chatId, sid } = newChat()
    expect(await deliver(chatId, sid, 'w1', { meta: meta() })).toMatchObject({ status: 'accepted' })
    await idle(sid)
    expect(interChatRates.check('chat-pc', chatId).recent).toHaveLength(1)
    // recusada (texto vazio) não conta
    expect(await deliver(chatId, sid, 'w2', { meta: meta(), text: '' })).toMatchObject({
      status: 'rejected'
    })
    expect(interChatRates.check(chatId, 'chat-pc').recent).toHaveLength(1)
    interChatRates.clear()
  })

  it('recusas com o motivo: sem meta, meta inválido, outros kinds, chat só deste aparelho, host em outro lugar, sessão errada, texto vazio', async () => {
    const { chatId, sid } = newChat()
    const live = newChat({}, 'live')
    const elsewhere = newChat()
    h.store.upsertChatState({
      chat_id: elsewhere.chatId,
      ssq: 3,
      epoch: 1,
      head: 0,
      pinned: false,
      host: { device_id: 'dev-outro', name: 'Tablet', platform: 'android', status: 'online' },
      window: null,
      handover: null,
      diverged: null
    })
    const text = `${HEADER}\n${BODY}`
    const refused = async (
      id: string,
      c: string,
      payload: Record<string, unknown>,
      o: { kind?: string } = {}
    ) => {
      await command(id, c, payload, o)
      return resultOf(id, c)
    }
    // sem meta / de outro kind / malformado → controle remoto comum (a recusa de sempre)
    for (const [i, m] of [
      [0, undefined],
      [1, { openFile: { path: 'src/a.ts' } }],
      [2, meta({ interChatHops: 0 })],
      [3, meta({ fromChatId: '' })],
      [4, meta({ fromChatId: 'x'.repeat(101) })],
      [5, meta({ kind: 'outro' })]
    ] as const)
      expect(await refused(chatId, `r${i}`, { sessionId: sid, text, meta: m })).toMatchObject({
        sv: 1,
        status: 'rejected',
        error: REMOTE_REFUSAL
      })

    // outros kinds, mesmo com meta inter-chat: controle remoto
    for (const [i, kind] of ['force', 'stop', 'queue.force', 'approval', 'fs.list'].entries())
      expect(
        await refused(
          chatId,
          `k${i}`,
          { sessionId: sid, text, meta: meta(), requestId: 'x' },
          { kind }
        )
      ).toMatchObject({ status: 'rejected', error: REMOTE_REFUSAL })
    // "Só neste aparelho" (§23.10): nunca anunciado, não recebe
    expect(
      await refused(live.chatId, 'l1', { sessionId: live.sid, text, meta: meta() })
    ).toMatchObject({ status: 'rejected', error: REMOTE_REFUSAL })
    // o chat é executado por outro dispositivo
    expect(
      await refused(elsewhere.chatId, 'e1', { sessionId: elsewhere.sid, text, meta: meta() })
    ).toMatchObject({ status: 'rejected', error: expect.stringMatching(/executado em Tablet/) })
    // sessão que não é a principal deste chat / de outro chat
    expect(await refused(chatId, 's1', { sessionId: live.sid, text, meta: meta() })).toMatchObject({
      status: 'rejected',
      error: 'Sessão não pertence a este chat.'
    })
    // chat desconhecido; texto vazio
    expect(
      await refused('chat-que-nao-existe', 'u1', { sessionId: sid, text, meta: meta() })
    ).toMatchObject({ status: 'rejected', error: 'Este chat não está neste celular.' })
    expect(await refused(chatId, 't1', { sessionId: sid, text: '  ', meta: meta() })).toMatchObject(
      {
        status: 'rejected',
        error: 'Mensagem vazia.'
      }
    )
    // nada foi gravado nem aberto
    for (const c of [{ sid }, { sid: live.sid }, { sid: elsewhere.sid }])
      expect(path(c.sid)).toEqual([])
    expect(h.ws.count('host.begin')).toBe(0)
  })

  it('em segundo plano: recusa com o motivo; ao voltar, o mesmo cmd_id vale (recusa não marca o dedupe)', async () => {
    const { chatId, sid } = newChat()
    await h.stack.host.onBackground()
    expect(await deliver(chatId, sid, 'bg1')).toMatchObject({
      status: 'rejected',
      error: INTER_CHAT_BACKGROUND_TEXT
    })
    expect(INTER_CHAT_BACKGROUND_TEXT).toMatch(/segundo plano/)
    expect(path(sid)).toEqual([])
    expect(h.ws.count('host.begin')).toBe(0)
    h.stack.host.onForeground()
    await command(chatId, 'bg1', {
      sessionId: sid,
      text: `${HEADER}\n${BODY}`,
      meta: meta()
    })
    expect(await resultOf(chatId, 'bg1', 1)).toMatchObject({ status: 'accepted' })
    await idle(sid)
    expect(path(sid).filter((m) => m.meta.kind === 'inter-chat')).toHaveLength(1)
  })

  it('dedupe pelo cmd_id (commands_seen): o reenvio responde duplicate e não entra de novo; falha ao entrar desmarca', async () => {
    const { chatId, sid } = newChat()
    expect(await deliver(chatId, sid, 'd1')).toMatchObject({ status: 'accepted' })
    await idle(sid)
    expect(h.store.seenCommand('d1')).toBe(true) // marcado (e esta chamada só confirma)
    await command(chatId, 'd1', { sessionId: sid, text: `${HEADER}\n${BODY}`, meta: meta() })
    expect(await resultOf(chatId, 'd1', 1)).toMatchObject({ status: 'duplicate' })
    await idle(sid)
    expect(path(sid).filter((m) => m.meta.kind === 'inter-chat')).toHaveLength(1)
    // sem conexão com o servidor a janela não abre: recusado e SEM marca — o reenvio entra
    h.stack.host.onConnection(false)
    expect(await deliver(chatId, sid, 'd2')).toMatchObject({
      status: 'rejected',
      error: expect.stringMatching(/Sem conexão/)
    })
    h.stack.host.onConnection(true)
    await command(chatId, 'd2', { sessionId: sid, text: `${HEADER}\n${BODY}`, meta: meta() })
    expect(await resultOf(chatId, 'd2', 1)).toMatchObject({ status: 'accepted' })
    await idle(sid)
    expect(path(sid).filter((m) => m.meta.kind === 'inter-chat')).toHaveLength(2)
  })

  it('a fila repassada (§8.8) e o controle remoto comum continuam como eram', async () => {
    const { chatId, sid } = newChat()
    // um `send` sem meta de um computador: controle remoto, recusado
    await command(chatId, 'p1', { sessionId: sid, text: 'do PC' })
    expect(await resultOf(chatId, 'p1')).toMatchObject({
      status: 'rejected',
      error: REMOTE_REFUSAL
    })
    expect(path(sid)).toEqual([])
  })
})

// ---------------- mandar / listar / dica de resposta ----------------

describe('mandar a outros dispositivos e list_chats (§8.6, §23.4, 1.26.0)', () => {
  let sk: Subkeys
  let relay: FakeLiveRelay
  let rc: RemoteController
  let svc: LiveService

  beforeEach(async () => {
    h = await makeHarness()
    sk = await deriveSubkeys(randomBytes(32))
    relay = new FakeLiveRelay(USER)
    const ws = { request: relay.request }
    rc = new RemoteController({
      ws,
      keys: () => ({ userId: USER, sk }),
      deviceId: () => ME,
      chatState: (id) => h.store.chatState(id),
      post: async () => ({}),
      assistantIds: (id) => h.store.assistantIds(id),
      loadMessage: (id) => h.store.message(id),
      timing: { commandMs: 3000, fsMs: 3000, resyncGapMs: 0 },
      live: () => svc.hook
    })
    svc = new LiveService({
      ws,
      remote: rc,
      keys: () => ({ userId: USER, sk }),
      deviceId: () => ME,
      fetchFeature: async () => true
    })
    relay.onViewer = (f) => {
      rc.onEvent(f)
      svc.onEvent(f)
    }
    h.live = liveDestinations(svc)
    // chat só ao vivo → pelo controlador remoto de verdade (o relé entrega ao host falso)
    h.remoteSend = (chatId, sessionId, text, meta) =>
      rc.sendInterChat(chatId, sessionId, text, meta)
    headerSpy.mockClear()
  })
  afterEach(async () => {
    await h.close()
  })

  const connect = async () => {
    rc.onConnection(true)
    svc.onConnection(true)
    rc.onWelcome({})
    svc.onWelcome({ caps: ['live_chats'] })
    await until(() => relay.of('live.list').length > 0, 1000, 'live.list')
  }
  /** Um computador com um chat só ao vivo anunciado. */
  async function liveChat(
    title = 'Deploy do projeto',
    opts: { hostId?: string; name?: string } = {}
  ) {
    const hostId = opts.hostId ?? HOST_PC
    const host = relay.addHost(hostId, opts.name ?? 'PC de casa', sk, { replyMs: 5 })
    const chatId = host.createChat({
      id: `live-${hostId}`,
      title,
      messages: [{ role: 'user', content: 'oi' }]
    })
    await host.announce(true)
    return { host, chatId }
  }
  /** Chat online (registros) executado por outro dispositivo, com o estado do host. */
  async function pcChat(
    id: string,
    o: {
      status?: 'online' | 'offline'
      diverged?: boolean
      host?: string
      tools?: string[]
      title?: string
    } = {}
  ) {
    await h.desk.put('chat', id, id, {
      sv: 1,
      title: o.title ?? `Chat ${id}`,
      config: { model: 'm', enabledTools: o.tools ?? ['send_to_chat'] },
      mainSessionId: `sess-${id}`,
      createdAt: 1,
      updatedAt: 2
    })
    await h.desk.put('session', `sess-${id}`, id, {
      sv: 1,
      chatId: id,
      parentSessionId: null,
      parentToolCallId: null,
      depth: 0,
      model: 'm',
      providerId: null,
      title: 'Principal',
      task: null,
      status: 'idle',
      createdAt: 1,
      memory: null,
      branchSel: {}
    })
    await h.engine.sync()
    const st: ChatState = {
      chat_id: id,
      ssq: 9,
      epoch: 2,
      head: 0,
      pinned: false,
      host: {
        device_id: o.host ?? 'dev-pc2',
        name: 'PC do escritório',
        platform: 'linux',
        status: o.status ?? 'online'
      },
      window: null,
      handover: null,
      diverged: o.diverged ? { by: 'x' } : null
    } as ChatState
    h.store.upsertChatState(st)
  }

  it('chat só ao vivo de um computador: send com a sessão principal do host e o meta inter-chat; epoch conferido; sem espera', async () => {
    const { host, chatId } = await liveChat()
    await connect()
    await until(() => svc.list.has(chatId), 1000, 'na lista')
    const a = newChat()
    await send(a.chatId, a.sid, `/tell ${chatId} como vai o deploy?`)
    await idle(a.sid)
    // 1) a sessão principal veio do host (history.item do chat) e o epoch bate com o do anúncio
    const item = host.received.find((r) => r.kind === 'history.list')!
    expect(item.payload).toMatchObject({ chatId, type: 'chat' })
    expect(await svc.destination(chatId)).toEqual({
      sessionId: `${chatId}-main`,
      tools: null,
      epoch: host.chats.get(chatId)!.epoch
    })
    expect((await svc.destination(chatId)).epoch).toBe(svc.list.get(chatId)!.epoch)
    // 2) o `send` sai pelo controlador remoto com o meta e sem anexos/skills
    const cmd = host.received.find((r) => r.kind === 'send')!
    expect(cmd.payload).toMatchObject({
      sessionId: `${chatId}-main`,
      attachments: [],
      skills: [],
      meta: {
        kind: 'inter-chat',
        fromChatId: a.chatId,
        fromSessionId: a.sid,
        fromChatTitle: expect.any(String),
        interChatHops: 1
      }
    })
    expect(String(cmd.payload.text)).toMatch(/^\[Mensagem do chat .*\]\ncomo vai o deploy\?$/)
    // 3) o resultado é de entrega, sem tom de erro e dizendo que a resposta não volta sozinha
    const tool = lastTool(a.sid)
    expect(tool.meta.toolStatus).toBe('ok')
    expect(tool.meta.targetChatId).toBe(chatId)
    expect(tool.message.content).toMatch(/Mensagem entregue ao chat .*executado no PC de casa/)
    expect(tool.message.content).toMatch(/Não há resposta automática/)
    expect(tool.message.content).not.toMatch(/Erro|não há o que aguardar/)
  })

  it('wait_for_reply para um chat de outro dispositivo: a mensagem vai e a tool responde na hora, sem espera (ao vivo e online)', async () => {
    const { host, chatId } = await liveChat()
    await pcChat('chat-pc-online')
    const sent: { chatId: string; text: string }[] = []
    await connect()
    await until(() => svc.list.has(chatId), 1000, 'na lista')
    const a = newChat()
    const t0 = Date.now()
    await send(a.chatId, a.sid, `/ask-chat ${chatId} rode os testes`)
    await idle(a.sid)
    const tool = lastTool(a.sid)
    expect(Date.now() - t0).toBeLessThan(8000) // o fake pede timeout de 60 s: nada esperou
    expect(tool.meta.toolStatus).toBe('ok')
    expect(tool.message.content).toMatch(
      /^Mensagem entregue ao chat .*Você pediu wait_for_reply, mas chats em outro dispositivo não têm espera/
    )
    expect(tool.message.content).toMatch(/encerre o turno ou continue/)
    expect(host.received.filter((r) => r.kind === 'send')).toHaveLength(1)
    // online em outro dispositivo: mesma coisa (o celular não lê mais a resposta pelo sync)
    h.remoteSend = async (c, _s, text) => {
      sent.push({ chatId: c, text })
      return { queued: true }
    }
    await send(a.chatId, a.sid, `/ask-chat chat-pc-online de novo`)
    await idle(a.sid)
    const t2 = lastTool(a.sid)
    expect(sent).toHaveLength(1)
    expect(t2.meta.toolStatus).toBe('ok')
    expect(t2.message.content).toMatch(/Mensagem enfileirada no chat .*não há o que aguardar/)
    // texto direto (a função pura)
    expect(remoteDeliveredText('"X" (id y)', 'PC', false, false)).not.toMatch(/wait_for_reply/)
  })

  it('sem fila: host em tolerância, sem conexão, epoch trocado no meio e chat que sumiu → erro com o motivo (nada enviado)', async () => {
    const { host, chatId } = await liveChat()
    await connect()
    await until(() => svc.list.has(chatId), 1000, 'na lista')
    const a = newChat()
    const sends = () => host.received.filter((r) => r.kind === 'send').length
    // o host perdeu a conexão: tolerância — fora do list_chats, mas o id acha o motivo
    relay.hostGrace(HOST_PC)
    await until(() => svc.list.get(chatId)?.host.status === 'grace', 1000, 'tolerância')
    await send(a.chatId, a.sid, `/tell ${chatId} oi`)
    await idle(a.sid)
    expect(lastTool(a.sid).meta.toolStatus).toBe('error')
    expect(lastTool(a.sid).message.content).toMatch(/offline ou reconectando.*NÃO foi enviada/)
    relay.hostBack(HOST_PC)
    await until(() => svc.list.get(chatId)?.host.status === 'online', 1000, 'voltou')
    // o host reabriu o chat enquanto a sessão era lida: epoch diferente
    const real = liveDestinations(svc)
    h.live = {
      ...real,
      destination: async (id) => ({ ...(await real.destination(id)), epoch: 999 })
    }
    await send(a.chatId, a.sid, `/tell ${chatId} oi de novo`)
    await idle(a.sid)
    expect(lastTool(a.sid).meta.toolStatus).toBe('error')
    expect(lastTool(a.sid).message.content).toMatch(/foi reaberto no PC de casa.*NÃO foi enviada/)
    h.live = real
    // sem conexão com o servidor (o roteador, direto: com o aparelho sem rede nem o turno começa)
    const offline = new InterChatBridge({
      store: h.store,
      me: () => ME,
      connected: () => false,
      state: (id) => h.stack.host.state(id),
      ensureWindow: async () => undefined,
      remoteSend: async () => ({}),
      live: liveDestinations(svc)
    })
    expect(offline.route(chatId)).toEqual({
      kind: 'refuse',
      error: 'sem conexão com o servidor para alcançar o outro dispositivo.'
    })
    expect(sends()).toBe(0)
    // o chat sumiu da lista (host fechou o app / tolerância expirou)
    relay.hostDropped(HOST_PC)
    await until(() => !svc.list.has(chatId), 1000, 'saiu')
    await send(a.chatId, a.sid, `/tell ${chatId} tarde demais`)
    await idle(a.sid)
    expect(lastTool(a.sid).message.content).toMatch(/chat não encontrado/)
    expect(sends()).toBe(0)
  })

  it('list_chats: seção 1 = chats deste celular; seção 2 = outros dispositivos online (com o nome); offline, em tolerância e divergente fora', async () => {
    const { chatId: liveOn } = await liveChat('Ao vivo no PC', {
      hostId: HOST_PC,
      name: 'PC de casa'
    })
    const { chatId: liveGrace } = await liveChat('Ao vivo em tolerância', {
      hostId: 'dev-nb',
      name: 'Notebook'
    })
    await pcChat('chat-on', { title: 'Online no PC' })
    await pcChat('chat-off', { status: 'offline', title: 'Host offline' })
    await pcChat('chat-div', { diverged: true, title: 'Divergente' })
    const mine = newChat()
    const only = newChat({}, 'live')
    await connect()
    await until(() => svc.list.has(liveOn) && svc.list.has(liveGrace), 2000, 'na lista')
    relay.hostGrace('dev-nb')
    await until(() => svc.list.get(liveGrace)?.host.status === 'grace', 1000, 'tolerância')
    const sum = () =>
      chatSummaries({
        store: h.store,
        me: () => ME,
        connected: () => h.stack.host.isConnected,
        state: (id) => h.stack.host.state(id),
        modelOf: () => 'm',
        live: h.live ?? undefined,
        titleOf: chatTitle
      })
    const shown = (): Record<string, string | undefined> =>
      Object.fromEntries(
        sum()
          .filter((c) => !c.hidden)
          .map((c) => [c.id, c.device])
      )
    // seção 1: sem `device`; seção 2: com o nome do dispositivo
    expect(shown()).toEqual({
      [mine.chatId]: undefined,
      [only.chatId]: undefined,
      'chat-on': 'PC do escritório',
      [liveOn]: 'PC de casa'
    })
    // resolvíveis pelo id (para o send recusar com o motivo), mas fora da lista
    const hidden = sum()
      .filter((c) => c.hidden)
      .map((c) => c.id)
      .sort()
    expect(hidden).toEqual(['chat-div', 'chat-off', liveGrace].sort())
    // o estado do anúncio vira o status do list_chats
    expect(sum().find((c) => c.id === liveOn)).toMatchObject({
      liveOnly: true,
      model: 'fake/model',
      title: 'Ao vivo no PC'
    })
    for (const e of svc.list.all()) expect(liveStatusOf(e)).toBe('idle')
    // sem conexão nenhum outro dispositivo é alcançável
    h.stack.host.onConnection(false)
    expect(Object.keys(shown()).sort()).toEqual([mine.chatId, only.chatId].sort())
    h.stack.host.onConnection(true)
    // e o agente enxerga a mesma coisa pela tool
    await send(mine.chatId, mine.sid, '/chats')
    await idle(mine.sid)
    const out = String(lastTool(mine.sid).message.content)
    for (const id of [mine.chatId, only.chatId, 'chat-on', liveOn]) expect(out).toContain(id)
    for (const id of ['chat-off', 'chat-div', liveGrace]) expect(out).not.toContain(id)
  })

  it('"Pode responder?": a dica só quando o chat de ORIGEM é alcançável (online sim; "Só neste aparelho" não)', async () => {
    await pcChat('chat-pc-online')
    await pcChat('chat-pc-sem-tool', { tools: ['shell'] })
    const sent: string[] = []
    h.remoteSend = async (_c, _s, text) => {
      sent.push(text)
      return { queued: false }
    }
    await connect()
    const online = newChat()
    const only = newChat({}, 'live')
    const hint = (id: string): string =>
      `se precisar responder, use send_to_chat com chat_id "${id}"`
    // origem online → a dica
    await send(online.chatId, online.sid, '/tell chat-pc-online oi')
    await idle(online.sid)
    expect(sent.at(-1)).toContain(hint(online.chatId))
    // origem "Só neste aparelho" → sem a dica (o PC não a alcançaria)
    await send(only.chatId, only.sid, '/tell chat-pc-online oi')
    await idle(only.sid)
    expect(sent.at(-1)).not.toMatch(/send_to_chat/)
    expect(sent.at(-1)).toMatch(/^\[Mensagem do chat .*\]\noi$/)
    // destino sem a tool send_to_chat → sem a dica, mesmo com a origem online
    await send(online.chatId, online.sid, '/tell chat-pc-sem-tool oi')
    await idle(online.sid)
    expect(sent.at(-1)).not.toMatch(/send_to_chat/)
  })

  it('"Pode responder?" num destino só ao vivo: as tools do chat vêm do host (history.list type chat)', async () => {
    const { host, chatId } = await liveChat('Com a tool')
    const { host: host2, chatId: semTool } = await liveChat('Sem a tool', {
      hostId: 'dev-nb',
      name: 'Notebook'
    })
    const setTools = (hh: typeof host, id: string, tools: string[]) => {
      const rec = hh.chats.get(id)!.items.get(`chat\u0000${id}`)!
      rec.data = { ...rec.data!, config: { ...(rec.data!.config as object), enabledTools: tools } }
    }
    setTools(host, chatId, ['send_to_chat', 'shell'])
    setTools(host2, semTool, ['shell'])
    await connect()
    await until(() => svc.list.has(chatId) && svc.list.has(semTool), 2000, 'na lista')
    const online = newChat()
    const sentText = (hh: typeof host, id: string): string =>
      String(
        hh.received.find((r) => r.kind === 'send' && r.payload.sessionId === `${id}-main`)!.payload
          .text
      )
    await send(online.chatId, online.sid, `/tell ${chatId} oi`)
    await idle(online.sid)
    expect(sentText(host, chatId)).toContain(
      `se precisar responder, use send_to_chat com chat_id "${online.chatId}"`
    )
    await send(online.chatId, online.sid, `/tell ${semTool} oi`)
    await idle(online.sid)
    expect(sentText(host2, semTool)).not.toMatch(/send_to_chat/)
    // a leitura do destino é só um `history.list` do chat (sem abrir o chat nem guardar espelho)
    expect(host.received.map((r) => r.kind)).toEqual(['history.list', 'send'])
    expect(svc.history(chatId)).toBeNull()
  })

  it('wait_for_reply para destino remoto: dica forte (waitedRemote) só com a origem alcançável; local continua "o remetente aguarda"', async () => {
    await pcChat('chat-pc-online')
    h.remoteSend = async () => ({ queued: false })
    await connect()
    const online = newChat()
    const only = newChat({}, 'live')
    const lastOpts = () => headerSpy.mock.calls.at(-1)![2]
    await send(online.chatId, online.sid, '/ask-chat chat-pc-online preciso do resultado')
    await idle(online.sid)
    expect(lastOpts()).toMatchObject({ waitForReply: false, canReply: true, waitedRemote: true })
    // origem só deste aparelho: nem a dica nem a dica forte
    await send(only.chatId, only.sid, '/ask-chat chat-pc-online preciso do resultado')
    await idle(only.sid)
    expect(lastOpts()).toMatchObject({ waitForReply: false, canReply: false, waitedRemote: false })
    // sem wait_for_reply: a dica normal
    await send(online.chatId, online.sid, '/tell chat-pc-online só avisando')
    await idle(online.sid)
    expect(lastOpts()).toMatchObject({ waitForReply: false, canReply: true, waitedRemote: false })
    // entre chats deste aparelho a espera é a de sempre
    const dest = newChat()
    await send(online.chatId, online.sid, `/ask-chat ${dest.chatId} e aí?`)
    await idle(online.sid)
    await idle(dest.sid)
    expect(lastOpts()).toMatchObject({ waitForReply: true, waitedRemote: false })
    // as quatro regras, direto
    expect(
      headerChoice({ wait: true, remote: true, originReachable: true, targetCanSend: true })
    ).toEqual({
      waitForReply: false,
      canReply: true,
      waitedRemote: true
    })
    expect(
      headerChoice({ wait: true, remote: true, originReachable: false, targetCanSend: true })
    ).toEqual({
      waitForReply: false,
      canReply: false,
      waitedRemote: false
    })
    expect(
      headerChoice({ wait: false, remote: true, originReachable: true, targetCanSend: false })
    ).toEqual({
      waitForReply: false,
      canReply: false,
      waitedRemote: false
    })
    expect(
      headerChoice({ wait: true, remote: false, originReachable: false, targetCanSend: true })
    ).toEqual({
      waitForReply: true,
      canReply: true,
      waitedRemote: false
    })
  })

  // o texto exato da dica forte é o do contrato (§8.6), montado pelo interChatHeader vendorado
  it('texto exato da dica forte (contrato §8.6)', async () => {
    await pcChat('chat-pc-online')
    const sent: string[] = []
    h.remoteSend = async (_c, _s, text) => {
      sent.push(text)
      return { queued: false }
    }
    await connect()
    const a = newChat()
    await send(a.chatId, a.sid, '/ask-chat chat-pc-online preciso do resultado')
    await idle(a.sid)
    const title = h.stack.repo.chat(a.chatId)!.title || 'Novo chat'
    expect(sent[0].split('\n')[0]).toBe(
      `[Mensagem do chat "${title}" (id ${a.chatId}) — o remetente queria aguardar a sua resposta, mas roda em outro dispositivo: se for possível e necessário, responda a ele com send_to_chat chat_id "${a.chatId}"]`
    )
  })

  it('o `meta` do send a um chat online em outro dispositivo é o inter-chat de sempre (protocolo 1.6.0)', async () => {
    await pcChat('chat-pc-online')
    const got: { meta: InterChatSendMeta; sessionId: string }[] = []
    h.remoteSend = async (_c, sessionId, _t, meta) => {
      got.push({ meta, sessionId })
      return { queued: false }
    }
    await connect()
    const a = newChat()
    await send(a.chatId, a.sid, '/tell chat-pc-online oi')
    await idle(a.sid)
    expect(got[0].sessionId).toBe('sess-chat-pc-online')
    expect(got[0].meta).toMatchObject({
      kind: 'inter-chat',
      fromChatId: a.chatId,
      interChatHops: 1
    })
  })
})
