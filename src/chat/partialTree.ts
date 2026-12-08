// Histórico parcial (protocolo 1.22.0 — SYNC_PROTOCOL.md §23.5 passo 2 e §7.3 "Mais novas
// primeiro"): enquanto as mensagens de uma sessão ainda estão chegando (das mais novas para as mais
// antigas), uma mensagem cuja `parentId` aponta para uma que ainda não chegou é tratada como RAIZ —
// sem isso a mãe seria derivada pela §4.3.8 (a anterior por `seq` entre as carregadas), uma mensagem
// errada. Assim o caminho ativo mostrado é o fim do caminho verdadeiro. Só na tela: nada é regravado.
// Puro (testes em tests/partialTree.test.ts); aplicado antes do `branchView` (src/chat/viewModel.ts).
import type { TreeMessage } from '@shared/branches'

/**
 * As mensagens de UMA sessão com as mães que ainda não chegaram trocadas por `null` (raiz). Nada a
 * trocar → a mesma lista (mesma referência); as trocadas viram cópias.
 */
export function partialTree<T extends TreeMessage>(msgs: readonly T[]): readonly T[] {
  const ids = new Set<string>()
  for (const m of msgs) ids.add(m.id)
  let out: T[] | null = null
  for (let i = 0; i < msgs.length; i++) {
    const m = msgs[i]
    if (typeof m.parentId !== 'string' || ids.has(m.parentId)) continue
    out ??= msgs.slice()
    out[i] = { ...m, parentId: null }
  }
  return out ?? msgs
}
