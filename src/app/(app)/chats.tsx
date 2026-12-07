// Lista de chats (registros do sync, cache local): mais recentes primeiro, prévia da última mensagem
// do caminho ativo, persona, selo do host; busca por título e conteúdo (FTS5); puxar para atualizar;
// estados de carregando/vazio/offline; toque longo → renomear/apagar. Sem conta: selo "Neste celular"
// no lugar do sync e o vazio leva a cadastrar um provedor (e depois ao Novo chat).
import Ionicons from '@expo/vector-icons/Ionicons'
import { FlashList } from '@shopify/flash-list'
import { useRouter } from 'expo-router'
import { memo, useCallback, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { describeError } from '@/account/errors'
import { account } from '@/account/native'
import { useSession } from '@/account/react'
import { chatActions, host, hostStack, useRunnerActivity } from '@/host/react'
import { readAt, useSettingsVersion } from '@/settings/react'
import { Button, IconButton } from '@/ui/Button'
import { chatTitle } from '@/data/decode'
import { engine, useChatList, useNow, useSyncStatus } from '@/data/react'
import type { ChatListItem } from '@/data/store'
import type { ChatState } from '@/data/types'
import {
  ChatActionsSheet,
  ChatAvatar,
  HostBadge,
  RenameDialog,
  SyncIndicator
} from '@/chat/ChatBits'
import { activityLabel, listActivity, type ChatActivity } from '@/chat/activity'
import { relativeTime } from '@/chat/format'
import { LiveSection } from '@/chat/LiveSection'
import { useLiveGroups } from '@/live/react'
import { store } from '@/data/native'
import { Banner } from '@/ui/Card'
import { ConfirmDialog } from '@/ui/Dialog'
import { Chip } from '@/ui/Help'
import { SearchField } from '@/ui/SearchField'
import { StatusDot } from '@/ui/StatusDot'
import { useToast } from '@/ui/Toast'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

/** Trecho da busca com os termos (entre `[` `]` vindos do FTS) destacados. */
function Snippet({ text }: { text: string }) {
  const st = useStyles()
  const parts = text.split(/(\[[^\]]*\])/g)
  return (
    <Text style={st.preview} numberOfLines={2}>
      {parts.map((p, i) =>
        p.startsWith('[') && p.endsWith(']') ? (
          <Text key={i} style={st.hit}>
            {p.slice(1, -1)}
          </Text>
        ) : (
          p
        )
      )}
    </Text>
  )
}

