// Instância da presença no aparelho (SYNC_PROTOCOL.md §24): as fontes do estado — app em primeiro
// plano (AppState), chat cuja tela está aberta (o mesmo de `setOpenChat`, ./push/task) e as pendências
// dos chats que este celular executa (eventos do runner do host) — e a limpeza da bandeja pela
// presença dos hosts (§22.7). Só ids e booleanos; nunca conteúdo.
import { AppState } from 'react-native'
import { account } from '@/account/native'
import { hostStack } from '@/host/native'
import { dismiss, getOpenChat, onOpenChatChange, shownNotifications } from '@/push/task'
import { AttentionTracker } from './attention'
import { bindPresence } from './binding'
import { PresenceCleaner } from './cleaner'
import { PresenceService } from './service'

const log = (msg: string): void => {
  if (__DEV__) console.log(`[clearchat:presence] ${msg}`)
}

export const presence = new PresenceService({
  ws: { request: (t, f, ms) => account.wsRequest(t, f, ms) },
  deviceId: () => account.getState().device?.id ?? null,
  log
})

const attention = new AttentionTracker()

let started = false

/**
 * Liga a presença (uma vez). Chamar ANTES do `startAccount`: a cap `presence` precisa estar no
 * `hello` da primeira conexão.
 */
export function startPresence(): void {
  if (started) return
  started = true

  presence.setActive(AppState.currentState === 'active')
  presence.setOpenChat(getOpenChat())
  AppState.addEventListener('change', (s) => presence.setActive(s === 'active'))
  onOpenChatChange((chatId) => presence.setOpenChat(chatId))

  // chats executados neste celular: o `attention` sai dos eventos do runner (§24.2)
  hostStack.runner.bus.on((e) => {
    if (attention.onEvent(e)) presence.setAttention(attention.list())
  })

  // §22.7: pendência resolvida vista pelo app → o aviso sai da bandeja
  const cleaner = new PresenceCleaner({ shown: shownNotifications, dismiss, log })
  presence.subscribe((e) => void cleaner.onEvent(e))

  bindPresence(account, presence)
}
