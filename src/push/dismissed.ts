// Memória das tags apagadas (SYNC_PROTOCOL.md §22.7, "`dismiss` antes do aviso", desde 1.29.0): o FCM
// não garante a ordem (o `dismiss` vai com prioridade normal, o aviso com alta), então o celular lembra
// as tags apagadas por `PUSH_DISMISS_MEMORY_S` e não mostra um aviso de tag já apagada. A tarefa de push
// roda também com o app fechado, num JS sem tela: a memória fica no kv do app (o mesmo da tarefa), não
// em variável de módulo. Parte pura (só o `KeyValueStore`); sem React Native.
import { PUSH_DISMISS_MEMORY_S } from '@shared/presence'
import type { KeyValueStore } from '@/account/storage'

export const DISMISSED_KEY = 'push.dismissed'
/** Teto de tags lembradas (as mais recentes ficam). */
export const DISMISSED_MAX = 200
export const DISMISSED_MEMORY_MS = PUSH_DISMISS_MEMORY_S * 1000

/** Uma tag apagada: quando o celular soube (`at`, relógio local) e o `sent_at` do `dismiss` (servidor). */
export interface DismissedEntry {
  tag: string
  at: number
  sent: number | null
}

const TAG_RE = /^[0-9a-f]{32}$/

function parse(raw: string | null): DismissedEntry[] {
  if (!raw) return []
  try {
    const j: unknown = JSON.parse(raw)
    if (!Array.isArray(j)) return []
    const out: DismissedEntry[] = []
    for (const e of j) {
      if (!Array.isArray(e)) continue
      const [tag, at, sent] = e as unknown[]
      if (typeof tag !== 'string' || !TAG_RE.test(tag)) continue
      if (typeof at !== 'number' || !Number.isFinite(at)) continue
      out.push({ tag, at, sent: typeof sent === 'number' && Number.isFinite(sent) ? sent : null })
    }
    return out
  } catch {
    return []
  }
}

export class DismissedTags {
  constructor(
    private readonly kv: KeyValueStore,
    private readonly opts: { memoryMs?: number; max?: number } = {}
  ) {}

  private get memoryMs(): number {
    return this.opts.memoryMs ?? DISMISSED_MEMORY_MS
  }

  private get max(): number {
    return this.opts.max ?? DISMISSED_MAX
  }

  /** As entradas ainda válidas (mais recentes primeiro). */
  entries(now: number): DismissedEntry[] {
    return parse(this.kv.get(DISMISSED_KEY))
      .filter((e) => now - e.at <= this.memoryMs)
      .sort((a, b) => b.at - a.at)
  }

  /**
   * Lembra que a tag foi apagada. `sentAt` = `sent_at` do `dismiss` (ms): permite reconhecer um aviso
   * NOVO com a mesma tag (o `host_offline` reutiliza uma tag fixa por host, §22.6, e volta depois do
   * intervalo mínimo — antes de `PUSH_DISMISS_MEMORY_S` acabar).
   */
  remember(tag: string, now: number, sentAt: number | null = null): void {
    if (!TAG_RE.test(tag)) return
    const rest = this.entries(now)
    const prev = rest.find((e) => e.tag === tag)
    const sent = prev?.sent != null && sentAt != null ? Math.max(prev.sent, sentAt) : sentAt
    const next = [{ tag, at: now, sent }, ...rest.filter((e) => e.tag !== tag)].slice(0, this.max)
    this.kv.set(DISMISSED_KEY, JSON.stringify(next.map((e) => [e.tag, e.at, e.sent])))
  }

  /**
   * O aviso de `tag` (enviado em `sentAt`, ms) deve ser descartado? Sim se a tag foi apagada e o aviso
   * não é comprovadamente mais novo que o `dismiss` (`sent_at` do aviso > o do `dismiss` = a tag foi
   * reutilizada depois; sem um dos dois `sent_at`, vale a tag sozinha, como diz o contrato).
   */
  has(tag: string, now: number, sentAt: number | null = null): boolean {
    const e = this.entries(now).find((x) => x.tag === tag)
    if (!e) return false
    return !(e.sent !== null && sentAt !== null && sentAt > e.sent)
  }
}