const ChatRow = memo(function ChatRow({
  item,
  state,
  activity,
  icon,
  now,
  localOnly,
  onOpen,
  onLong
}: {
  item: ChatListItem
  state: ChatState | undefined
  /** Bolinha: em execução (verde pulsando) / pedindo algo (amarela) / parado (nada). */
  activity: ChatActivity
  icon: string | null
  now: number
  /** "Só neste aparelho" (§23.10): nunca vai ao servidor. */
  localOnly: boolean
  onOpen: (id: string) => void
  onLong: (item: ChatListItem) => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const act = activityLabel(activity)
  return (
    <Pressable
      testID={`chat-row-${item.id}`}
      onPress={() => onOpen(item.id)}
      onLongPress={() => onLong(item)}
      delayLongPress={350}
      style={({ pressed }) => [st.row, pressed && { backgroundColor: colors.hover }]}
      accessibilityRole="button"
      accessibilityLabel={act ? `${chatTitle(item.title)}, ${act}` : chatTitle(item.title)}
    >
      <ChatAvatar icon={icon} />
      <View style={st.rowBody}>
        <View style={st.rowTop}>
          <Text style={st.title} numberOfLines={1}>
            {chatTitle(item.title)}
          </Text>
          <StatusDot activity={activity} testID={`chat-activity-${activity ?? 'idle'}`} />
          <Text style={st.time}>{relativeTime(item.updatedAt, now)}</Text>
        </View>
        {item.snippet ? (
          <Snippet text={item.snippet} />
        ) : item.preview ? (
          <Text style={st.preview} numberOfLines={2}>
            {item.previewRole === 'user' ? <Text style={st.you}>Você: </Text> : null}
            {item.preview}
          </Text>
        ) : (
          <Text style={[st.preview, { color: colors.faint }]}>Sem mensagens</Text>
        )}
        {localOnly ? (
          <View style={st.badges}>
            <Chip
              label="Só neste aparelho"
              icon="phone-portrait-outline"
              testID="badge-local-only"
            />
          </View>
        ) : state?.host ? (
          <View style={st.badges}>
            <HostBadge state={state} selfId={account.getState().device?.id} />
          </View>
        ) : null}
      </View>
    </Pressable>
  )
})

export default function Chats() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const st = useStyles()
  const theme = useTheme()
  const { colors } = theme
  const toast = useToast()
  const status = useSyncStatus()
  const local = useSession().phase === 'local'
  const settingsVersion = useSettingsVersion()
  const hasProvider = readAt(settingsVersion, () => hostStack.providers().length > 0)
  const [query, setQuery] = useState('')
  const { items, states, presets, localOnly } = useChatList(query)
  const runner = useRunnerActivity()
  const me = account.getState().device?.id ?? host.deviceId
  // estado de cada chat para a bolinha (o executado em outro dispositivo pelo status das sessões)
  const activities = useMemo(() => {
    const out = new Map<string, Exclude<ChatActivity, null>>()
    const statuses = (cid: string) => store.sessionsOf(cid).map((s) => s.status)
    for (const it of items) {
      const a = listActivity(it.id, states.get(it.id), me, runner, statuses)
      if (a) out.set(it.id, a)
    }
    return out
  }, [items, states, me, runner])
  const liveGroups = useLiveGroups()
  // a busca roda só nos registros deste aparelho (§23.9): a seção ao vivo some com ela
  const shownLive = !query && !local ? liveGroups : []
  const [saving, setSaving] = useState<ChatListItem | null>(null)
  const [savingAll, setSavingAll] = useState(false)
  const [mergeKept, setMergeKept] = useState(() => Number(store.getMeta('merge_local_only') ?? 0))
  const [refreshing, setRefreshing] = useState(false)
  const [menu, setMenu] = useState<ChatListItem | null>(null)
  const [renaming, setRenaming] = useState<ChatListItem | null>(null)
  const [deleting, setDeleting] = useState<ChatListItem | null>(null)
  const [busy, setBusy] = useState(false)
  const now = useNow()

  const open = useCallback(
    (id: string) => router.push({ pathname: '/chat/[id]', params: { id } }),
    [router]
  )
  const openLive = useCallback(
    (id: string) => router.push({ pathname: '/live/[id]', params: { id } }),
    [router]
  )
  /** "Salvar online" (§23.8): sobe pela outbox; sem conexão, espera. */
  const saveOnline = (ids: string[]): void => {
    let n = 0
    for (const cid of ids) {
      try {
        if (hostStack.saveOnline(cid)) n++
      } catch (e) {
        toast(describeError(e), 'danger')
      }
    }
    if (n) toast(n === 1 ? 'Salvando online…' : `Salvando ${n} chats online…`)
  }
  const dismissMergeKept = () => {
    store.setMeta('merge_local_only', null)
    setMergeKept(0)
  }
  const onLong = useCallback((item: ChatListItem) => setMenu(item), [])
  const refresh = async () => {
    setRefreshing(true)
    try {
      await engine.sync()
    } finally {
      setRefreshing(false)
    }
  }

  const loadingFirst =
    !local && !items.length && !query && status.initial && status.phase !== 'offline'
  /** Sem conta e sem provedor: o vazio é o começo do onboarding. */
  const needsProvider = local && !hasProvider
  const empty = !items.length && !loadingFirst && !shownLive.length
  // as células redesenham na troca de tema (DESIGN.md §2.1)
  const listExtra = useMemo(
    () => ({ states, activities, v: theme.version }),
    [states, activities, theme.version]
  )

  return (
    <View style={[st.root, { paddingTop: insets.top }]} testID="screen-chats">
      <View style={st.header}>
        <Text style={st.h1}>Chats</Text>
        {local ? (
          <Pressable
            onPress={() => router.push('/settings')}
            hitSlop={6}
            style={({ pressed }) => [st.localPill, pressed && { backgroundColor: colors.active }]}
            testID="local-indicator"
            accessibilityLabel="Sem conta: os dados ficam só neste celular"
          >
            <Ionicons name="phone-portrait-outline" size={13} color={colors.muted} />
            <Text style={st.localPillText}>Neste celular</Text>
          </Pressable>
        ) : (
          <SyncIndicator status={status} onPress={() => void engine.sync()} />
        )}
        <IconButton
          icon="settings-outline"
          label="Configurações"
          onPress={() => router.push('/settings')}
          hitSlop={8}
          testID="open-account"
        />
      </View>
      <View style={st.sheet}>
        <View style={st.search}>
          <SearchField
            testID="chat-search"
            value={query}
            onChange={setQuery}
            placeholder="Buscar nos chats"
          />
        </View>
        {!local && status.phase === 'offline' && items.length ? (
          <View style={st.banner}>
            <Banner tone="warning">Sem conexão — mostrando o que está salvo neste aparelho.</Banner>
          </View>
        ) : null}
        {!local && mergeKept > 0 && localOnly.size > 0 && !query ? (
          <View style={st.banner}>
            <Banner
              tone="info"
              testID="banner-local-only"
              action={
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                  <Button
                    title="Salvar online"
                    icon="cloud-upload-outline"
                    variant="secondary"
                    full={false}
                    onPress={() => setSavingAll(true)}
                    testID="banner-local-only-save"
                  />
                  <Button
                    title="Agora não"
                    variant="ghost"
                    full={false}
                    onPress={dismissMergeKept}
                    testID="banner-local-only-dismiss"
                  />
                </View>
              }
            >
              {localOnly.size === 1
                ? '1 chat continua só neste aparelho (não foi enviado ao entrar na conta).'
                : `${localOnly.size} chats continuam só neste aparelho (não foram enviados ao entrar na conta).`}
            </Banner>
          </View>
        ) : null}
        {!local && status.phase === 'error' && status.error ? (
          <View style={st.banner}>
            <Banner tone="danger">{status.error}</Banner>
          </View>
        ) : null}
        {loadingFirst ? (
          <View style={st.center} testID="chats-loading">
            <ActivityIndicator color={colors.accentStrong} size="large" />
            <Text style={st.centerTitle}>Baixando suas conversas…</Text>
            <Text style={st.centerText}>
              {status.progress != null
                ? `${Math.round(status.progress * 100)}% — decifrando neste aparelho`
                : 'Os dados são decifrados aqui, no aparelho.'}
            </Text>
          </View>
        ) : empty && local && !query ? (
          <View style={st.center} testID={needsProvider ? 'chats-onboarding' : 'chats-empty'}>
            <View style={st.emptyIcon}>
              <Ionicons
                name={needsProvider ? 'key-outline' : 'chatbubbles-outline'}
                size={26}
                color={colors.subtle}
              />
            </View>
            <Text style={st.centerTitle}>
              {needsProvider ? 'Comece por um provedor' : 'Nenhuma conversa ainda'}
            </Text>
            <Text style={st.centerText}>
              {needsProvider
                ? 'Cadastre um provedor de IA (OpenRouter, Anthropic ou compatível com a OpenAI) com a sua chave de API. A chave fica só neste celular.'
                : 'Comece uma conversa: ela roda neste celular, direto com o seu provedor.'}
            </Text>
            <View style={st.emptyAction}>
              {needsProvider ? (
                <Button
                  title="Adicionar provedor"
                  icon="add"
                  onPress={() =>
                    router.push({ pathname: '/settings/provider/[id]', params: { id: 'new' } })
                  }
                  testID="onboarding-add-provider"
                />
              ) : (
                <Button
                  title="Novo chat"
                  icon="chatbubble-ellipses-outline"
                  onPress={() => router.push('/new')}
                  testID="onboarding-new-chat"
                />
              )}
            </View>
          </View>
        ) : empty ? (
          <View style={st.center} testID="chats-empty">
            <View style={st.emptyIcon}>
              <Ionicons
                name={
                  query
                    ? 'search-outline'
                    : status.phase === 'offline'
                      ? 'cloud-offline-outline'
                      : 'chatbubbles-outline'
                }
                size={26}
                color={colors.subtle}
              />
            </View>
            <Text style={st.centerTitle}>
              {query
                ? 'Nada encontrado'
                : status.phase === 'offline'
                  ? 'Sem conexão'
                  : 'Nenhuma conversa ainda'}
            </Text>
            <Text style={st.centerText}>
              {query
                ? `Nenhum chat com “${query}” no título ou nas mensagens.`
                : status.phase === 'offline'
                  ? 'Conecte-se para baixar suas conversas.'
                  : 'As conversas do app desktop aparecem aqui assim que sincronizam — ou comece uma neste celular.'}
            </Text>
          </View>
        ) : (
          <FlashList
            data={items}
            keyExtractor={(c) => c.id}
            extraData={listExtra}
            ListHeaderComponent={
              shownLive.length ? (
                <LiveSection groups={shownLive} now={now} onOpen={openLive} />
              ) : undefined
            }
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}
            refreshControl={
              local ? undefined : (
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => void refresh()}
                  tintColor={colors.accentStrong}
                  colors={[colors.accent]}
                  progressBackgroundColor={colors.elevated}
                />
              )
            }
            renderItem={({ item }) => (
              <ChatRow
                item={item}
                state={states.get(item.id)}
                activity={activities.get(item.id) ?? null}
                icon={item.presetId ? (presets.get(item.presetId)?.icon ?? null) : null}
                now={now}
                localOnly={localOnly.has(item.id)}
                onOpen={open}
                onLong={onLong}
              />
            )}
          />
        )}
      </View>
      {needsProvider ? null : (
        <Pressable
          onPress={() => router.push('/new')}
          style={({ pressed }) => [
            st.fab,
            { bottom: insets.bottom + spacing.lg },
            pressed && { transform: [{ scale: 0.96 }] }
          ]}
          accessibilityLabel="Novo chat"
          accessibilityRole="button"
          testID="fab-new-chat"
        >
          <Ionicons name="create-outline" size={24} color={colors.onAction} />
        </Pressable>
      )}
      {menu ? (
        <ChatActionsSheet
          title={chatTitle(menu.title)}
          onClose={() => setMenu(null)}
          onRename={() => {
            setRenaming(menu)
            setMenu(null)
          }}
          onDelete={() => {
            setDeleting(menu)
            setMenu(null)
          }}
          onSaveOnline={
            !local && localOnly.has(menu.id)
              ? () => {
                  setSaving(menu)
                  setMenu(null)
                }
              : undefined
          }
        />
      ) : null}
      <ConfirmDialog
        visible={!!saving}
        title="Salvar online?"
        message={`O histórico inteiro (${saving ? store.messageCount(saving.id) : 0} mensagens e os anexos) vai para o servidor, cifrado, e o chat passa a sincronizar com os seus dispositivos.`}
        confirmLabel="Salvar online"
        onClose={() => setSaving(null)}
        onConfirm={() => {
          const c = saving
          setSaving(null)
          if (c) saveOnline([c.id])
        }}
      />
      <ConfirmDialog
        visible={savingAll}
        title="Salvar online?"
        message={`Os ${localOnly.size} chats só deste aparelho (com o histórico e os anexos) vão para o servidor, cifrados, e passam a sincronizar com os seus dispositivos.`}
        confirmLabel="Salvar todos"
        onClose={() => setSavingAll(false)}
        onConfirm={() => {
          setSavingAll(false)
          saveOnline([...localOnly])
          dismissMergeKept()
        }}
      />
      {renaming ? (
        <RenameDialog
          initial={renaming.title}
          onClose={() => setRenaming(null)}
          onSave={(t) => chatActions.rename(renaming.id, t)}
        />
      ) : null}
      <ConfirmDialog
        visible={!!deleting}
        title="Apagar chat?"
        message={
          local || (deleting && localOnly.has(deleting.id))
            ? `“${chatTitle(deleting?.title)}” será apagado deste celular, com todas as mensagens. Não dá para desfazer.`
            : `“${chatTitle(deleting?.title)}” será apagado em todos os seus dispositivos, com todas as mensagens. Não dá para desfazer.`
        }
        confirmLabel="Apagar"
        destructive
        busy={busy}
        onClose={() => setDeleting(null)}
        onConfirm={() => {
          const d = deleting
          if (!d) return
          setBusy(true)
          chatActions
            .remove(d.id)
            .then(() => toast('Chat apagado'))
            .catch((e: unknown) => toast(describeError(e), 'danger'))
            .finally(() => {
              setBusy(false)
              setDeleting(null)
            })
        }}
      />
    </View>
  )
}

