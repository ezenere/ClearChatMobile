// Ambiente do HOST num chat remoto (protocolo 1.28.0 — SYNC_PROTOCOL.md §8.6 "Ambiente do host"):
// (A) o cliente dos quatro comandos (`host.env`, `models.list`, `fs.dirs`, `chat.root`) pelo
//     RemoteController — payload, validação com os `parse*`, falhas (host offline, antigo, servidor
//     antigo, recusas com `code`, timeout) e leituras em voo; `meta.voice` do ditado no `send`/`force`;
// (B) a camada em memória (`HostEnvService`): cache por (host, chat) e (host, provedor), host celular
//     sem comando, host/servidor antigo → dedução + aviso + listas de API buscadas aqui, host offline
//     → última resposta ou só o valor atual, juntar pedidos, trocar a raiz;
// (C) as escolhas de tela puras (`hostEnvUi`): provedores do host, seletor, parâmetros, janela,
//     grupos de tools pelo tipo de aparelho do host, sandbox, raiz, skills, páginas escondidas.
import { beforeEach, describe, expect, it } from 'vitest'
import { WsRequestError } from '../src/vendor/desktop/sync/ws'
import { deriveSubkeys, randomBytes, type Subkeys } from '../src/crypto'
import {
  HOST_ENV_KINDS,
  inferHostEnv,
  parseHostEnv,
  type HostEnv,
  type HostModelsList
} from '../src/vendor/shared/hostEnv'
import type { ModelInfo } from '../src/vendor/shared/types'
import { openCommand, sealResult } from '../src/remote/crypto'
import { RemoteController } from '../src/remote/controller'
import {
  HostEnvService,
  oldHostNote,
  oldServerNote,
  type HostCall,
  type HostEnvPort
} from '../src/remote/hostEnv'
import {
  dimGroupNote,
  hostCwdPath,
  hostKindOf,
  hostToolGroups,
  hostToolHelp,
  hostWindowText,
  homeAbbrev,
  osLabel,
  paramsPlan,
  pickerPlan,
  providerChoices,
  remoteNote,
  rootView,
  sandboxChoice,
  sandboxDisabled,
  skillsView,
  visibleDirs
} from '../src/remote/hostEnvUi'
import { COMMAND_KINDS, TRANSFER_KINDS, type HostRef } from '../src/remote/types'
import {
  CONFIG_APPROVAL_GROUPS,
  isRemoteHiddenPage,
  remoteSpecOf,
  type ConfigSpec
} from '../src/settings/config/tree'
import type { ChatState } from '../src/data/types'

const USER = 'u-1'
const CHAT = 'c-1'

const ENV_WIRE = {
  sv: 1,
  status: 'accepted',
  device: {
    client: 'desktop',
    platform: 'linux',
    os: 'Linux 6.1 (x64)',
    appVersion: '1.2.3',
    protocol: '1.28.0'
  },
  home: '/home/u',
  root: { cwd: '/home/u/proj', confine: true },
  shell: { name: 'zsh', version: '5.9' },
  bwrap: true,
  providers: [
    { id: 'p-or', available: true },
    { id: 'p-cc', available: false, reason: 'Claude Code não está instalado no PC' },
    { id: 'p-gpt', available: true }
  ],
  skills: [
    { name: 'deploy', description: 'Faz deploy', origin: 'projeto', enabled: true },
    { name: 'velha', description: '', origin: 'usuário', enabled: false }
  ],
  mcp: [{ id: 'm1', state: 'ready' }],
  quota: [],
  toolSearch: { mode: 'local', reason: 'x' },
  contextWindow: 200000
}

const MODELS_WIRE = {
  sv: 1,
  status: 'accepted',
  providerId: 'p-cc',
  fetchedAt: 1234,
  truncated: false,
  models: [
    {
      id: 'sonnet',
      name: 'Claude Sonnet',
      contextLength: 200000,
      supportedParams: ['max_tokens', 'reasoning_effort'],
      reasoning: { efforts: ['low', 'high'] }
    },
    { id: 'opus', name: 'Claude Opus' }
  ]
}

// ---------------- (A) comandos pelo RemoteController ----------------

interface Sent {
  t: string
  fields: Record<string, unknown>
}

class FakeWs {
  sent: Sent[] = []
  fail: ((s: Sent) => Error | null) | null = null
  async request(t: string, fields: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    this.sent.push({ t, fields })
    const e = this.fail?.({ t, fields })
    if (e) throw e
    return t === 'remote.send' ? { status: 'delivered' } : {}
  }
  of(t: string): Sent[] {
    return this.sent.filter((s) => s.t === t)
  }
}

