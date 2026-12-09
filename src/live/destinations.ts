// Os chats só ao vivo de OUTROS dispositivos como destinos do send_to_chat e itens do list_chats
// (SYNC_PROTOCOL.md §8.6 "Destinos entre dispositivos", desde 1.26.0): a lista em memória do
// visualizador (§23.4) vista pelo roteador do host. Nada é gravado. Sem React Native.
import type { LiveDest, LiveDestinations } from '@/host/interChat'
import type { ChatListEntry } from '@/agent/tools/util'
import type { LiveEntry } from './list'
import type { LiveService } from './service'

/** Estado do anúncio (§23.4) → o do `list_chats`: pendência de aprovação/pergunta/retry vence. */
export function liveStatusOf(e: LiveEntry): ChatListEntry['status'] {
  const p = e.info.pending
  if (p.approvals > 0) return 'awaiting_approval'
  if (p.questions > 0) return 'awaiting_input'
  if (p.retries > 0) return 'awaiting_retry'
  if (e.info.status === 'waiting') return 'awaiting_input'
  return e.info.status === 'running' ? 'running' : 'idle'
}

export function liveDest(e: LiveEntry): LiveDest {
  const m = e.info.model
  return {
    chatId: e.chatId,
    title: e.info.title,
    model: m.modelName || m.model || '',
    status: liveStatusOf(e),
    updatedAt: e.info.updatedAt,
    hostName: e.host.name,
    // "reconectando…" (lista velha depois de uma queda) e host em tolerância não recebem
    online: e.host.status === 'online' && !e.stale,
    epoch: e.epoch
  }
}

export function liveDestinations(svc: LiveService): LiveDestinations {
  return {
    all: () => svc.list.all().map(liveDest),
    get: (chatId) => {
      const e = svc.list.get(chatId)
      return e ? liveDest(e) : null
    },
    destination: (chatId) => svc.destination(chatId)
  }
}
