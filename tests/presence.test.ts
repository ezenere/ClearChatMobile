// Presença dos aparelhos no celular (protocolo 1.29.0, SYNC_PROTOCOL.md §24): cap `presence` no hello e
// no welcome, `presence.update` (estado inteiro, só quando muda, juntando em PRESENCE_DEBOUNCE_MS,
// reenviado depois de cada welcome, rate_limited tenta de novo), a presença dos outros aparelhos
// (welcome.presence + evento `presence`, zerada ao desconectar) e as pendências do runner do celular.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentEvent } from '../src/vendor/shared/types'
import {
  PRESENCE_CAP,
  PRESENCE_DEBOUNCE_MS,
  PRESENCE_MAX_ATTENTION,
  PRESENCE_MAX_CHATS
} from '../src/vendor/shared/presence'
import type { RealtimeOptions, WsState } from '../src/vendor/desktop/sync/ws'
import { AccountService, type RealtimeLike } from '../src/account/service'
import { MemoryKeyValueStore, MemorySecretStore } from '../src/account/storage'
import { AttentionTracker } from '../src/presence/attention'
import { bindPresence } from '../src/presence/binding'
import { PresenceService, type PresenceEvent } from '../src/presence/service'

const att = (
  id: string,
  chat = 'chat-1',
  kind: 'approval' | 'question' | 'retry' = 'approval'
) => ({
  chat_id: chat,
  kind,
  request_id: id
})

class FakeWs {
  calls: { t: string; fields: Record<string, unknown> }[] = []
  /** Resposta de cada chamada (padrão: ack `{}`). */
  next: (n: number) => Promise<Record<string, unknown>> = () => Promise.resolve({})
  request(t: string, fields: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    this.calls.push({ t, fields })
    return this.next(this.calls.length)
  }
  get updates(): Record<string, unknown>[] {
    return this.calls.filter((c) => c.t === 'presence.update').map((c) => c.fields)
  }
}

const wsError = (code: string, details: Record<string, unknown> = {}): Error =>
  Object.assign(new Error(code), { code, details })

