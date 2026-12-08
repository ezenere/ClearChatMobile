// Abas de sessão da conversa (chat salvo e chat ao vivo), na ordem do seletor do desktop (pedido do
// usuário 2026-12-08: "ordenar esta lista dos mais recentes para os mais antigos" e os parados num
// grupo recolhido — regras em @vendor/renderer/sessionOrder): a principal primeiro; os subagentes do
// mais recente ao mais antigo pela atividade da subárvore (cada um seguido dos filhos, idem); os
// parados há mais de 24 h atrás do chip "Mais antigos (N)" no fim, que abre ao tocar. A aba aberta
// nunca some: com o grupo fechado, ela fica logo depois do chip. Puro (tests/sessionTabs.test.ts).
import type { Session, StoredMessage } from '@shared/types'
import { inSubtree, orderSessions } from '@vendor/renderer/sessionOrder'

export type SessionTab =
  | {
      kind: 'session'
      session: Session
      /** No grupo "Mais antigos". */
      old: boolean
    }
  | {
      kind: 'old'
      /** Subagentes de 1º nível no grupo (= o "(N)" do desktop). */
      count: number
      open: boolean
    }

/**
 * Última atividade de cada sessão (ms): a mensagem de maior `seq` dela (= `lastActivity` do desktop).
 * Sessão sem mensagem carregada fica de fora (o `orderSessions` usa a criação).
 */
export function sessionActivity(
  messages: ReadonlyMap<string, readonly StoredMessage[]>
): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [sid, list] of messages) {
    let last: StoredMessage | null = null
    for (const m of list) if (!last || m.seq > last.seq) last = m
    if (last) out[sid] = last.createdAt
  }
  return out
}

/**
 * As abas na ordem da tela. `oldOpen` = o grupo aberto/fechado à mão (null = o padrão: aberto só se
 * a aba aberta estiver nele).
 */
export function sessionTabs(
  list: readonly Session[],
  activity: Readonly<Record<string, number>>,
  now: number,
  busy: (s: Session) => boolean,
  currentId: string | null,
  oldOpen: boolean | null
): SessionTab[] {
  const order = orderSessions(list, activity, now, busy)
  /** Já na lista ou escondida no grupo fechado. */
  const done = new Set<string>()
  const out: SessionTab[] = []
  const add = (s: Session, old: boolean): void => {
    if (done.has(s.id)) return
    done.add(s.id)
    out.push({ kind: 'session', session: s, old })
    // a principal mostra os de 1º nível à parte (recentes e "Mais antigos")
    if (s.depth > 0) for (const k of order.children.get(s.id) ?? []) add(k, old)
  }
  const hidden = new Set<string>()
  const hide = (s: Session): void => {
    if (hidden.has(s.id)) return
    hidden.add(s.id)
    done.add(s.id)
    for (const k of order.children.get(s.id) ?? []) hide(k)
  }
  for (const s of order.roots) add(s, false)
  for (const s of order.recent) add(s, false)
  if (order.old.length) {
    const hasCurrent = !!currentId && order.old.some((o) => inSubtree(order, o, currentId))
    const open = oldOpen ?? hasCurrent
    out.push({ kind: 'old', count: order.old.length, open })
    if (open) for (const s of order.old) add(s, true)
    else {
      // a aba aberta nunca fica escondida: só ela, logo depois do chip
      const cur = hasCurrent ? list.find((s) => s.id === currentId) : undefined
      if (cur) {
        done.add(cur.id)
        out.push({ kind: 'session', session: cur, old: true })
      }
      for (const s of order.old) hide(s)
    }
  }
  // defesa (ciclo de pais): o que sobrou vai no fim, na ordem da lista
  for (const s of list) add(s, false)
  return out
}