describe('comandos do ambiente do host (RemoteController)', () => {
  let sk: Subkeys
  let ws: FakeWs
  let state: ChatState
  let rc: RemoteController
  let live: { hostName: string; online: boolean; hostId?: string; platform?: string } | null

  beforeEach(async () => {
    sk = await deriveSubkeys(randomBytes(32))
    ws = new FakeWs()
    live = null
    state = {
      chat_id: CHAT,
      ssq: 1,
      epoch: 3,
      head: 10,
      pinned: false,
      host: { device_id: 'pc', name: 'PC de casa', platform: 'linux', status: 'online' },
      window: null,
      handover: null,
      diverged: null
    }
    rc = new RemoteController({
      ws,
      keys: () => ({ userId: USER, sk }),
      deviceId: () => 'phone',
      chatState: (id) => (id === CHAT ? state : null),
      post: async () => ({}),
      assistantIds: () => [],
      loadMessage: () => null,
      timing: { commandMs: 200, fsMs: 200, resyncGapMs: 0 },
      live: () => ({ entry: () => live, onStream: () => undefined })
    })
    rc.onWelcome({})
  })

  /** O host falso: decifra o último `remote.send` e responde (ou segura a resposta). */
  async function hostReply(
    result: Record<string, unknown> | null,
    nth = -1
  ): Promise<Record<string, unknown>> {
    for (let i = 0; i < 50 && !ws.of('remote.send').length; i++)
      await new Promise((r) => setTimeout(r, 2))
    const s = ws.of('remote.send').at(nth)!
    const cmd = await openCommand(
      sk.stream,
      USER,
      CHAT,
      String(s.fields.cmd_id),
      s.fields.env as never
    )
    if (result) {
      const env = await sealResult(sk.stream, USER, CHAT, String(s.fields.cmd_id), result)
      rc.onEvent({ t: 'remote.result', chat_id: CHAT, cmd_id: s.fields.cmd_id, env })
    }
    return cmd
  }

  it('os quatro kinds existem e contam como leituras em voo (como fs.*)', () => {
    for (const k of HOST_ENV_KINDS) {
      expect(COMMAND_KINDS).toContain(k)
      expect(TRANSFER_KINDS.has(k)).toBe(true)
    }
  })

  it('host.env: payload {chatId} e o ambiente validado (source host)', async () => {
    const p = rc.hostEnv(CHAT)
    const cmd = await hostReply(ENV_WIRE)
    expect(cmd).toMatchObject({ sv: 1, kind: 'host.env', chatId: CHAT })
    expect(ws.of('remote.send')[0].fields.kind).toBe('host.env')
    const r = await p
    expect(r.ok && r.env).toMatchObject({
      source: 'host',
      home: '/home/u',
      root: { cwd: '/home/u/proj', confine: true },
      bwrap: true,
      contextWindow: 200000,
      device: { client: 'desktop', platform: 'linux' }
    })
    expect(r.ok && r.env.providers.find((x) => x.id === 'p-cc')).toEqual({
      id: 'p-cc',
      available: false,
      reason: 'Claude Code não está instalado no PC'
    })
    // lixo dentro da resposta não passa: plataforma inválida = resposta inválida
    ws.sent = []
    const bad = rc.hostEnv(CHAT)
    await hostReply({ ...ENV_WIRE, device: { ...ENV_WIRE.device, platform: 'plan9' } })
    expect(await bad).toMatchObject({ ok: false, reason: 'error', message: /inválida/ })
  })

  it('models.list: providerId e refresh só quando pedido; a lista vem validada', async () => {
    const p = rc.modelsList(CHAT, 'p-cc')
    const cmd = await hostReply(MODELS_WIRE)
    expect(cmd).toMatchObject({ kind: 'models.list', chatId: CHAT, providerId: 'p-cc' })
    expect(cmd.refresh).toBeUndefined()
    const r = await p
    expect(r.ok && r.list.models.map((m) => m.id)).toEqual(['sonnet', 'opus'])
    expect(r.ok && r.list.models[0]).toMatchObject({
      contextLength: 200000,
      supportedParams: ['max_tokens', 'reasoning_effort'],
      reasoning: { efforts: ['low', 'high'] }
    })
    ws.sent = []
    const pr = rc.modelsList(CHAT, 'p-cc', true)
    const c2 = await hostReply(MODELS_WIRE)
    expect(c2.refresh).toBe(true)
    await pr
    // a lista de OUTRO provedor não vale
    ws.sent = []
    const other = rc.modelsList(CHAT, 'p-or')
    await hostReply(MODELS_WIRE)
    expect(await other).toMatchObject({ ok: false, reason: 'error' })
  })

  it('fs.dirs e chat.root: payload com o caminho e resposta validada', async () => {
    const pd = rc.fsDirs(CHAT, '')
    const c1 = await hostReply({
      sv: 1,
      status: 'accepted',
      dir: '/home/u/proj',
      parent: '/home/u',
      home: '/home/u',
      truncated: false,
      entries: [{ name: 'src' }, { name: '.git', hidden: true }, { name: 'a/b' }]
    })
    expect(c1).toMatchObject({ kind: 'fs.dirs', chatId: CHAT, path: '' })
    const d = await pd
    expect(d.ok && d.dirs.entries).toEqual([{ name: 'src' }, { name: '.git', hidden: true }])
    expect(d.ok && d.dirs.parent).toBe('/home/u')
    ws.sent = []
    const pr = rc.chatRoot(CHAT, '/home/u/outra')
    const c2 = await hostReply({ sv: 1, status: 'accepted', cwd: '/home/u/outra' })
    expect(c2).toMatchObject({ kind: 'chat.root', chatId: CHAT, path: '/home/u/outra' })
    expect(await pr).toEqual({ ok: true, cwd: '/home/u/outra' })
  })

  it('recusas: comando desconhecido = host antigo; code vira falha legível; not_host', async () => {
    const cases: [Record<string, unknown>, Record<string, unknown>][] = [
      [
        { status: 'rejected', error: 'comando desconhecido: host.env' },
        { reason: 'unsupported', message: /versão antiga.*atualize o app nele/ }
      ],
      [
        { status: 'rejected', error: 'Pasta inexistente.', code: 'missing' },
        { reason: 'missing', code: 'missing', message: 'Pasta inexistente.' }
      ],
      [
        { status: 'rejected', error: 'Sem permissão.', code: 'denied' },
        { reason: 'denied', code: 'denied', message: 'Sem permissão.' }
      ],
      [
        { status: 'rejected', error: 'Claude Code não está instalado no PC', code: 'unavailable' },
        { reason: 'error', code: 'unavailable', message: 'Claude Code não está instalado no PC' }
      ],
      [
        { status: 'rejected', error: 'Caminho inválido.', code: 'invalid' },
        { reason: 'error', code: 'invalid', message: 'Caminho inválido.' }
      ],
      [
        { status: 'rejected', error: 'not_host' },
        { reason: 'host-offline', message: /não é mais o host/ }
      ],
      [{ status: 'rejected' }, { reason: 'error', message: /recusou o pedido/ }]
    ]
    for (const [wire, want] of cases) {
      ws.sent = []
      const p = rc.fsDirs(CHAT, '/x')
      await hostReply(wire)
      expect(await p).toMatchObject({ ok: false, deviceName: 'PC de casa', ...want })
    }
  })

  it('transporte: servidor antigo (invalid_request) = antigo "by server"; host offline; sem rede; timeout', async () => {
    ws.fail = (s) => (s.t === 'remote.send' ? new WsRequestError('x', 'invalid_request') : null)
    expect(await rc.hostEnv(CHAT)).toMatchObject({
      ok: false,
      reason: 'unsupported',
      by: 'server',
      message: /atualize o servidor/
    })
    ws.fail = (s) => (s.t === 'remote.send' ? new WsRequestError('x', 'host_offline') : null)
    expect(await rc.hostEnv(CHAT)).toMatchObject({ ok: false, reason: 'host-offline' })
    ws.fail = (s) => (s.t === 'remote.send' ? new WsRequestError('x', 'disconnected') : null)
    expect(await rc.hostEnv(CHAT)).toMatchObject({ ok: false, reason: 'host-offline' })
    ws.fail = null
    // o host não responde: timeout vira falha legível, sem lançar
    expect(await rc.hostEnv(CHAT)).toMatchObject({
      ok: false,
      reason: 'error',
      message: /não respondeu a tempo/
    })
    // o host cai antes do resultado
    const p = rc.hostEnv(CHAT)
    await new Promise((r) => setTimeout(r, 5))
    rc.onEvent({
      t: 'remote.failed',
      chat_id: CHAT,
      cmd_id: ws.of('remote.send').at(-1)!.fields.cmd_id,
      code: 'host_offline'
    })
    expect(await p).toMatchObject({ ok: false, reason: 'host-offline' })
  })

  it('host offline/em tolerância e sem conexão: falha sem ir à rede', async () => {
    state = { ...state, host: { ...state.host!, status: 'grace' } }
    expect(await rc.hostEnv(CHAT)).toMatchObject({ ok: false, reason: 'host-offline' })
    expect(await rc.modelsList(CHAT, 'p-or')).toMatchObject({ ok: false, reason: 'host-offline' })
    expect(await rc.fsDirs(CHAT, '')).toMatchObject({ ok: false, reason: 'host-offline' })
    expect(await rc.chatRoot(CHAT, '/x')).toMatchObject({ ok: false, reason: 'host-offline' })
    rc.onConnection(false)
    state = { ...state, host: { ...state.host!, status: 'online' } }
    expect(await rc.hostEnv(CHAT)).toMatchObject({ ok: false, reason: 'host-offline' })
    expect(ws.of('remote.send')).toHaveLength(0)
  })

  it('no máximo 3 leituras em voo (host.env/models.list/fs.dirs/chat.root dividem a fila do fs.*)', async () => {
    const calls = [
      rc.hostEnv(CHAT),
      rc.modelsList(CHAT, 'p-cc'),
      rc.fsDirs(CHAT, ''),
      rc.chatRoot(CHAT, '/x')
    ]
    await new Promise((r) => setTimeout(r, 30))
    expect(ws.of('remote.send')).toHaveLength(3)
    await hostReply({ sv: 1, status: 'accepted', cwd: '/x' }, 0)
    await new Promise((r) => setTimeout(r, 30))
    expect(ws.of('remote.send')).toHaveLength(4)
    await Promise.allSettled(calls)
  })

  it('hostRef: o host de OUTRO dispositivo (registro ou anúncio ao vivo); null = este aparelho', () => {
    expect(rc.hostRef(CHAT)).toEqual({
      deviceId: 'pc',
      name: 'PC de casa',
      platform: 'linux',
      online: true
    })
    state = { ...state, host: { ...state.host!, status: 'grace' } }
    expect(rc.hostRef(CHAT)?.online).toBe(false)
    state = { ...state, host: { ...state.host!, device_id: 'phone' } }
    expect(rc.hostRef(CHAT)).toBeNull()
    state = { ...state, host: null }
    expect(rc.hostRef(CHAT)).toBeNull()
    live = { hostName: 'Notebook', online: true, hostId: 'nb', platform: 'windows' }
    expect(rc.hostRef(CHAT)).toEqual({
      deviceId: 'nb',
      name: 'Notebook',
      platform: 'windows',
      online: true
    })
  })

  describe('meta.voice do ditado no send/force (1.28.0)', () => {
    it('vai em meta.voice, sozinha ou junto com meta.openFile (sem kind)', async () => {
      const p = rc.send(CHAT, 's1', 'texto ditado', [], [], false, {
        voice: { source: 'dictation', durationMs: 4200.4, sttModel: 'whisper-1' }
      })
      const cmd = await hostReply({ status: 'accepted' })
      await p
      expect(cmd).toMatchObject({
        kind: 'send',
        meta: { voice: { source: 'dictation', durationMs: 4200, sttModel: 'whisper-1' } }
      })
      expect((cmd.meta as Record<string, unknown>).kind).toBeUndefined()
      expect((cmd.meta as Record<string, unknown>).openFile).toBeUndefined()
      ws.sent = []
      const pf = rc.send(CHAT, 's1', 'já', [], [], true, {
        openFile: { path: '/home/u/proj/a.ts' },
        voice: { source: 'dictation' }
      })
      const f = await hostReply({ status: 'accepted' })
      await pf
      expect(f).toMatchObject({
        kind: 'force',
        meta: { openFile: { path: '/home/u/proj/a.ts' }, voice: { source: 'dictation' } }
      })
    })

    it('inválida (chamada, sem source, duração ruim) não vai ou vai limpa; sem nada, sem meta', async () => {
      ws.sent = []
      const p1 = rc.send(CHAT, 's1', 'x', [], [], false, {
        voice: { source: 'call', callId: 'c1' } as never
      })
      expect((await hostReply({ status: 'accepted' })).meta).toBeUndefined()
      await p1
      ws.sent = []
      const p2 = rc.send(CHAT, 's1', 'x', [], [], false, {
        voice: { source: 'dictation', durationMs: -5, sttModel: `  ${'m'.repeat(200)} ` }
      })
      const c2 = await hostReply({ status: 'accepted' })
      await p2
      const v = (c2.meta as { voice: Record<string, unknown> }).voice
      expect(v.source).toBe('dictation')
      expect(v.durationMs).toBeUndefined()
      expect((v.sttModel as string).length).toBe(120)
      ws.sent = []
      const p3 = rc.send(CHAT, 's1', 'x', [], [], false)
      expect((await hostReply({ status: 'accepted' })).meta).toBeUndefined()
      await p3
    })
  })
})

