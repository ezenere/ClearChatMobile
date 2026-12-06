// Arquivos do HOST (aba Arquivos do desktop vista de um controle remoto, SYNC_PROTOCOL.md §8.6
// `fs.list`): a raiz do chat no host, pastas primeiro; tocar numa pasta abre outra tela (o voltar
// do sistema sobe um nível), num arquivo abre o visualizador. Somente leitura.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { fileExtOf, kindFromName } from '@shared/fileViewer'
import type { RemoteDirResult, RemoteFsEntry } from '@shared/remoteFs'
import { relativeTime } from '@/chat/format'
import { formatBytes } from '@/remote/files'
import { joinHost } from '@/remote/hostPaths'
import { remote } from '@/remote/react'
import type { IconName } from '@/ui/Button'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

function fileIcon(e: RemoteFsEntry): IconName {
  if (e.kind === 'dir') return 'folder-outline'
  const k = kindFromName(e.name)
  if (k === 'image') return 'image-outline'
  if (k === 'pdf') return 'document-text-outline'
  if (k === 'code' || k === 'html') return 'code-slash-outline'
  if (k === 'markdown') return 'reader-outline'
  if (['zip', 'gz', 'tar', '7z', 'rar'].includes(fileExtOf(e.name))) return 'archive-outline'
  return 'document-outline'
}

