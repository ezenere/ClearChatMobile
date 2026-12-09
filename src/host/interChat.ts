// send_to_chat entre dispositivos (SYNC_PROTOCOL.md §8.6): decide onde entregar a mensagem pelo
// estado do chat de destino — executado (ou executável) neste celular → local, com a janela aberta
// antes; executado por outro dispositivo ONLINE → comando `send` ao host dele, como faria o controle
// remoto: um chat online com host `online` ou (desde 1.26.0) um chat só ao vivo anunciado por um
// computador com o host `online` (§23.4) — este com a sessão principal e o epoch ao vivo conferidos
// no host; host offline/em tolerância, divergente ou chat que sumiu → recusa com texto claro (não há
// fila guardada no servidor, §8.7). Um chat com ferramentas locais executado aqui roda sem elas
// (§4.3.6). Para destino em outro dispositivo NUNCA há espera pela resposta (a rede pode oscilar no
// meio): a tool responde na hora e a resposta, se o agente de lá quiser, volta como mensagem entre
// chats (o que o celular passou a receber, host.ts). O `send` leva a origem (`meta`, protocolo ≥
// 1.6.0): o host grava como mensagem entre chats e conta os saltos. Sem React Native.
import type { InterChatSendMeta } from '@shared/interChat'
import type { LocalStore } from '@/data/store'
import type { ChatState } from '@/data/types'
import type { ChatListEntry } from '@/agent/tools/util'
import type { InterChatRoute, InterChatRouter } from '@/agent/runner'
import { divergedOf } from '@/remote/types'

/** Chat só ao vivo de OUTRO dispositivo, como o roteador e o `list_chats` o enxergam (§23.4). */
export interface LiveDest {
  chatId: string
  title: string
  model: string
  status: ChatListEntry['status']
  updatedAt: number
  hostName: string
  /** Host `online` e anúncio confirmado (não "reconectando…" nem em tolerância). */
  online: boolean
  /** `epoch` ao vivo do anúncio (§23.3). */
  epoch: number
}

/** Os chats só ao vivo que este celular enxerga como visualizador (src/live/destinations.ts). */
export interface LiveDestinations {
  all(): LiveDest[]
  get(chatId: string): LiveDest | null
  /**
   * Sessão principal e tools do destino, lidas no host (`history.list { type: 'chat' }`, §8.6) com o
   * `epoch` do resultado — o `send` precisa da sessão e o anúncio não a traz.
   */
  destination(chatId: string): Promise<{ sessionId: string; tools: string[] | null; epoch: number }>
}

export interface InterChatDeps {
  store: LocalStore
  me: () => string
  connected: () => boolean
  state: (chatId: string) => ChatState | null
  ensureWindow: (chatId: string) => Promise<void>
  /** Comando `send` ao host remoto (RemoteController). Ausente = só entrega local. */
  remoteSend?: (
    chatId: string,
    sessionId: string,
    text: string,
    meta: InterChatSendMeta
  ) => Promise<{ queued?: boolean }>
  /** Chats só ao vivo de outros dispositivos (1.26.0). Ausente = só os chats online. */
  live?: LiveDestinations
}

export class InterChatBridge implements InterChatRouter {
  /** `epoch` conferido na leitura do destino só ao vivo (vale até o `send`). */
  private pinned = new Map<string, number>()

  constructor(private readonly d: InterChatDeps) {}

  private title(chatId: string): string {
    const t = this.d.store.getPlain('chat', chatId)?.title
    return `"${(typeof t === 'string' && t.trim()) || 'Novo chat'}"`
  }

  /** O destino é um chat só ao vivo de outro dispositivo (não está nos registros daqui)? */
  private liveOf(chatId: string): LiveDest | null {
    if (this.d.store.getPlain('chat', chatId)) return null
    return this.d.live?.get(chatId) ?? null
  }