// ---------------- (B) a camada em memória ----------------

const OK_ENV: HostEnv = parseHostEnv(ENV_WIRE)!
const PROVIDERS = [
  { id: 'p-or', kind: 'openrouter' },
  { id: 'p-cc', kind: 'claude-code' },
  { id: 'p-gpt', kind: 'chatgpt' }
]
const LIST: HostModelsList = {
  providerId: 'p-cc',
  fetchedAt: 99,
  truncated: false,
  models: [{ id: 'sonnet', name: 'Claude Sonnet', contextLength: 200000 }]
}

function harness(initial: Partial<HostRef> | null = {}) {
  const calls = {
    env: 0,
    models: [] as string[],
    dirs: [] as string[],
    root: [] as string[],
    local: [] as string[]
  }
  let host: HostRef | null =
    initial === null
      ? null
      : { deviceId: 'pc', name: 'PC de casa', platform: 'linux', online: true, ...initial }
  const fixed = {
    env: (async () => ({ ok: true, env: OK_ENV })) as () => Promise<HostCall<{ env: HostEnv }>>,
    list: (async (providerId: string) => ({
      ok: true,
      list: { ...LIST, providerId }
    })) as (p: string) => Promise<HostCall<{ list: HostModelsList }>>,
    local: (async (): Promise<ModelInfo[]> => [{ id: 'gpt-x', name: 'GPT X' }]) as (
      p: string
    ) => Promise<ModelInfo[]>,
    dirs: (async () => ({
      ok: true,
      dirs: { dir: '/home/u', parent: '/home', home: '/home/u', truncated: false, entries: [] }
    })) as () => Promise<HostCall<{ dirs: never }>>,
    root: (async (path: string) => ({ ok: true, cwd: path })) as (
      p: string
    ) => Promise<HostCall<{ cwd: string }>>
  }
  const named: string[] = []
  const clock = { t: 1_000 }
  const port: HostEnvPort = {
    host: () => host,
    hostEnv: () => {
      calls.env++
      return fixed.env()
    },
    modelsList: (_c, providerId) => {
      calls.models.push(providerId)
      return fixed.list(providerId)
    },
    fsDirs: (_c, path) => {
      calls.dirs.push(path)
      return fixed.dirs() as never
    },
    chatRoot: (_c, path) => {
      calls.root.push(path)
      return fixed.root(path)
    }
  }
  const svc = new HostEnvService({
    port,
    providers: () => PROVIDERS,
    localModels: (id) => {
      calls.local.push(id)
      return fixed.local(id)
    },
    onModels: (id) => named.push(id),
    now: () => clock.t
  })
  return {
    svc,
    calls,
    fixed,
    named,
    clock,
    setHost: (h: Partial<HostRef> | null) => {
      host =
        h === null
          ? null
          : {
              ...(host ?? { deviceId: 'pc', name: 'PC de casa', platform: 'linux', online: true }),
              ...h
            }
    }
  }
}

