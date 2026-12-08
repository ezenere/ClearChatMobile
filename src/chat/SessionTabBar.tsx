// Abas de sessão no topo da folha da conversa (chat salvo e chat ao vivo): pílulas sem borda, a
// principal primeiro e os subagentes do mais recente ao mais antigo; os parados há mais de 24 h atrás
// do chip "Mais antigos (N)" no fim, que abre/fecha ao tocar (ordem em ./sessionTabs.ts, = seletor de
// sessões do desktop). A aba aberta nunca some. testIDs: `session-tab-main` / `session-tab-<id>`,
// `sessions-old-toggle`.
import Ionicons from '@expo/vector-icons/Ionicons'
import { ActivityIndicator, Pressable, ScrollView, Text } from 'react-native'
import type { Session } from '@shared/types'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'
import type { SessionTab } from './sessionTabs'
import { sessionLabel } from './viewModel'

export function SessionTabBar({
  tabs,
  currentId,
  busy,
  onOpen,
  onToggleOld
}: {
  tabs: readonly SessionTab[]
  currentId: string | null
  /** A sessão está rodando/esperando (spinner no lugar do ícone). */
  busy: (s: Session) => boolean
  onOpen: (sessionId: string) => void
  onToggleOld: (open: boolean) => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={st.tabs}
      contentContainerStyle={st.tabsIn}
      testID="session-tabs"
    >
      {tabs.map((t) => {
        if (t.kind === 'old')
          return (
            <Pressable
              key="old"
              testID="sessions-old-toggle"
              onPress={() => onToggleOld(!t.open)}
              accessibilityRole="button"
              accessibilityState={{ expanded: t.open }}
              accessibilityLabel={`Mais antigos, ${t.count} ${t.count === 1 ? 'subagente parado' : 'subagentes parados'} há mais de 24 horas`}
              style={({ pressed }) => [
                st.tab,
                st.old,
                pressed && { backgroundColor: colors.active }
              ]}
            >
              <Ionicons
                name="chevron-forward"
                size={14}
                color={colors.subtle}
                style={{ transform: [{ rotate: t.open ? '180deg' : '0deg' }] }}
              />
              <Text style={st.tabText}>
                Mais antigos <Text style={st.count}>({t.count})</Text>
              </Text>
            </Pressable>
          )
        const s = t.session
        const on = s.id === currentId
        return (
          <Pressable
            key={s.id}
            testID={`session-tab-${s.depth === 0 ? 'main' : s.id}`}
            onPress={() => onOpen(s.id)}
            accessibilityState={{ selected: on }}
            style={({ pressed }) => [
              st.tab,
              on ? st.tabOn : pressed && { backgroundColor: colors.hover }
            ]}
          >
            {busy(s) ? (
              <ActivityIndicator size={12} color={colors.accentStrong} />
            ) : (
              <Ionicons
                name={s.depth === 0 ? 'chatbubble-outline' : 'git-network-outline'}
                size={14}
                color={on ? colors.fg : colors.subtle}
              />
            )}
            <Text style={[st.tabText, on && st.tabTextOn]} numberOfLines={1}>
              {sessionLabel(s)}
            </Text>
          </Pressable>
        )
      })}
    </ScrollView>
  )
}

const useStyles = makeStyles((c) => ({
  // pílulas sem borda no topo da folha
  tabs: { flexGrow: 0 },
  tabsIn: {
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs
  },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: 220,
    height: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill
  },
  tabOn: { backgroundColor: c.active },
  // o chip do grupo: pílula `hover` (um controle, não uma sessão)
  old: { backgroundColor: c.hover },
  tabText: { color: c.subtle, fontSize: 13, fontWeight: '500' },
  tabTextOn: { color: c.fg },
  count: { color: c.faint, fontWeight: '400' }
}))
