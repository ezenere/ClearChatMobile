// Nomes legíveis dos modelos (protocolo 1.21.0): o `name` de cada item das listas /models que este
// aparelho já buscou, por provedor. Serve à tela (o nome no lugar da chave do modelo) e ao host do
// celular, que grava `MessageMeta.modelName` nas respostas (§4.3.8). Só memória; quem enche é
// `listModels` (agent/providers.ts). Observável para a tela redesenhar quando uma lista chega. Puro.
import { modelLabel } from '@shared/models'
import type { ModelInfo } from '@shared/types'

const byProvider = new Map<string, Map<string, string>>()
/** Último nome visto de cada id, em qualquer provedor (a tela sem o provedor à mão). */
const byModel = new Map<string, string>()
const listeners = new Set<() => void>()
let version = 0

/** Guarda os nomes de uma lista recém-buscada. */
export function recordModelNames(providerId: string, models: readonly ModelInfo[]): void {
  const m = new Map<string, string>()
  let changed = false
  for (const x of models) {
    const n = x.name?.trim()
    if (!n || n === x.id) continue
    m.set(x.id, n)
    if (byModel.get(x.id) !== n) {
      byModel.set(x.id, n)
      changed = true
    }
  }
  const prev = byProvider.get(providerId)
  if (!prev || prev.size !== m.size) changed = true
  byProvider.set(providerId, m)
  if (!changed) return
  version++
  for (const fn of listeners) fn()
}

/** Nome de `model` no provedor (sem provedor: o de qualquer lista que o tenha). */
export function modelNameOf(
  providerId: string | null | undefined,
  model: string | null | undefined
): string | undefined {
  if (!model) return undefined
  if (providerId) {
    const n = byProvider.get(providerId)?.get(model)
    if (n) return n
  }
  return byModel.get(model)
}

/**
 * Nome a mostrar de `model`: o gravado na mensagem/anúncio (`saved`, 1.21.0), senão o da lista
 * buscada aqui, senão o id sem o prefixo do fornecedor (`modelLabel`).
 */
export function modelDisplay(
  model: string,
  saved?: string | null,
  providerId?: string | null
): string {
  return modelLabel(model, saved, modelNameOf(providerId, model))
}

/** A lista desse provedor já foi vista nesta execução. */
export const hasModelNames = (providerId: string): boolean => byProvider.has(providerId)

export const modelNames = {
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
  getVersion: (): number => version
}

/** Testes. */
export function resetModelNames(): void {
  byProvider.clear()
  byModel.clear()
  version++
}
