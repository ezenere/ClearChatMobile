// Chat só ao vivo de outro dispositivo (SYNC_PROTOCOL.md §23.5–§23.7, §23.10): aparece na seção
// do host (ícone + nome) enquanto o app do host está aberto, conectado e desbloqueado. O histórico vem
// do host sob demanda e fica SÓ EM MEMÓRIA (nada no banco, em arquivos, no cache de imagens nem no
// índice de busca); as atualizações vêm pelo stream (`rec`). Controle remoto completo: enviar (com
// anexos mandados ao host por `attach.put`), fila, ⚡, parar, aprovações, perguntas, retry, versões,
// editar/apagar mensagens, compactar, extrair memórias, parar subagentes, arquivos do host e
// `chat.update` (renomear / trocar o modelo). Não existe aqui: apagar, converter, "Executar neste
// dispositivo" (só no host, §23.9).
import Ionicons from '@expo/vector-icons/Ionicons'
import { FlashList, type FlashListRef } from '@shopify/flash-list'
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { ApprovalItemDecision } from '@shared/approvalPolicy'
import { providerKind } from '@shared/providerKinds'
import type { ApiMessage, ApprovalRequest, Session, StoredMessage } from '@shared/types'
import { regenerateTargets, trailingErrorId } from '@vendor/renderer/branchView'
import { describeError } from '@/account/errors'
import { toolLabel } from '@/agent/toolLabels'
import { ChatAvatar, RenameDialog } from '@/chat/ChatBits'
import { MessageRow, RowCtx, type RowContext, type RowLive } from '@/chat/MessageRow'
import { lastTypedKey } from '@/chat/follow'
import { railPlanWindow } from '@/chat/rail'
import { useMessageWindow } from '@/chat/useMessageWindow'
import { useOlderHeader } from '@/chat/OlderHeader'
import { SessionTabBar } from '@/chat/SessionTabBar'
import { sessionActivity, sessionTabs } from '@/chat/sessionTabs'
import { useModelLabel } from '@/chat/useModelLabel'
import { warmModelNames } from '@/agent/providers'
import { openHostPath } from '@/chat/chatPaths'
import { draftThinking } from '@/chat/reasoningUi'
import { openFileStore, useOpenFileSelection } from '@/chat/openFileStore'
import { RemoteComposer, type ComposerAttach, type SendInput } from '@/chat/remote/Composer'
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
import { AttachmentSourceCtx, engine, store, useNow } from '@/data/react'
import { hostStack } from '@/host/react'
import { liveAttachmentSource } from '@/live/attachSource'
import { liveTempFile } from '@/live/native'
import { live, useLiveChat, useLiveNotices } from '@/live/react'
import { LiveService, type LiveNotice } from '@/live/service'
import { activityOf, liveActivity } from '@/chat/activity'
import { BUSY_STATUS, liveStatus } from '@/remote/mirror'
import { remote } from '@/remote/react'
import { setOpenChat } from '@/push/task'
import { useHostEnv, useHostModels } from '@/remote/hostEnvReact'
import { pickerPlan, providerChoices } from '@/remote/hostEnvUi'
import { ModelPicker } from '@/settings/ModelPicker'
import { Button, IconButton } from '@/ui/Button'
import { ConfirmDialog } from '@/ui/Dialog'
import { BottomInset } from '@/ui/BottomBar'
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

type Gone = { reason: string; hostName: string; title: string } | null

