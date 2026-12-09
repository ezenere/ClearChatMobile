// Conversa: sessões (principal + subagentes), caminho ativo pelo algoritmo normativo (§4.3.8) e, com
// o host online, controle remoto completo (§8.6, §11): resposta ao vivo com raciocínio e tools,
// composer (anexos, skills do host, fila, ⚡, parar), aprovações/questionário/retry, ações das
// mensagens (toque longo), trocar de versão no host, fixar host, arquivos do host, compactar,
// extrair memórias e parar subagentes. Host offline / sem host / divergente: faixa explicando.
// Fase 6: chamada de voz nos chats executados aqui (telefone no cabeçalho → dock no lugar do
// composer; "Chamada de voz…" no menu edita a voz do chat) e ditado no composer.
import Ionicons from '@expo/vector-icons/Ionicons'
import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ApprovalItemDecision } from '@shared/approvalPolicy'
import { toolLabel } from '@/agent/toolLabels'
import { warmModelNames } from '@/agent/providers'
import type { ApiMessage, ApprovalRequest, Session, StoredMessage } from '@shared/types'
import { regenerateTargets, trailingErrorId } from '@vendor/renderer/branchView'
import { describeError } from '@/account/errors'
import { activityOf } from '@/chat/activity'
import { HostBadge, RenameDialog } from '@/chat/ChatBits'
import { CallDock, ChatVoiceSheet } from '@/chat/local/CallDock'
import { CompactSheet } from '@/chat/local/CompactSheet'
import { DivergencePanel } from '@/chat/local/DivergencePanel'
import { MemorySheet } from '@/chat/local/MemorySheet'
import { MessageRow, RowCtx, type RowContext, type RowLive } from '@/chat/MessageRow'
import { lastTypedKey } from '@/chat/follow'
import { railPlanWindow } from '@/chat/rail'
import { useMessageWindow } from '@/chat/useMessageWindow'
import { useOlderHeader } from '@/chat/OlderHeader'
import { SessionTabBar } from '@/chat/SessionTabBar'
import { sessionActivity, sessionTabs } from '@/chat/sessionTabs'
import { openHostPath } from '@/chat/chatPaths'
import { draftThinking } from '@/chat/reasoningUi'
import { openFileStore, useOpenFileSelection } from '@/chat/openFileStore'
import { RemoteComposer, type SendInput } from '@/chat/remote/Composer'
import { HostStateBanner } from '@/chat/remote/HostBanner'
import { MessageActionsSheet, type MessageActionHandlers } from '@/chat/remote/MessageActions'
import { ApprovalPanel, QuestionPanel, RetryPanel, Strip } from '@/chat/remote/Panels'
import {
  buildSessionView,
  localSelectFor,
  mainSession,
  PARTIAL_VERSION_NOTE,
  sessionLabel,
  type LocalSel,
  type Row
} from '@/chat/viewModel'
import { chatTitle } from '@/data/decode'
import { store, useChat, useNow } from '@/data/react'
import { BUSY_STATUS, liveStatus } from '@/remote/mirror'
import { remote, useRemoteNotices } from '@/remote/react'
import { chatActions, host, hostStack, onHostNotice, useChatRuntime } from '@/host/react'
import { HostError, INCOMPLETE_HOST_TEXT } from '@/host/host'
import { localToolsTakeoverText } from '@/host/policy'
import { takeoverWarnsLocalTools } from '@shared/sync'
import type { DivergenceDetails } from '@/host/divergence'
import { divergedOf, handoverOf } from '@/remote/types'
import { normalizeMemoryConfig } from '@shared/memory'
import { autoTitleEnabled, normalizeAutoTitleSettings } from '@shared/autoTitle'
import { ConfirmDialog } from '@/ui/Dialog'
import { setOpenChat } from '@/push/task'
import { live as liveChats, useLiveVersion } from '@/live/react'
import { normalizeVoiceCallConfig } from '@shared/voice'
import { callReadiness } from '@/voice/call'
import { readVoiceSettings } from '@/voice/endpoints'
import { useCallView, useChatVoice, voice } from '@/voice/react'
import { BottomInset } from '@/ui/BottomBar'
import { IconButton } from '@/ui/Button'
import { Sheet, SheetItem } from '@/ui/Sheet'
import { StatusDot } from '@/ui/StatusDot'
import { useToast } from '@/ui/Toast'
import { font, makeStyles, radius, spacing, useTheme } from '@/ui/theme'

/** Lista vazia estável (antes de a conversa carregar). */
const NO_ROWS: Row[] = []

interface SendingItem {
  key: string
  sessionId: string
  text: string
  files: number
  /** A última mensagem digitada da sessão quando esta foi enviada (outra = a gravada já chegou). */
  after: string | null
}

