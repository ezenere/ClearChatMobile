// Recebimento de uma mensagem de dados do FCM (SYNC_PROTOCOL.md §22.7): decide (./model.ts), exibe ou
// apaga da bandeja e mantém a memória das tags apagadas (./dismissed.ts). As dependências do aparelho
// (bandeja, kv, chave) entram por `ReceiveDeps` — ./task.ts passa as reais, os testes versões em
// memória. Sem React Native.
import type { DismissedTags } from './dismissed'
import {
  decidePush,
  describeDecision,
  hostOfflineTarget,
  sentAtOf,
  type FcmData,
  type PushContext,
  type PushDecision,
  type ShownNotification
} from './model'

export interface ReceiveDeps {
  /** Contexto da decisão, sem o relógio e sem a memória das tags (postos aqui). */
  context: () => Omit<PushContext, 'now' | 'dismissed'>
  now: () => number
  dismissed: Pick<DismissedTags, 'has' | 'remember'>
  present: (n: ShownNotification) => Promise<void>
  dismiss: (id: string) => Promise<void>
  /** `host_offline`: apaga as pendências do host que caiu. */
  clearHostPending: (target: { deviceId?: string; deviceName?: string }) => Promise<unknown>
  log?: (msg: string) => void
}

export async function receivePush(data: FcmData, d: ReceiveDeps): Promise<PushDecision> {
  // §22.7 (desde 1.8.0): o host caiu → as pendências dele somem da bandeja (ele não vai mandar
  // os `dismiss`), mesmo que o aviso de host offline em si não seja mostrado
  const target = hostOfflineTarget(data)
  if (target) await d.clearHostPending(target)
  const sentAt = sentAtOf(data)
  let decision = await decidePush(data, {
    ...d.context(),
    now: d.now(),
    dismissed: (tag, sent) => d.dismissed.has(tag, d.now(), sent)
  })
  d.log?.(describeDecision(decision))
  try {
    if (decision.action === 'dismiss') {
      // lembra ANTES de apagar: um aviso da mesma tag que esteja sendo decifrado confere a memória
      d.dismissed.remember(decision.id, d.now(), sentAt)
      await d.dismiss(decision.id)
    } else if (decision.action === 'show') {
      const id = decision.notification.id
      await d.present(decision.notification)
      // o `dismiss` chegou enquanto o aviso ia para a bandeja: apaga o que acabou de aparecer
      if (d.dismissed.has(id, d.now(), sentAt)) {
        await d.dismiss(id)
        decision = { action: 'drop', reason: 'dismissed' }
        d.log?.(describeDecision(decision))
      }
    }
  } catch (e) {
    d.log?.(`falha ao exibir: ${e instanceof Error ? e.message : 'erro'}`)
  }
  return decision
}
