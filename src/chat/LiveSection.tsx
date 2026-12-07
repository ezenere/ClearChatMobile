// Seção dos chats só ao vivo na lista de chats (SYNC_PROTOCOL.md §23.10): os chats dos outros
// dispositivos enquanto o app deles está aberto, conectado e desbloqueado — agrupados por host (ícone
// + nome; "Reconectando <host>" na queda), mais recentes primeiro, com a bolinha do estado do chat
// (ui/StatusDot) e o modelo pelo nome (1.21.0). Nada daqui é gravado: some quando o host fecha o app
// (ou depois da tolerância de queda).
import Ionicons from '@expo/vector-icons/Ionicons'
import { memo, useEffect } from 'react'
import { Pressable, Text, View } from 'react-native'
import { warmModelNames } from '@/agent/providers'
import { hostStack } from '@/host/react'
import type { LiveEntry, LiveGroup } from '@/live/list'
import { chatTitle } from '@/data/decode'
import { StatusDot } from '@/ui/StatusDot'
import { activityLabel, liveActivity } from './activity'
import { ChatAvatar } from './ChatBits'
import { relativeTime } from './format'
import { useModelLabel } from './useModelLabel'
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
  const activity = liveActivity(e.info.status, reconnecting)
  const m = e.info.model
  const model = useModelLabel(m.model, m.modelName, m.providerId)
  const act = activityLabel(activity)
  return (
    <Pressable
      testID={`live-row-${e.chatId}`}
      onPress={() => onOpen(e.chatId)}
      style={({ pressed }) => [st.row, pressed && { backgroundColor: colors.hover }]}
      accessibilityRole="button"
      accessibilityLabel={[chatTitle(e.info.title), e.host.name, act].filter(Boolean).join(', ')}
    >
      <ChatAvatar icon={e.info.persona?.icon ?? null} />
      <View style={st.body}>
        <View style={st.top}>
          <Text style={st.title} numberOfLines={1}>
            {chatTitle(e.info.title)}
          </Text>
          <StatusDot activity={activity} testID={`live-activity-${activity ?? 'idle'}`} />
          <Text style={st.time}>{relativeTime(e.info.updatedAt, now)}</Text>
        </View>
        {model ? (
          <Text style={[st.model, reconnecting && st.away]} numberOfLines={1} testID="live-model">
            {model}
            {m.providerName ? <Text style={st.provider}> · {m.providerName}</Text> : null}
          </Text>
        ) : null}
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
  // host anterior a 1.21.0 (anúncio sem `modelName`): o nome vem da lista deste aparelho
  useEffect(() => {
    const ids = new Set<string>()
    for (const g of groups)
      for (const e of g.chats)
        if (!e.info.model.modelName && e.info.model.providerId) ids.add(e.info.model.providerId)
    for (const pid of ids) warmModelNames(hostStack.providers().find((p) => p.id === pid))
  }, [groups])
  if (!groups.length) return null
  return (
    <View testID="live-section">
      {groups.map((g) => {
        const grace = g.host.status === 'grace'
        return (
          <View key={g.host.device_id}>
            <View
              style={st.head}
              testID={`live-group-${g.host.device_id}`}
              accessible
              accessibilityRole="header"
              accessibilityLabel={
                grace ? `Reconectando ${g.host.name}` : `${g.host.name}, chats ao vivo`
              }
            >
              <Ionicons
                name="radio-outline"
                size={14}
                color={grace ? colors.faint : colors.accentStrong}
              />
              <Text style={[st.headText, grace && st.headAway]} numberOfLines={1}>
                {grace ? `Reconectando ${g.host.name}` : g.host.name}
              </Text>
              {grace ? null : (
                <Text style={st.headSub}>
                  {g.chats.length} {g.chats.length === 1 ? 'chat' : 'chats'}
                </Text>
              )}
            </View>
            {g.chats.map((e) => (
              <LiveRow key={e.chatId} e={e} now={now} onOpen={onOpen} />
            ))}
          </View>
        )
      })}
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
  headAway: { color: c.faint },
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
  // modelo pelo nome 14 `subtle` + o provedor `faint`
  model: { color: c.subtle, fontSize: 14, lineHeight: 20 },
  provider: { color: c.faint },
  away: { opacity: 0.6 },
  // fim da seção: espaço, sem divisor
  sep: { height: 8 }
}))
