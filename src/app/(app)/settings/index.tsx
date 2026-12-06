// Configurações (aberta pela lista de chats): a conta no topo, a busca e os mesmos grupos do desktop —
// Geral (Novos chats, Personas, Voz, Notificações), Agente (Aprovações, Memórias, Pesquisa na web,
// Tempo e mapas, Localização) e Conexões (Provedores, Dispositivos, Conta). As páginas longas viraram
// árvores (`@/settings/global/tree`): cada seção numa subpágina, aberta por `settings/[...path]`.
// Tudo sincroniza com os outros dispositivos, menos o que é do aparelho (§4.4). Sem conta: tudo fica
// só aqui, sem Dispositivos/Conta, e "Entrar numa conta" no topo.
import { Text, View } from 'react-native'
import { useSession } from '@/account/react'
import type { Connection } from '@/account/session'
import { SignInCard } from '@/settings/AccountRequired'
import { GLOBAL_TREE, useGlobalCtx } from '@/settings/global/tree'
import { TreePage } from '@/settings/tree/TreePage'
import { Banner, StatusPill } from '@/ui/Card'
import { makeStyles, spacing } from '@/ui/theme'

const CONNECTION: Record<
  Connection,
  { tone: 'success' | 'warning' | 'danger' | 'muted'; label: string }
> = {
  online: { tone: 'success', label: 'Conectado' },
  connecting: { tone: 'warning', label: 'Conectando…' },
  offline: { tone: 'muted', label: 'Offline' },
  error: { tone: 'danger', label: 'Erro de conexão' }
}

const HELP_LOCAL =
  'Sem conta, tudo fica só neste celular, no armazenamento privado do app: provedores (com as chaves), personas, chats, memórias e configurações. Só os provedores de IA e de voz que você cadastrar recebem o que for enviado a eles.'
const HELP_SYNC =
  'As configurações sincronizam com o computador e o site (cifradas). Ficam só aqui: este aparelho lembrado, a biometria, as notificações e a localização.'

export default function SettingsHome() {
  const s = useSession()
  const st = useStyles()
  const ctx = useGlobalCtx()
  const local = ctx.local
  const conn = local ? { tone: 'muted' as const, label: 'Neste celular' } : CONNECTION[s.connection]

  return (
    <TreePage
      root={{ ...GLOBAL_TREE, help: local ? HELP_LOCAL : HELP_SYNC }}
      ctx={ctx}
      path={[]}
      base="/settings"
      searchPlaceholder="Procurar nas configurações"
      testID="screen-settings"
      top={
        <>
          <View style={st.top}>
            <View style={{ flex: 1 }}>
              <Text style={st.name} numberOfLines={1}>
                {local ? 'Sem conta' : s.account?.name || 'ClearChat'}
              </Text>
              <Text style={st.email} numberOfLines={1} testID="home-email">
                {local ? 'Os dados ficam só neste celular' : s.account?.email}
              </Text>
            </View>
            <StatusPill testID="home-connection" tone={conn.tone} label={conn.label} />
          </View>
          {local ? <SignInCard testID="settings-signin" /> : null}
          {s.notice?.action === 'new-recovery-key' ? (
            <Banner tone={s.notice.tone} title={s.notice.title}>
              {s.notice.text}
            </Banner>
          ) : null}
        </>
      }
    />
  )
}

const useStyles = makeStyles((c) => ({
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.xs },
  name: { color: c.fg, fontSize: 22, lineHeight: 28, fontWeight: '600' },
  email: { color: c.subtle, fontSize: 14, marginTop: 2 }
}))