  route(chatId: string): InterChatRoute {
    const le = this.liveOf(chatId)
    if (le) return this.routeLive(le)
    const st = this.d.state(chatId)
    const name = this.title(chatId)
    if (divergedOf(st))
      return {
        kind: 'refuse',
        error: `o chat ${name} está divergente — resolva a divergência antes.`
      }
    const host = st?.host ?? null
    const mine = !host || host.device_id === this.d.me()
    // executado (ou executável) aqui — um chat com ferramentas locais roda sem elas (§4.3.6)
    if (mine) return { kind: 'local' }
    if (!this.d.connected())
      return {
        kind: 'refuse',
        error: 'sem conexão com o servidor para alcançar o outro dispositivo.'
      }
    if (host.status !== 'online')
      return {
        kind: 'refuse',
        error: `o chat ${name} é executado no ${host.name}, que está offline — não há como entregar agora.`
      }
    if (!this.d.remoteSend)
      return { kind: 'refuse', error: `o chat ${name} é executado no ${host.name}.` }
    return { kind: 'remote', hostName: host.name }
  }

  private routeLive(le: LiveDest): InterChatRoute {
    const name = `"${le.title.trim() || 'Novo chat'}"`
    if (!this.d.connected())
      return {
        kind: 'refuse',
        error: 'sem conexão com o servidor para alcançar o outro dispositivo.'
      }
    if (!le.online)
      return {
        kind: 'refuse',
        error: `o chat ${name} (só ao vivo) é executado no ${le.hostName}, que está offline ou reconectando — não há como entregar agora.`
      }
    if (!this.d.remoteSend)
      return { kind: 'refuse', error: `o chat ${name} é executado no ${le.hostName}.` }
    return { kind: 'remote', hostName: le.hostName }
  }

  ensureLocal(chatId: string): Promise<void> {
    return this.d.ensureWindow(chatId)
  }

  /**
   * Destino só ao vivo: lê a sessão principal e as tools no host e confere o `epoch` do resultado com
   * o do anúncio — diferente = o host reiniciou, então a tool falha pedindo para tentar de novo. O
   * `epoch` conferido fica guardado até o `send` (o `remote.send` não o leva; o servidor roteia pelo
   * vínculo ao vivo, §8.6).
   */
  async liveTarget(chatId: string): Promise<{ sessionId: string; canSend: boolean }> {
    const le = this.liveOf(chatId)
    if (!le) throw new Error('o chat não está mais na lista de outros dispositivos.')
    const dest = await this.d.live!.destination(chatId)
    this.checkEpoch(chatId, le, dest.epoch)
    this.pinned.set(chatId, le.epoch)
    return {
      sessionId: dest.sessionId,
      canSend: dest.tools ? dest.tools.includes('send_to_chat') : true
    }
  }

  /** O anúncio ainda é o de antes (mesmo epoch, host online)? */
  private checkEpoch(chatId: string, le: LiveDest, readEpoch: number): void {
    const now = this.d.live!.get(chatId)
    if (!now || readEpoch !== le.epoch || now.epoch !== le.epoch)
      throw new Error(
        `o chat foi reaberto no ${le.hostName} enquanto a mensagem era preparada — tente de novo.`
      )
    if (!now.online) throw new Error(`o ${le.hostName} ficou offline antes de receber a mensagem.`)
  }

  async sendRemote(
    chatId: string,
    sessionId: string,
    text: string,
    meta: InterChatSendMeta
  ): Promise<{ queued: boolean }> {
    const le = this.liveOf(chatId)
    if (le) {
      const pin = this.pinned.get(chatId)
      this.pinned.delete(chatId)
      this.checkEpoch(chatId, le, pin ?? le.epoch)
    }
    const r = await this.d.remoteSend!(chatId, sessionId, text, meta)
    return { queued: !!r.queued }
  }

  /**
   * O chat de ORIGEM é alcançável pelo destino (§8.6 "Pode responder?")? Online é; "Só neste aparelho"
   * (§23.10, nunca anunciado) não.
   */
  reachable(originChatId: string): boolean {
    return !this.d.store.isLocalOnly(originChatId)
  }

  remoteStatus(chatId: string): ChatListEntry['status'] | null {
    const st = this.d.state(chatId)
    if (st?.window && st.host && st.host.device_id !== this.d.me()) return 'running'
    return null
  }
}