describe('HostEnvService', () => {
  it('chat que roda neste aparelho: nada a mostrar e nenhum comando', async () => {
    const h = harness(null)
    expect(h.svc.view(CHAT)).toBeNull()
    expect(h.svc.modelsView(CHAT, 'p-or')).toBeNull()
    expect(await h.svc.refreshEnv(CHAT)).toBeNull()
    expect(await h.svc.refreshModels(CHAT, 'p-or')).toBeNull()
    expect(h.calls.env + h.calls.models.length + h.calls.local.length).toBe(0)
  })

  it('computador ≥ 1.28.0: pede ao abrir, guarda por (host, chat) e a vista traz a resposta do host', async () => {
    const h = harness()
    const before = h.svc.view(CHAT)!
    expect(before).toMatchObject({ status: 'none', env: null, note: null, loading: false })
    const p = h.svc.refreshEnv(CHAT)
    expect(h.svc.view(CHAT)!.loading).toBe(true)
    const v = (await p)!
    expect(v).toMatchObject({ status: 'host', note: null, loading: false })
    expect(v.env).toBe(OK_ENV)
    // pedir de novo ao abrir outra vez (a cada abertura é um pedido novo)
    await h.svc.refreshEnv(CHAT)
    expect(h.calls.env).toBe(2)
    // outro chat do mesmo host e outro host no mesmo chat não herdam
    expect(h.svc.view('outro')!.status).toBe('none')
    h.setHost({ deviceId: 'nb', name: 'Notebook' })
    expect(h.svc.view(CHAT)).toMatchObject({ status: 'none', env: null })
    h.setHost({ deviceId: 'pc', name: 'PC de casa' })
    expect(h.svc.view(CHAT)!.status).toBe('host')
  })

  it('pedidos iguais em andamento se juntam em um só comando', async () => {
    const h = harness()
    let release: () => void = () => undefined
    h.fixed.env = () =>
      new Promise((r) => {
        release = () => r({ ok: true, env: OK_ENV })
      })
    const a = h.svc.refreshEnv(CHAT)
    const b = h.svc.refreshEnv(CHAT)
    expect(a).toBe(b)
    release()
    await a
    expect(h.calls.env).toBe(1)
  })

  it('host celular: dedução pela plataforma, nenhum comando; motores/ChatGPT indisponíveis com o motivo', async () => {
    const h = harness({ platform: 'android', name: 'Pixel' })
    const v = (await h.svc.refreshEnv(CHAT))!
    expect(h.calls.env).toBe(0)
    expect(v.status).toBe('phone')
    expect(v.note).toMatch(/Pixel é um celular/)
    expect(v.env).toMatchObject({
      source: 'inferred',
      device: { client: 'mobile', platform: 'android' },
      root: null,
      shell: null,
      bwrap: false,
      skills: [],
      mcp: []
    })
    const by = Object.fromEntries(v.env!.providers.map((p) => [p.id, p]))
    expect(by['p-or']).toEqual({ id: 'p-or', available: true })
    expect(by['p-cc']).toMatchObject({
      available: false,
      reason: expect.stringMatching(/computador/)
    })
    expect(by['p-gpt'].available).toBe(false)
  })

  it('host celular: a lista de provedor de API é buscada aqui; a de motor nem é pedida', async () => {
    const h = harness({ platform: 'ios', name: 'iPhone' })
    const api = (await h.svc.refreshModels(CHAT, 'p-or'))!
    expect(h.calls.models).toEqual([])
    expect(h.calls.local).toEqual(['p-or'])
    expect(api).toMatchObject({ status: 'local', models: [{ id: 'gpt-x' }], note: null })
    expect(h.named).toEqual(['p-or'])
    const engine = (await h.svc.refreshModels(CHAT, 'p-cc'))!
    expect(h.calls.local).toEqual(['p-or'])
    expect(engine).toMatchObject({ status: 'none', models: null })
    expect(engine.note).toMatch(/Roda só no computador/)
  })

  it('host antigo (comando desconhecido): dedução + "atualize o app no <host>"; listas de API daqui', async () => {
    const h = harness()
    h.fixed.env = async () => ({
      ok: true as const,
      env: OK_ENV
    })
    h.fixed.env = async () => ({
      ok: false,
      reason: 'unsupported',
      message: 'O host (PC de casa) usa uma versão antiga'
    })
    const v = (await h.svc.refreshEnv(CHAT))!
    expect(v.status).toBe('old')
    expect(v.note).toBe(oldHostNote('PC de casa'))
    expect(v.note).toMatch(/Atualize o app no PC de casa/)
    expect(v.env).toMatchObject({ source: 'inferred', device: { client: 'desktop' } })
    // num computador antigo os provedores vão como disponíveis (não se sabe)
    expect(v.env!.providers.every((p) => p.available)).toBe(true)
    // modelos: API = lista deste aparelho (com o aviso); motor/ChatGPT = sem lista
    h.fixed.list = async () => ({ ok: false, reason: 'unsupported', message: 'antigo' })
    const api = (await h.svc.refreshModels(CHAT, 'p-or'))!
    expect(api).toMatchObject({ status: 'local', note: oldHostNote('PC de casa') })
    expect(h.calls.local).toEqual(['p-or'])
    const eng = (await h.svc.refreshModels(CHAT, 'p-cc'))!
    expect(eng).toMatchObject({ status: 'none', models: null, note: oldHostNote('PC de casa') })
    expect(h.calls.local).toEqual(['p-or'])
  })

  it('servidor antigo (invalid_request) é tratado como host antigo, com o aviso do servidor', async () => {
    const h = harness()
    h.fixed.env = async () => ({ ok: false, reason: 'unsupported', message: 'x', by: 'server' })
    expect((await h.svc.refreshEnv(CHAT))!.note).toBe(oldServerNote)
    h.fixed.list = async () => ({ ok: false, reason: 'unsupported', message: 'x', by: 'server' })
    expect((await h.svc.refreshModels(CHAT, 'p-cc'))!.note).toBe(oldServerNote)
  })

  it('host que atualiza: a próxima abertura volta a usar a resposta dele', async () => {
    const h = harness()
    h.fixed.env = async () => ({ ok: false, reason: 'unsupported', message: 'x' })
    expect((await h.svc.refreshEnv(CHAT))!.status).toBe('old')
    h.fixed.env = async () => ({ ok: true, env: OK_ENV })
    expect((await h.svc.refreshEnv(CHAT))!.status).toBe('host')
  })

  it('models.list do host: vista com a lista dele (ModelInfo), nomes registrados, cache por (host, provedor)', async () => {
    const h = harness()
    const v = (await h.svc.refreshModels(CHAT, 'p-cc'))!
    expect(v).toMatchObject({
      status: 'host',
      providerId: 'p-cc',
      fetchedAt: 99,
      truncated: false,
      note: null
    })
    expect(v.models).toEqual(LIST.models)
    expect(h.calls.local).toEqual([])
    expect(h.named).toEqual(['p-cc'])
    // outro host não vê a lista deste
    h.setHost({ deviceId: 'nb', name: 'Notebook' })
    expect(h.svc.modelsView(CHAT, 'p-cc')).toMatchObject({ status: 'none', models: null })
  })

  it('lista cortada pelo host: aviso para buscar pelo nome ou digitar o ID', async () => {
    const h = harness()
    h.fixed.list = async (providerId) => ({
      ok: true,
      list: { ...LIST, providerId, truncated: true }
    })
    const v = (await h.svc.refreshModels(CHAT, 'p-cc'))!
    expect(v.truncated).toBe(true)
    expect(v.note).toMatch(/cortada/)
  })

  it('provedor que o host não usa (unavailable): a vista mostra o motivo dele e nenhuma lista', async () => {
    const h = harness()
    h.fixed.list = async () => ({
      ok: false,
      reason: 'error',
      code: 'unavailable',
      message: 'Claude Code não está instalado no PC de casa'
    })
    const v = (await h.svc.refreshModels(CHAT, 'p-cc'))!
    expect(v).toMatchObject({
      status: 'none',
      models: null,
      error: 'Claude Code não está instalado no PC de casa'
    })
    expect(h.calls.local).toEqual([])
  })

  it('host offline: a última resposta desta execução (com nota); sem ela, só o valor atual e o ID livre', async () => {
    const h = harness({ online: false })
    // nunca respondeu: nada além do valor atual (o controle remoto nem manda o comando ao host offline)
    h.fixed.env = async () => ({ ok: false, reason: 'host-offline', message: 'offline' })
    h.fixed.list = async () => ({ ok: false, reason: 'host-offline', message: 'offline' })
    let v = (await h.svc.refreshEnv(CHAT))!
    expect(v).toMatchObject({ status: 'none', env: null })
    expect(v.note).toBe('PC de casa está offline: só o valor atual e o ID livre.')
    expect((await h.svc.refreshModels(CHAT, 'p-cc'))!).toMatchObject({
      status: 'none',
      models: null
    })
    // o host responde, depois cai: a última resposta fica, marcada
    h.setHost({ online: true })
    h.fixed.env = async () => ({ ok: true, env: OK_ENV })
    h.fixed.list = async (providerId) => ({ ok: true, list: { ...LIST, providerId } })
    expect((await h.svc.refreshEnv(CHAT))!.status).toBe('host')
    await h.svc.refreshModels(CHAT, 'p-cc')
    h.setHost({ online: false })
    h.fixed.env = async () => ({ ok: false, reason: 'host-offline', message: 'offline' })
    h.fixed.list = async () => ({ ok: false, reason: 'host-offline', message: 'offline' })
    const stale = (await h.svc.refreshEnv(CHAT))!
    expect(stale).toMatchObject({ status: 'stale', env: OK_ENV })
    expect(stale.note).toMatch(/offline: mostrando a última resposta/)
    const staleList = (await h.svc.refreshModels(CHAT, 'p-cc'))!
    expect(staleList).toMatchObject({ status: 'stale', models: LIST.models })
    expect(staleList.note).toMatch(/última resposta/)
    // sem pedir nada de novo, a vista também degrada quando o host cai
    h.setHost({ online: true })
    h.fixed.env = async () => ({ ok: true, env: OK_ENV })
    await h.svc.refreshEnv(CHAT)
    h.setHost({ online: false })
    expect(h.svc.view(CHAT)!.status).toBe('stale')
  })

  it('falha com o host online (timeout, erro): mantém a última resposta e conta o motivo', async () => {
    const h = harness()
    await h.svc.refreshEnv(CHAT)
    h.fixed.env = async () => ({
      ok: false,
      reason: 'error',
      message: 'O host não respondeu a tempo.'
    })
    const v = (await h.svc.refreshEnv(CHAT))!
    expect(v.status).toBe('stale')
    expect(v.env).toBe(OK_ENV)
    expect(v.error).toBe('O host não respondeu a tempo.')
    expect(v.note).toMatch(/Não foi possível atualizar o ambiente de PC de casa/)
    // sem resposta anterior
    const h2 = harness()
    h2.fixed.env = async () => ({ ok: false, reason: 'error', message: 'boom' })
    const v2 = (await h2.svc.refreshEnv(CHAT))!
    expect(v2).toMatchObject({ status: 'none', env: null, error: 'boom' })
    expect(v2.note).toMatch(/só o valor atual e o ID livre/)
  })

  it('exceção do envio vira falha (nunca lança) e a lista local que falha vira erro', async () => {
    const h = harness()
    h.fixed.env = async () => {
      throw new Error('socket')
    }
    expect((await h.svc.refreshEnv(CHAT))!).toMatchObject({ status: 'none', error: 'socket' })
    const p = harness({ platform: 'android' })
    p.fixed.local = async () => {
      throw new Error('Falha de rede')
    }
    expect((await p.svc.refreshModels(CHAT, 'p-or'))!).toMatchObject({
      status: 'none',
      models: null,
      error: 'Falha de rede'
    })
  })

  it('subscribe: cada mudança avisa; a versão sobe', async () => {
    const h = harness()
    let n = 0
    const off = h.svc.subscribe(() => n++)
    const v0 = h.svc.getVersion()
    await h.svc.refreshEnv(CHAT)
    expect(n).toBeGreaterThanOrEqual(2)
    expect(h.svc.getVersion()).toBeGreaterThan(v0)
    off()
    const after = n
    await h.svc.refreshEnv(CHAT)
    expect(n).toBe(after)
  })

  it('maxAgeMs: resposta recente não se pede de novo (páginas da config); vencida, falha e 0 pedem', async () => {
    const h = harness()
    await h.svc.refreshEnv(CHAT, { maxAgeMs: 30_000 })
    await h.svc.refreshModels(CHAT, 'p-cc', { maxAgeMs: 30_000 })
    expect([h.calls.env, h.calls.models.length]).toEqual([1, 1])
    h.clock.t += 10_000
    const again = (await h.svc.refreshEnv(CHAT, { maxAgeMs: 30_000 }))!
    await h.svc.refreshModels(CHAT, 'p-cc', { maxAgeMs: 30_000 })
    expect(again.status).toBe('host')
    expect([h.calls.env, h.calls.models.length]).toEqual([1, 1])
    // abrir o seletor (sem maxAgeMs) sempre pede
    await h.svc.refreshEnv(CHAT)
    await h.svc.refreshModels(CHAT, 'p-cc')
    expect([h.calls.env, h.calls.models.length]).toEqual([2, 2])
    // vencida
    h.clock.t += 31_000
    await h.svc.refreshEnv(CHAT, { maxAgeMs: 30_000 })
    await h.svc.refreshModels(CHAT, 'p-cc', { maxAgeMs: 30_000 })
    expect([h.calls.env, h.calls.models.length]).toEqual([3, 3])
    // `refresh` (o host busca de novo) ignora a idade
    await h.svc.refreshModels(CHAT, 'p-cc', { maxAgeMs: 30_000, refresh: true })
    expect(h.calls.models).toHaveLength(4)
    // falha não conta como resposta recente
    h.fixed.env = async () => ({ ok: false, reason: 'error', message: 'boom' })
    await h.svc.refreshEnv(CHAT)
    h.fixed.env = async () => ({ ok: true, env: OK_ENV })
    await h.svc.refreshEnv(CHAT, { maxAgeMs: 30_000 })
    expect(h.calls.env).toBe(5)
    // host offline: pede (o controle remoto responde sem rede) em vez de confiar na idade
    h.setHost({ online: false })
    await h.svc.refreshEnv(CHAT, { maxAgeMs: 30_000 })
    expect(h.calls.env).toBe(6)
  })

  it('host antigo que fica offline: a dedução, o aviso e a lista daqui continuam', async () => {
    const h = harness()
    h.fixed.env = async () => ({ ok: false, reason: 'unsupported', message: 'antigo' })
    h.fixed.list = async () => ({ ok: false, reason: 'unsupported', message: 'antigo' })
    await h.svc.refreshEnv(CHAT)
    await h.svc.refreshModels(CHAT, 'p-or')
    await h.svc.refreshModels(CHAT, 'p-cc')
    h.fixed.env = async () => ({ ok: false, reason: 'host-offline', message: 'offline' })
    h.fixed.list = async () => ({ ok: false, reason: 'host-offline', message: 'offline' })
    const env = (await h.svc.refreshEnv(CHAT))!
    expect(env).toMatchObject({ status: 'old', note: oldHostNote('PC de casa') })
    expect(env.env?.source).toBe('inferred')
    expect(await h.svc.refreshModels(CHAT, 'p-or')).toMatchObject({
      status: 'local',
      models: [{ id: 'gpt-x' }],
      note: oldHostNote('PC de casa')
    })
    expect(await h.svc.refreshModels(CHAT, 'p-cc')).toMatchObject({
      status: 'none',
      models: null,
      note: oldHostNote('PC de casa')
    })
  })

  it('chat.root enquanto um host.env já estava a caminho: a resposta velha não devolve a raiz antiga', async () => {
    const h = harness()
    await h.svc.refreshEnv(CHAT)
    const waiting: (() => void)[] = []
    const stale: HostEnv = { ...OK_ENV, root: { cwd: '/home/u/proj', confine: true } }
    const fresh: HostEnv = { ...OK_ENV, root: { cwd: '/home/u/outra', confine: false } }
    let n = 0
    h.fixed.env = () =>
      new Promise((res) => {
        const mine = ++n
        waiting.push(() => res({ ok: true, env: mine === 1 ? stale : fresh }))
      })
    const inFlight = h.svc.refreshEnv(CHAT) // pedido 1: parte antes da troca
    await h.svc.setRoot(CHAT, '/home/u/outra') // pedido 2: parte depois, de outra geração
    expect(n).toBe(2)
    waiting[0]() // o velho responde primeiro, com a raiz antiga
    await inFlight
    expect(h.svc.view(CHAT)!.env!.root).toEqual({ cwd: '/home/u/outra', confine: true })
    waiting[1]()
    await new Promise((x) => setTimeout(x, 0))
    expect(h.svc.view(CHAT)!.env!.root).toEqual({ cwd: '/home/u/outra', confine: false })
  })

  it('dirs e raiz: repassa ao host; raiz aceita já aparece no ambiente guardado e reconfere o resto', async () => {
    const h = harness()
    await h.svc.refreshEnv(CHAT)
    const d = await h.svc.dirs(CHAT, '~')
    expect(d.ok).toBe(true)
    expect(h.calls.dirs).toEqual(['~'])
    // o ambiente demora a voltar: a raiz aceita já aparece, com o confinamento de antes
    let release: () => void = () => undefined
    h.fixed.env = () =>
      new Promise((res) => {
        release = () =>
          res({
            ok: true,
            env: { ...OK_ENV, root: { cwd: '/home/u/outra', confine: false } }
          })
      })
    const r = await h.svc.setRoot(CHAT, '/home/u/outra')
    expect(r).toEqual({ ok: true, cwd: '/home/u/outra' })
    expect(h.calls.root).toEqual(['/home/u/outra'])
    expect(h.svc.view(CHAT)!.env!.root).toEqual({ cwd: '/home/u/outra', confine: true })
    // ...e o `host.env` pedido em seguida confere o resto (confinamento)
    expect(h.calls.env).toBe(2)
    release()
    await new Promise((x) => setTimeout(x, 0))
    expect(h.svc.view(CHAT)!.env!.root).toEqual({ cwd: '/home/u/outra', confine: false })
    // recusa do host passa como veio
    h.fixed.root = async () => ({
      ok: false,
      reason: 'missing',
      code: 'missing',
      message: 'Pasta inexistente.'
    })
    expect(await h.svc.setRoot(CHAT, '/nada')).toMatchObject({ ok: false, reason: 'missing' })
    h.fixed.dirs = (async () => {
      throw new Error('socket')
    }) as never
    expect(await h.svc.dirs(CHAT, '')).toMatchObject({ ok: false, message: 'socket' })
  })
})

