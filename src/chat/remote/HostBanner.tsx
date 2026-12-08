// Faixas de estado do host no lugar do composer (SYNC_PROTOCOL.md §8.7–8.9, §9): host offline
// ("Executar neste dispositivo" — um chat com ferramentas locais roda aqui sem elas, §4.3.6; a tela
// confirma com o aviso forte), chat sem host, sem conexão, troca de host em andamento e divergência —
// com "Descartar a versão de <D>" (manter a online, §9.3), a única resolução que o celular pode
// fazer com segurança.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { describeError } from '@/account/errors'
import type { ChatState } from '@/data/types'
import { remote } from '@/remote/react'
import { divergedOf, handoverOf, type HostMode } from '@/remote/types'
import { Button } from '@/ui/Button'
import { ConfirmDialog } from '@/ui/Dialog'
import type { IconName } from '@/ui/Button'
import { useToast } from '@/ui/Toast'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

export { usesLocalTools } from '@/host/policy'

/**
 * Alerta do estado do host (DESIGN §5 `Banner`): fundo suave do tom, sem borda, ícone 18 na cor do
 * tom, título 15/600, texto 14; as ações (Button sm) ficam no corpo.
 */
function Panel({
  icon,
  tone,
  title,
  text,
  children,
  testID
}: {
  icon: IconName
  tone: 'warning' | 'danger' | 'muted' | 'accent'
  title: string
  text?: string
  children?: React.ReactNode
  testID?: string
}) {
  const s = useStyles()
  const { colors } = useTheme()
  const t =
    tone === 'warning'
      ? { fg: colors.warning, bg: colors.warningSoft }
      : tone === 'danger'
        ? { fg: colors.danger, bg: colors.dangerSoft }
        : tone === 'accent'
          ? { fg: colors.accentStrong, bg: colors.accentSoft }
          : { fg: colors.subtle, bg: colors.surface }
  return (
    <View style={[s.panel, { backgroundColor: t.bg }]} testID={testID}>
      <Ionicons name={icon} size={18} color={t.fg} style={s.icon} />
      <View style={s.body}>
        <Text style={[s.title, tone !== 'muted' && { color: t.fg }]}>{title}</Text>
        {text ? <Text style={s.text}>{text}</Text> : null}
        {children ? <View style={s.actions}>{children}</View> : null}
      </View>
    </View>
  )
}

export function HostStateBanner({
  chatId,
  mode,
  state,
  localTools,
  onTakeover,
  blocked
}: {
  chatId: string
  mode: HostMode
  state: ChatState | null
  /**
   * O chat usa ferramentas locais E já rodou num computador (`hostCwd`, §8.9) — os textos dizem que
   * aqui ele roda sem elas.
   */
  localTools: boolean
  /** "Executar neste dispositivo" (§8.7–8.8; com ferramentas locais, a tela avisa antes). */
  onTakeover?: () => void
  /**
   * Este celular ainda não pode hospedar o chat (protocolo 1.22.0, §7.3: histórico incompleto) — o
   * texto substitui o convite a continuar aqui e o "Executar neste dispositivo" some.
   */
  blocked?: string | null
}) {
  const toast = useToast()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const name = state?.host?.name ?? 'outro dispositivo'
  const d = divergedOf(state)
  const handover = handoverOf(state)

  if (mode === 'diverged' && d)
    return (
      <Panel
        icon="git-compare-outline"
        tone="danger"
        title="Este chat está divergente"
        text={`Duas versões foram produzidas sem uma ver a outra. Nada deste chat sincroniza até escolher qual fica. Resolva em ${d.device_name}, que tem a outra versão — ou descarte a versão dele e mantenha a online.`}
        testID="banner-diverged"
      >
        <Button
          title={`Descartar a versão de ${d.device_name}`}
          variant="danger"
          size="sm"
          full={false}
          icon="trash-outline"
          onPress={() => setConfirm(true)}
          testID="divergence-discard"
        />
        <ConfirmDialog
          visible={confirm}
          title="Apagar a outra versão?"
          message={`A versão de ${d.device_name} será apagada. Mensagens que só existem nela (desde ${new Date(d.since).toLocaleString('pt-BR')}) serão perdidas e não poderão ser recuperadas.`}
          confirmLabel="Apagar a outra versão e manter esta"
          destructive
          busy={busy}
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            setBusy(true)
            remote
              .discardDivergentVersion(chatId)
              .then(() => toast('Divergência resolvida.'))
              .catch((e: unknown) => toast(describeError(e), 'danger'))
              .finally(() => {
                setBusy(false)
                setConfirm(false)
              })
          }}
        />
      </Panel>
    )
  if (mode === 'offline')
    return (
      <Panel
        icon="cloud-offline-outline"
        tone="muted"
        title="Sem conexão com o servidor"
        text="As mensagens e os comandos vão ao host pelo servidor. Reconectando…"
        testID="banner-offline"
      />
    )
  if (mode === 'host-offline')
    return (
      <Panel
        icon="power-outline"
        tone="warning"
        title={
          state?.host?.status === 'grace'
            ? `${name} está reconectando…`
            : `O host (${name}) está offline`
        }
        text={
          blocked
            ? `Comandos remotos só funcionam com o host online. ${blocked}`
            : localTools
              ? `Comandos remotos só funcionam com o host online. Você pode continuar o chat neste celular — sem as ferramentas locais (arquivos, shell, processos, skills), que só rodam no computador.`
              : `Comandos remotos só funcionam com o host online. Você pode continuar o chat neste celular.`
        }
        testID="banner-host-offline"
      >
        {onTakeover && !blocked ? (
          <Button
            title="Executar neste dispositivo"
            size="sm"
            full={false}
            icon="phone-portrait-outline"
            onPress={onTakeover}
            testID="host-takeover"
          />
        ) : null}
      </Panel>
    )
  if (mode === 'none')
    return (
      <Panel
        icon="desktop-outline"
        tone="muted"
        title="Este chat não tem host"
        text={
          localTools
            ? 'Envie uma mensagem para executá-lo neste celular — sem as ferramentas locais (arquivos, shell, processos, skills), que só rodam no computador.'
            : 'Envie uma mensagem para executá-lo neste celular.'
        }
        testID="banner-no-host"
      />
    )
  if (handover)
    return (
      <Panel
        icon="swap-horizontal-outline"
        tone="accent"
        title={`${handover.to_name} vai assumir este chat`}
        text={
          handover.mode === 'force'
            ? `${name} está parando o turno para passar o chat.`
            : `${name} termina o turno atual e passa o chat.`
        }
        testID="banner-handover"
      />
    )
  return null
}

const useStyles = makeStyles((c) => ({
  panel: {
    flexDirection: 'row',
    gap: spacing.md,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: 14
  },
  icon: { marginTop: 1 },
  body: { flex: 1, gap: 4 },
  title: { color: c.fg, fontSize: 15, lineHeight: 20, fontWeight: '600' },
  text: { color: c.fg, fontSize: 14, lineHeight: 20 },
  actions: { marginTop: spacing.xs, alignItems: 'flex-start' }
}))
