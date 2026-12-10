// Ligações React do ambiente do host (protocolo 1.28.0, §8.6): lê as vistas do `HostEnvService` e
// pede ao host ao abrir a tela e quando o host muda (ou volta a ficar online) — nunca por conta própria
// em chats executados neste aparelho (`chatId` null = nada a pedir).
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { EnvView, ModelsView } from './hostEnv'
import { hostEnv } from './hostEnvNative'
import { remote } from './native'

/** Identidade do host do chat (muda com o host, o estado online/offline e a plataforma). */
function hostKeyOf(chatId: string | null): string {
  const h = chatId ? hostEnv.hostOf(chatId) : null
  return h ? `${h.deviceId}\u0000${h.name}\u0000${h.platform}\u0000${h.online ? 1 : 0}` : ''
}

/** O host do chat como chave estável (string): re-renderiza só quando ele muda. */
export function useHostKey(chatId: string | null): string {
  return useSyncExternalStore(remote.subscribe, () => hostKeyOf(chatId))
}

/**
 * O ambiente do host deste chat (null = o chat roda neste aparelho). Com `ask` (padrão), pede o
 * `host.env` ao montar, quando o host muda e quando `ask` volta a ligar (abrir o seletor); `maxAgeMs` > 0 não repete um pedido
 * cuja resposta é mais nova (cada página das configurações monta o seu contexto).
 */
export function useHostEnv(chatId: string | null, ask = true, maxAgeMs = 0): EnvView | null {
  const v = useSyncExternalStore(hostEnv.subscribe, hostEnv.getVersion)
  const hostKey = useHostKey(chatId)
  useEffect(() => {
    if (chatId && hostKey && ask) void hostEnv.refreshEnv(chatId, { maxAgeMs })
  }, [chatId, hostKey, ask, maxAgeMs])
  // `v`/`hostKey` são os gatilhos de releitura (o React Compiler memoiza chamadas a objetos externos)
  return useMemo(
    () => (chatId && hostKey ? hostEnv.view(chatId) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chatId, hostKey, v]
  )
}

/**
 * A lista de modelos de um provedor vista do host (null = o chat roda aqui / sem provedor). `ask`:
 * pede a lista (ao abrir a configuração ou o seletor); desligado, só lê o que já chegou.
 */
export function useHostModels(
  chatId: string | null,
  providerId: string | null,
  ask: boolean,
  maxAgeMs = 0
): ModelsView | null {
  const v = useSyncExternalStore(hostEnv.subscribe, hostEnv.getVersion)
  const hostKey = useHostKey(chatId)
  useEffect(() => {
    if (chatId && hostKey && providerId && ask)
      void hostEnv.refreshModels(chatId, providerId, { maxAgeMs })
  }, [chatId, hostKey, providerId, ask, maxAgeMs])
  return useMemo(
    () => (chatId && hostKey && providerId ? hostEnv.modelsView(chatId, providerId) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chatId, hostKey, providerId, v]
  )
}

export { hostEnv }