// ---------------- (C) escolhas de tela puras ----------------

const ACCOUNT = [
  { id: 'p-or', name: 'OpenRouter' },
  { id: 'p-cc', name: 'Claude Code' },
  { id: 'p-gpt', name: 'ChatGPT' },
  { id: 'p-new', name: 'Novo' }
]

describe('provedores e seletor de modelo', () => {
  it('provedores do host: indisponíveis desabilitados com o motivo; o que o host não lista também', () => {
    const c = providerChoices({
      providers: ACCOUNT,
      env: OK_ENV,
      current: 'p-or',
      host: 'PC de casa'
    })
    expect(c.map((x) => [x.id, x.available])).toEqual([
      ['p-or', true],
      ['p-cc', false],
      ['p-gpt', true],
      ['p-new', false]
    ])
    expect(c[1].reason).toBe('Claude Code não está instalado no PC')
    expect(c[3].reason).toMatch(/PC de casa ainda não tem este provedor/)
  })

  it('sem ambiente (host offline sem resposta): só o provedor atual', () => {
    expect(providerChoices({ providers: ACCOUNT, env: null, current: 'p-cc', host: 'PC' })).toEqual(
      [{ id: 'p-cc', name: 'Claude Code', available: true }]
    )
    expect(providerChoices({ providers: ACCOUNT, env: null, current: null, host: 'PC' })).toEqual(
      []
    )
    expect(
      providerChoices({ providers: ACCOUNT, env: null, current: 'sumiu', host: 'PC' })
    ).toEqual([])
  })

  it('pickerPlan: provedor utilizável → lista do host e ID livre; indisponível → motivo, sem lista e sem ID livre', () => {
    const choices = providerChoices({
      providers: ACCOUNT,
      env: OK_ENV,
      current: 'p-cc',
      host: 'PC'
    })
    const ok = pickerPlan({
      choices,
      pid: 'p-gpt',
      models: { models: LIST.models, note: null, error: null, loading: false }
    })
    expect(ok).toMatchObject({ canTypeId: true, loading: false, note: null })
    expect(ok.models).toEqual(LIST.models)
    expect(ok.disabledNotes).toEqual([
      'Claude Code: Claude Code não está instalado no PC',
      'Novo: PC ainda não tem este provedor — sincronize a conta lá.'
    ])
    const off = pickerPlan({
      choices,
      pid: 'p-cc',
      models: { models: LIST.models, note: null, error: null, loading: false }
    })
    expect(off).toMatchObject({ models: null, canTypeId: false, note: null })
    // o motivo vai na linha do provedor desabilitado
    expect(off.disabledNotes).toContain('Claude Code: Claude Code não está instalado no PC')
    // carregando: só enquanto não há lista; offline sem lista: sem spinner e com a nota do ambiente
    expect(
      pickerPlan({
        choices,
        pid: 'p-or',
        models: { models: null, note: null, error: null, loading: true }
      }).loading
    ).toBe(true)
    const offline = pickerPlan({
      choices: [{ id: 'p-cc', name: 'Claude Code', available: true }],
      pid: 'p-cc',
      models: null,
      envNote: 'PC está offline: só o valor atual e o ID livre.'
    })
    expect(offline).toMatchObject({
      models: null,
      loading: false,
      canTypeId: true,
      note: 'PC está offline: só o valor atual e o ID livre.'
    })
    // a lista do pid não vem de outro provedor: sem vista, sem lista
    expect(pickerPlan({ choices, pid: 'p-or', models: null }).models).toBeNull()
  })
})

