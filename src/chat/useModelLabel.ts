// Nome legível de um modelo na tela (protocolo 1.21.0): o gravado (`MessageMeta.modelName`, o do
// anúncio ao vivo), senão o da lista do provedor buscada neste aparelho, senão o id sem o prefixo do
// fornecedor. Redesenha quando uma lista com nomes chega.
import { useSyncExternalStore } from 'react'
import { modelDisplay, modelNames } from '@/agent/modelNames'

/** Versão do cache de nomes (gatilho de releitura). */
export function useModelNamesVersion(): number {
  return useSyncExternalStore(modelNames.subscribe, modelNames.getVersion)
}

export function useModelLabel(
  model: string | null | undefined,
  saved?: string | null,
  providerId?: string | null
): string {
  useModelNamesVersion()
  return model ? modelDisplay(model, saved, providerId) : ''
}
