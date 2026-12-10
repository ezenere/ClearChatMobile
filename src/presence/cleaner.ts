// Pendência resolvida vista pelo app (SYNC_PROTOCOL.md §22.7, desde 1.29.0): com o app aberto e a
// presença do host conhecida (§24.3, host `online`), o aviso de pendência cujo `requestId` não está no
// `attention` do host sai da bandeja — cobre o `dismiss` perdido ou atrasado. Roda a cada `presence`
// e no `welcome` (o serviço de presença emite um evento por aparelho). Sem React Native.
import type { DevicePresence } from '@shared/presence'
import { PRESENCE_CLEAN_GRACE_MS, pendingToClearByPresence } from '@/push/model'
import type { PresenceEvent } from './service'

export interface CleanerDeps {
  /** Avisos na bandeja agora (`date` = quando apareceram, ms). */
  shown: () => Promise<{ id: string; data: unknown; date?: number }[]>
  dismiss: (id: string) => Promise<void>
  now?: () => number
  graceMs?: number
  log?: (msg: string) => void
}

export class PresenceCleaner {
  /** Última presença conhecida de cada host (só os `online`). */
  private latest = new Map<string, DevicePresence>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private readonly d: CleanerDeps) {}

  /** Liga ao serviço de presença: `presence.subscribe((e) => cleaner.onEvent(e))`. */
  onEvent(e: PresenceEvent): Promise<number> {
    if (e.kind === 'reset') {
      this.reset()
      return Promise.resolve(0)
    }
    const p = e.presence
    this.stopTimer(p.device_id)
    if (!p.online) {
      // host offline: quem limpa é o `host_offline` do push (§22.7), não a presença vazia
      this.latest.delete(p.device_id)
      return Promise.resolve(0)
    }
    this.latest.set(p.device_id, p)
    return this.sweep(p.device_id)
  }

  /** Sem conexão (a presença dos outros zera) ou fim do uso. */
  reset(): void {
    this.latest.clear()
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
  }

  private stopTimer(deviceId: string): void {
    const t = this.timers.get(deviceId)
    if (t) clearTimeout(t)
    this.timers.delete(deviceId)
  }

  /** Apaga da bandeja os avisos do host que a presença dele não lista mais; devolve quantos. */
  private async sweep(deviceId: string): Promise<number> {
    const host = this.latest.get(deviceId)
    if (!host) return 0
    let cleared = 0
    try {
      const { ids, retryInMs } = pendingToClearByPresence(
        await this.d.shown(),
        host,
        this.d.now ? this.d.now() : Date.now(),
        this.d.graceMs ?? PRESENCE_CLEAN_GRACE_MS
      )
      for (const id of ids) {
        await this.d.dismiss(id)
        cleared++
      }
      if (cleared) this.d.log?.(`presença: ${cleared} aviso(s) de pendência resolvida apagado(s)`)
      // aviso novo demais para decidir: confere de novo quando a espera acabar (com a presença de então)
      if (retryInMs !== null && this.latest.get(deviceId) === host) {
        this.stopTimer(deviceId)
        this.timers.set(
          deviceId,
          setTimeout(() => {
            this.timers.delete(deviceId)
            void this.sweep(deviceId)
          }, retryInMs + 50)
        )
      }
    } catch {
      /* sem permissão / sem notificações */
    }
    return cleared
  }
}