describe('parâmetros, janela e níveis pela ModelInfo do host', () => {
  it('motor/ChatGPT sem a lista do host: só o aviso; com ModelInfo ou provedor de API: o editor', () => {
    const info: ModelInfo = { id: 'sonnet', supportedParams: ['max_tokens', 'reasoning_effort'] }
    expect(paramsPlan({ remote: true, kind: 'claude-code', info: null })).toBe('host-only')
    expect(paramsPlan({ remote: true, kind: 'antigravity', info: null })).toBe('host-only')
    expect(paramsPlan({ remote: true, kind: 'chatgpt', info: null })).toBe('host-only')
    expect(paramsPlan({ remote: true, kind: 'claude-code', info })).toBe('editor')
    expect(paramsPlan({ remote: true, kind: 'openrouter', info: null })).toBe('editor')
    // chat executado aqui: nada muda
    expect(paramsPlan({ remote: false, kind: 'claude-code', info: null })).toBe('editor')
  })

  it('janela efetiva do host como referência', () => {
    expect(hostWindowText({ contextWindow: 200000, status: 'host', host: 'PC' })).toBe(
      'Janela efetiva em PC: 200k tokens.'
    )
    expect(hostWindowText({ contextWindow: 1_000_000, status: 'stale', host: 'PC' })).toBe(
      'Janela efetiva em PC: 1M tokens (última resposta).'
    )
    expect(hostWindowText({ contextWindow: 1_500_000, status: 'host', host: 'PC' })).toMatch(/1,5M/)
    expect(hostWindowText({ contextWindow: null, status: 'host', host: 'PC' })).toMatch(
      /não informou a janela/
    )
    expect(hostWindowText({ contextWindow: undefined, status: 'old', host: 'PC' })).toMatch(
      /não há resposta dele/
    )
  })
})

