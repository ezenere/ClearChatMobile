// Ambiente do HOST num chat que roda em OUTRO dispositivo (SYNC_PROTOCOL.md §8.6, "Ambiente do host",
// desde 1.28.0): provedores utilizáveis, modelos e `ModelInfo`, raiz e home, shell, sandbox, skills,
// conectores e janela vêm do host por quatro comandos sem janela (`host.env`, `models.list`,
// `fs.dirs`, `chat.root`), nunca deste aparelho. Esta camada guarda o que chegou SÓ EM MEMÓRIA, por
// (host, chat) e por (host, provedor), e decide o que mostrar quando o host não responde:
// - host online e ≥ 1.28.0: a resposta dele;
// - host celular (outro celular) ou host/servidor < 1.28.0: deduz pela plataforma (`inferHostEnv`);
//   no celular sem mandar comando algum; nos antigos, com o aviso "atualize o app no <host>"; as
//   listas de modelos de API (`listableHere`) o próprio aparelho busca;
// - host offline: a última resposta desta execução; sem ela, só o valor atual e o ID livre, com nota.
// Puro (sem React nem rede): o envio entra por `HostEnvPort`; a tela lê as vistas (`EnvView`,
// `ModelsView`) e é avisada por `subscribe`.
import {
  inferHostEnv,
  isMobilePlatform,
  listableHere,
  type HostDirs,
  type HostEnv,
  type HostEnvFailure,
  type HostEnvRejectCode,
  type HostModelsList
} from '@shared/hostEnv'
import { isProviderKind, type ProviderKind } from '@shared/providerKinds'
import type { ModelInfo } from '@shared/types'
import type { HostRef } from './types'

/** Falha de um comando do ambiente: as de arquivos + o `code` do host e se foi o servidor que recusou. */
export type HostCallFailure = HostEnvFailure & { code?: HostEnvRejectCode; by?: 'server' }
export type HostCall<T> = ({ ok: true } & T) | HostCallFailure

/** O que a camada precisa do controle remoto (os quatro comandos e quem é o host do chat). */
export interface HostEnvPort {
  /** O host de um chat que roda em outro dispositivo (null = este aparelho / sem host). */
  host(chatId: string): HostRef | null
  hostEnv(chatId: string): Promise<HostCall<{ env: HostEnv }>>
  modelsList(
    chatId: string,
    providerId: string,
    refresh: boolean
  ): Promise<HostCall<{ list: HostModelsList }>>
  fsDirs(chatId: string, path: string): Promise<HostCall<{ dirs: HostDirs }>>
  chatRoot(chatId: string, path: string): Promise<HostCall<{ cwd: string }>>
}

export interface HostEnvDeps {
  port: HostEnvPort
  /** Provedores de chat da conta (id + tipo): a dedução e o tipo de cada um. */
  providers: () => readonly { id: string; kind: ProviderKind | string }[]
  /** Lista buscada por ESTE aparelho (GET /models) — só provedores de API, nos casos do item 4. */
  localModels: (providerId: string) => Promise<ModelInfo[]>
  /** Chamado quando a lista de um provedor chega do host (nomes legíveis dos modelos). */
  onModels?: (providerId: string, models: readonly ModelInfo[]) => void
  /** Relógio (testes). */
  now?: () => number
}

/** Opções de um pedido: `maxAgeMs` = não pedir de novo se a resposta (host ou "antigo") é mais nova. */
export interface AskOptions {
  maxAgeMs?: number
}

// ---------------- textos (pt-BR) ----------------

export const oldHostNote = (host: string): string =>
  `Atualize o app no ${host} para usar o ambiente dele (modelos, pasta, skills).`
export const oldServerNote = 'Atualize o servidor do sync para usar o ambiente do host.'
export const phoneHostNote = (host: string): string =>
  `${host} é um celular: só provedores de API, sem pasta, shell nem skills.`
const offlineNote = (host: string, cached: boolean): string =>
  cached
    ? `${host} está offline: mostrando a última resposta dele nesta sessão.`
    : `${host} está offline: só o valor atual e o ID livre.`
const failedNote = (host: string, message: string, cached: boolean): string =>
  cached
    ? `Não foi possível atualizar o ambiente de ${host} (${message}): mostrando a última resposta dele.`
    : `Não foi possível ler o ambiente de ${host} (${message}): só o valor atual e o ID livre.`

// ---------------- vistas ----------------

/**
 * `host` = respondeu agora; `stale` = a última resposta desta execução (host offline/sem resposta);
 * `phone` = host celular (dedução, nenhum comando); `old` = host/servidor < 1.28.0 (dedução + aviso);
 * `none` = sem informação (só o valor atual e o ID livre).
 */
export type EnvStatus = 'host' | 'stale' | 'phone' | 'old' | 'none'