export default function LiveChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const toast = useToast()
  const st = useStyles()
  const theme = useTheme()
  const { colors } = theme
  const lc = useLiveChat(id)
  const entry = lc.entry
  const loaded = lc.loaded
  const rv = useSyncExternalStore(remote.subscribe, remote.getVersion)
  // `rv`/`entry` são os gatilhos de releitura (o React Compiler memoiza chamadas a objetos externos)
  const mode = useMemo(() => remote.mode(id), [id, rv, lc]) // eslint-disable-line react-hooks/exhaustive-deps
  const liveView = useMemo(() => remote.view(id), [id, rv]) // eslint-disable-line react-hooks/exhaustive-deps
  const [gone, setGone] = useState<Gone>(null)
  const [savedOnline, setSavedOnline] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [localSel, setLocalSel] = useState<LocalSel | null>(null)
  const [showOld, setShowOld] = useState(true)
  /** "Mais antigos" das abas aberto/fechado à mão (null = aberto só com a aba aberta lá). */
  const [oldTabs, setOldTabs] = useState<boolean | null>(null)
  const [menu, setMenu] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [modelPicker, setModelPicker] = useState(false)
  const [pickProvider, setPickProvider] = useState('')
  const [sending, setSending] = useState<SendingItem[]>([])
  const [actionMsg, setActionMsg] = useState<StoredMessage | null>(null)
  /** "Apagar" no passo aberto do trilho: a confirmação da folha de ações. */
  const [deleteMsg, setDeleteMsg] = useState<StoredMessage | null>(null)
  const [processes, setProcesses] = useState(false)
  const [confirmStopSubs, setConfirmStopSubs] = useState(false)
  const [dismissedError, setDismissedError] = useState<string | null>(null)
  const list = useRef<FlashListRef<Row>>(null)
  const now = useNow()

  // §22.7: com o chat aberto, os avisos dele não aparecem
  useFocusEffect(
    useCallback(() => {
      setOpenChat(id)
      return () => setOpenChat(null)
    }, [id])
  )

  // fonte dos anexos: o host, por attach.get, para a memória (§23.7)
  const source = useMemo(
    () => liveAttachmentSource({ live, chatId: id, temp: (n, b) => liveTempFile(n, b).uri }),
    [id]
  )

  useLiveNotices(
    useCallback(
      (n: LiveNotice) => {
        if (n.chatId !== id) return
        if (n.kind === 'restarted') {
          toast(`${n.chatId ? 'O host reiniciou' : ''} — recarregando o chat.`, 'info')
          return
        }
        if (n.reason === 'saved_online') setSavedOnline(true)
        else setGone({ reason: n.reason, hostName: n.hostName, title: n.title })
      },
      [id, toast]
    )
  )

  // virou chat online (§23.8.5): abre o chat comum quando o registro chegar
  useEffect(() => {
    if (!savedOnline) return
    const go = () => {
      if (!store.getPlain('chat', id)) return false
      router.replace({ pathname: '/chat/[id]', params: { id } })
      return true
    }
    if (go()) return
    const off = engine.subscribe(() => void go())
    const t = setTimeout(() => void engine.sync(), 1500)
    return () => {
      off()
      clearTimeout(t)
    }
  }, [savedOnline, id, router])

  const hostName = entry?.host.name ?? gone?.hostName ?? 'o host'
  const sessions = useMemo(() => {
    const all = loaded?.sessions ?? []
    if (!liveView) return all
    return all.map((s) =>
      liveView.branchSel[s.id] ? { ...s, branchSel: liveView.branchSel[s.id] } : s
    )
  }, [loaded, liveView])
  const session = useMemo(() => {
    if (!loaded) return null
    return (
      sessions.find((s) => s.id === sessionId) ??
      sessions.find((s) => s.id === mainSession(loaded)?.id) ??
      null
    )
  }, [loaded, sessions, sessionId])
  // mensagens mais novas primeiro (1.22.0, §23.5 passo 2): a sessão aparece com a 1ª página e as
  // anteriores chegam em segundo plano — até lá, histórico parcial (sem seletor nem ações de versão)
  const sload = session ? lc.sessions.get(session.id) : undefined
  const partial = !!sload && !sload.complete
  const view = useMemo(
    () =>
      loaded && session
        ? buildSessionView({ ...loaded, sessions }, session, localSel, showOld, partial)
        : null,
    [loaded, sessions, session, localSel, showOld, partial]
  )
  const sid = view?.session.id ?? ''
  const status = session ? liveStatus(session, liveView, entry?.running ?? false) : 'idle'
  const busy = BUSY_STATUS.has(status)
  const hostRunning = entry?.running ?? false
  const sessionBusy = useCallback(
    (s: Session) => BUSY_STATUS.has(liveStatus(s, liveView, hostRunning)),
    [liveView, hostRunning]
  )
  // abas: a principal, os subagentes do mais recente ao mais antigo (a última mensagem do histórico
  // em memória — da sessão e dos descendentes —, senão a criação) e os parados há mais de 24 h em
  // "Mais antigos"
  const activityBySession = useMemo(
    () => (loaded ? sessionActivity(loaded.messages) : {}),
    [loaded]
  )
  const tabs = useMemo(
    () => sessionTabs(sessions, activityBySession, now, sessionBusy, session?.id ?? null, oldTabs),
    [sessions, activityBySession, now, sessionBusy, session, oldTabs]
  )
  // as sessões vêm inteiras na abertura (§23.5): um `subSessionId` fora delas foi apagado (1.25.0)
  const sessionIds = useMemo(() => new Set(sessions.map((s) => s.id)), [sessions])
  const sessionGone = useCallback((x: string) => !sessionIds.has(x), [sessionIds])
  // saiu da lista e voltou (o host reabriu o app): a tela volta sozinha
  const goneNow = !!gone && !entry
  const active = mode === 'remote' && !!entry && !goneNow

  // subsessão aberta: carrega as mensagens dela sob demanda (§23.5.2)
  useEffect(() => {
    if (view && view.session.depth > 0) live.ensureSession(id, view.session.id)
  }, [id, view])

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
      if (active && view.session.depth === 0 && !busy) {
        void run(() => remote.selectBranch(id, msgId))
        return
      }
      if (active && busy && view.session.depth === 0)
        toast('Espere o agente terminar para trocar de versão — mostrando só aqui.', 'info')
      setLocalSel(localSelectFor(view, { ...loaded, sessions }, msgId))
    },
    [loaded, view, active, busy, run, id, sessions, toast]
  )
  const onOpenSession = useCallback((s: string) => {
    setSessionId(s)
    setLocalSel(null)
  }, [])
  // ---------------- arquivos do host citados (protocolo 1.13.0) ----------------

  /** Os arquivos do host estão ao alcance (o mesmo critério do botão "Arquivos do host"). */
  const hostFilesOn = active && !!entry?.info.hostCwd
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
  const openFileSel = useOpenFileSelection(id)
  // sair da conversa fecha o "painel": a seleção não vale mais
  useEffect(() => () => openFileStore.clear(id), [id])

  const chatTitleOf = useCallback((cid: string) => {
    const e = live.entry(cid)
    if (e) return chatTitle(e.info.title)
    const p = store.getPlain('chat', cid)
    return p ? chatTitle(typeof p.title === 'string' ? p.title : '') : null
  }, [])

  const rowLive = useMemo<RowLive>(() => {
    const awaiting: Record<string, 'approval' | 'question'> = {}
    for (const a of liveView?.approvals ?? [])
      if (a.sessionId === sid) awaiting[a.toolCallId] = 'approval'
    for (const q of liveView?.questions ?? [])
      if (q.sessionId === sid) awaiting[q.toolCallId] = 'question'
    return {
      tools: liveView?.tools[sid] ?? {},
      awaiting,
      onSmartOverride: active
        ? (messageId: string) => void run(() => remote.smartOverride(id, messageId), 'Liberado')
        : undefined,
      onLongPress: (m: StoredMessage) => setActionMsg(m),
      onDelete: (m: StoredMessage) => setDeleteMsg(m)
    }
  }, [active, liveView, sid, run, id])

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
            ...(hostFilesOn ? { onOpenPath: openPath } : {}),
            sessionGone
          }
        : null,
    [
      view,
      now,
      onSelectBranch,
      onOpenSession,
      chatTitleOf,
      rowLive,
      hostFilesOn,
      openPath,
      sessionGone
    ]
  )
  // a lista redesenha as células na troca de tema (DESIGN §2.1)

  const draft = liveView?.drafts[sid] ?? null
  const clock = liveView?.reasoningClocks[sid]
  // janela de mensagens (= desktop): só as últimas linhas vão para a lista; o resto monta ao rolar.
  // Ela se fixa com a 1ª página da sessão (o fim da conversa); as anteriores entram acima, fora dela.
  const windowReady = !!view && lc.phase !== 'loading' && lc.sessions.has(view.session.id)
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
  // a rolagem acompanha a resposta e o envio leva a sua mensagem ao topo (src/chat/follow.ts)
  const mw = useMessageWindow(
    sid,
    view?.rows ?? NO_ROWS,
    view?.hiddenRows ?? 0,
    windowReady,
    list,
    tail
  )
  const attached = mw.r.attached
  const onSent = mw.sent
  const olderRetry = useCallback(() => live.retryOlder(id, sid), [id, sid])
  // "Carregando as mensagens anteriores…" no topo da lista (altura fixa: ver OlderHeader)
  const olderHeader = useOlderHeader(
    sid,
    partial,
    mw.r.start === 0,
    sload?.error ?? null,
    olderRetry
  )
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

  const attach = useMemo<ComposerAttach>(
    () => ({
      ephemeral: true,
      checkLimits: (l) => LiveService.checkLimits(l),
      start: async (data, name, mime, onProgress) => {
        const up = await live.upload(id, data, name, mime, onProgress)
        return {
          file: up.file,
          kind: up.kind,
          size: up.size,
          name: up.name,
          done: up.handle.done,
          cancel: up.handle.cancel
        }
      }
    }),
    [id]
  )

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
        const r = await remote.send(
          id,
          sid,
          input.text,
          input.attachments.map((a) => a.info),
          input.skills,
          input.force && busy,
          // arquivo selecionado (1.13.0) e marca do texto ditado (1.28.0, `meta.voice`)
          input.openFile || input.voice
            ? {
                ...(input.openFile ? { openFile: input.openFile } : {}),
                ...(input.voice ? { voice: input.voice } : {})
              }
            : undefined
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
    [id, sid, busy, toast, onSent, typedKey]
  )

  const handlers = useMemo<MessageActionHandlers>(
    () => ({
      editInPlace: (m: StoredMessage, message: ApiMessage) =>
        run(() => remote.editMessage(id, m.id, message), 'Mensagem editada'),
      editBranch: (m: StoredMessage, message: ApiMessage) =>
        run(() => remote.editBranch(id, m.id, message)),
      remove: (m: StoredMessage) => run(() => remote.deleteMessage(id, m.id), 'Mensagem apagada'),
      regenerate: (m: StoredMessage) =>
        run(() => remote.regenerate(id, m.sessionId, m.meta.kind === 'error' ? undefined : m.id)),
      compactRetry: () => run(() => remote.compact(id, sid, { retry: true }))
    }),
    [run, id, sid]
  )

  const decideApproval = useCallback(
    (req: ApprovalRequest, decision: 'allow' | 'deny', items?: ApprovalItemDecision[]) =>
      run(() => remote.approve(id, req.id, decision, items)),
    [run, id]
  )

  // ---- modelo (chat.update) ----
  const providers = useMemo(
    () => hostStack.providers().filter((p) => providerKind(p) !== 'elevenlabs'),
    []
  )
  const cfg = (loaded?.chat.config ?? {}) as {
    providerId?: unknown
    model?: unknown
    mcpEnvironment?: unknown
  }
  // ambiente MCP (§25.4): ninguém conversa nele — sem composer, modelo nem configurações do chat
  const environment = !!cfg.mcpEnvironment
  const curProvider = typeof cfg.providerId === 'string' ? cfg.providerId : ''
  const curModel = typeof cfg.model === 'string' ? cfg.model : ''
  const pickPid = pickProvider || curProvider
  // o seletor mostra os provedores e os modelos DO HOST (1.28.0, §8.6): `host.env` e `models.list`
  // ao abrir (host celular/antigo: a dedução pela plataforma e as listas de API deste aparelho)
  const pickEnv = useHostEnv(id, modelPicker)
  const pickModels = useHostModels(id, modelPicker ? pickPid : null, modelPicker)
  const pickChoices = providerChoices({
    providers,
    env: pickEnv?.env ?? null,
    current: curProvider || null,
    host: hostName
  })
  const pickPlan = pickerPlan({
    choices: pickChoices,
    pid: pickPid,
    models: pickModels,
    envNote: pickEnv?.note ?? null
  })
  // o modelo pelo nome (1.21.0): o do anúncio do host, senão a lista deste aparelho
  const curModelName = useModelLabel(
    curModel,
    entry?.info.model.model === curModel ? entry?.info.model.modelName : null,
    curProvider
  )
  const curProviderName = providers.find((p) => p.id === curProvider)?.name ?? null
  useEffect(
    () => warmModelNames(providers.find((p) => p.id === curProvider)),
    [providers, curProvider]
  )

  // ---------------- estado derivado ----------------

  const busySubs = sessions.filter(
    (s) => s.depth > 0 && BUSY_STATUS.has(liveStatus(s, liveView, entry?.running ?? false))
  )
  const question = liveView?.questions[0] ?? null
  const retry = liveView?.retries.find((r) => r.sessionId === sid) ?? liveView?.retries[0] ?? null
  const runningTool = Object.entries(liveView?.tools[sid] ?? {}).find(([, r]) => r.running)
  const toolName = runningTool
    ? (view?.path
        .flatMap((m) => (m.message.role === 'assistant' ? (m.message.tool_calls ?? []) : []))
        .find((t) => t.id === runningTool[0])?.function.name ??
      draft?.toolCalls.find((t) => t.id === runningTool[0])?.name)
    : null
  const compaction = liveView?.compaction[sid]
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
  const sessionError = liveView?.errors[sid]
  const canAct = !active
    ? `${hostName} não está conectado — ações desativadas.`
    : busy
      ? 'Espere o agente terminar para mudar o conteúdo.'
      : null
  // o último título conhecido fica na tela depois que o chat sai da lista (só em memória)
  const title = chatTitle(loaded?.chat.title ?? entry?.info.title ?? gone?.title)
  const hostOnline = entry?.host.status === 'online' && !entry.stale
  // só o ícone + o nome do host; na queda, "Reconectando <host>" (como na lista)
  const reconnecting = !!entry && !hostOnline
  const badge = reconnecting ? `Reconectando ${hostName}` : hostName
  // a bolinha: o estado do CHAT — o stream ao vivo quando aberto, senão o anúncio (§23.4)
  const pend = liveView
    ? liveView.approvals.length + liveView.questions.length + liveView.retries.length
    : 0
  const activity =
    !entry || reconnecting
      ? null
      : liveView && loaded
        ? activityOf(
            sessions.map((s) => liveStatus(s, liveView, entry.running)),
            pend
          )
        : liveActivity(entry.info.status, false)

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
        onPress={() => loaded && active && setRenaming(true)}
        testID="chat-title"
      >
        <Text style={st.title} numberOfLines={1}>
          {title}
        </Text>
        <View style={st.badgeRow} testID="live-badge">
          <StatusDot activity={activity} size={7} testID={`chat-activity-${activity ?? 'idle'}`} />
          <Ionicons
            name="radio-outline"
            size={13}
            color={hostOnline ? colors.accentStrong : colors.faint}
          />
          <Text style={[st.liveBadge, !hostOnline && st.liveBadgeAway]} numberOfLines={1}>
            {badge}
          </Text>
        </View>
      </Pressable>
      {active && entry?.info.hostCwd ? (
        <IconButton
          icon="folder-open-outline"
          label="Arquivos do host"
          onPress={() => router.push({ pathname: '/files/[chat]', params: { chat: id, path: '' } })}
          testID="chat-files"
        />
      ) : null}
      <IconButton
        icon="ellipsis-vertical"
        label="Ações do chat"
        onPress={() => loaded && setMenu(true)}
        testID="chat-menu"
      />
    </View>
  )

  if (savedOnline)
    return (
      <View style={[st.root, { paddingTop: insets.top }]} testID="live-saved-online">
        {header}
        <View style={st.sheet}>
          <View style={st.center}>
            <ActivityIndicator color={colors.subtle} />
            <Text style={st.goneTitle}>Este chat foi salvo online</Text>
            <Text style={st.goneText}>
              Abrindo a versão sincronizada… o histórico vai aparecendo conforme {hostName} termina
              de enviar.
            </Text>
          </View>
        </View>
      </View>
    )

  if (goneNow || (!entry && lc.phase === 'none'))
    return (
      <View style={[st.root, { paddingTop: insets.top }]} testID="live-gone">
        {header}
        <View style={st.sheet}>
          <View style={st.center}>
            <View style={st.goneTile}>
              <Ionicons name="radio-outline" size={26} color={colors.subtle} />
            </View>
            <Text style={st.goneTitle}>Chat indisponível</Text>
            <Text style={st.goneText}>
              {gone?.reason === 'deleted'
                ? `Este chat foi apagado em ${hostName}.`
                : `Este chat só ao vivo não está disponível agora — ${hostName} não está conectado. Ele volta a aparecer quando o app abrir lá.`}
            </Text>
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

  // host < 1.22.0 (todas as páginas em ordem crescente): a conversa só aparece no fim, sem pular
  if (!loaded || lc.phase === 'loading')
    return (
      <View style={[st.root, { paddingTop: insets.top }]} testID="live-loading">
        {header}
        <View style={st.sheet}>
          <View style={st.center}>
            {lc.phase === 'error' ? (
              <>
                <View style={st.goneTile}>
                  <Ionicons name="cloud-offline-outline" size={26} color={colors.warning} />
                </View>
                <Text style={st.goneTitle}>Não deu para carregar</Text>
                <Text style={st.goneText}>{lc.error}</Text>
                <View style={{ marginTop: 10 }}>
                  <Button
                    title="Tentar de novo"
                    icon="refresh"
                    variant="secondary"
                    onPress={() => live.retry(id)}
                    testID="live-retry"
                  />
                </View>
              </>
            ) : (
              <>
                <ActivityIndicator color={colors.subtle} />
                <Text style={st.goneTitle}>Carregando de {hostName}…</Text>
                <Text style={st.goneText}>
                  {lc.progress
                    ? `${lc.progress}${entry?.info.messageCount ? ` de ~${entry.info.messageCount}` : ''} mensagens`
                    : 'O histórico vem do host, cifrado, e fica só na memória deste celular.'}
                </Text>
              </>
            )}
          </View>
        </View>
      </View>
    )

  const queue = liveView?.queues[sid] ?? []

  return (
    <AttachmentSourceCtx.Provider value={source}>
      <View style={[st.root, { paddingTop: insets.top }]} testID="screen-live-chat">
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
                        {view.session.depth > 0 && !lc.sessions.has(view.session.id)
                          ? 'Carregando o subagente…'
                          : 'Nenhuma mensagem nesta sessão.'}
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
                style={({ pressed }) => [
                  st.toBottom,
                  pressed && { backgroundColor: colors.active }
                ]}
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
              {!active ? (
                <Strip icon="cloud-offline-outline" tone="warning" testID="strip-live-offline">
                  {mode === 'offline'
                    ? 'Sem conexão com o servidor — reconectando…'
                    : `${hostName} está reconectando — o chat volta quando ele voltar.`}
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
                  onAnswer={(answers) => run(() => remote.answer(id, question.id, answers))}
                  onCancel={() => run(() => remote.cancelQuestion(id, question.id))}
                />
              ) : null}
              {active && !question && retry ? (
                <RetryPanel
                  request={retry}
                  onDecide={(a) => run(() => remote.retry(id, retry.id, a))}
                />
              ) : null}
              {active && !question && !retry ? (
                <ApprovalPanel
                  approvals={liveView?.approvals ?? []}
                  sessions={sessions}
                  viewSessionId={sid}
                  onDecide={decideApproval}
                  onOpenSession={onOpenSession}
                />
              ) : null}
              {loaded.broken ? (
                <Text style={st.broken}>
                  {loaded.broken === 1
                    ? '1 item do histórico não veio do host e não aparece.'
                    : `${loaded.broken} itens do histórico não vieram do host e não aparecem.`}
                </Text>
              ) : null}
              {environment ? null : (
                <>
                  {/* o composer vai de ponta a ponta e desce até a borda da tela */}
                  <View style={active && (question || retry) ? st.hidden : st.edge}>
                    <RemoteComposer
                      busy={active && busy}
                      statusText={active ? statusText : 'Reconectando…'}
                      hostName={hostName}
                      queue={active ? queue : []}
                      skills={liveView?.skills ?? []}
                      placeholder={
                        view?.session.depth
                          ? 'Mensagem ao subagente…'
                          : `Mensagem para ${hostName}…`
                      }
                      disabled={!active ? `${hostName} não está conectado — reconectando…` : null}
                      onSend={send}
                      onStop={() => run(() => remote.stop(id, sid))}
                      onQueueForce={(qid) => run(() => remote.queueForce(id, sid, qid))}
                      onQueueRemove={(qid) => run(() => remote.queueRemove(id, sid, qid))}
                      attach={attach}
                      hostUnavailable={!active}
                      voiceConfig={loaded?.chat.config as Record<string, unknown> | undefined}
                      openFile={hostFilesOn ? openFileSel : null}
                      onClearOpenFile={() => openFileStore.clear(id)}
                      files={hostFilesOn ? hostFiles : null}
                      subagent={view?.session.depth ? sessionLabel(view.session) : null}
                    />
                  </View>
                </>
              )}
            </View>
            {/* sem o composer embaixo (questionário/retry): 8 px + o recuo inferior */}
            {environment || (active && (question || retry)) ? (
              <BottomInset extra={spacing.sm} />
            ) : null}
          </KeyboardAvoidingView>
        </View>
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
          <View style={st.menuHead}>
            <ChatAvatar icon={entry?.info.persona?.icon ?? null} size={30} />
            <Text style={st.menuHeadText}>
              Só ao vivo em {hostName}: o chat fica guardado só lá. Aqui ele existe só na memória,
              enquanto o app estiver aberto lá.
            </Text>
          </View>
          <SheetItem
            icon="create-outline"
            label="Renomear"
            disabled={!active}
            onPress={() => {
              setMenu(false)
              setRenaming(true)
            }}
            testID="chat-action-rename"
          />
          {environment ? null : (
            <SheetItem
              icon="hardware-chip-outline"
              label="Trocar o modelo"
              detail={
                curModel ? [curModelName, curProviderName].filter(Boolean).join(' · ') : undefined
              }
              disabled={!active || busy}
              onPress={() => {
                setMenu(false)
                setPickProvider(curProvider)
                setModelPicker(true)
              }}
              testID="chat-action-model"
            />
          )}
          {environment ? null : (
            <SheetItem
              icon="options-outline"
              label="Configurações do chat…"
              detail={`Persona, modelo, prompt, tools e memória — as mudanças vão para ${hostName}.`}
              disabled={!active || !loaded}
              onPress={() => {
                setMenu(false)
                router.push({ pathname: '/chat-config/[id]', params: { id, live: '1' } })
              }}
              testID="chat-action-config"
            />
          )}
          {entry?.info.hostCwd ? (
            <SheetItem
              icon="folder-open-outline"
              label="Arquivos do host"
              detail={`Navegar e ler arquivos no ${hostName} (somente leitura).`}
              disabled={!active}
              onPress={() => {
                setMenu(false)
                router.push({ pathname: '/files/[chat]', params: { chat: id, path: '' } })
              }}
              testID="chat-action-files"
            />
          ) : null}
          {liveView?.processes.length ? (
            <SheetItem
              icon="pulse-outline"
              label={`Processos (${liveView.processes.length})`}
              onPress={() => {
                setMenu(false)
                setProcesses(true)
              }}
              testID="chat-action-processes"
            />
          ) : null}
          {environment ? null : (
            <SheetItem
              icon="layers-outline"
              label="Compactar conversa"
              detail="Resume o histórico no host para liberar contexto."
              disabled={!active}
              onPress={() => {
                setMenu(false)
                void run(() => remote.compact(id, sid), 'Compactação pedida ao host')
              }}
              testID="chat-action-compact"
            />
          )}
          {environment ? null : (
            <SheetItem
              icon="bookmarks-outline"
              label="Extrair memórias agora"
              disabled={!active}
              onPress={() => {
                setMenu(false)
                void run(() => remote.extractMemory(id, sid), 'Extração iniciada no host')
              }}
              testID="chat-action-memory"
            />
          )}
          {environment ? null : (
            <SheetItem
              icon="stop-circle-outline"
              label="Parar subagentes"
              disabled={!busySubs.length || !active}
              onPress={() => {
                setMenu(false)
                setConfirmStopSubs(true)
              }}
              testID="chat-action-stop-subagents"
            />
          )}
        </Sheet>
        <Sheet
          visible={processes}
          onClose={() => setProcesses(false)}
          title="Processos no host"
          subtitle="Somente leitura — os logs completos ficam no host."
        >
          <View style={st.group}>
            {(liveView?.processes ?? []).map((p, i) => (
              <View key={p.id} style={st.proc} testID="process-row">
                {i > 0 ? <View style={st.procSep} /> : null}
                <Text style={st.procName} numberOfLines={1}>
                  {p.id} · {p.name || p.command} ·{' '}
                  {p.status === 'running'
                    ? 'rodando'
                    : `saiu${p.exitCode != null ? ` (${p.exitCode})` : ''}`}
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
          message="Os subagentes em segundo plano deste chat param no host; os parciais ficam salvos."
          confirmLabel="Parar"
          destructive
          onClose={() => setConfirmStopSubs(false)}
          onConfirm={() => {
            setConfirmStopSubs(false)
            void run(() => remote.stopSubagents(id), 'Subagentes parados')
          }}
        />
        {renaming ? (
          <RenameDialog
            initial={loaded.chat.title}
            onClose={() => setRenaming(false)}
            onSave={async (t) => {
              const clean = t.trim().slice(0, 200)
              if (!clean) throw new Error('Dê um nome ao chat.')
              await remote.chatUpdate(id, { title: clean })
            }}
          />
        ) : null}
        <ModelPicker
          visible={modelPicker}
          onClose={() => setModelPicker(false)}
          providers={pickChoices}
          providerId={pickPid}
          model={pickPid === curProvider ? curModel : ''}
          models={pickPlan.models}
          error={pickPlan.error}
          host={{ hostName, plan: pickPlan }}
          onProvider={(pid) => setPickProvider(pid)}
          onModel={(m) => {
            setModelPicker(false)
            const pid = pickProvider || curProvider
            void run(
              () => remote.chatUpdate(id, { config: { providerId: pid, model: m } }),
              'Modelo trocado no host'
            )
          }}
        />
      </View>
    </AttachmentSourceCtx.Provider>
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
  headText: { flex: 1, gap: 1, paddingHorizontal: spacing.xs },
  badgeRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  // título 16/600 (sempre com o estado ao vivo embaixo)
  title: { color: c.fg, fontSize: 16, lineHeight: 21, fontWeight: '600' },
  liveBadge: { color: c.subtle, fontSize: 13, lineHeight: 17, flexShrink: 1 },
  liveBadgeAway: { color: c.faint },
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
  // composer: de ponta a ponta (sai do recuo de 8 do pé)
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
  menuHead: { flexDirection: 'row', gap: spacing.md, alignItems: 'center', paddingBottom: 10 },
  menuHeadText: { flex: 1, color: c.subtle, fontSize: 14, lineHeight: 19 },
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
  procName: { color: c.fg, fontSize: 15, fontWeight: '500' },
  procLine: { color: c.faint, fontFamily: font.mono, fontSize: 12, lineHeight: 17 }
}))
