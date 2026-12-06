// Configurações → Dispositivos (§6.6): os dispositivos da conta (este marcado), online/visto há…,
// renomear (qualquer um, como no desktop) e desconectar os outros com confirmação — revogar apaga
// os tokens do aparelho, fecha o WebSocket dele e o tira de host dos chats (§5.4). Desconectar
// este = sair da conta.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useCallback, useEffect, useState } from 'react'
import { RefreshControl, ScrollView, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useRouter } from 'expo-router'
import { describeError } from '@/account/errors'
import { account } from '@/account/native'
import { useAction, useSession } from '@/account/react'
import type { DeviceRow } from '@/account/service'
import { relativeTime } from '@/chat/format'
import { RenameDialog } from '@/settings/RenameDialog'
import { Row } from '@/settings/ui'
import { HelpButton } from '@/ui/Help'
import { TextButton } from '@/ui/Button'
import { Banner, Spinner } from '@/ui/Card'
import { Group } from '@/settings/config/common'
import { ConfirmDialog } from '@/ui/Dialog'
import { ScreenHeader } from '@/ui/Screen'
import { useToast } from '@/ui/Toast'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'
import { AccountRequired } from '@/settings/AccountRequired'

const CLIENT: Record<string, string> = { desktop: 'computador', mobile: 'celular', web: 'site' }

function deviceIcon(d: DeviceRow) {
  return d.client === 'mobile'
    ? 'phone-portrait-outline'
    : d.client === 'web'
      ? 'globe-outline'
      : 'desktop-outline'
}

function seen(d: DeviceRow): string {
  if (d.online) return 'online agora'
  const t = d.last_seen_at ? Date.parse(d.last_seen_at) : NaN
  if (!Number.isFinite(t)) return 'nunca conectado'
  const rel = relativeTime(t, Date.now())
  return rel === 'agora'
    ? 'visto agora'
    : /^\d+ (min|h|d)$/.test(rel)
      ? `visto há ${rel}`
      : `visto em ${rel}`
}

/** Sem conta: explica e leva ao login (§ "Usar sem conta"). */
export default function DevicesGate() {
  const { phase } = useSession()
  if (phase === 'local')
    return (
      <AccountRequired
        title="Dispositivos"
        what="A lista de dispositivos é da conta: computadores, site e celulares conectados a ela. Sem conta, este celular não fala com nenhum servidor."
      />
    )
  return <Devices />
}

function Devices() {
  const s = useSession()
  const router = useRouter()
  const toast = useToast()
  const insets = useSafeAreaInsets()
  const st = useStyles()
  const { colors } = useTheme()
  const [list, setList] = useState<DeviceRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [renaming, setRenaming] = useState<DeviceRow | null>(null)
  const [revoking, setRevoking] = useState<DeviceRow | null>(null)
  const revoke = useAction()

  const load = useCallback(async () => {
    try {
      setList(await account.devices())
      setError(null)
    } catch (e) {
      setError(describeError(e))
    }
  }, [])
  useEffect(() => {
    const t = setTimeout(() => void load(), 0)
    return () => clearTimeout(t)
  }, [load, s.connection])

  const sorted = (list ?? [])
    .slice()
    .sort(
      (a, b) =>
        Number(b.current) - Number(a.current) ||
        Number(b.online) - Number(a.online) ||
        (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? '')
    )

  return (
    <View style={[st.root, { paddingTop: insets.top }]} testID="screen-devices">
      <ScreenHeader
        title="Dispositivos"
        onBack={() => router.back()}
        right={
          <HelpButton title="Dispositivos" size={20} testID="screen-devices-help">
            {
              'Cada login é um dispositivo. Desconectar apaga a sessão dele na hora: para voltar, ele precisa entrar de novo com o código por e-mail (e a senha de criptografia).\n\nToque num dispositivo para renomear.'
            }
          </HelpButton>
        }
      />
      <View style={st.sheet}>
        <ScrollView
          contentContainerStyle={[st.body, { paddingBottom: insets.bottom + spacing.xl }]}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true)
                void load().finally(() => setRefreshing(false))
              }}
              tintColor={colors.accentStrong}
              colors={[colors.accent]}
              progressBackgroundColor={colors.elevated}
            />
          }
        >
          {error ? <Banner tone="danger">{error}</Banner> : null}
          {revoke.error ? <Banner tone="danger">{revoke.error}</Banner> : null}
          {!list && !error ? <Spinner label="Carregando…" /> : null}
          {list ? (
            <Group bare icon>
              {sorted.map((d) => (
                <View key={d.id}>
                  <Row
                    testID={`device-${d.current ? 'current' : d.id}`}
                    left={
                      <View style={st.tile}>
                        <Ionicons name={deviceIcon(d)} size={18} color={colors.subtle} />
                        <View
                          style={[
                            st.dot,
                            { backgroundColor: d.online ? colors.success : colors.faint }
                          ]}
                        />
                      </View>
                    }
                    title={d.name}
                    badge={d.current ? 'este aparelho' : null}
                    subtitle={`${d.platform} · ${CLIENT[d.client] ?? d.client}${d.app_version ? ` ${d.app_version}` : ''} · ${seen(d)}${d.push ? ' · notificações ativas' : ''}`}
                    onPress={() => setRenaming(d)}
                    right={
                      d.current ? null : (
                        <TextButton
                          title="Desconectar"
                          tone="danger"
                          onPress={() => setRevoking(d)}
                          testID={`device-revoke-${d.id}`}
                        />
                      )
                    }
                  />
                </View>
              ))}
            </Group>
          ) : null}
        </ScrollView>
      </View>
      {renaming ? (
        <RenameDialog
          title={renaming.current ? 'Nome deste aparelho' : `Renomear “${renaming.name}”`}
          initial={renaming.name}
          onSave={async (name) => {
            await account.renameDevice(name, renaming.current ? undefined : renaming.id)
            await load()
          }}
          onClose={() => setRenaming(null)}
        />
      ) : null}
      <ConfirmDialog
        visible={!!revoking}
        title={`Desconectar “${revoking?.name ?? ''}”?`}
        message="O dispositivo sai da conta agora: a sessão dele é apagada e os chats que ele executava ficam sem host. Os dados dele não são apagados do servidor."
        confirmLabel="Desconectar"
        destructive
        busy={revoke.busy}
        onClose={() => setRevoking(null)}
        onConfirm={() =>
          void revoke.run(async () => {
            const d = revoking
            if (!d) return
            await account.revokeDevice(d.id)
            setRevoking(null)
            toast(`“${d.name}” desconectado`)
            await load()
          })
        }
      />
    </View>
  )
}

// moldura (cabeçalho) + folha com a lista (= SettingsScreen, com puxar para atualizar)
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.frame },
  sheet: {
    flex: 1,
    backgroundColor: c.bg,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden'
  },
  body: { paddingHorizontal: spacing.xl, paddingTop: spacing.xl, gap: spacing.md },
  tile: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center'
  },
  dot: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: c.surface
  }
}))
