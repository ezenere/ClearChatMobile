// Cabeçalho da mensagem entre chats que ESTE celular manda (SYNC_PROTOCOL.md §8.6, "Pode responder?",
// desde 1.26.0). Um ponto só decide a dica de resposta; o texto em si é do `interChatHeader`
// vendorado (src/shared/interChat.ts do desktop). Puro: sem React Native.
//
// - destino neste aparelho: como sempre — `waitForReply` (o remetente aguarda a resposta final) ou a
//   dica "se precisar responder, use send_to_chat" quando o destino tem a tool;
// - destino em OUTRO dispositivo: a dica só vai quando o chat de ORIGEM é alcançável a partir de lá
//   (online, ou só ao vivo anunciado) e o destino tem a tool. Um chat "Só neste aparelho" do celular
//   (§23.10, nunca anunciado) não é alcançável: a mensagem vai sem a dica. Com `wait_for_reply`
//   pedido para um destino remoto (que nunca espera) a dica fica mais forte (`waitedRemote`): o
//   agente de lá fica sabendo que alguém esperava.
import { interChatHeader } from '@shared/interChat'

export interface HeaderChoice {
  /** Espera local: "o remetente aguarda: sua resposta final será devolvida automaticamente". */
  waitForReply: boolean
  /** "se precisar responder, use send_to_chat com chat_id …". */
  canReply: boolean
  /** Dica mais forte: o remetente queria aguardar, mas roda em outro dispositivo. */
  waitedRemote: boolean
}

export function headerChoice(c: {
  /** O modelo pediu `wait_for_reply`. */
  wait: boolean
  /** O destino roda em outro dispositivo. */
  remote: boolean
  /** O destino consegue alcançar o chat de origem por `send_to_chat` (só conta com destino remoto). */
  originReachable: boolean
  /** O destino tem a tool `send_to_chat` (desconhecido para um chat só ao vivo: assume que sim). */
  targetCanSend: boolean
}): HeaderChoice {
  if (!c.remote) return { waitForReply: c.wait, canReply: c.targetCanSend, waitedRemote: false }
  const canReply = c.originReachable && c.targetCanSend
  return { waitForReply: false, canReply, waitedRemote: c.wait && canReply }
}

/**
 * O texto vem do `interChatHeader` vendorado (`{ waitForReply, canReply, waitedRemote }`, desktop
 * 1.26.0): `waitForReply` tem precedência; `waitedRemote` só vale junto com `canReply`.
 */
export function senderHeader(fromTitle: string, fromChatId: string, c: HeaderChoice): string {
  return interChatHeader(fromTitle, fromChatId, c)
}
