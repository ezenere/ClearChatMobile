// Presença deste aparelho e dos outros (SYNC_PROTOCOL.md §24, desde 1.29.0): manda `presence.update`
// (estado inteiro, só quando muda, juntando mudanças em `PRESENCE_DEBOUNCE_MS`, de novo depois de cada
// `welcome`) e guarda a presença dos outros dispositivos (`welcome.presence` + eventos `presence`),
// zerada ao desconectar. Tudo só em memória; só com a cap `presence` aceita no `welcome` (§24.1).
// Sem React Native: as fontes (primeiro plano, chat aberto, pendências) entram pelos `set*`.
import {
  normalizePresenceState,
  parseDevicePresence,
  PRESENCE_CAP,
  PRESENCE_DEBOUNCE_MS,
  samePresence,
  type AttentionItem,
  type DevicePresence,
  type PresenceState
} from '@shared/presence'

export interface PresenceWs {
  request(
    t: string,
    fields?: Record<string, unknown>,
    timeoutMs?: number
  ): Promise<Record<string, unknown>>
}

/** Quando tentar de novo (ms): `rate_limited` e as outras falhas (timeout…). */
export const PRESENCE_RETRY_MS = { rateLimited: 10_000, error: 5_000, max: 60_000 }

export interface PresenceDeps {
  ws: PresenceWs
  /** device_id deste aparelho (o servidor nunca manda a própria presença; confere mesmo assim). */
  deviceId: () => string | null
  /** Tempos (os testes encurtam). */
  timing?: { debounceMs?: number; rateLimitedMs?: number; errorMs?: number }
  log?: (msg: string) => void
}

/** O que mudou na presença dos outros aparelhos. */
export type PresenceEvent = { kind: 'device'; presence: DevicePresence } | { kind: 'reset' }

export class PresenceService {
  private active = false
  private openChat: string | null = null
  private attention: AttentionItem[] = []

  private connected = false
  private capsOk = false
  /** Conexão atual (sobe a cada welcome/queda): respostas de conexões antigas não contam. */
  private gen = 0
  private inflight: number | null = null
  /** Último estado que o servidor aceitou nesta conexão. */
  private sent: PresenceState | null = null
  /** Estado recusado com `invalid_request`: não manda de novo igual (o anterior continua valendo). */
  private rejected: PresenceState | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  private retries = 0

  private devices = new Map<string, DevicePresence>()
  private listeners = new Set<(e: PresenceEvent) => void>()

  constructor(private readonly d: PresenceDeps) {}

  // ---------------- fontes do estado ----------------

  /** App em primeiro plano (`AppState` 'active'). */
  setActive(active: boolean): void {
    if (this.active === active) return
    this.active = active
    this.changed()
  }

  /** Chat cuja tela está aberta (o mesmo de `setOpenChat` do push); null ao sair. */
  setOpenChat(chatId: string | null): void {
    if (this.openChat === chatId) return
    this.openChat = chatId
    this.changed()
  }

  /** Pendências dos chats que ESTE aparelho executa (eventos do runner). */
  setAttention(items: AttentionItem[]): void {
    this.attention = items
    this.changed()
  }

  /** O estado que o aparelho quer contar agora (§24.2): `chats` só com o app ativo. */
  state(): PresenceState {
    return normalizePresenceState({
      active: this.active,
      chats: this.active && this.openChat ? [this.openChat] : [],
      attention: this.attention
    })
  }

  // ---------------- os outros aparelhos ----------------

  /** O servidor aceitou a cap `presence` nesta conexão (§24.1). */
  get accepted(): boolean {
    return this.connected && this.capsOk
  }

  /** Presença dos outros dispositivos conhecida nesta conexão (vazia sem a cap ou sem conexão). */
  others(): DevicePresence[] {
    return [...this.devices.values()]
  }

  other(deviceId: string): DevicePresence | null {
    return this.devices.get(deviceId) ?? null
  }

