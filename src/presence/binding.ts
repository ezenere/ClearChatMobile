// Liga a presença (SYNC_PROTOCOL.md §24) ao WebSocket da conta: declara `presence` no `hello`
// (§10.3, somado às outras caps) e repassa welcome/eventos/conexão. Sem React Native.
import { PRESENCE_CAP } from '@shared/presence'
import type { AccountService } from '@/account/service'
import type { PresenceService } from './service'

export function bindPresence(account: AccountService, presence: PresenceService): () => void {
  const offCaps = account.addHelloCaps(() => [PRESENCE_CAP])
  const offRt = account.addRealtimeListener({
    onWelcome: (w) => presence.onWelcome(w),
    onEvent: (f) => presence.onEvent(f),
    onState: (online) => presence.onConnection(online)
  })
  return () => {
    offRt()
    offCaps()
    presence.dispose()
  }
}
