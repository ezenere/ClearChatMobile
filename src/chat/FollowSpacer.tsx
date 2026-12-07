// O espaço reservado no fim da conversa (o rodapé da lista, `src/chat/follow.ts`): a altura vem de um
// store próprio — mudar o espaço redesenha só o rodapé (a rolagem nativa acompanha o tamanho do
// conteúdo), não a tela inteira.
//
// Rascunho → resposta gravada: a resposta ao vivo sai da lista um pouco antes de a gravada entrar (a
// conversa é relida do cache com atraso). Nesse intervalo o conteúdo encolheria a altura inteira da
// resposta e a rolagem nativa bateria no fim (a tela pularia). Por isso o rodapé guarda a altura do
// último rascunho (`draft`) e a soma enquanto a lista não termina num rascunho (`hold`) — no MESMO
// desenho em que o rascunho sai — até a gravada chegar (quem chama zera depois).
import { useSyncExternalStore } from 'react'
import { View } from 'react-native'

export interface SpacerStore {
  /** O espaço reservado para a resposta. */
  get: () => number
  set: (h: number) => void
  /** A altura do rascunho no fim da lista (0 = nenhum guardado). */
  draft: () => number
  setDraft: (h: number) => void
  subscribe: (fn: () => void) => () => void
}

export function createSpacerStore(): SpacerStore {
  let h = 0
  let d = 0
  const subs = new Set<() => void>()
  const notify = (): void => {
    for (const fn of subs) fn()
  }
  return {
    get: () => h,
    set: (v) => {
      const next = Math.max(0, Math.round(v))
      if (next === h) return
      h = next
      notify()
    },
    draft: () => d,
    setDraft: (v) => {
      const next = Math.max(0, Math.round(v))
      if (next === d) return
      d = next
      notify()
    },
    subscribe: (fn) => {
      subs.add(fn)
      return () => {
        subs.delete(fn)
      }
    }
  }
}

export function FollowSpacer({ store, hold }: { store: SpacerStore; hold: boolean }) {
  const h = useSyncExternalStore(store.subscribe, store.get)
  const d = useSyncExternalStore(store.subscribe, store.draft)
  return <View style={{ height: h + (hold ? d : 0) }} pointerEvents="none" testID="follow-spacer" />
}
