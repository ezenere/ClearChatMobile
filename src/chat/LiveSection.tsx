// Seção "Ao vivo em <host>" da lista de chats (SYNC_PROTOCOL.md §23.10): os chats só ao vivo dos
// outros dispositivos enquanto o app deles está aberto, conectado e desbloqueado — agrupados por
// host, mais recentes primeiro, com o status (rodando / aguardando você / ocioso / reconectando…).
// Nada daqui é gravado: some quando o host fecha o app (ou depois da tolerância de queda).
import Ionicons from '@expo/vector-icons/Ionicons'
import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'
import type { LiveEntry, LiveGroup } from '@/live/list'
import { liveStatusText } from '@/live/types'
import { chatTitle } from '@/data/decode'
import { ChatAvatar } from './ChatBits'
import { relativeTime } from './format'
import { makeStyles, radius, useTheme } from '@/ui/theme'

const LiveRow = memo(function LiveRow({
  e,
  now,
  onOpen
}: {
  e: LiveEntry
  now: number
  onOpen: (id: string) => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const reconnecting = e.stale || e.host.status === 'grace'
  const status = e.stale ? 'reconectando…' : liveStatusText(e.info, e.host.status)
  const waiting = !reconnecting && e.info.status === 'waiting'
  const running = !reconnecting && e.info.status === 'running'
  const p = e.info.pending
  const pend = p.approvals + p.questions + p.retries
  const model = e.info.model.model
  return (
    <Pressable
      testID={`live-row-${e.chatId}`}
      onPress={() => onOpen(e.chatId)}
      style={({ pressed }) => [st.row, pressed && { backgroundColor: colors.hover }]}
      accessibilityRole="button"
      accessibilityLabel={`${chatTitle(e.info.title)}, ao vivo em ${e.host.name}, ${status}`}
    >
      <ChatAvatar icon={e.info.persona?.icon ?? null} />
      <View style={st.body}>
        <View style={st.top}>
          <Text style={st.title} numberOfLines={1}>
            {chatTitle(e.info.title)}
          </Text>
          <Text style={st.time}>{relativeTime(e.info.updatedAt, now)}</Text>
        </View>
        <View style={st.meta}>
          <View
            style={[st.pill, waiting && st.pillWait, running && st.pillRun]}
            testID="live-status"
          >
            <Text
              style={[
                st.pillText,
                waiting && { color: colors.warning },
                running && { color: colors.accentStrong },
                reconnecting && { color: colors.subtle }
              ]}
            >
              {status}
              {waiting && pend ? ` (${pend})` : ''}
            </Text>
          </View>
          {model ? (
            <Text style={st.model} numberOfLines={1}>
              {model}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  )
})

export function LiveSection({
  groups,
  now,
  onOpen
}: {
  groups: LiveGroup[]
  now: number
  onOpen: (id: string) => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  if (!groups.length) return null
  return (
    <View testID="live-section">
      {groups.map((g) => (
        <View key={g.host.device_id}>
          <View style={st.head}>
            <Ionicons name="radio-outline" size={14} color={colors.accentStrong} />
            <Text style={st.headText} numberOfLines={1}>
              Ao vivo em {g.host.name}
            </Text>
            {g.host.status === 'grace' ? (
              <Text style={st.headSub}>reconectando…</Text>
            ) : (
              <Text style={st.headSub}>
                {g.chats.length} {g.chats.length === 1 ? 'chat' : 'chats'}
              </Text>
            )}
          </View>
          {g.chats.map((e) => (
            <LiveRow key={e.chatId} e={e} now={now} onOpen={onOpen} />
          ))}
        </View>
      ))}
      <View style={st.sep} />
    </View>
  )
}

// Linhas no padrão da lista de chats (DESIGN.md §8): ≥ 64 px, 12×16, título 16/500, hora 12
// `faint`, selos em Chip, pressionado `hover` raio 12, sem divisores.
const useStyles = makeStyles((c) => ({
  // rótulo de seção: 13/500 `subtle`, caixa normal
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 8
  },
  headText: { flex: 1, color: c.subtle, fontSize: 13, fontWeight: '500' },
  headSub: { color: c.faint, fontSize: 12 },
  row: {
    minHeight: 64,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 8,
    paddingHorizontal: 8,
    paddingVertical: 12,
    borderRadius: radius.md
  },
  body: { flex: 1, gap: 4 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, color: c.fg, fontSize: 16, fontWeight: '500' },
  time: { color: c.faint, fontSize: 12, fontVariant: ['tabular-nums'] },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  // Chip: pílula de 24 no fundo suave do tom
  pill: {
    height: 24,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: c.hover
  },
  pillWait: { backgroundColor: c.warningSoft },
  pillRun: { backgroundColor: c.accentSoft },
  pillText: { color: c.muted, fontSize: 12, fontWeight: '500' },
  model: { flex: 1, color: c.subtle, fontSize: 14 },
  // fim da seção: espaço, sem divisor
  sep: { height: 8 }
}))