describe('tools pelo tipo de aparelho do HOST', () => {
  it('hostKindOf/osLabel/remoteNote', () => {
    expect(hostKindOf('android')).toBe('phone')
    expect(hostKindOf('ios')).toBe('phone')
    for (const p of ['linux', 'windows', 'macos', '', undefined, null])
      expect(hostKindOf(p)).toBe('computer')
    expect(osLabel('macos')).toBe('macOS')
    expect(osLabel('x')).toBe('sistema desconhecido')
    expect(remoteNote('PC')).toBe(
      'Este chat roda em PC: modelos, pasta e o resto do ambiente são os de lá.'
    )
  })

  it('host computador: as dele valem (arquivos, terminal, agendamentos) e a localização vai esmaecida', () => {
    const g = hostToolGroups('computer')
    expect(g.otherDim).toBe(false)
    expect(g.mainDim).toEqual(['get_location', 'nearby_places'])
    expect(g.other).toEqual(
      expect.arrayContaining([
        'list_dir',
        'shell',
        'shell_stop',
        'schedule',
        'schedule_list',
        'schedule_stop'
      ])
    )
    expect(g.main).toEqual(
      expect.arrayContaining(['web_search', 'delegate_task', 'datetime', 'weather'])
    )
    expect(g.main).not.toContain('get_location')
    expect(g.main).not.toContain('shell')
    expect(g.titles).toEqual({ main: 'Em qualquer aparelho', other: 'Do computador' })
  })

  it('host celular: a perspectiva se inverte (localização vale; as do computador esmaecidas)', () => {
    const g = hostToolGroups('phone')
    expect(g.otherDim).toBe(true)
    expect(g.mainDim).toEqual([])
    expect(g.main).toEqual(expect.arrayContaining(['get_location', 'nearby_places', 'web_search']))
    expect(g.other).toContain('schedule')
    expect(g.titles).toEqual({ main: 'Do celular', other: 'Só no computador' })
    // nenhuma tool some nem se repete entre os grupos
    const all = [...g.main, ...g.mainDim, ...g.other]
    expect(new Set(all).size).toBe(all.length)
    const c = hostToolGroups('computer')
    expect(new Set([...c.main, ...c.mainDim, ...c.other])).toEqual(new Set(all))
  })

  it('notas e ajuda são as do host (hora e tempo)', () => {
    expect(dimGroupNote('computer', 'PC')).toBe(
      'Não vão ao modelo quando o chat roda em PC (um computador). Ligadas, valem se ele rodar num celular.'
    )
    expect(dimGroupNote('phone', 'Pixel')).toMatch(/em Pixel \(um celular\).*num computador/)
    expect(hostToolHelp('datetime', 'computer')).toBe('Data e hora do host, no fuso dele.')
    expect(hostToolHelp('weather', 'computer')).toMatch(/lugar que o modelo informar/)
    expect(hostToolHelp('weather', 'phone')).toMatch(/onde o celular do host está/)
    expect(hostToolHelp('web_search', 'phone')).toBeUndefined()
  })
})

