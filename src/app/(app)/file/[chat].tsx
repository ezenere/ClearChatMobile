// Visualizador de um arquivo do HOST (`fs.read` em pedaços, SYNC_PROTOCOL.md §8.6): texto/código/
// Markdown paginados ("Carregar mais", corte de UTF-8 respeitado, tamanho/mtime conferidos a cada
// pedaço), imagens inteiras com progresso, e os demais tipos com "Baixar e abrir". Somente leitura.
// Protocolo 1.13.0: o arquivo aberto aqui vira o "arquivo selecionado" da conversa (o chip
// `[arquivo ×]` do composer, que manda `meta.openFile` — @/chat/openFileStore).
import Ionicons from '@expo/vector-icons/Ionicons'
import { File, Paths } from 'expo-file-system'
import { live, liveTempFile } from '@/live/native'
import { Image } from 'expo-image'
import { useLocalSearchParams, useRouter } from 'expo-router'
import * as Sharing from 'expo-sharing'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pathBaseName, resolveMarkdownLink } from '@shared/openFile'
import { ActivityIndicator, FlatList, Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  detectViewerKind,
  VIEWER_IMAGE_MIMES,
  VIEWER_VIDEO_MIMES,
  viewerTypeLabel,
  fileExtOf
} from '@shared/fileViewer'
import { safeFileName, type RemoteFsFailure } from '@shared/remoteFs'
import type { ViewerKind } from '@shared/types'
import { Markdown } from '@/chat/Markdown'
import { openFileStore } from '@/chat/openFileStore'
import { concatBytes, fetchRange, formatBytes, RemoteFileError, splitUtf8 } from '@/remote/files'
import { remote } from '@/remote/react'
import { IconButton } from '@/ui/Button'
import { font, makeStyles, radius, spacing, useTheme } from '@/ui/theme'

/** Bytes por página de texto (o host aceita até 512 KiB por pedido). */
const TEXT_PAGE = 128 * 1024
/** Imagens/arquivos baixados inteiros até isto. */
const FULL_MAX = 40 * 1024 * 1024
const LINES_PER_BLOCK = 80

interface TextState {
  text: string
  /** Bytes do arquivo já lidos (próximo offset). */
  offset: number
  /** Fim incompleto de um caractere UTF-8 (vai na frente do próximo pedaço). */
  carry: Uint8Array
}

