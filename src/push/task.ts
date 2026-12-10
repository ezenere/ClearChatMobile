// Recebimento dos avisos push (SYNC_PROTOCOL.md §22.7) e exibição — também com o app fechado: a
// tarefa do expo-notifications/expo-task-manager roda para TODA mensagem de dados do FCM (primeiro
// plano, segundo plano e app morto, num JS sem tela). Por isso este módulo é importado pelo
// `index.ts` (escopo do módulo, antes do expo-router) e é leve: só a conta (kv + Keystore), a
// cripto e o expo-notifications — nada do sync, do host nem das telas.
import * as Notifications from 'expo-notifications'
import { AndroidImportance, AndroidNotificationVisibility } from 'expo-notifications'
import * as TaskManager from 'expo-task-manager'
import { AppState, Platform } from 'react-native'
import { kv, account, readDekWithoutPrompt } from '@/account/native'
import { KV } from '@/account/storage'
import { fromB64u } from '@/crypto'
import { pushKey } from './crypto'
import { DismissedTags } from './dismissed'
import {
  CHANNELS,
  extractFcmData,
  pendingToClear,
  readPrefs,
  type PushDecision,
  type ShownNotification
} from './model'
import { receivePush } from './receive'

export const PUSH_TASK = 'clearchat-push'

const log = (msg: string): void => {
  if (__DEV__) console.log(`[clearchat:push] ${msg}`)
}

// ---------------- chat aberto na tela (§22.7: primeiro plano com o chat aberto → não mostra) ----

let openChat: string | null = null
const openChatListeners = new Set<(chatId: string | null) => void>()

/** A tela da conversa avisa qual chat está aberto (null ao sair). */
export function setOpenChat(chatId: string | null): void {
  const changed = openChat !== chatId
  openChat = chatId
  if (chatId) void dismissChat(chatId)
  // a presença (§24.2, `chats`) acompanha o chat à vista
  if (changed) for (const fn of openChatListeners) fn(chatId)
}

/** O chat cuja tela está aberta (independe do app estar em primeiro plano). */
export const getOpenChat = (): string | null => openChat

/** Avisa quando o chat aberto na tela muda. */
export function onOpenChatChange(fn: (chatId: string | null) => void): () => void {
  openChatListeners.add(fn)
  return () => openChatListeners.delete(fn)
}

export const isChatOpen = (chatId: string): boolean =>
  openChat === chatId && AppState.currentState === 'active'

// ---------------- canais e exibição ----------------

let channels: Promise<void> | null = null

/** Cria os canais do Android (idempotente; o usuário ajusta som/importância nas configurações do sistema). */
export function ensureChannels(): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve()
  channels ??= (async () => {
    for (const c of Object.values(CHANNELS))
      await Notifications.setNotificationChannelAsync(c.id, {
        name: c.name,
        description: c.description,
        importance: c.importance === 'high' ? AndroidImportance.HIGH : AndroidImportance.DEFAULT,
        // tela bloqueada: o Android esconde o conteúdo (só "ClearChat" e "Conteúdo oculto")
        lockscreenVisibility: AndroidNotificationVisibility.PRIVATE,
        showBadge: true,
        enableVibrate: true
      })
  })().catch((e: unknown) => {
    channels = null
    throw e
  })
  return channels
}

export async function present(n: ShownNotification): Promise<void> {
  await ensureChannels().catch(() => undefined)
  await Notifications.scheduleNotificationAsync({
    identifier: n.id,
    content: {
      title: n.title,
      body: n.body,
      subtitle: n.subtitle ?? null,
      data: { ...n.data },
      color: '#904fcc', // a cor do tema padrão (Violeta), como no app.json
      autoDismiss: true,
      priority:
        n.channel === CHANNELS.pending.id
          ? Notifications.AndroidNotificationPriority.HIGH
          : Notifications.AndroidNotificationPriority.DEFAULT
    },
    trigger: Platform.OS === 'android' ? { channelId: n.channel } : null
  })
}

export async function dismiss(id: string): Promise<void> {
  await Notifications.dismissNotificationAsync(id).catch(() => undefined)
}