// DESIGN.md §8: título grande na moldura; na folha, busca em pílula e linhas sem divisores
const useStyles = makeStyles((c, t) => ({
  root: { flex: 1, backgroundColor: c.frame },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: 20,
    paddingRight: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md
  },
  h1: { flex: 1, color: c.fg, fontSize: 30, lineHeight: 36, fontWeight: '700' },
  sheet: {
    flex: 1,
    backgroundColor: c.bg,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden'
  },
  search: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.sm
  },
  banner: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  row: {
    flexDirection: 'row',
    gap: spacing.md,
    minHeight: 64,
    marginHorizontal: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    alignItems: 'flex-start'
  },
  rowBody: { flex: 1, gap: 2 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1, color: c.fg, fontSize: 16, lineHeight: 22, fontWeight: '500' },
  time: { color: c.faint, fontSize: 12, fontVariant: ['tabular-nums'] },
  preview: { color: c.subtle, fontSize: 14, lineHeight: 20 },
  you: { color: c.faint },
  hit: { color: c.accentStrong, fontWeight: '600' },
  badges: { flexDirection: 'row', marginTop: 6 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: 40,
    paddingBottom: 80
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: radius.lg,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.sm
  },
  centerTitle: {
    color: c.fg,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600',
    textAlign: 'center'
  },
  centerText: { color: c.muted, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  emptyAction: { marginTop: spacing.md, alignSelf: 'stretch', paddingHorizontal: 20 },
  localPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    height: 28,
    borderRadius: radius.pill,
    backgroundColor: c.hover
  },
  localPillText: { color: c.muted, fontSize: 13, fontWeight: '500' },
  fab: {
    position: 'absolute',
    right: spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: c.action,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: t.scheme === 'dark' ? 0.35 : 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 }
  }
}))