export default function HostFile() {
  const {
    chat,
    path,
    name: nameParam,
    root
  } = useLocalSearchParams<{
    chat: string
    path: string
    name?: string
    /** Raiz do chat no host (da listagem): o chip mostra o caminho como ele vai ficar. */
    root?: string
  }>()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const st = useStyles()
  const theme = useTheme()
  const { colors } = theme
  // link de um markdown para outro arquivo (relativo à pasta deste): abre no visualizador, numa
  // tela nova (voltar retorna a este) — = desktop; âncora e links com esquema seguem o padrão
  const onLink = useCallback(
    (href: string): boolean => {
      const r = resolveMarkdownLink(path, href)
      if (r?.kind !== 'file') return false
      router.push({
        pathname: '/file/[chat]',
        params: { chat, path: r.path, name: pathBaseName(r.path), ...(root ? { root } : {}) }
      })
      return true
    },
    [chat, path, root, router]
  )
  const name = nameParam || path.split(/[\\/]/).pop() || 'arquivo'
  const host = remote.hostName(chat)
  const [info, setInfo] = useState<{ size: number; mtime: number; kind: ViewerKind } | null>(null)
  const [error, setError] = useState<RemoteFsFailure | string | null>(null)
  const [text, setText] = useState<TextState | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [progress, setProgress] = useState<number | null>(null)
  const [imageUri, setImageUri] = useState<string | null>(null)
  const [rendered, setRendered] = useState(true)
  const alive = useRef({ aborted: false })
  // arquivo aberto = o selecionado da conversa (volta a mencionar mesmo depois do × do chip)
  useEffect(() => {
    if (chat && path) openFileStore.open(chat, { path, root: root || null })
  }, [chat, path, root])
  const read = useCallback(
    (offset: number, length: number) => remote.fsRead(chat, path, offset, length),
    [chat, path]
  )

  /**
   * Cópia temporária para exibir. Chat só ao vivo (§23.5): na pasta temporária que some ao sair do
   * chat / bloquear — nada do chat fica no aparelho.
   */
  const tempFile = useCallback(
    (bytes: Uint8Array): File => {
      const n = `host-${Date.now()}-${safeFileName(name)}`
      if (live.entry(chat)) return liveTempFile(n, bytes)
      const f = new File(Paths.cache, n)
      f.create({ overwrite: true })
      f.write(bytes)
      return f
    },
    [chat, name]
  )

  const fail = (e: unknown) =>
    setError(e instanceof RemoteFileError ? e.failure : e instanceof Error ? e.message : String(e))

  const downloadFull = useCallback(
    async (size: number, mtime: number): Promise<File> => {
      setProgress(0)
      const r = await fetchRange(read, {
        maxBytes: Math.min(size, FULL_MAX),
        expect: { size, mtime },
        onProgress: (d, t) => setProgress(t ? d / t : 1),
        signal: alive.current
      })
      const f = tempFile(r.bytes)
      setProgress(null)
      return f
    },
    [read, tempFile]
  )

  useEffect(() => {
    const a = { aborted: false }
    alive.current = a
    void (async () => {
      try {
        const first = await fetchRange(read, { maxBytes: TEXT_PAGE, signal: a })
        if (a.aborted) return
        const kind = detectViewerKind(name, first.bytes.subarray(0, 8000))
        setInfo({ size: first.size, mtime: first.mtime, kind })
        if (kind === 'image') {
          if (first.size > FULL_MAX) return
          const f = first.complete ? null : await downloadFull(first.size, first.mtime)
          if (a.aborted) return
          if (f) setImageUri(f.uri)
          else {
            setImageUri(tempFile(first.bytes).uri)
          }
          return
        }
        if (kind === 'markdown' || kind === 'code' || kind === 'text' || kind === 'html') {
          const [ok, carry] = first.complete
            ? [first.bytes, new Uint8Array(0)]
            : splitUtf8(first.bytes)
          setText({
            text: new TextDecoder().decode(ok),
            offset: first.bytes.length,
            carry
          })
        }
      } catch (e) {
        if (!a.aborted) fail(e)
      }
    })()
    return () => {
      a.aborted = true
    }
  }, [read, name, downloadFull, tempFile])

  const more = async () => {
    if (!text || !info || loadingMore) return
    setLoadingMore(true)
    try {
      const r = await fetchRange(read, {
        offset: text.offset,
        maxBytes: TEXT_PAGE,
        expect: { size: info.size, mtime: info.mtime }
      })
      const all = concatBytes(text.carry, r.bytes)
      const done = text.offset + r.bytes.length >= info.size
      const [ok, carry] = done ? [all, new Uint8Array(0)] : splitUtf8(all)
      setText({
        text: text.text + new TextDecoder().decode(ok),
        offset: text.offset + r.bytes.length,
        carry
      })
    } catch (e) {
      fail(e)
    } finally {
      setLoadingMore(false)
    }
  }

  const openExternally = async () => {
    if (!info) return
    try {
      const f = await downloadFull(info.size, info.mtime)
      await Sharing.shareAsync(f.uri, {
        mimeType:
          info.kind === 'pdf'
            ? 'application/pdf'
            : (VIEWER_IMAGE_MIMES[fileExtOf(name)] ??
              // vídeo: o compartilhamento oferece o player do celular
              VIEWER_VIDEO_MIMES[fileExtOf(name)] ??
              'application/octet-stream'),
        dialogTitle: name
      })
    } catch (e) {
      setProgress(null)
      fail(e)
    }
  }

  const blocks = useMemo(() => {
    if (!text) return []
    const lines = text.text.split('\n')
    const out: { key: string; text: string; first: number }[] = []
    for (let i = 0; i < lines.length; i += LINES_PER_BLOCK)
      out.push({ key: String(i), text: lines.slice(i, i + LINES_PER_BLOCK).join('\n'), first: i })
    return out
  }, [text])

  const remaining = info && text ? info.size - text.offset : 0
  const isMd = info?.kind === 'markdown'

  return (
    <View style={[st.root, { paddingTop: insets.top }]} testID="screen-host-file">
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
            {name}
          </Text>
          <Text style={st.sub} numberOfLines={1}>
            {[host, info && viewerTypeLabel(info.kind, name), info && formatBytes(info.size)]
              .filter(Boolean)
              .join(' · ')}
          </Text>
        </View>
        {isMd ? (
          <IconButton
            icon={rendered ? 'code-outline' : 'reader-outline'}
            label={rendered ? 'Ver texto puro' : 'Ver formatado'}
            onPress={() => setRendered((r) => !r)}
            testID="file-toggle-md"
          />
        ) : null}
      </View>
      <View style={st.sheet}>
        {error ? (
          <View style={st.center} testID="file-error">
            <View style={st.tile}>
              <Ionicons name="alert-circle-outline" size={26} color={colors.subtle} />
            </View>
            <Text style={st.errText}>{typeof error === 'string' ? error : error.message}</Text>
          </View>
        ) : !info ? (
          <View style={st.center}>
            <ActivityIndicator color={colors.subtle} />
            <Text style={st.muted}>Lendo do {host}…</Text>
          </View>
        ) : info.kind === 'image' ? (
          <View style={st.center}>
            {imageUri ? (
              <Image
                source={{ uri: imageUri }}
                style={st.image}
                contentFit="contain"
                cachePolicy={live.entry(chat) ? 'memory' : undefined}
                testID="file-image"
              />
            ) : info.size > FULL_MAX ? (
              <Text style={st.muted}>
                Imagem grande demais para a prévia ({formatBytes(info.size)}).
              </Text>
            ) : (
              <>
                <ActivityIndicator color={colors.subtle} />
                <Text style={st.muted}>
                  Baixando… {progress != null ? `${Math.round(progress * 100)}%` : ''}
                </Text>
              </>
            )}
          </View>
        ) : text ? (
          isMd && rendered ? (
            <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: insets.bottom + 24 }}>
              <Markdown text={text.text} onLink={onLink} />
              <MoreButton remaining={remaining} loading={loadingMore} onPress={() => void more()} />
            </ScrollView>
          ) : (
            <FlatList
              data={blocks}
              keyExtractor={(b) => b.key}
              extraData={theme.version}
              contentContainerStyle={{ paddingTop: spacing.md, paddingBottom: insets.bottom + 24 }}
              renderItem={({ item }) => (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <Text style={st.code} selectable testID="file-text">
                    {item.text}
                  </Text>
                </ScrollView>
              )}
              ListFooterComponent={
                <MoreButton
                  remaining={remaining}
                  loading={loadingMore}
                  onPress={() => void more()}
                />
              }
            />
          )
        ) : (
          <View style={st.center} testID="file-binary">
            <View style={st.tile}>
              <Ionicons
                name={
                  info.kind === 'pdf'
                    ? 'document-text-outline'
                    : info.kind === 'video'
                      ? 'videocam-outline'
                      : 'document-outline'
                }
                size={26}
                color={colors.subtle}
              />
            </View>
            <Text style={st.errText}>
              {viewerTypeLabel(info.kind, name)} · {formatBytes(info.size)}
            </Text>
            <Text style={st.muted}>Sem prévia no celular.</Text>
            {info.size <= FULL_MAX ? (
              <Pressable
                onPress={() => void openExternally()}
                style={({ pressed }) => [
                  st.btn,
                  pressed && { backgroundColor: colors.accentHover, transform: [{ scale: 0.97 }] }
                ]}
                disabled={progress != null}
                testID="file-open"
              >
                {progress != null ? (
                  <ActivityIndicator size={14} color={colors.onAccent} />
                ) : (
                  <Ionicons name="download-outline" size={18} color={colors.onAccent} />
                )}
                <Text style={st.btnText}>
                  {progress != null ? `Baixando… ${Math.round(progress * 100)}%` : 'Baixar e abrir'}
                </Text>
              </Pressable>
            ) : (
              <Text style={st.muted}>Grande demais para baixar pelo celular.</Text>
            )}
          </View>
        )}
      </View>
    </View>
  )
}