export interface EnvView {
  host: HostRef
  status: EnvStatus
  /** null só em `none`. Em `phone`/`old` é a dedução (`env.source === 'inferred'`). */
  env: HostEnv | null
  /** Aviso curto para a tela (null = nada a dizer). */
  note: string | null
  error: string | null
  /** Há um pedido em andamento. */
  loading: boolean
}

/** `local` = a lista veio do próprio aparelho (provedor de API, host celular ou antigo). */
export type ModelsStatus = 'host' | 'stale' | 'local' | 'none'

export interface ModelsView {
  providerId: string
  host: HostRef
  status: ModelsStatus
  models: ModelInfo[] | null
  truncated: boolean
  /** Quando o host montou a lista (ms; null = lista do aparelho ou sem lista). */
  fetchedAt: number | null
  note: string | null
  error: string | null
  loading: boolean
}

interface EnvEntry {
  /** Última resposta do host a este chat nesta execução. */
  env: HostEnv | null
  outcome: 'host' | 'old' | 'failed'
  note: string | null
  error: string | null
  /** Quando o pedido terminou (ms). */
  at: number
}

interface ModelsEntry {
  models: ModelInfo[] | null
  list: HostModelsList | null
  outcome: 'host' | 'local' | 'none' | 'failed'
  note: string | null
  error: string | null
  at: number
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export class HostEnvService {
  private readonly d: HostEnvDeps
  private envs = new Map<string, EnvEntry>()
  private lists = new Map<string, ModelsEntry>()
  private envFlight = new Map<string, Promise<EnvView | null>>()
  private listFlight = new Map<string, Promise<ModelsView | null>>()
  /** Geração do ambiente de cada (host, chat): `chat.root` a sobe e descarta pedidos mais velhos. */
  private envGen = new Map<string, number>()
  private listeners = new Set<() => void>()
  private version = 0

  constructor(deps: HostEnvDeps) {
    this.d = deps
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  getVersion = (): number => this.version

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private changed(): void {
    this.version++
    for (const fn of this.listeners) fn()
  }

  /** O host do chat (null = o chat roda neste aparelho / não tem host). */
  hostOf(chatId: string): HostRef | null {
    return this.d.port.host(chatId)
  }

  private envKey(h: HostRef, chatId: string): string {
    return `${h.deviceId || h.name}\u0000${chatId}`
  }

  private listKey(h: HostRef, providerId: string): string {
    return `${h.deviceId || h.name}\u0000${providerId}`
  }

  private kindOf(providerId: string): ProviderKind | null {
    const k = this.d.providers().find((p) => p.id === providerId)?.kind
    return isProviderKind(k) ? k : null
  }

  private infer(h: HostRef): HostEnv {
    return inferHostEnv(
      h.platform,
      this.d.providers().map((p) => ({ id: p.id, kind: p.kind }))
    )
  }

  // ---------------- ambiente (`host.env`) ----------------

  /** O que se sabe agora, sem rede (null = o chat não é remoto). */
  view(chatId: string): EnvView | null {
    const host = this.hostOf(chatId)
    if (!host) return null
    const loading = this.envFlight.has(this.envKey(host, chatId))
    if (isMobilePlatform(host.platform))
      return {
        host,
        status: 'phone',
        env: this.infer(host),
        note: phoneHostNote(host.name),
        error: null,
        loading: false
      }
    const e = this.envs.get(this.envKey(host, chatId))
    if (!e) {
      return {
        host,
        status: 'none',
        env: null,
        note: host.online ? null : offlineNote(host.name, false),
        error: null,
        loading
      }
    }
    if (e.outcome === 'old')
      return {
        host,
        status: 'old',
        env: this.infer(host),
        note: e.note,
        error: null,
        loading
      }
    if (e.outcome === 'host' && host.online)
      return { host, status: 'host', env: e.env, note: null, error: null, loading }
    // host offline ou sem resposta: a última desta execução, se houver
    const note =
      e.outcome === 'failed' && e.error && host.online
        ? failedNote(host.name, e.error, !!e.env)
        : offlineNote(host.name, !!e.env)
    return {
      host,
      status: e.env ? 'stale' : 'none',
      env: e.env,
      note,
      error: e.error,
      loading
    }
  }

  /**
   * Pede o ambiente ao host (ao abrir a configuração do chat e quando o host muda). Nunca lança.
   * Pedidos iguais em andamento se juntam; host celular não recebe comando.
   */
  refreshEnv(chatId: string, opts: AskOptions = {}): Promise<EnvView | null> {
    const host = this.hostOf(chatId)
    if (!host) return Promise.resolve(null)
    if (isMobilePlatform(host.platform)) return Promise.resolve(this.view(chatId))
    const key = this.envKey(host, chatId)
    const going = this.envFlight.get(key)
    if (going) return going
    // resposta recente (ex.: a página anterior das configurações acabou de pedir): não repete
    const last = this.envs.get(key)
    if (
      opts.maxAgeMs &&
      last &&
      last.outcome !== 'failed' &&
      host.online &&
      this.now() - last.at < opts.maxAgeMs
    )
      return Promise.resolve(this.view(chatId))
    let self: Promise<EnvView | null> | null = null
    const p = (async (): Promise<EnvView | null> => {
      try {
        await this.askEnv(chatId, host, key)
      } finally {
        // só a própria entrada (um `chat.root` pode ter começado um pedido novo no lugar)
        if (this.envFlight.get(key) === self) this.envFlight.delete(key)
        this.changed()
      }
      return this.view(chatId)
    })()
    self = p
    this.envFlight.set(key, p)
    this.changed()
    return p
  }

  private async askEnv(chatId: string, host: HostRef, key: string): Promise<void> {
    const prev = this.envs.get(key)
    const gen = this.envGen.get(key) ?? 0
    let r: HostCall<{ env: HostEnv }>
    try {
      r = await this.d.port.hostEnv(chatId)
    } catch (e) {
      r = { ok: false, reason: 'error', message: errText(e) }
    }
    // a raiz foi trocada enquanto este pedido andava: a resposta é anterior e voltaria a raiz velha
    if ((this.envGen.get(key) ?? 0) !== gen) return
    const at = this.now()
    if (r.ok) this.envs.set(key, { env: r.env, outcome: 'host', note: null, error: null, at })
    else if (r.reason === 'unsupported')
      // host/servidor antigo: dedução pela plataforma + aviso (sem guardar nada do host)
      this.envs.set(key, {
        env: null,
        outcome: 'old',
        note: r.by === 'server' ? oldServerNote : oldHostNote(host.name),
        error: null,
        at
      })
    else if (prev?.outcome === 'old')
      // continua sendo um host antigo: a dedução e o aviso ficam (só a hora do pedido muda)
      this.envs.set(key, { ...prev, at })
    else
      this.envs.set(key, {
        env: prev?.env ?? null,
        outcome: 'failed',
        note: null,
        error: r.reason === 'host-offline' ? null : r.message,
        at
      })
  }

  // ---------------- modelos (`models.list`) ----------------

  /** O que se sabe agora da lista de um provedor (null = o chat não é remoto). */
  modelsView(chatId: string, providerId: string): ModelsView | null {
    const host = this.hostOf(chatId)
    if (!host) return null
    const key = this.listKey(host, providerId)
    const base = {
      providerId,
      host,
      truncated: false,
      fetchedAt: null,
      loading: this.listFlight.has(key)
    }
    const phone = isMobilePlatform(host.platform)
    const kind = this.kindOf(providerId)
    if (phone && kind && !listableHere(kind)) {
      const reason = this.infer(host).providers.find((p) => p.id === providerId)?.reason
      return {
        ...base,
        status: 'none',
        models: null,
        note: reason ?? phoneHostNote(host.name),
        error: null
      }
    }
    const e = this.lists.get(key)
    if (!e)
      return {
        ...base,
        status: 'none',
        models: null,
        note: host.online || phone ? null : offlineNote(host.name, false),
        error: null
      }
    if (e.outcome === 'local')
      return { ...base, status: 'local', models: e.models, note: e.note, error: null }
    if (e.outcome === 'host' && e.list && host.online)
      return {
        ...base,
        status: 'host',
        models: e.list.models,
        truncated: e.list.truncated,
        fetchedAt: e.list.fetchedAt || null,
        note: e.list.truncated
          ? 'A lista do host veio cortada: busque pelo nome ou digite o ID.'
          : null,
        error: null
      }
    if (e.list)
      return {
        ...base,
        status: 'stale',
        models: e.list.models,
        truncated: e.list.truncated,
        fetchedAt: e.list.fetchedAt || null,
        note: offlineNote(host.name, true),
        error: e.error
      }
    return {
      ...base,
      status: 'none',
      models: null,
      note: e.note ?? (host.online || phone ? null : offlineNote(host.name, false)),
      error: e.error
    }
  }

  /**
   * Pede a lista de um provedor (ao abrir a configuração do chat ou o seletor de modelo). `refresh`
   * = o host busca de novo em vez de usar o cache dele. Host celular ou < 1.28.0: só provedores de
   * API, buscados por este aparelho. Nunca lança.
   */
  refreshModels(
    chatId: string,
    providerId: string,
    opts: { refresh?: boolean } & AskOptions = {}
  ): Promise<ModelsView | null> {
    const host = this.hostOf(chatId)
    if (!host || !providerId) return Promise.resolve(null)
    const key = this.listKey(host, providerId)
    const going = this.listFlight.get(key)
    if (going) return going
    const last = this.lists.get(key)
    if (
      opts.maxAgeMs &&
      !opts.refresh &&
      last &&
      last.outcome !== 'failed' &&
      (host.online || isMobilePlatform(host.platform)) &&
      this.now() - last.at < opts.maxAgeMs
    )
      return Promise.resolve(this.modelsView(chatId, providerId))
    let self: Promise<ModelsView | null> | null = null
    const p = (async (): Promise<ModelsView | null> => {
      try {
        await this.askModels(chatId, host, providerId, key, !!opts.refresh)
      } finally {
        if (this.listFlight.get(key) === self) this.listFlight.delete(key)
        this.changed()
      }
      return this.modelsView(chatId, providerId)
    })()
    self = p
    this.listFlight.set(key, p)
    this.changed()
    return p
  }

  private async fetchLocal(providerId: string, key: string, note: string | null): Promise<void> {
    try {
      const models = await this.d.localModels(providerId)
      this.lists.set(key, {
        models,
        list: null,
        outcome: 'local',
        note,
        error: null,
        at: this.now()
      })
      this.d.onModels?.(providerId, models)
    } catch (e) {
      this.lists.set(key, {
        models: null,
        list: null,
        outcome: 'failed',
        note: null,
        error: errText(e),
        at: this.now()
      })
    }
  }

  private async askModels(
    chatId: string,
    host: HostRef,
    providerId: string,
    key: string,
    refresh: boolean
  ): Promise<void> {
    const kind = this.kindOf(providerId)
    if (isMobilePlatform(host.platform)) {
      // host celular: nenhum comando; só as listas de API (iguais em qualquer aparelho)
      if (kind && listableHere(kind)) await this.fetchLocal(providerId, key, null)
      return
    }
    let r: HostCall<{ list: HostModelsList }>
    try {
      r = await this.d.port.modelsList(chatId, providerId, refresh)
    } catch (e) {
      r = { ok: false, reason: 'error', message: errText(e) }
    }
    const prev = this.lists.get(key)
    if (r.ok) {
      this.lists.set(key, {
        models: r.list.models,
        list: r.list,
        outcome: 'host',
        note: null,
        error: null,
        at: this.now()
      })
      this.d.onModels?.(providerId, r.list.models)
    } else if (r.reason === 'unsupported') {
      // host/servidor < 1.28.0: as de API o próprio aparelho busca; motores e ChatGPT ficam sem lista
      const note = r.by === 'server' ? oldServerNote : oldHostNote(host.name)
      if (kind && listableHere(kind)) await this.fetchLocal(providerId, key, note)
      else
        this.lists.set(key, {
          models: null,
          list: null,
          outcome: 'none',
          note,
          error: null,
          at: this.now()
        })
    } else if (prev && (prev.outcome === 'local' || prev.outcome === 'none')) {
      // continua sendo um host antigo (offline/sem resposta agora): a lista daqui e o aviso ficam
      this.lists.set(key, { ...prev, at: this.now() })
    } else {
      // `unavailable` traz o motivo do host (ex.: "Claude Code não está instalado no PC")
      this.lists.set(key, {
        models: prev?.models ?? null,
        list: prev?.list ?? null,
        outcome: 'failed',
        note: null,
        error: r.reason === 'host-offline' ? null : r.message,
        at: this.now()
      })
    }
  }

  // ---------------- pasta raiz (`fs.dirs`, `chat.root`) ----------------

  /** Pastas do host para escolher a raiz (vazio = a raiz atual do chat, ou a home). */
  async dirs(chatId: string, path: string): Promise<HostCall<{ dirs: HostDirs }>> {
    try {
      return await this.d.port.fsDirs(chatId, path)
    } catch (e) {
      return { ok: false, reason: 'error', message: errText(e) }
    }
  }

  /**
   * Troca a raiz do chat no host (`chat.root`). Aceito: o ambiente guardado já mostra a raiz nova e
   * um pedido de `host.env` confere o resto (confinamento) em segundo plano.
   */
  async setRoot(chatId: string, path: string): Promise<HostCall<{ cwd: string }>> {
    let r: HostCall<{ cwd: string }>
    try {
      r = await this.d.port.chatRoot(chatId, path)
    } catch (e) {
      return { ok: false, reason: 'error', message: errText(e) }
    }
    if (!r.ok) return r
    const host = this.hostOf(chatId)
    if (host) {
      const key = this.envKey(host, chatId)
      const e = this.envs.get(key)
      if (e?.env)
        this.envs.set(key, {
          ...e,
          env: { ...e.env, root: { cwd: r.cwd, confine: e.env.root?.confine ?? true } }
        })
      // um `host.env` que já estava a caminho é anterior à troca: sua resposta não vale mais
      this.envGen.set(key, (this.envGen.get(key) ?? 0) + 1)
      this.envFlight.delete(key)
      this.changed()
      void this.refreshEnv(chatId)
    }
    return r
  }
}