describe('sandbox, raiz e skills do host', () => {
  const linux = (bwrap: boolean) => ({
    ...OK_ENV,
    bwrap,
    device: { ...OK_ENV.device, platform: 'linux' as const }
  })
  it('sandbox: só Linux com bubblewrap; outro SO, sem bwrap e celular não têm; sem resposta = não se sabe', () => {
    const base = { host: 'PC' }
    expect(
      sandboxChoice({ ...base, platform: 'linux', env: linux(true), status: 'host' }).available
    ).toBe(true)
    const nobwrap = sandboxChoice({ ...base, platform: 'linux', env: linux(false), status: 'host' })
    expect(nobwrap.available).toBe(false)
    expect(nobwrap.help).toMatch(/bubblewrap \(bwrap\)/)
    const win = sandboxChoice({
      ...base,
      platform: 'windows',
      env: { ...OK_ENV, bwrap: false, device: { ...OK_ENV.device, platform: 'windows' } },
      status: 'host'
    })
    expect(win).toMatchObject({ available: false })
    expect(win.help).toMatch(/só existe no Linux.*PC é Windows/)
    expect(
      sandboxChoice({
        ...base,
        platform: 'macos',
        env: { ...OK_ENV, device: { ...OK_ENV.device, platform: 'macos' } },
        status: 'stale'
      }).help
    ).toMatch(/é macOS/)
    expect(
      sandboxChoice({ ...base, platform: 'android', env: null, status: 'phone' })
    ).toMatchObject({
      available: false,
      help: expect.stringMatching(/é um celular/)
    })
    expect(
      sandboxChoice({ ...base, platform: 'linux', env: null, status: 'none' }).available
    ).toBeNull()
    expect(
      sandboxChoice({ ...base, platform: 'linux', env: null, status: 'old' }).available
    ).toBeNull()
    // ligado num host sem sandbox: dá para desligar; desligado: não dá para ligar
    const off = sandboxChoice({ ...base, platform: 'linux', env: linux(false), status: 'host' })
    expect(sandboxDisabled(off, true)).toBe(false)
    expect(sandboxDisabled(off, false)).toBe(true)
    expect(sandboxDisabled({ available: null, help: '' }, false)).toBe(false)
  })

  it('homeAbbrev: ~ no lugar da home do host (POSIX e Windows)', () => {
    expect(homeAbbrev('/home/u', '/home/u')).toBe('~')
    expect(homeAbbrev('/home/u/proj/src', '/home/u/')).toBe('~/proj/src')
    expect(homeAbbrev('/home/ux/p', '/home/u')).toBe('/home/ux/p')
    expect(homeAbbrev('/etc', '/home/u')).toBe('/etc')
    expect(homeAbbrev('C:\\Users\\u\\proj', 'C:\\Users\\u')).toBe('~\\proj')
    expect(homeAbbrev('c:\\users\\U\\proj', 'C:\\Users\\u')).toBe('~\\proj')
    expect(homeAbbrev('D:\\x', 'C:\\Users\\u')).toBe('D:\\x')
    expect(homeAbbrev('/a', '')).toBe('/a')
  })

  it('rootView: a raiz do HOST com a home dele; celular sem pasta; antigo/offline só o publicado', () => {
    const host: HostRef = { deviceId: 'pc', name: 'PC', platform: 'linux', online: true }
    const view = (status: 'host' | 'stale' | 'old' | 'none', env: HostEnv | null) => ({
      host,
      status,
      env
    })
    expect(
      rootView({ view: view('host', OK_ENV), hostCwd: null, platform: 'linux', host: 'PC' })
    ).toEqual({
      kind: 'path',
      display: '~/proj',
      confine: true,
      canChange: true,
      note: null
    })
    const stale = rootView({
      view: view('stale', OK_ENV),
      hostCwd: null,
      platform: 'linux',
      host: 'PC'
    })
    expect(stale).toMatchObject({ kind: 'path', canChange: false })
    expect(stale.note).toMatch(/offline/)
    const unset = rootView({
      view: view('host', { ...OK_ENV, root: null }),
      hostCwd: null,
      platform: 'linux',
      host: 'PC'
    })
    expect(unset).toMatchObject({ kind: 'unset', canChange: true })
    expect(
      rootView({ view: null, hostCwd: null, platform: 'android', host: 'Pixel' })
    ).toMatchObject({ kind: 'phone', canChange: false, display: null })
    const old = rootView({
      view: view('old', inferHostEnv('linux', [])),
      hostCwd: '/home/u/proj',
      platform: 'linux',
      host: 'PC'
    })
    expect(old).toMatchObject({ kind: 'path', display: '/home/u/proj', canChange: false })
    expect(old.note).toBe('Atualize o app no PC para ver e trocar a raiz daqui.')
    expect(
      rootView({ view: view('none', null), hostCwd: null, platform: 'linux', host: 'PC' })
    ).toMatchObject({ kind: 'unknown', display: null, canChange: false })
  })

  it('hostCwdPath: o publicado pelo host atual (registro com deviceId, anúncio como texto)', () => {
    expect(hostCwdPath({ deviceId: 'pc', path: '/home/u/p' }, 'pc')).toBe('/home/u/p')
    expect(hostCwdPath({ deviceId: 'velho', path: '/home/u/p' }, 'pc')).toBeNull()
    expect(hostCwdPath({ path: '/p' }, 'pc')).toBe('/p')
    expect(hostCwdPath('/home/u/p', 'pc')).toBe('/home/u/p')
    for (const bad of [null, undefined, '', {}, { path: '' }, 3])
      expect(hostCwdPath(bad, 'pc')).toBeNull()
  })

  it('pastas do seletor (ocultas só quando pedidas) e skills do host (ativas primeiro)', () => {
    const d = {
      entries: [{ name: 'src' }, { name: '.git', hidden: true as const }, { name: 'docs' }]
    }
    expect(visibleDirs(d, false)).toEqual(['src', 'docs'])
    expect(visibleDirs(d, true)).toEqual(['src', '.git', 'docs'])
    const s = skillsView(OK_ENV)
    expect(s.enabled.map((x) => x.name)).toEqual(['deploy'])
    expect(s.disabled.map((x) => x.name)).toEqual(['velha'])
    expect(skillsView(null)).toEqual({ enabled: [], disabled: [] })
  })
})

describe('o que some no chat remoto (voz e prévias da request)', () => {
  const page = (id: string) => ({ summary: () => id })
  const spec: ConfigSpec<null> = {
    model: page('model'),
    'model/model': page('model/model'),
    'chat/context': page('chat/context'),
    'tools/list/phone': page('phone'),
    'tools/list/other': page('other'),
    'tools/list/computer': page('computer'),
    voice: page('voice'),
    'voice/tts': page('voice/tts'),
    'voice/call': page('voice/call'),
    'voice/call/model': page('voice/call/model')
  }

  it('voz do chat e "Memória e skills — como vão" não existem no chat remoto', () => {
    for (const p of ['voice', 'voice/tts', 'voice/call/model', 'tools/list/other'])
      expect(isRemoteHiddenPage(p)).toBe(true)
    for (const p of [
      'model/model',
      'chat/context',
      'tools/list/phone',
      'tools/list/computer',
      'chat/root'
    ])
      expect(isRemoteHiddenPage(p)).toBe(false)
    const r = remoteSpecOf(spec)
    expect(Object.keys(r).sort()).toEqual([
      'chat/context',
      'model',
      'model/model',
      'tools/list/computer',
      'tools/list/phone'
    ])
    // o original não muda
    expect(Object.keys(spec)).toHaveLength(10)
  })

  it('overrides por tipo de aparelho do host trocam o título sem perder o conteúdo; página escondida não volta', () => {
    const r = remoteSpecOf(spec, {
      'tools/list/phone': { title: 'Em qualquer aparelho' },
      'tools/list/other': { title: 'volta?' },
      'voice/tts': { title: 'voz?' }
    })
    expect(r['tools/list/phone'].title).toBe('Em qualquer aparelho')
    expect(r['tools/list/phone'].summary?.(null)).toBe('phone')
    expect(r['tools/list/other']).toBeUndefined()
    expect(r['voice/tts']).toBeUndefined()
  })

  it('o chat remoto não tem entrada de voz em nenhum dos dois tipos de host (as páginas da árvore)', () => {
    // a árvore do chat só ganha páginas com conteúdo no spec: sem chaves `voice*`, a aba some
    const r = remoteSpecOf(spec)
    expect(Object.keys(r).some((k) => k === 'voice' || k.startsWith('voice/'))).toBe(false)
    // as páginas de aprovação continuam as mesmas do chat executado aqui
    expect(CONFIG_APPROVAL_GROUPS.length).toBeGreaterThan(0)
  })
})