export default function ChatScreen() {
  const { id, session: sessionParam } = useLocalSearchParams<{ id: string; session?: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const toast = useToast()
  const st = useStyles()
  const theme = useTheme()
  const { colors } = theme
  const { loaded: cached, state } = useChat(id)
  // notificações (§22.7): com o chat aberto na tela, os avisos dele não aparecem (e os já
  // mostrados somem)
  useFocusEffect(
    useCallback(() => {
      setOpenChat(id)
      return () => setOpenChat(null)
    }, [id])
  )
  const [showOnline, setShowOnline] = useState(false)
  const [divDetails, setDivDetails] = useState<DivergenceDetails | null>(null)
  const [memorySheet, setMemorySheet] = useState(false)
  const [compactSheet, setCompactSheet] = useState(false)
  const [voiceSheet, setVoiceSheet] = useState(false)
  const [callBlock, setCallBlock] = useState<string | null>(null)
  const [calling, setCalling] = useState(false)
  const callView = useCallView()
  const callHere = callView.call.active && callView.call.chatId === id
  // divergência com versão local: a "Versão online" é só para ver (baixada inteira, §9.2)
  const loaded = useMemo(
    () =>
      cached && showOnline && divDetails
        ? {
            ...cached,
            sessions: divDetails.online.sessions,
            messages: new Map(Object.entries(divDetails.online.messages))
          }
        : cached,
    [cached, showOnline, divDetails]
  )
  const {
    mode,
    view: live,
    local,
    localTools,
    driver,
    connected
  } = useChatRuntime(id, state, loaded?.chat.config)
  // voz do chat NESTE aparelho (persona/chat → padrão daqui): telefone/microfone esmaecidos
  const chatVoice = useChatVoice(loaded?.chat.config as Record<string, unknown> | undefined)
  const [sessionId, setSessionId] = useState<string | null>(sessionParam ?? null)
  const [localSel, setLocalSel] = useState<LocalSel | null>(null)
  const [showOld, setShowOld] = useState(true)
  /** "Mais antigos" das abas aberto/fechado à mão (null = aberto só com a aba aberta lá). */
  const [oldTabs, setOldTabs] = useState<boolean | null>(null)
  const [menu, setMenu] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [busyDelete, setBusyDelete] = useState(false)
  const [sending, setSending] = useState<SendingItem[]>([])
  const [actionMsg, setActionMsg] = useState<StoredMessage | null>(null)
  /** "Apagar" no passo aberto do trilho: a confirmação da folha de ações. */
  const [deleteMsg, setDeleteMsg] = useState<StoredMessage | null>(null)
  const [processes, setProcesses] = useState(false)
  const [confirmStopSubs, setConfirmStopSubs] = useState(false)
  const [dismissedError, setDismissedError] = useState<string | null>(null)
  const list = useRef<FlashListRef<Row>>(null)
  const now = useNow()
  const remoteOn = mode === 'remote'
  /** Composer e ações ligados: controle remoto (host online) ou executado neste celular. */
  const active = remoteOn || local
  const [takeover, setTakeover] = useState(false)
  const [takingOver, setTakingOver] = useState(false)

  useRemoteNotices(
    id,
    useCallback((n) => toast(n.text, n.tone === 'danger' ? 'danger' : n.tone), [toast])
  )
  useEffect(
    () =>
      onHostNotice(
        (n) => n.chatId === id && toast(n.text, n.tone === 'danger' ? 'danger' : n.tone)
      ),
    [id, toast]
  )

  /** Sessões com a versão ativa ao vivo do host (o registro chega logo depois). */
  const sessions = useMemo<Session[]>(() => {
    const all = loaded?.sessions ?? []
    if (!live) return all
    return all.map((s) => (live.branchSel[s.id] ? { ...s, branchSel: live.branchSel[s.id] } : s))
  }, [loaded, live])

  const session = useMemo(() => {
    if (!loaded) return null
    return (
      sessions.find((s) => s.id === sessionId) ??
      sessions.find((s) => s.id === mainSession(loaded)?.id) ??
      null
    )
  }, [loaded, sessions, sessionId])

  // chat incompleto (1.22.0, §7.3): o fim veio à parte e o resto chega pelo feed — histórico parcial
  // (sem seletor nem ações de versão) e este aparelho não o hospeda
  const partial = !!loaded?.partial
  const view = useMemo(
    () =>
      loaded && session
        ? buildSessionView({ ...loaded, sessions }, session, localSel, showOld, partial)
        : null,
    [loaded, sessions, session, localSel, showOld, partial]
  )

  const windowOpen = !!state?.window
  const status = session ? liveStatus(session, live, windowOpen) : 'idle'
  const busy = BUSY_STATUS.has(status)
  const sessionBusy = useCallback(
    (s: Session) => BUSY_STATUS.has(liveStatus(s, live, windowOpen)),
    [live, windowOpen]
  )
  // abas: a principal, os subagentes do mais recente ao mais antigo (a última mensagem da sessão e
  // dos descendentes, do cache local) e os parados há mais de 24 h em "Mais antigos"
  const activityBySession = useMemo(
    () => (loaded ? sessionActivity(loaded.messages) : {}),
    [loaded]
  )
  const tabs = useMemo(
    () => sessionTabs(sessions, activityBySession, now, sessionBusy, session?.id ?? null, oldTabs),
    [sessions, activityBySession, now, sessionBusy, session, oldTabs]
  )
  // as sessões do chat já chegaram inteiras: um `subSessionId` que não está nelas foi apagado (1.25.0)
  const sessionIds = useMemo(() => new Set(sessions.map((s) => s.id)), [sessions])
  const sessionGone = useMemo(
    () =>
      partial || loaded?.fetching ? undefined : (sid: string): boolean => !sessionIds.has(sid),
    [partial, loaded, sessionIds]
  )
  // a bolinha do cabeçalho: o estado do CHAT (todas as sessões + pedidos abertos), não a conexão
  const activity = activityOf(
    sessions.map((s) => liveStatus(s, live, windowOpen)),
    (live?.approvals.length ?? 0) + (live?.questions.length ?? 0) + (live?.retries.length ?? 0)
  )
  const sid = view?.session.id ?? ''
  const hostName = state?.host?.name ?? 'host'
  // §8.9: avisos de ferramentas locais só num chat que já rodou num computador (registro com hostCwd)
  const chatHostCwd = store.getPlain('chat', id)?.hostCwd
  const localWarn = takeoverWarnsLocalTools(localTools, chatHostCwd)

  // ---------------- comandos ----------------

  /** Roda um comando remoto; erro → toast em pt-BR. true = aceito. */
  const run = useCallback(
    async (fn: () => Promise<unknown>, ok?: string): Promise<boolean> => {
      try {
        await fn()
        if (ok) toast(ok)
        return true
      } catch (e) {
        toast(describeError(e), 'danger')
        return false
      }
    },
    [toast]
  )

  const onSelectBranch = useCallback(
    (msgId: string) => {
      if (!loaded || !view) return
      // controle remoto: a versão muda no host (branch.select); subsessão/host fora: só na tela
      if (active && view.session.depth === 0 && !busy) {
        void run(() => driver.selectBranch(id, msgId))
        return
      }
      if (active && busy && view.session.depth === 0)
        toast('Espere o agente terminar para trocar de versão — mostrando só aqui.', 'info')
      setLocalSel(localSelectFor(view, { ...loaded, sessions }, msgId))
    },
    [loaded, view, active, busy, run, id, sessions, toast, driver]
  )
  const onOpenSession = useCallback((s: string) => {
    setSessionId(s)
    setLocalSel(null)
  }, [])
  const chatTitleOf = useCallback((cid: string) => {
    const p = store.getPlain('chat', cid)
    if (p) return chatTitle(typeof p.title === 'string' ? p.title : '')
    // mensagem de um chat só ao vivo de outro dispositivo (1.26.0): não está nos registros daqui,
    // mas está na lista "Ao vivo" enquanto o computador estiver conectado
    const e = liveChats.entry(cid)
    return e ? chatTitle(e.info.title) : null
  }, [])

  // ---------------- arquivos do host citados (protocolo 1.13.0) ----------------

  /** `fs.list` do host deste chat (controle remoto): popup de `@` e conferência dos caminhos. */
  const hostFiles = useCallback((dir: string) => remote.fsList(id, dir), [id])
  /** Caminho citado tocado (arquivo selecionado, `@caminho`): confere no host e abre. */
  const openPath = useCallback(
    (path: string) =>
      void openHostPath(id, path, {
        list: hostFiles,
        open: (route) => router.push(route),
        notice: (text) => toast(text, 'info')
      }),
    [id, hostFiles, router, toast]
  )
  /** O arquivo aberto por último no visualizador do host (chip do composer). */
  const openFileSel = useOpenFileSelection(id)
  // sair da conversa fecha o "painel": a seleção não vale mais
  useEffect(() => () => openFileStore.clear(id), [id])

  const rowLive = useMemo<RowLive | undefined>(() => {
    if (!active && !live) return undefined
    const awaiting: Record<string, 'approval' | 'question'> = {}
    for (const a of live?.approvals ?? [])
      if (a.sessionId === sid) awaiting[a.toolCallId] = 'approval'
    for (const q of live?.questions ?? [])
      if (q.sessionId === sid) awaiting[q.toolCallId] = 'question'
    return {
      tools: live?.tools[sid] ?? {},
      awaiting,
      onSmartOverride: active
        ? (messageId: string) => void run(() => driver.smartOverride(id, messageId), 'Liberado')
        : undefined,
      onLongPress: (m: StoredMessage) => setActionMsg(m),
      onDelete: (m: StoredMessage) => setDeleteMsg(m)
    }
  }, [active, live, sid, run, id, driver])

  const ctx = useMemo<RowContext | null>(
    () =>
      view
        ? {
            depth: view.session.depth,
            siblings: view.siblings,
            results: view.results,
            childByToolCall: view.childByToolCall,
            localOverride: view.localOverride,
            now,
            onSelectBranch,
            onOpenSession,
            chatTitle: chatTitleOf,
            live: rowLive,
            // chamada de voz neste aparelho: o chat esmaece o que ainda não foi falado
            voiceFollow: voice.call.follow,
            // caminhos citados: só com os arquivos do host ao alcance (controle remoto)
            ...(remoteOn ? { onOpenPath: openPath } : {}),
            ...(sessionGone ? { sessionGone } : {})
          }
        : null,
    [
      view,
      now,
      onSelectBranch,
      onOpenSession,
      chatTitleOf,
      rowLive,
      remoteOn,
      openPath,
      sessionGone
    ]
  )
  // a lista redesenha as células na troca de tema (DESIGN §2.1)

  const draft = live?.drafts[sid] ?? null
  const clock = live?.reasoningClocks[sid]
  /** A última mensagem digitada da sessão (o "enviando…" sai quando a gravada chega). */
  const typedKey = useMemo(() => lastTypedKey(view?.rows ?? NO_ROWS), [view])
  /** Envio e rascunho: sempre no fim (só aparecem com a janela no fim). */
  const tail = useMemo<Row[]>(() => {
    const out: Row[] = []
    for (const s of sending)
      // a gravada já chegou (neste celular ela entra antes de o envio terminar): uma só na lista
      if (s.sessionId === sid && s.after === typedKey)
        out.push({ kind: 'sending', key: s.key, type: 'sending', text: s.text, files: s.files })
    if (draft)
      out.push({ kind: 'draft', key: `draft-${sid}`, type: 'draft', draft, sessionId: sid, clock })
    return out
  }, [sending, draft, clock, sid, typedKey])
  // janela de mensagens (= desktop): só as últimas linhas vão para a lista; o resto monta ao rolar.
  // A rolagem acompanha a resposta e o envio leva a sua mensagem ao topo (src/chat/follow.ts).
  // a janela se fixa com o que já está aqui — no 1º sync, depois que o fim do chat chegou (antes disso
  // o cache pode ter só o começo dele, vindo do feed)
  const mw = useMessageWindow(
    sid,
    view?.rows ?? NO_ROWS,
    view?.hiddenRows ?? 0,
    !!view && !loaded?.fetching,
    list,
    tail
  )
  const attached = mw.r.attached
  const onSent = mw.sent
  // "Carregando as mensagens anteriores…" no topo da lista (altura fixa: ver OlderHeader)
  const olderHeader = useOlderHeader(sid, partial, mw.r.start === 0, null, undefined)
  // a lista redesenha as células na troca de tema (DESIGN §2.1) e quando o trilho do agente muda
  // trilho do agente: o lugar de cada resposta (rodando e ainda sem rascunho: a faixa já aparece)
  const pendingCall = busy && !draft
  const links = useMemo(
    () =>
      railPlanWindow(
        view?.rows ?? NO_ROWS,
        mw.r.start,
        mw.r.end,
        attached ? tail : NO_ROWS,
        pendingCall
      ),
    [view, mw.r.start, mw.r.end, attached, tail, pendingCall]
  )

  const listExtra = useMemo(
    () => ({ ctx, theme: theme.version, links }),
    [ctx, theme.version, links]
  )

  const regen = useMemo(() => (view ? regenerateTargets(view.path) : new Set<string>()), [view])
  const trailingError = useMemo(() => (view ? trailingErrorId(view.path) : null), [view])

  const send = useCallback(
    async (input: SendInput): Promise<boolean> => {
      if (!sid) return false
      const key = `s${Date.now()}`
      setSending((x) => [
        ...x,
        {
          key,
          sessionId: sid,
          text: input.text,
          files: input.attachments.length,
          after: typedKey
        }
      ])
      // a mensagem sobe até o topo com espaço para a resposta (lendo lá atrás: a janela volta para a
      // última página)
      onSent()
      try {
        const r = await driver.send(
          id,
          sid,
          input.text,
          input.attachments.map((a) => a.info),
          input.skills,
          input.force && busy,
          {
            ...(input.voice ? { voice: input.voice } : {}),
            ...(input.openFile ? { openFile: input.openFile } : {})
          }
        )
        if (r.queued && !input.force) toast('Na fila — vai no próximo passo do agente.', 'info')
        return true
      } catch (e) {
        toast(describeError(e), 'danger')
        return false
      } finally {
        setSending((x) => x.filter((s) => s.key !== key))
      }
    },
    [id, sid, busy, toast, driver, onSent, typedKey]
  )

  /** Telefone do cabeçalho: pré-checagem (o que falta, em pt-BR) e liga a chamada. */
  const startCall = async () => {
    const chat = hostStack.repo.chat(id)
    const mainId = chat?.mainSessionId
    if (!chat || !mainId) return
    if (callView.call.active) {
      toast('Já existe uma chamada de voz em andamento.', 'info')
      return
    }
    const presetId = chat.config.presetId
    const pv = presetId ? store.getPlain('preset', presetId)?.config : null
    const personaVoice =
      pv && typeof pv === 'object' && (pv as Record<string, unknown>).voice
        ? normalizeVoiceCallConfig((pv as Record<string, unknown>).voice)
        : null
    const ready = callReadiness(
      chat,
      readVoiceSettings((k) => store.deviceSetting(k)),
      (pid) => hostStack.providers().find((p) => p.id === pid) ?? null,
      personaVoice
    )
    if (ready) {
      setCallBlock(ready.reason)
      return
    }
    // a voz da persona não vale aqui: aviso discreto (a chamada usa a padrão deste aparelho)
    if (chatVoice.call.note) toast(chatVoice.call.note, 'info')
    setCalling(true)
    try {
      if (sessionId && sessionId !== mainId) setSessionId(mainId)
      await voice.call.start(mainId)
    } catch (e) {
      toast(describeError(e), 'danger')
    } finally {
      setCalling(false)
    }
  }

  const handlers = useMemo<MessageActionHandlers>(
    () => ({
      editInPlace: (m: StoredMessage, message: ApiMessage) =>
        run(() => driver.editMessage(id, m.id, message), 'Mensagem editada'),
      editBranch: (m: StoredMessage, message: ApiMessage) =>
        run(() => driver.editBranch(id, m.id, message)),
      remove: (m: StoredMessage) => run(() => driver.deleteMessage(id, m.id), 'Mensagem apagada'),
      regenerate: (m: StoredMessage) =>
        run(() => driver.regenerate(id, m.sessionId, m.meta.kind === 'error' ? undefined : m.id)),
      compactRetry: () => run(() => driver.compact(id, sid, { retry: true }))
    }),
    [run, id, sid, driver]
  )

  const decideApproval = useCallback(
    (req: ApprovalRequest, decision: 'allow' | 'deny', items?: ApprovalItemDecision[]) =>
      run(() => driver.approve(id, req.id, decision, items)),
    [run, id, driver]
  )

  // ---------------- estado derivado ----------------

  const busySubs = sessions.filter(
    (s) => s.depth > 0 && BUSY_STATUS.has(liveStatus(s, live, windowOpen))
  )
  const question = live?.questions[0] ?? null
  const retry = live?.retries.find((r) => r.sessionId === sid) ?? live?.retries[0] ?? null
  // o pé da tela é o composer ou a barra da chamada (faixa até a borda — cobre o recuo inferior)
  const edgeBar = callHere || ((active || mode === 'offline') && !(active && (question || retry)))
  const runningTool = Object.entries(live?.tools[sid] ?? {}).find(([, r]) => r.running)
  const toolName = runningTool
    ? (view?.path
        .flatMap((m) => (m.message.role === 'assistant' ? (m.message.tool_calls ?? []) : []))
        .find((t) => t.id === runningTool[0])?.function.name ??
      draft?.toolCalls.find((t) => t.id === runningTool[0])?.name)
    : null
  const compaction = live?.compaction[sid]
  const statusText = !busy
    ? compaction
      ? 'Compactação agendada'
      : null
    : question || status === 'awaiting_input'
      ? 'Aguardando sua resposta'
      : retry || status === 'awaiting_retry'
        ? 'Aguardando sua decisão (falha de conexão)'
        : status === 'awaiting_approval'
          ? 'Aguardando aprovação'
          : status === 'waiting'
            ? 'Aguardando subagentes'
            : compaction?.state === 'running'
              ? 'Compactando conversa…'
              : toolName
                ? `Executando ${toolLabel(toolName)}…`
                : draftThinking(draft, clock)
                  ? 'Pensando…'
                  : 'Trabalhando…'
  const sessionError = live?.errors[sid]
  // executado aqui e incompleto: nada roda nem muda até o resto chegar (o host do celular recusa)
  const localBlocked = local && partial ? INCOMPLETE_HOST_TEXT : null
  const canAct = !active
    ? 'O host não está online — ações desativadas.'
    : busy
      ? 'Espere o agente terminar para mudar o conteúdo.'
      : localBlocked

  const title = loaded ? chatTitle(loaded.chat.title) : ''
  const selfDiverged = mode === 'diverged' && divergedOf(state)?.device_id === host.deviceId
  const chatCfg = loaded?.chat.config as Record<string, unknown> | undefined
  // a lista do provedor do chat em segundo plano: os nomes dos modelos nas faixas (1.21.0)
  const cfgProvider = typeof chatCfg?.providerId === 'string' ? chatCfg.providerId : null
  useEffect(() => {
    if (cfgProvider) warmModelNames(hostStack.providers().find((p) => p.id === cfgProvider))
  }, [cfgProvider])
  const memCfg = normalizeMemoryConfig(chatCfg?.memory)
  const canExtract =
    memCfg.enabled &&
    Object.values(memCfg.writeTo).some((x) => !!x) &&
    memCfg.collections.length > 0
  const titleOn = autoTitleEnabled(normalizeAutoTitleSettings(store.setting('autoTitle')))
  // "Só neste aparelho" (§23.10): `loaded` é o gatilho de releitura depois de salvar online
  const localOnlyChat = useMemo(() => !!loaded && store.isLocalOnly(id), [loaded, id])
  const [savingOnline, setSavingOnline] = useState(false)

  // §23.8.6: o host tirou o chat do servidor (tombstone) e o anuncia ao vivo com o mesmo id → abre
  // o visualizador ("Este chat agora é só ao vivo em <host>")
  const liveVersion = useLiveVersion()
  const nowLive = useMemo(
    () => (loaded === null ? liveChats.entry(id) : null),
    [loaded, id, liveVersion] // eslint-disable-line react-hooks/exhaustive-deps
  )
  useEffect(() => {
    if (!nowLive) return
    toast(`Este chat agora é só ao vivo em ${nowLive.host.name}.`, 'info')
    router.replace({ pathname: '/live/[id]', params: { id } })
  }, [nowLive, id, router, toast])

  // título 17/600 sozinho; 16/600 com o subtítulo/estado embaixo (DESIGN §4)
  const hasSub = local || !!state?.host || (!!view && view.session.depth > 0)
  const header = (
    <View style={st.header}>
      <Pressable
        onPress={() => router.back()}
        hitSlop={8}
        style={({ pressed }) => [st.back, pressed && { backgroundColor: colors.hover }]}
        accessibilityLabel="Voltar"
        testID="header-back"
      >
        <Ionicons name="chevron-back" size={24} color={colors.fg} />
      </Pressable>
      <Pressable
        style={st.headText}
        onPress={() => loaded && setRenaming(true)}
        testID="chat-title"
      >
        <Text style={[st.title, hasSub && st.titleWithSub]} numberOfLines={1}>
          {title}
        </Text>
        {local ? (
          <View style={st.badgeRow} testID="host-badge-local">
            <StatusDot
              activity={activity}
              size={7}
              testID={`chat-activity-${activity ?? 'idle'}`}
            />
            {state?.pinned ? (
              <Ionicons name="lock-closed" size={12} color={colors.subtle} testID="host-pinned" />
            ) : null}
            <Ionicons name="phone-portrait-outline" size={13} color={colors.subtle} />
            <Text style={st.localBadge} numberOfLines={1}>
              {localOnlyChat ? 'Só neste aparelho' : 'Este celular'}
            </Text>
          </View>
        ) : state?.host ? (
          <View style={st.badgeRow}>
            <StatusDot
              activity={activity}
              size={7}
              testID={`chat-activity-${activity ?? 'idle'}`}
            />
            {state.pinned ? (
              <Ionicons name="lock-closed" size={12} color={colors.subtle} testID="host-pinned" />
            ) : null}
            <HostBadge state={state} selfId={host.deviceId} />
          </View>
        ) : view && view.session.depth > 0 ? (
          <Text style={st.sub} numberOfLines={1}>
            Subagente · {sessionLabel(view.session)}
          </Text>
        ) : null}
      </Pressable>
      {remoteOn ? (
        <IconButton
          icon="folder-open-outline"
          label="Arquivos do host"
          onPress={() => router.push({ pathname: '/files/[chat]', params: { chat: id, path: '' } })}
          testID="chat-files"
        />
      ) : null}
      {local && loaded ? (
        // = IconButton (40 redondo, ícone 22), com a dica acessível e o "ligando…"
        <Pressable
          onPress={() =>
            callHere
              ? voice.call.stop()
              : chatVoice.call.text
                ? // esmaecido: a fala/transcrição não funciona aqui — o motivo
                  toast(chatVoice.call.text, 'danger')
                : void startCall()
          }
          disabled={calling}
          hitSlop={6}
          style={({ pressed }) => [st.iconBtn, pressed && { backgroundColor: colors.hover }]}
          accessibilityLabel={callHere ? 'Desligar a chamada de voz' : 'Chamada de voz'}
          accessibilityHint={chatVoice.call.text ?? chatVoice.call.note ?? undefined}
          testID="chat-call"
        >
          {calling ? (
            <ActivityIndicator size={18} color={colors.subtle} />
          ) : (
            <Ionicons
              name={callHere ? 'call' : 'call-outline'}
              size={22}
              color={callHere ? colors.success : chatVoice.call.text ? colors.faint : colors.fg}
              style={!callHere && chatVoice.call.text ? { opacity: 0.6 } : undefined}
            />
          )}
        </Pressable>
      ) : null}
      <IconButton
        icon="ellipsis-vertical"
        label="Ações do chat"
        onPress={() => loaded && setMenu(true)}
        testID="chat-menu"
      />
    </View>
  )

  if (loaded === undefined)
    return (
      <View style={[st.root, { paddingTop: insets.top }]}>
        {header}
        <View style={st.sheet}>
          <View style={st.center}>
            <ActivityIndicator color={colors.subtle} />
          </View>
        </View>
      </View>
    )

  if (loaded === null)
    return (
      <View style={[st.root, { paddingTop: insets.top }]} testID="chat-gone">
        {header}
        <View style={st.sheet}>
          <View style={st.center}>
            <View style={st.goneTile}>
              <Ionicons name="trash-outline" size={26} color={colors.subtle} />
            </View>
            <Text style={st.goneTitle}>Este chat foi apagado</Text>
            <Text style={st.goneText}>Ele não existe mais neste aparelho nem no servidor.</Text>
            <Pressable
              onPress={() => router.back()}
              style={({ pressed }) => [st.goneBtn, pressed && { opacity: 0.6 }]}
            >
              <Text style={st.link}>Voltar para os chats</Text>
            </Pressable>
          </View>
        </View>
      </View>
    )

  const handover = handoverOf(state)
  const queue = live?.queues[sid] ?? []

  return (
    <View style={[st.root, { paddingTop: insets.top }]} testID="screen-chat">
      {header}
      <View style={st.sheet}>
        {sessions.length > 1 ? (
          <SessionTabBar
            tabs={tabs}
            currentId={view?.session.id ?? null}
            busy={sessionBusy}
            onOpen={onOpenSession}
            onToggleOld={setOldTabs}
          />
        ) : null}
        <KeyboardAvoidingView
          behavior="padding"
          // o quadro dela é medido dentro da folha: a folha começa abaixo da barra de status e do
          // cabeçalho
          keyboardVerticalOffset={insets.top + HEADER_HEIGHT}
          style={{ flex: 1 }}
        >
          {view && ctx ? (
            <RowCtx.Provider value={ctx}>
              <FlashList
                key={view.session.id}
                ref={list}
                data={mw.data}
                keyExtractor={(r) => r.key}
                getItemType={(r) => r.type}
                extraData={listExtra}
                initialScrollIndex={mw.data.length ? mw.data.length - 1 : undefined}
                {...mw.listProps}
                ListHeaderComponent={olderHeader}
                ListEmptyComponent={
                  <View style={st.center}>
                    <Text style={st.goneText}>
                      {partial ? 'Carregando o fim da conversa…' : 'Nenhuma mensagem nesta sessão.'}
                    </Text>
                  </View>
                }
                renderItem={({ item }) => (
                  <MessageRow
                    row={item}
                    onToggleOld={() => setShowOld((v) => !v)}
                    rail={links.get(item.key)}
                  />
                )}
              />
            </RowCtx.Provider>
          ) : (
            <View style={st.center}>
              <Text style={st.goneText}>Nenhuma mensagem ainda.</Text>
            </View>
          )}
          {!mw.atBottom ? (
            <Pressable
              style={({ pressed }) => [st.toBottom, pressed && { backgroundColor: colors.active }]}
              onPress={mw.toEnd}
              accessibilityLabel="Ir para o fim"
              testID="scroll-to-bottom"
            >
              <Ionicons name="arrow-down" size={20} color={colors.fg} />
            </Pressable>
          ) : null}
          <View style={st.footer}>
            {view?.localOverride ? (
              <View style={st.footRow} testID="local-version-note">
                <Ionicons name="git-branch-outline" size={16} color={colors.accentStrong} />
                <Text style={st.footText} numberOfLines={2}>
                  Vendo outra versão só neste aparelho.
                </Text>
                <Pressable onPress={() => setLocalSel(null)} hitSlop={8}>
                  <Text style={st.footLink}>Voltar à atual</Text>
                </Pressable>
              </View>
            ) : null}
            {selfDiverged ? (
              <DivergencePanel
                chatId={id}
                state={state}
                showOnline={showOnline}
                onShowOnline={setShowOnline}
                onDetails={setDivDetails}
              />
            ) : !active ? (
              <HostStateBanner
                chatId={id}
                mode={mode}
                state={state}
                localTools={localWarn}
                onTakeover={() => setTakeover(true)}
                blocked={partial ? INCOMPLETE_HOST_TEXT : null}
              />
            ) : null}
            {local && !connected ? (
              <Strip icon="cloud-offline-outline" tone="accent" testID="strip-local-offline">
                {busy
                  ? 'Sem conexão: o turno termina neste celular e sobe quando a conexão voltar.'
                  : 'Sem conexão com o servidor: o que rodou aqui sobe quando a conexão voltar; novos turnos esperam a conexão.'}
              </Strip>
            ) : null}
            {remoteOn && handover ? (
              <Strip icon="swap-horizontal-outline" tone="accent" testID="strip-handover">
                {handover.to_name} vai assumir este chat{' '}
                {handover.mode === 'force' ? 'agora' : 'ao fim do turno'}.
              </Strip>
            ) : null}
            {active && busySubs.length ? (
              <Strip
                icon="git-network-outline"
                tone="accent"
                testID="strip-subagents"
                action={
                  <Pressable
                    onPress={() => setConfirmStopSubs(true)}
                    hitSlop={8}
                    testID="stop-subagents"
                  >
                    <Text style={st.footLink}>Parar</Text>
                  </Pressable>
                }
              >
                {busySubs.length === 1
                  ? `Subagente “${sessionLabel(busySubs[0])}” rodando`
                  : `${busySubs.length} subagentes rodando`}
              </Strip>
            ) : null}
            {active && sessionError && sessionError !== dismissedError ? (
              <Strip
                icon="alert-circle-outline"
                tone="danger"
                testID="strip-error"
                action={
                  <Pressable onPress={() => setDismissedError(sessionError)} hitSlop={8}>
                    <Ionicons name="close" size={18} color={colors.subtle} />
                  </Pressable>
                }
              >
                {sessionError}
              </Strip>
            ) : null}
            {active && question ? (
              <QuestionPanel
                key={question.id}
                request={question}
                onAnswer={(answers) => run(() => driver.answer(id, question.id, answers))}
                onCancel={() => run(() => driver.cancelQuestion(id, question.id))}
              />
            ) : null}
            {active && !question && retry ? (
              <RetryPanel
                request={retry}
                onDecide={(a) => run(() => driver.retry(id, retry.id, a))}
              />
            ) : null}
            {active && !question && !retry ? (
              <ApprovalPanel
                approvals={live?.approvals ?? []}
                sessions={sessions}
                viewSessionId={sid}
                onDecide={decideApproval}
                onOpenSession={onOpenSession}
              />
            ) : null}
            {loaded.broken ? (
              <Text style={st.broken}>
                {loaded.broken}{' '}
                {loaded.broken === 1
                  ? 'registro não pôde ser decifrado'
                  : 'registros não puderam ser decifrados'}{' '}
                e não aparece{loaded.broken === 1 ? '' : 'm'}.
              </Text>
            ) : null}
            {/* o composer fica sempre na mesma posição (o rascunho e os anexos sobrevivem a uma
              queda da conexão — ex.: voltar do seletor de fotos — e ao questionário/retry); ele e
              a barra da chamada vão de ponta a ponta e descem até a borda da tela */}
            {callHere ? (
              <View style={st.edge}>
                <CallDock />
              </View>
            ) : null}
            {(active || mode === 'offline') && !callHere ? (
              <View style={active && (question || retry) ? st.hidden : st.edge}>
                <RemoteComposer
                  busy={active && busy}
                  statusText={active ? statusText : 'Reconectando…'}
                  hostName={local ? 'este celular' : hostName}
                  queue={active ? queue : []}
                  skills={local ? [] : (live?.skills ?? [])}
                  placeholder={
                    view?.session.depth
                      ? 'Mensagem ao subagente…'
                      : local
                        ? 'Mensagem…'
                        : `Mensagem para ${hostName}…`
                  }
                  disabled={
                    !active
                      ? 'Sem conexão — reconectando…'
                      : local && !connected && !busy
                        ? 'Sem conexão — novos turnos esperam o servidor'
                        : localBlocked
                  }
                  onSend={send}
                  voiceConfig={loaded?.chat.config as Record<string, unknown> | undefined}
                  openFile={remoteOn ? openFileSel : null}
                  onClearOpenFile={() => openFileStore.clear(id)}
                  files={remoteOn ? hostFiles : null}
                  subagent={view?.session.depth ? sessionLabel(view.session) : null}
                  onStop={() => run(() => driver.stop(id, sid))}
                  onQueueForce={(qid) => run(() => driver.queueForce(id, sid, qid))}
                  onQueueRemove={(qid) => run(() => driver.queueRemove(id, sid, qid))}
                />
              </View>
            ) : null}
          </View>
          {/* sem o composer embaixo (questionário/retry/sem conexão): 8 px + o recuo inferior */}
          {edgeBar ? null : <BottomInset extra={spacing.sm} />}
        </KeyboardAvoidingView>
      </View>
      <ConfirmDialog
        visible={!!callBlock}
        title="Chamada de voz indisponível"
        message={callBlock ?? ''}
        confirmLabel="Abrir Configurações → Voz"
        onClose={() => setCallBlock(null)}
        onConfirm={() => {
          setCallBlock(null)
          router.push('/settings/voice')
        }}
      />
      <MessageActionsSheet
        msg={actionMsg}
        depth={view?.session.depth ?? 0}
        canAct={canAct}
        canRegenerate={!!actionMsg && regen.has(actionMsg.id) && view?.session.depth === 0}
        trailingError={!!actionMsg && trailingError === actionMsg.id}
        versionNote={view?.partial ? PARTIAL_VERSION_NOTE : null}
        onClose={() => setActionMsg(null)}
        h={handlers}
        deleteRequest={deleteMsg}
        onDeleteRequestDone={() => setDeleteMsg(null)}
      />
      <Sheet visible={menu} onClose={() => setMenu(false)} title={title} testID="chat-menu-sheet">
        <SheetItem
          icon="create-outline"
          label="Renomear"
          onPress={() => {
            setMenu(false)
            setRenaming(true)
          }}
          testID="chat-action-rename"
        />
        <SheetItem
          icon="options-outline"
          label="Configurações do chat…"
          detail={
            chatCfg?.presetId
              ? 'Persona, modelo, prompt, tools e memória — o que segue a persona e o que é deste chat.'
              : 'Persona, modelo, prompt, tools e memória deste chat.'
          }
          onPress={() => {
            setMenu(false)
            router.push({ pathname: '/chat-config/[id]', params: { id } })
          }}
          testID="chat-action-config"
        />
        {localOnlyChat && !host.localOnly ? (
          <SheetItem
            icon="cloud-upload-outline"
            label="Salvar online"
            detail="Sobe o histórico cifrado e passa a sincronizar com os seus dispositivos."
            onPress={() => {
              setMenu(false)
              setSavingOnline(true)
            }}
            testID="chat-action-save-online"
          />
        ) : null}
        {state?.host ? (
          <SheetItem
            icon={state.pinned ? 'lock-open-outline' : 'lock-closed-outline'}
            label={state.pinned ? 'Desafixar host' : `Fixar host (${state.host.name})`}
            detail="Com o host fixado, assumir o chat em outro aparelho pede confirmação extra."
            disabled={mode === 'offline'}
            onPress={() => {
              setMenu(false)
              const pinned = !state.pinned
              void run(
                () => remote.setPinned(id, pinned),
                pinned ? 'Host fixado' : 'Host desafixado'
              )
            }}
            testID="chat-action-pin"
          />
        ) : null}
        {remoteOn || mode === 'host-offline' ? (
          <SheetItem
            icon="phone-portrait-outline"
            label="Executar neste dispositivo"
            detail={
              partial
                ? INCOMPLETE_HOST_TEXT
                : `O chat passa a rodar neste celular (sai do ${hostName}).`
            }
            disabled={partial}
            onPress={() => {
              setMenu(false)
              setTakeover(true)
            }}
            testID="chat-action-takeover"
          />
        ) : null}
        {local ? (
          <>
            <SheetItem
              icon="layers-outline"
              label="Compactar conversa…"
              detail={
                partial
                  ? INCOMPLETE_HOST_TEXT
                  : 'Resumo do histórico, contexto usado e compactação automática.'
              }
              disabled={partial}
              onPress={() => {
                setMenu(false)
                setCompactSheet(true)
              }}
              testID="chat-action-compact"
            />
            <SheetItem
              icon="call-outline"
              label="Chamada de voz…"
              detail="Modelo, prompt, preâmbulos, tags de voz e tools da chamada neste chat."
              onPress={() => {
                setMenu(false)
                setVoiceSheet(true)
              }}
              testID="chat-action-voice"
            />
            <SheetItem
              icon="bookmarks-outline"
              label="Memória…"
              detail={
                memCfg.enabled
                  ? `${memCfg.collections.length} coleç${memCfg.collections.length === 1 ? 'ão ativa' : 'ões ativas'}`
                  : 'Desligada neste chat'
              }
              onPress={() => {
                setMenu(false)
                setMemorySheet(true)
              }}
              testID="chat-action-memory-config"
            />
            {canExtract ? (
              <SheetItem
                icon="sparkles-outline"
                label="Extrair memórias agora"
                onPress={() => {
                  setMenu(false)
                  void run(() => driver.extractMemory(id, sid), 'Memórias extraídas')
                }}
                testID="chat-action-memory"
              />
            ) : null}
            {titleOn ? (
              <SheetItem
                icon="text-outline"
                label="Gerar título"
                detail="Com o modelo do título (Configurações → Novos chats)."
                onPress={() => {
                  setMenu(false)
                  void run(() => hostStack.runner.generateTitle(id), 'Título gerado')
                }}
                testID="chat-action-title"
              />
            ) : null}
            <SheetItem
              icon="stop-circle-outline"
              label="Parar subagentes"
              disabled={!busySubs.length}
              onPress={() => {
                setMenu(false)
                setConfirmStopSubs(true)
              }}
              testID="chat-action-stop-subagents"
            />
          </>
        ) : null}
        {remoteOn ? (
          <>
            <SheetItem
              icon="folder-open-outline"
              label="Arquivos do host"
              detail={`Navegar e ler arquivos no ${hostName} (somente leitura).`}
              onPress={() => {
                setMenu(false)
                router.push({ pathname: '/files/[chat]', params: { chat: id, path: '' } })
              }}
              testID="chat-action-files"
            />
            {live?.processes.length ? (
              <SheetItem
                icon="pulse-outline"
                label={`Processos (${live.processes.length})`}
                onPress={() => {
                  setMenu(false)
                  setProcesses(true)
                }}
                testID="chat-action-processes"
              />
            ) : null}
            <SheetItem
              icon="layers-outline"
              label="Compactar conversa"
              detail="Resume o histórico no host para liberar contexto."
              onPress={() => {
                setMenu(false)
                void run(() => remote.compact(id, sid), 'Compactação pedida ao host')
              }}
              testID="chat-action-compact"
            />
            <SheetItem
              icon="bookmarks-outline"
              label="Extrair memórias agora"
              onPress={() => {
                setMenu(false)
                void run(() => remote.extractMemory(id, sid), 'Extração iniciada no host')
              }}
              testID="chat-action-memory"
            />
            <SheetItem
              icon="stop-circle-outline"
              label="Parar subagentes"
              disabled={!busySubs.length}
              onPress={() => {
                setMenu(false)
                setConfirmStopSubs(true)
              }}
              testID="chat-action-stop-subagents"
            />
          </>
        ) : null}
        <SheetItem
          icon="trash-outline"
          label="Apagar chat"
          danger
          onPress={() => {
            setMenu(false)
            setDeleting(true)
          }}
          testID="chat-action-delete"
        />
      </Sheet>
      <Sheet
        visible={processes}
        onClose={() => setProcesses(false)}
        title="Processos no host"
        subtitle="Somente leitura — os logs completos ficam no host."
      >
        <View style={st.group}>
          {(live?.processes ?? []).map((p, i) => (
            <View key={p.id} style={st.proc} testID="process-row">
              {i > 0 ? <View style={st.procSep} /> : null}
              <View style={st.procHead}>
                <View
                  style={[
                    st.procDot,
                    { backgroundColor: p.status === 'running' ? colors.success : colors.faint }
                  ]}
                />
                <Text style={st.procName} numberOfLines={1}>
                  {p.id} · {p.name || p.command}
                </Text>
                <Text style={st.procMeta}>
                  {p.status === 'running'
                    ? 'rodando'
                    : `saiu${p.exitCode != null ? ` (${p.exitCode})` : p.signal ? ` (${p.signal})` : ''}`}
                </Text>
              </View>
              <Text style={st.procCmd} numberOfLines={2}>
                {p.command}
              </Text>
              {p.lastLine ? (
                <Text style={st.procLine} numberOfLines={2}>
                  {p.lastLine}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      </Sheet>
      <ConfirmDialog
        visible={confirmStopSubs}
        title="Parar subagentes?"
        message={
          local
            ? 'Os subagentes deste chat param agora; os parciais ficam salvos e o resultado chega como mensagem.'
            : 'Os subagentes em segundo plano deste chat param no host; os parciais ficam salvos.'
        }
        confirmLabel="Parar"
        destructive
        onClose={() => setConfirmStopSubs(false)}
        onConfirm={() => {
          setConfirmStopSubs(false)
          void run(() => driver.stopSubagents(id), 'Subagentes parados')
        }}
      />
      {local && sid ? (
        <>
          <ChatVoiceSheet chatId={id} visible={voiceSheet} onClose={() => setVoiceSheet(false)} />
          <MemorySheet
            chatId={id}
            sessionId={view?.session.depth === 0 ? sid : (loaded?.chat.mainSessionId ?? sid)}
            visible={memorySheet}
            onClose={() => setMemorySheet(false)}
          />
          <CompactSheet
            chatId={id}
            sessionId={loaded?.chat.mainSessionId || sid}
            visible={compactSheet}
            busy={busy}
            onClose={() => setCompactSheet(false)}
            onCompact={() => {
              setCompactSheet(false)
              void run(
                () => driver.compact(id, loaded?.chat.mainSessionId || sid),
                busy ? 'Compactação agendada para o próximo passo' : 'Compactando…'
              )
            }}
          />
        </>
      ) : null}
      <ConfirmDialog
        visible={takeover}
        title="Executar neste dispositivo?"
        // §8.9: chat com ferramentas locais que já rodou num computador (hostCwd) → aviso forte
        // (elas ficam desligadas enquanto o celular for o host — §4.3.6) e confirmação explícita;
        // sem hostCwd elas nunca rodaram e a troca é livre
        warning={localWarn ? localToolsTakeoverText(chatHostCwd, state?.host?.name) : null}
        message={
          state?.pinned
            ? `O host deste chat está fixado no ${hostName}. Executar aqui mesmo assim? O chat passa a rodar neste celular${remoteOn ? ` quando o ${hostName} terminar o turno atual` : ''}.`
            : `O chat passa a rodar neste celular${remoteOn ? ` quando o ${hostName} terminar o turno atual` : ''}.${localTools ? '' : ' Ele não usa ferramentas locais.'}`
        }
        confirmLabel={state?.pinned ? 'Executar aqui mesmo assim' : 'Executar aqui'}
        busy={takingOver}
        onClose={() => setTakeover(false)}
        onConfirm={() => {
          setTakingOver(true)
          host
            .takeover(id, { mode: 'next_turn', confirmPinned: !!state?.pinned })
            .then((r) =>
              toast(
                r === 'granted'
                  ? 'Este celular agora executa o chat.'
                  : `Aguardando ${hostName} terminar o turno…`
              )
            )
            .catch((e: unknown) =>
              toast(e instanceof HostError ? e.message : describeError(e), 'danger')
            )
            .finally(() => {
              setTakingOver(false)
              setTakeover(false)
            })
        }}
      />
      <ConfirmDialog
        visible={savingOnline}
        title="Salvar online?"
        message={`O histórico inteiro (${store.messageCount(id)} mensagens e os anexos) vai para o servidor, cifrado, e o chat passa a sincronizar com os seus dispositivos.`}
        confirmLabel="Salvar online"
        onClose={() => setSavingOnline(false)}
        onConfirm={() => {
          setSavingOnline(false)
          try {
            hostStack.saveOnline(id)
            toast(connected ? 'Salvando online…' : 'Vai subir quando a conexão voltar.')
          } catch (e) {
            toast(describeError(e), 'danger')
          }
        }}
      />
      {renaming ? (
        <RenameDialog
          initial={loaded.chat.title}
          onClose={() => setRenaming(false)}
          onSave={(t) => chatActions.rename(id, t)}
        />
      ) : null}
      <ConfirmDialog
        visible={deleting}
        title="Apagar chat?"
        message={
          host.localOnlyChat(id)
            ? `“${title}” será apagado deste celular, com todas as mensagens. Não dá para desfazer.`
            : `“${title}” será apagado em todos os seus dispositivos, com todas as mensagens. Não dá para desfazer.`
        }
        confirmLabel="Apagar"
        destructive
        busy={busyDelete}
        onClose={() => setDeleting(false)}
        onConfirm={() => {
          setBusyDelete(true)
          chatActions
            .remove(id)
            .then(() => {
              toast('Chat apagado')
              router.back()
            })
            .catch((e: unknown) => toast(describeError(e), 'danger'))
            .finally(() => {
              setBusyDelete(false)
              setDeleting(false)
            })
        }}
      />
    </View>
  )
}

/** Altura do cabeçalho na moldura (DESIGN §4). */
const HEADER_HEIGHT = 56

const useStyles = makeStyles((c) => ({
  // moldura (barra de status + cabeçalho) e a folha da conversa (DESIGN §4, = ui/Screen.tsx)
  root: { flex: 1, backgroundColor: c.frame },
  sheet: {
    flex: 1,
    backgroundColor: c.bg,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden'
  },
  header: {
    height: HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm
  },
  back: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center'
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headText: { flex: 1, gap: 1, paddingHorizontal: spacing.xs },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  title: { color: c.fg, fontSize: 17, lineHeight: 22, fontWeight: '600' },
  titleWithSub: { fontSize: 16, lineHeight: 21 },
  sub: { color: c.subtle, fontSize: 13, lineHeight: 17 },
  localBadge: { color: c.subtle, fontSize: 13, lineHeight: 17, flexShrink: 1 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    padding: spacing.xxl
  },
  goneTile: {
    width: 56,
    height: 56,
    borderRadius: radius.lg,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xs
  },
  goneTitle: { color: c.fg, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  goneText: { color: c.muted, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  goneBtn: { marginTop: spacing.sm, padding: 10 },
  link: { color: c.accentStrong, fontSize: 15, fontWeight: '500' },
  // flutua sobre a conversa: elevado + sombra leve
  toBottom: {
    alignSelf: 'center',
    width: 40,
    height: 40,
    marginTop: -48,
    marginBottom: spacing.sm,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    backgroundColor: c.elevated,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3
  },
  // pilha acima do composer + o composer, na própria folha (sem faixa nem borda)
  footer: { paddingHorizontal: spacing.sm, paddingTop: spacing.xs, gap: spacing.sm },
  // composer / barra da chamada: de ponta a ponta (sai do recuo de 8 do pé)
  edge: { marginHorizontal: -spacing.sm },
  footRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm
  },
  footText: { flex: 1, color: c.subtle, fontSize: 13, lineHeight: 18 },
  footLink: { color: c.accentStrong, fontSize: 14, fontWeight: '500' },
  broken: { color: c.warning, fontSize: 12, lineHeight: 16, paddingHorizontal: spacing.sm },
  hidden: { display: 'none' },
  // processos: um grupo com uma linha por processo, separadores recuados
  group: { backgroundColor: c.surface, borderRadius: radius.lg, overflow: 'hidden' },
  proc: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: 4 },
  procSep: {
    position: 'absolute',
    top: 0,
    left: spacing.lg,
    right: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.border
  },
  procHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  procDot: { width: 8, height: 8, borderRadius: 4 },
  procName: { flex: 1, color: c.fg, fontSize: 15, fontWeight: '500' },
  procMeta: { color: c.subtle, fontSize: 12 },
  procCmd: { color: c.muted, fontFamily: font.mono, fontSize: 12.5, lineHeight: 18 },
  procLine: { color: c.faint, fontFamily: font.mono, fontSize: 12, lineHeight: 17 }
}))
