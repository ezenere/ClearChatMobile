// Pendências esperando o usuário nos chats que ESTE celular executa (SYNC_PROTOCOL.md §24.2,
// `attention`): aprovação, pergunta do agente e espera de nova tentativa, também de subagentes —
// a partir dos eventos do runner do celular. Sem React Native.
import type { AttentionItem, AttentionKind } from '@shared/presence'
import type { AgentEvent } from '@shared/types'

export class AttentionTracker {
  /** `request_id` → pendência (a ordem de chegada se mantém). */
  private items = new Map<string, AttentionItem>()

  /** Aplica um evento do runner; true se a lista de pendências mudou. */
  onEvent(e: AgentEvent): boolean {
    switch (e.type) {
      case 'approval-requested':
        return this.add(e.request.id, e.request.chatId, 'approval')
      case 'question-requested':
        return this.add(e.request.id, e.request.chatId, 'question')
      case 'retry-requested':
        return this.add(e.request.id, e.request.chatId, 'retry')
      case 'approval-resolved':
      case 'question-resolved':
      case 'retry-resolved':
        return this.items.delete(e.id)
      default:
        return false
    }
  }

  private add(requestId: string, chatId: string, kind: AttentionKind): boolean {
    const prev = this.items.get(requestId)
    if (prev && prev.chat_id === chatId && prev.kind === kind) return false
    this.items.set(requestId, { chat_id: chatId, kind, request_id: requestId })
    return true
  }

  list(): AttentionItem[] {
    return [...this.items.values()]
  }

  clear(): boolean {
    const had = this.items.size > 0
    this.items.clear()
    return had
  }
}