function MoreButton({
  remaining,
  loading,
  onPress
}: {
  remaining: number
  loading: boolean
  onPress: () => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  if (remaining <= 0)
    return <Text style={[st.muted, { textAlign: 'center', padding: 16 }]}>— fim do arquivo —</Text>
  return (
    <Pressable
      onPress={onPress}
      disabled={loading}
      style={({ pressed }) => [
        st.more,
        pressed && { backgroundColor: colors.active, transform: [{ scale: 0.97 }] }
      ]}
      testID="file-more"
    >
      {loading ? <ActivityIndicator size={14} color={colors.fg} /> : null}
      <Text style={st.moreText}>Carregar mais · faltam {formatBytes(remaining)}</Text>
    </Pressable>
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
  headText: { flex: 1, gap: 1, paddingHorizontal: spacing.xs },
  title: { color: c.fg, fontSize: 16, lineHeight: 21, fontWeight: '600' },
  sub: { color: c.subtle, fontSize: 13, lineHeight: 17 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl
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
  image: { width: '100%', height: '100%' },
  code: {
    color: c.fg,
    fontFamily: font.mono,
    fontSize: 13,
    lineHeight: 20,
    paddingHorizontal: spacing.lg
  },
  // "Carregar mais" = botão secundário (raio 12, `hover`, sem borda)
  more: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    margin: spacing.lg,
    height: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    backgroundColor: c.hover
  },
  moreText: { color: c.fg, fontSize: 15, fontWeight: '500' },
  // "Baixar e abrir" = botão primário
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: c.accent
  },
  btnText: { color: c.onAccent, fontSize: 16, fontWeight: '500' }
}))