describe('PresenceService — presence.update (§24.2)', () => {
  let ws: FakeWs
  let svc: PresenceService
  const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
  const online = (caps: string[] = [PRESENCE_CAP], extra: object = {}) => {
    svc.onConnection(true)
    svc.onWelcome({ t: 'welcome', caps, ...extra })
  }

  beforeEach(() => {
    vi.useFakeTimers()
    ws = new FakeWs()
    svc = new PresenceService({
      ws,
      deviceId: () => 'me',
      timing: { rateLimitedMs: 100, errorMs: 50 }
    })
  })
  afterEach(() => {
    svc.dispose()
    vi.useRealTimers()
  })

  it('o hello e o welcome falam da cap "presence" (§17.1: o mesmo nome do shared)', () => {
    expect(PRESENCE_CAP).toBe('presence')
    expect(PRESENCE_DEBOUNCE_MS).toBe(1000)
  })

  it('sem a cap no welcome (servidor < 1.29.0): nada é enviado nem recebido', async () => {
    svc.setActive(true)
    svc.setOpenChat('c1')
    online(['live_chats'], { presence: [{ device_id: 'pc', name: 'PC', online: true }] })
    svc.setActive(false)
    svc.setAttention([att('r1')])
    await settle(10_000)
    expect(ws.calls).toEqual([])
    expect(svc.accepted).toBe(false)
    expect(svc.others()).toEqual([])
    svc.onEvent({ t: 'presence', device_id: 'pc', name: 'PC', online: true, active: true })
    expect(svc.others()).toEqual([])
  })

  it('welcome sem caps nenhuma: também não envia', async () => {
    svc.setActive(true)
    svc.onConnection(true)
    svc.onWelcome({ t: 'welcome' })
    await settle(5000)
    expect(ws.calls).toEqual([])
  })

  it('com a cap aceita: manda o estado inteiro logo depois do welcome', async () => {
    svc.setActive(true)
    svc.setOpenChat('chat-1')
    svc.setAttention([att('r1', 'chat-9', 'question')])
    online()
    expect(ws.calls).toHaveLength(1)
    expect(ws.calls[0]).toEqual({
      t: 'presence.update',
      fields: { active: true, chats: ['chat-1'], attention: [att('r1', 'chat-9', 'question')] }
    })
    await settle(5000)
    expect(ws.calls).toHaveLength(1) // nada a mais: estado igual, sem heartbeat
  })

  it('active = app em primeiro plano; chats só com o app ativo; sem chat aberto = []', async () => {
    online()
    // app em segundo plano com um chat aberto na tela: não conta como "vendo"
    svc.setOpenChat('chat-1')
    expect(svc.state()).toEqual({ active: false, chats: [], attention: [] })
    svc.setActive(true)
    expect(svc.state()).toEqual({ active: true, chats: ['chat-1'], attention: [] })
    svc.setOpenChat(null)
    expect(svc.state()).toEqual({ active: true, chats: [], attention: [] })
    svc.setOpenChat('chat-2')
    svc.setActive(false)
    expect(svc.state().chats).toEqual([])
  })

  it('junta as mudanças em PRESENCE_DEBOUNCE_MS e manda só o estado de então', async () => {
    online() // 1º envio: tudo vazio
    ws.calls.length = 0
    svc.setActive(true)
    await settle(400)
    svc.setOpenChat('c1')
    await settle(400)
    svc.setAttention([att('r1')])
    await settle(199)
    expect(ws.calls).toHaveLength(0)
    await settle(1)
    expect(ws.updates).toEqual([{ active: true, chats: ['c1'], attention: [att('r1')] }])
    await settle(10_000)
    expect(ws.calls).toHaveLength(1)
  })

  it('não manda de novo o que não mudou (mudou e voltou no meio do debounce)', async () => {
    svc.setActive(true)
    online()
    ws.calls.length = 0
    svc.setActive(false)
    svc.setActive(true)
    svc.setOpenChat('c1')
    svc.setOpenChat(null)
    svc.setAttention([att('r1')])
    svc.setAttention([])
    await settle(3000)
    expect(ws.calls).toHaveLength(0)
    // repetir o mesmo valor também não agenda nada
    svc.setActive(true)
    svc.setOpenChat(null)
    await settle(3000)
    expect(ws.calls).toHaveLength(0)
  })

  it('o estado vai normalizado: ids válidos, sem repetição, cortado nos tetos', async () => {
    svc.setActive(true)
    online()
    ws.calls.length = 0
    svc.setAttention([
      att('r1'),
      att('r1'), // repetido
      { chat_id: '', kind: 'approval', request_id: 'sem-chat' },
      ...Array.from({ length: 40 }, (_, i) => att(`q${i}`))
    ])
    await settle(1000)
    const sent = ws.updates[0] as { attention: unknown[]; chats: unknown[] }
    expect(sent.attention).toHaveLength(PRESENCE_MAX_ATTENTION)
    expect(PRESENCE_MAX_CHATS).toBe(8)
    expect(sent.attention[0]).toEqual(att('r1'))
  })

  it('reenvia o estado depois de cada welcome, mesmo igual ao anterior', async () => {
    svc.setActive(true)
    svc.setOpenChat('c1')
    online()
    expect(ws.updates).toHaveLength(1)
    svc.onConnection(false)
    online()
    expect(ws.updates).toHaveLength(2)
    expect(ws.updates[1]).toEqual(ws.updates[0])
    // welcome sem queda no meio (o cliente reconecta direto): também reenvia
    svc.onWelcome({ t: 'welcome', caps: [PRESENCE_CAP] })
    expect(ws.updates).toHaveLength(3)
  })

  it('mudança durante o envio: vai depois do ack, não junto', async () => {
    let release: (v: Record<string, unknown>) => void = () => undefined
    ws.next = (n) => (n === 1 ? new Promise((r) => (release = r)) : Promise.resolve({}))
    svc.setActive(true)
    online()
    expect(ws.calls).toHaveLength(1)
    svc.setActive(false)
    await settle(2000)
    expect(ws.calls).toHaveLength(1) // 1º ainda sem ack
    release({})
    await settle(PRESENCE_DEBOUNCE_MS)
    expect(ws.updates).toHaveLength(2)
    expect(ws.updates[1]).toMatchObject({ active: false })
  })

  it('rate_limited: tenta de novo depois com o estado ATUAL; mudanças no meio esperam o retry', async () => {
    svc.dispose()
    // espera do rate_limit (5 s) maior que o debounce (1 s)
    svc = new PresenceService({ ws, deviceId: () => 'me', timing: { rateLimitedMs: 5000 } })
    ws.next = (n) => (n === 1 ? Promise.reject(wsError('rate_limited')) : Promise.resolve({}))
    svc.setActive(true)
    online()
    await settle(0)
    expect(ws.calls).toHaveLength(1)
    svc.setOpenChat('c1') // mudou depois da recusa
    await settle(PRESENCE_DEBOUNCE_MS + 50) // o debounce não fura a espera do rate_limit
    expect(ws.calls).toHaveLength(1)
    await settle(4000)
    expect(ws.updates).toHaveLength(2)
    expect(ws.updates[1]).toEqual({ active: true, chats: ['c1'], attention: [] })
    await settle(10_000)
    expect(ws.calls).toHaveLength(2)
  })

  it('falha de rede/timeout também tenta de novo; Retry-After (details.retry_after) alonga a espera', async () => {
    ws.next = (n) =>
      n === 1
        ? Promise.reject(wsError('timeout'))
        : n === 2
          ? Promise.reject(wsError('rate_limited', { retry_after: 3 }))
          : Promise.resolve({})
    svc.setActive(true)
    online()
    await settle(0)
    await settle(50) // errorMs = 50
    expect(ws.calls).toHaveLength(2)
    await settle(2000)
    expect(ws.calls).toHaveLength(2) // retry_after de 3 s (vezes o recuo)
    await settle(10_000)
    expect(ws.calls).toHaveLength(3)
  })

  it('invalid_request: o servidor ficou com o estado anterior; não repete o mesmo, manda o próximo', async () => {
    ws.next = (n) => (n === 1 ? Promise.reject(wsError('invalid_request')) : Promise.resolve({}))
    svc.setActive(true)
    online()
    await settle(30_000)
    expect(ws.calls).toHaveLength(1)
    svc.setActive(false)
    await settle(1000)
    expect(ws.calls).toHaveLength(2)
  })

  it('resposta de uma conexão antiga não agenda nada na nova', async () => {
    let fail: (e: Error) => void = () => undefined
    ws.next = (n) => (n === 1 ? new Promise((_, rej) => (fail = rej)) : Promise.resolve({}))
    svc.setActive(true)
    online()
    svc.onConnection(false)
    online()
    expect(ws.calls).toHaveLength(2)
    fail(wsError('rate_limited'))
    await settle(60_000)
    expect(ws.calls).toHaveLength(2)
  })

  it('sem conexão não manda nada (mudanças esperam o próximo welcome)', async () => {
    svc.setActive(true)
    svc.onConnection(true)
    svc.onWelcome({ t: 'welcome', caps: [PRESENCE_CAP] })
    svc.onConnection(false)
    ws.calls.length = 0
    svc.setActive(false)
    svc.setOpenChat('c1')
    await settle(5000)
    expect(ws.calls).toHaveLength(0)
    online()
    expect(ws.updates).toEqual([{ active: false, chats: [], attention: [] }])
  })
})

