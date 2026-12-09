// Os dados do `list_chats` e da resolução do `send_to_chat` no celular (SYNC_PROTOCOL.md §8.6
// "Destinos entre dispositivos", desde 1.26.0) — um ponto só:
//   seção 1: os chats que ESTE celular executa ou pode executar (sem host, ou host = este aparelho);
//   seção 2: os executados agora por OUTRO dispositivo conectado — chats online cujo host está
//     `online` e chats só ao vivo anunciados por um computador com o host `online` (§23.4) —, cada um
//     com o nome do dispositivo (`device`);
//   fora da lista (`hidden`): host offline/em tolerância, anúncio "reconectando…", chat divergente ou
//     sem conexão com o servidor. Continuam resolvíveis pelo id para o `send_to_chat` recusar com o
//     MOTIVO (sem fila, §8.7).
// O texto (as duas seções, a nota "sem wait_for_reply") é do `list_chats` do desktop vendorado.
// Sem React Native.
import type { LocalStore } from '@/data/store'
import type { ChatState } from '@/data/types'
import type { ChatSummary } from '@/agent/runner'
import { divergedOf } from '@/remote/types'
import type { LiveDestinations } from './interChat'

export interface ChatListDeps {
  store: LocalStore
  /** Id deste dispositivo. */
  me: () => string
  /** Conectado ao servidor (sem isso nenhum outro dispositivo é alcançável). */
  connected: () => boolean
  state: (chatId: string) => ChatState | null
  /** Modelo efetivo do chat (herança ao vivo da persona, §4.3.6). */
  modelOf: (chatId: string, raw: unknown) => string
  live?: LiveDestinations
  /** Título pronto para exibir (`chatTitle`). */
  titleOf: (title: string) => string
}

export function chatSummaries(d: ChatListDeps): ChatSummary[] {
  const out: ChatSummary[] = []
  const me = d.me()
  const connected = d.connected()
  for (const c of d.store.listChats()) {
    const st = d.state(c.id)
    const host = st?.host ?? null
    const base: ChatSummary = {
      id: c.id,
      title: d.titleOf(c.title),
      model: d.modelOf(c.id, d.store.getPlain('chat', c.id)?.config),
      updatedAt: c.updatedAt
    }
    if (divergedOf(st)) out.push({ ...base, hidden: true })
    else if (!host || host.device_id === me) out.push(base)
    else if (connected && host.status === 'online') out.push({ ...base, device: host.name })
    else out.push({ ...base, hidden: true })
  }
  for (const e of d.live?.all() ?? [])
    out.push({
      id: e.chatId,
      title: d.titleOf(e.title),
      model: e.model,
      updatedAt: e.updatedAt,
      status: e.status,
      device: e.hostName,
      liveOnly: true,
      ...(connected && e.online ? {} : { hidden: true })
    })
  return out
}