  subscribe(fn: (e: PresenceEvent) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private emit(e: PresenceEvent): void {
    for (const fn of this.listeners) fn(e)
  }

  private setDevice(p: DevicePresence): void {
    if (p.device_id === this.d.deviceId()) return
    this.devices.set(p.device_id, p)
    this.emit({ kind: 'device', presence: p })
  }

  // ---------------- WebSocket ----------------

  onConnection(online: boolean): void {
    if (online) {
      this.connected = true
      return
    }
    this.connected = false
    this.capsOk = false
    this.gen++
    this.sent = null
    this.rejected = null
    this.clearTimers()
    // a presença dos outros só vale enquanto a conexão está aberta (§24.3)
    if (this.devices.size) {
      this.devices.clear()
      this.emit({ kind: 'reset' })
    }
  }

  onWelcome(w: Record<string, unknown>): void {
    this.connected = true
    this.gen++
    this.sent = null
    this.rejected = null
    this.clearTimers()
    this.retries = 0
    const caps = Array.isArray(w.caps) ? (w.caps as unknown[]).map(String) : []
    this.capsOk = caps.includes(PRESENCE_CAP)
    const had = this.devices.size > 0
    this.devices.clear()
    if (had) this.emit({ kind: 'reset' })
    if (!this.capsOk) return // servidor < 1.29.0: nada muda (§24.1)
    for (const raw of Array.isArray(w.presence) ? (w.presence as unknown[]) : []) {
      const p = parseDevicePresence(raw)
      if (p) this.setDevice(p)
    }
    // o estado inteiro logo depois do welcome (§24.2)
    void this.flush()
  }

  onEvent(f: Record<string, unknown>): void {
    if (f.t !== 'presence' || !this.accepted) return
    const p = parseDevicePresence(f)
    if (p) this.setDevice(p)
  }

  /** Desliga os temporizadores (o serviço não é mais usado). */
  dispose(): void {
    this.clearTimers()
    this.listeners.clear()
  }

  // ---------------- envio ----------------

  private clearTimers(): void {
    if (this.timer) clearTimeout(this.timer)
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.timer = this.retryTimer = null
  }

  private changed(): void {
    this.schedule()
  }

  private needsSend(): boolean {
    if (!this.accepted) return false
    const s = this.state()
    if (this.sent && samePresence(this.sent, s)) return false
    if (this.rejected && samePresence(this.rejected, s)) return false
    return true
  }

  /** Junta as mudanças: manda o estado de então, uma vez, depois de `PRESENCE_DEBOUNCE_MS`. */
  private schedule(): void {
    // retry marcado (rate_limited…): espera o fim dele, que manda o estado mais novo
    if (this.timer || this.retryTimer || !this.needsSend()) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, this.d.timing?.debounceMs ?? PRESENCE_DEBOUNCE_MS)
  }

  private async flush(): Promise<void> {
    if (this.inflight === this.gen || !this.needsSend()) return
    const gen = this.gen
    const next = this.state()
    this.inflight = gen
    try {
      await this.d.ws.request('presence.update', {
        active: next.active,
        chats: next.chats,
        attention: next.attention
      })
      if (gen !== this.gen) return
      this.sent = next
      this.retries = 0
    } catch (e) {
      if (gen !== this.gen) return
      const err = e as { code?: unknown; message?: unknown; details?: { retry_after?: unknown } }
      const code = typeof err.code === 'string' ? err.code : ''
      this.d.log?.(`presence.update falhou: ${code || String(err.message ?? 'erro')}`)
      if (code === 'invalid_request') {
        // o servidor recusou o estado e ficou com o anterior: não repete o mesmo
        this.rejected = next
      } else {
        // rate_limited, timeout…: tenta de novo depois, com o estado de então (§24.2). Queda da
        // conexão: o retry some em `onConnection` e o `welcome` seguinte manda o estado
        this.retryLater(code === 'rate_limited', err.details?.retry_after)
      }
    } finally {
      if (this.inflight === gen) this.inflight = null
    }
    // mudou durante o envio
    if (gen === this.gen) this.schedule()
  }

  private retryLater(rateLimited: boolean, retryAfter: unknown): void {
    if (this.retryTimer) return
    const t = this.d.timing
    const base = rateLimited
      ? (t?.rateLimitedMs ?? PRESENCE_RETRY_MS.rateLimited)
      : (t?.errorMs ?? PRESENCE_RETRY_MS.error)
    const hinted = typeof retryAfter === 'number' && retryAfter > 0 ? retryAfter * 1000 : 0
    const wait = Math.min(
      PRESENCE_RETRY_MS.max,
      Math.max(base, hinted) * 2 ** Math.min(this.retries, 3)
    )
    this.retries++
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      void this.flush()
    }, wait)
  }
}