describe('PresenceService — presença dos outros aparelhos (§24.3)', () => {
  let svc: PresenceService
  let seen: PresenceEvent[]
  const pc = (extra: object = {}) => ({
    device_id: 'pc',
    name: 'PC de casa',
    online: true,
    active: true,
    chats: ['c1'],
    attention: [att('r1')],
    at: '2026-12-10T18:00:00.000Z',
    ...extra
  })

  beforeEach(() => {
    svc = new PresenceService({ ws: new FakeWs(), deviceId: () => 'me' })
    seen = []
    svc.subscribe((e) => seen.push(e))
  })

  it('welcome.presence + eventos presence: guarda por device_id (o próprio fica de fora)', () => {
    svc.onConnection(true)
    svc.onWelcome({
      t: 'welcome',
      caps: [PRESENCE_CAP],
      presence: [pc(), pc({ device_id: 'me', name: 'eu' }), { sem: 'device_id' }, 'lixo']
    })
    expect(svc.others().map((d) => d.device_id)).toEqual(['pc'])
    expect(svc.other('pc')).toMatchObject({
      name: 'PC de casa',
      online: true,
      active: true,
      chats: ['c1'],
      attention: [att('r1')]
    })
    // evento: substitui o estado do aparelho
    svc.onEvent({ t: 'presence', ...pc({ attention: [], chats: [], active: false }) })
    expect(svc.other('pc')).toMatchObject({ active: false, chats: [], attention: [] })
    // outro aparelho
    svc.onEvent({ t: 'presence', ...pc({ device_id: 'tablet', name: 'Tablet' }) })
    expect(
      svc
        .others()
        .map((d) => d.device_id)
        .sort()
    ).toEqual(['pc', 'tablet'])
    // eventos entregues aos ouvintes (um por aparelho/evento)
    expect(seen.filter((e) => e.kind === 'device')).toHaveLength(3)
  })

  it('aparelho que fechou (online: false): fica registrado como offline e vazio', () => {
    svc.onConnection(true)
    svc.onWelcome({ t: 'welcome', caps: [PRESENCE_CAP] })
    svc.onEvent({ t: 'presence', ...pc() })
    svc.onEvent({
      t: 'presence',
      ...pc({ online: false, active: false, chats: [], attention: [] })
    })
    expect(svc.other('pc')).toMatchObject({ online: false, active: false, attention: [] })
    // mesmo que o servidor mande o estado antigo junto, offline normaliza para vazio
    svc.onEvent({ t: 'presence', ...pc({ online: false }) })
    expect(svc.other('pc')).toMatchObject({
      online: false,
      active: false,
      chats: [],
      attention: []
    })
  })

  it('zera ao desconectar e a cada welcome (só vale com a conexão aberta)', () => {
    svc.onConnection(true)
    svc.onWelcome({ t: 'welcome', caps: [PRESENCE_CAP], presence: [pc()] })
    expect(svc.others()).toHaveLength(1)
    svc.onConnection(false)
    expect(svc.others()).toEqual([])
    expect(seen.at(-1)).toEqual({ kind: 'reset' })
    // reconexão: o welcome traz o estado de novo; o que não vem, não existe
    svc.onConnection(true)
    svc.onWelcome({ t: 'welcome', caps: [PRESENCE_CAP], presence: [pc({ device_id: 'tablet' })] })
    expect(svc.others().map((d) => d.device_id)).toEqual(['tablet'])
    // evento depois da queda e antes do welcome é ignorado
    svc.onConnection(false)
    svc.onEvent({ t: 'presence', ...pc() })
    expect(svc.others()).toEqual([])
  })

  it('evento inválido não derruba nada', () => {
    svc.onConnection(true)
    svc.onWelcome({ t: 'welcome', caps: [PRESENCE_CAP] })
    svc.onEvent({ t: 'presence' })
    svc.onEvent({ t: 'presence', device_id: '' })
    svc.onEvent({ t: 'outra.coisa', device_id: 'pc' })
    expect(svc.others()).toEqual([])
  })
})