/** Apaga os avisos de um chat que o usuário abriu. */
export async function dismissChat(chatId: string): Promise<void> {
  try {
    const shown = await Notifications.getPresentedNotificationsAsync()
    for (const n of shown) {
      const data = n.request.content.data as { cc?: unknown; chatId?: unknown } | null
      if (data?.cc === 'push' && data.chatId === chatId)
        await Notifications.dismissNotificationAsync(n.request.identifier)
    }
  } catch {
    /* sem permissão / sem notificações */
  }
}

/** Apaga da bandeja as aprovações/perguntas/retries de um host que caiu. */
export async function clearHostPending(target: {
  deviceId?: string
  deviceName?: string
}): Promise<number> {
  try {
    const shown = await Notifications.getPresentedNotificationsAsync()
    const ids = pendingToClear(
      shown.map((n) => ({ id: n.request.identifier, data: n.request.content.data })),
      target
    )
    for (const id of ids) await Notifications.dismissNotificationAsync(id).catch(() => undefined)
    if (ids.length) log(`host offline: ${ids.length} pendência(s) apagada(s)`)
    return ids.length
  } catch {
    return 0
  }
}

/** Avisos na bandeja (id, dados e hora em que apareceram) — a limpeza pela presença do host (§22.7). */
export async function shownNotifications(): Promise<
  { id: string; data: unknown; date?: number }[]
> {
  try {
    const shown = await Notifications.getPresentedNotificationsAsync()
    return shown.map((n) => ({
      id: n.request.identifier,
      data: n.request.content.data,
      date: n.date
    }))
  } catch {
    return []
  }
}

// ---------------- recebimento ----------------

/** K_push sem interação: o cofre aberto (memória) ou a DEK lembrada sem biometria no Keystore. */
let devNoKey = false
/** Desenvolvimento (rota /dev/push): finge a DEK indisponível para ver o texto genérico. */
export function setDevNoKey(v: boolean): void {
  if (__DEV__) devNoKey = v
}

async function keyWithoutPrompt(): Promise<Uint8Array | null> {
  if (__DEV__ && devNoKey) return null
  const mem = account.pushKey
  if (mem) return mem
  const raw = await readDekWithoutPrompt(kv)
  if (!raw) return null
  const dek = fromB64u(raw)
  try {
    return await pushKey(dek)
  } finally {
    dek.fill(0)
  }
}

/**
 * Tags apagadas por `dismiss` (§22.7, desde 1.29.0). No kv do app, não em memória: a tarefa roda
 * também com o app fechado, num JS novo a cada mensagem, e o aviso e o `dismiss` podem cair em
 * execuções diferentes.
 */
const dismissedTags = new DismissedTags(kv)

/** Trata uma mensagem de dados do FCM (a tarefa e a rota de desenvolvimento passam por aqui). */
export async function handlePushData(payload: unknown): Promise<PushDecision | null> {
  const data = extractFcmData(payload)
  if (!data) {
    log('mensagem sem os campos do ClearChat')
    return null
  }
  return receivePush(data, {
    context: () => ({
      userId: kv.get(KV.userId),
      key: keyWithoutPrompt,
      prefs: readPrefs(kv),
      chatOpen: isChatOpen
    }),
    now: () => Date.now(),
    dismissed: dismissedTags,
    present,
    dismiss,
    clearHostPending,
    log
  })
}

const isResponse = (data: unknown): boolean =>
  !!data && typeof data === 'object' && 'actionIdentifier' in data

TaskManager.defineTask<Notifications.NotificationTaskPayload>(
  PUSH_TASK,
  async ({ data, error }) => {
    if (error || isResponse(data)) return Notifications.BackgroundNotificationTaskResult.NoData
    try {
      const d = await handlePushData(data)
      return d?.action === 'show'
        ? Notifications.BackgroundNotificationTaskResult.NewData
        : Notifications.BackgroundNotificationTaskResult.NoData
    } catch {
      return Notifications.BackgroundNotificationTaskResult.Failed
    }
  }
)

// registrar no escopo do módulo (docs do expo-notifications); persiste entre aberturas
Notifications.registerTaskAsync(PUSH_TASK).catch((e: unknown) =>
  log(`registerTaskAsync falhou: ${e instanceof Error ? e.message : 'erro'}`)
)