export default function HostFiles() {
  const { chat, path = '' } = useLocalSearchParams<{ chat: string; path?: string }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const st = useStyles()
  const theme = useTheme()
  const { colors } = theme
  const [res, setRes] = useState<RemoteDirResult | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const host = remote.hostName(chat)

  const load = useCallback(async () => {
    setRes(await remote.fsList(chat, path))
  }, [chat, path])
  useEffect(() => {
    let alive = true
    void remote.fsList(chat, path).then((r) => alive && setRes(r))
    return () => {
      alive = false
    }
  }, [chat, path])

  const ok = res?.ok ? res : null
  const atRoot = !path || (ok ? ok.dir === ok.root : false)
  const title = atRoot ? 'Arquivos do host' : (path.split(/[\\/]/).filter(Boolean).pop() ?? path)

  return (
    <View style={[st.root, { paddingTop: insets.top }]} testID="screen-host-files">
      <View style={st.header}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={8}
          style={({ pressed }) => [st.back, pressed && { backgroundColor: colors.hover }]}
          accessibilityLabel="Voltar"
        >
          <Ionicons name="chevron-back" size={24} color={colors.fg} />
        </Pressable>
        <View style={st.headText}>
          <Text style={st.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={st.sub} numberOfLines={1} ellipsizeMode="head">
            {host}
            {ok ? ` · ${ok.dir}` : ''}
          </Text>
        </View>
      </View>
      <View style={st.sheet}>
        {!res ? (
          <View style={st.center}>
            <ActivityIndicator color={colors.subtle} />
            <Text style={st.muted}>Pedindo a lista ao {host}…</Text>
          </View>
        ) : !res.ok ? (
          <View style={st.center} testID="files-error">
            <View style={st.tile}>
              <Ionicons
                name={
                  res.reason === 'host-offline'
                    ? 'power-outline'
                    : res.reason === 'denied'
                      ? 'lock-closed-outline'
                      : 'alert-circle-outline'
                }
                size={26}
                color={colors.subtle}
              />
            </View>
            <Text style={st.errText}>{res.message}</Text>
            <Pressable
              onPress={() => void load()}
              style={({ pressed }) => [st.retry, pressed && { opacity: 0.6 }]}
              testID="files-retry"
            >
              <Text style={st.link}>Tentar de novo</Text>
            </Pressable>
          </View>
        ) : (
          <FlatList
            data={res.entries}
            keyExtractor={(e) => `${e.kind}:${e.name}`}
            extraData={theme.version}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                tintColor={colors.accentStrong}
                colors={[colors.accent]}
                progressBackgroundColor={colors.elevated}
                onRefresh={() => {
                  setRefreshing(true)
                  void load().finally(() => setRefreshing(false))
                }}
              />
            }
            contentContainerStyle={{ paddingTop: spacing.xs, paddingBottom: insets.bottom + 16 }}
            ListHeaderComponent={
              <View style={st.note}>
                <Ionicons
                  name={res.confine ? 'shield-checkmark-outline' : 'warning-outline'}
                  size={16}
                  color={colors.subtle}
                />
                <Text style={st.noteText} numberOfLines={2}>
                  {res.confine
                    ? `Raiz do chat no ${host}: ${res.root}`
                    : `Sem confinamento à raiz (${res.root})`}
                </Text>
              </View>
            }
            ListEmptyComponent={
              <Text style={[st.muted, { textAlign: 'center', marginTop: 40 }]}>Pasta vazia.</Text>
            }
            ListFooterComponent={
              res.truncated ? (
                <Text style={[st.muted, { padding: 16 }]}>
                  Pasta com entradas demais — só as primeiras aparecem.
                </Text>
              ) : undefined
            }
            renderItem={({ item }) => (
              <Pressable
                testID={`file-${item.name}`}
                onPress={() =>
                  item.kind === 'dir'
                    ? router.push({
                        pathname: '/files/[chat]',
                        params: { chat, path: joinHost(res.dir, item.name) }
                      })
                    : router.push({
                        pathname: '/file/[chat]',
                        params: {
                          chat,
                          path: joinHost(res.dir, item.name),
                          name: item.name,
                          root: res.root
                        }
                      })
                }
                style={({ pressed }) => [st.item, pressed && { backgroundColor: colors.hover }]}
              >
                <View style={st.itemIcon}>
                  <Ionicons name={fileIcon(item)} size={18} color={colors.subtle} />
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={st.name} numberOfLines={1}>
                    {item.name}
                  </Text>
                  <Text style={st.meta}>
                    {[
                      item.kind === 'file' && item.size !== undefined && formatBytes(item.size),
                      item.mtime && relativeTime(item.mtime)
                    ]
                      .filter(Boolean)
                      .join(' · ') || (item.kind === 'dir' ? 'pasta' : '')}
                  </Text>
                </View>
                {item.kind === 'dir' ? (
                  <Ionicons name="chevron-forward" size={18} color={colors.faint} />
                ) : null}
              </Pressable>
            )}
          />
        )}
      </View>
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  // moldura (barra de status + cabeçalho) e a folha (DESIGN §4)
  root: { flex: 1, backgroundColor: c.frame },
  sheet: {
    flex: 1,
    backgroundColor: c.bg,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden'
  },
  header: {
    height: 56,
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
  headText: { flex: 1, gap: 1, paddingHorizontal: spacing.xs, paddingRight: spacing.md },
  title: { color: c.fg, fontSize: 16, lineHeight: 21, fontWeight: '600' },
  sub: { color: c.subtle, fontSize: 13, lineHeight: 17 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xxl
  },
  tile: {
    width: 56,
    height: 56,
    borderRadius: radius.lg,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center'
  },
  muted: { color: c.subtle, fontSize: 14 },
  errText: { color: c.muted, fontSize: 15, textAlign: 'center', lineHeight: 21 },
  retry: { padding: 10 },
  link: { color: c.accentStrong, fontSize: 15, fontWeight: '500' },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg + spacing.xs,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm
  },
  noteText: { flex: 1, color: c.subtle, fontSize: 13, lineHeight: 18 },
  // linha sem borda: tile de ícone neutro, nome 16, metadado 13; pressionado `hover` raio 12
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 56,
    marginHorizontal: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    borderRadius: radius.md
  },
  itemIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center'
  },
  name: { color: c.fg, fontSize: 16 },
  meta: { color: c.subtle, fontSize: 13 }
}))