describe('AttentionTracker — pendências do runner do celular (§24.2)', () => {
  const req = (id: string, chatId = 'chat-1') =>
    ({ id, chatId, sessionId: 's', createdAt: 1 }) as never
  const t = new AttentionTracker()

  it('approval/question/retry entram pelo request e saem pelo resolved; outros eventos não mexem', () => {
    const tr = new AttentionTracker()
    expect(tr.onEvent({ type: 'approval-requested', request: req('a1') } as AgentEvent)).toBe(true)
    expect(
      tr.onEvent({ type: 'question-requested', request: req('q1', 'chat-2') } as AgentEvent)
    ).toBe(true)
    expect(tr.onEvent({ type: 'retry-requested', request: req('t1') } as AgentEvent)).toBe(true)
    expect(tr.list()).toEqual([
      { chat_id: 'chat-1', kind: 'approval', request_id: 'a1' },
      { chat_id: 'chat-2', kind: 'question', request_id: 'q1' },
      { chat_id: 'chat-1', kind: 'retry', request_id: 't1' }
    ])
    // repetido: sem mudança
    expect(tr.onEvent({ type: 'approval-requested', request: req('a1') } as AgentEvent)).toBe(false)
    expect(tr.onEvent({ type: 'question-resolved', id: 'q1' } as AgentEvent)).toBe(true)
    expect(tr.onEvent({ type: 'question-resolved', id: 'q1' } as AgentEvent)).toBe(false)
    expect(tr.onEvent({ type: 'approval-resolved', id: 'a1' } as AgentEvent)).toBe(true)
    expect(tr.onEvent({ type: 'retry-resolved', id: 't1' } as AgentEvent)).toBe(true)
    expect(tr.list()).toEqual([])
    expect(t.onEvent({ type: 'queue-updated', sessionId: 's', queue: [] } as never)).toBe(false)
  })

  it('alimenta o serviço: pendência do celular vai no attention e some quando resolvida', async () => {
    vi.useFakeTimers()
    try {
      const ws = new FakeWs()
      const svc = new PresenceService({ ws, deviceId: () => 'me' })
      const tr = new AttentionTracker()
      svc.setActive(true)
      svc.onConnection(true)
      svc.onWelcome({ t: 'welcome', caps: [PRESENCE_CAP] })
      ws.calls.length = 0
      if (tr.onEvent({ type: 'approval-requested', request: req('a1') } as AgentEvent))
        svc.setAttention(tr.list())
      await vi.advanceTimersByTimeAsync(PRESENCE_DEBOUNCE_MS)
      expect(ws.updates).toEqual([{ active: true, chats: [], attention: [att('a1')] }])
      if (tr.onEvent({ type: 'approval-resolved', id: 'a1' } as AgentEvent))
        svc.setAttention(tr.list())
      await vi.advanceTimersByTimeAsync(PRESENCE_DEBOUNCE_MS)
      expect(ws.updates[1]).toEqual({ active: true, chats: [], attention: [] })
      svc.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

// ---------------- hello/welcome pela conta ----------------

class FakeRealtime implements RealtimeLike {
  state: WsState = 'idle'
  constructor(readonly opts: RealtimeOptions) {}
  start(): void {
    this.state = 'online'
  }
  stop(): void {
    this.state = 'stopped'
  }
  getState(): WsState {
    return this.state
  }
  request(): Promise<Record<string, unknown>> {
    return Promise.reject(new Error('sem WebSocket'))
  }
}

describe('bindPresence — cap no hello e roteamento pela conta (§10.3, §24.1)', () => {
  let rt: FakeRealtime
  let account: AccountService
  let realFetch: typeof fetch

  beforeEach(() => {
    realFetch = globalThis.fetch
    // o welcome pede GET /devices (nome do aparelho): sem rede nos testes
    globalThis.fetch = (() => Promise.reject(new Error('sem rede'))) as typeof fetch
    account = new AccountService({
      secrets: new MemorySecretStore(),
      kv: new MemoryKeyValueStore(),
      device: { defaultName: 'Pixel', platform: 'android', appVersion: '0.1.0' },
      realtime: (o) => (rt = new FakeRealtime(o))
    })
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('o hello leva "presence" somada à cap dos chats ao vivo; sem nada, sem o campo caps', async () => {
    const bare = await rt.opts.hello()
    expect('caps' in bare).toBe(false)
    const svc = new PresenceService({ ws: new FakeWs(), deviceId: () => 'me' })
    const off = bindPresence(account, svc)
    expect((await rt.opts.hello()).caps).toEqual([PRESENCE_CAP])
    // a cap dos chats ao vivo (helloCaps) continua valendo ao lado
    account.helloCaps = () => ['live_chats']
    expect((await rt.opts.hello()).caps).toEqual(['live_chats', PRESENCE_CAP])
    off()
    expect((await rt.opts.hello()).caps).toEqual(['live_chats'])
  })

  it('welcome, eventos e queda da conexão chegam ao serviço', () => {
    const ws = new FakeWs()
    const svc = new PresenceService({ ws, deviceId: () => 'me' })
    bindPresence(account, svc)
    svc.setActive(true)
    rt.opts.onState('online')
    rt.opts.onWelcome({
      t: 'welcome',
      keys_rev: 0,
      caps: [PRESENCE_CAP],
      presence: [
        { device_id: 'pc', name: 'PC', online: true, active: true, chats: [], attention: [] }
      ]
    })
    expect(ws.updates).toEqual([{ active: true, chats: [], attention: [] }])
    expect(svc.others().map((d) => d.device_id)).toEqual(['pc'])
    rt.opts.onEvent({ t: 'presence', device_id: 'tablet', name: 'T', online: true, active: false })
    expect(
      svc
        .others()
        .map((d) => d.device_id)
        .sort()
    ).toEqual(['pc', 'tablet'])
    rt.opts.onState('offline')
    expect(svc.others()).toEqual([])
    expect(svc.accepted).toBe(false)
  })
})
