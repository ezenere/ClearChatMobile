// "Diretório raiz" de um chat que roda em OUTRO dispositivo (protocolo 1.28.0, §8.6 "Ambiente do
// host"): mostra a raiz do HOST (com a home dele), o confinamento (do chat) e o sandbox do shell
// (pela disponibilidade e pelo SO do host). "Alterar" abre o seletor de pastas DO HOST (`fs.dirs`:
// subir, entrar, home, raiz atual, "Usar esta pasta") e grava com `chat.root`. Host celular: sem
// pasta; host antigo ou offline: só o valor atual, com o aviso.
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import type { HostDirs } from '@shared/hostEnv'
import type { ChatConfig } from '@shared/types'
import type { EnvView } from '@/remote/hostEnv'
import { hostEnv } from '@/remote/hostEnvNative'
import {
  homeAbbrev,
  rootView,
  sandboxChoice,
  sandboxDisabled,
  visibleDirs
} from '@/remote/hostEnvUi'
import { joinHost } from '@/remote/hostPaths'
import { TextButton } from '@/ui/Button'
import { Card, ToggleRow } from '@/ui/Card'
import { Sheet, SheetItem } from '@/ui/Sheet'
import { useToast } from '@/ui/Toast'
import { makeStyles, spacing } from '@/ui/theme'
import { Group } from './config/common'
import { Row } from './ui'
import type { LabelFn } from './PersonaAdvanced'

export function HostRootPage({
  chatId,
  view,
  hostCwd,
  cfg,
  patch,
  label
}: {
  chatId: string
  view: EnvView | null
  /** A raiz que o host publicou (registro `chat.hostCwd` / anúncio) — vale se ele não responde. */
  hostCwd: string | null
  cfg: Partial<ChatConfig>
  patch: (p: Partial<ChatConfig>) => void
  label: LabelFn
}) {
  const st = useStyles()
  const [picker, setPicker] = useState(false)
  const host = view?.host
  const name = host?.name ?? 'o host'
  const platform = host?.platform
  const rv = rootView({ view, hostCwd, platform, host: name })
  const sb = sandboxChoice({
    platform,
    env: view?.env ?? null,
    status: view?.status ?? 'none',
    host: name
  })
  const shell = view?.env?.shell
  const subtitle =
    rv.kind === 'phone'
      ? 'Sem pasta neste host'
      : rv.kind === 'unset'
        ? 'Sem pasta definida'
        : rv.kind === 'unknown'
          ? 'Indisponível agora'
          : (rv.display ?? '')
  return (
    <>
      {label(
        'Diretório raiz',
        ['confineToRoot', 'sandboxBash'],
        undefined,
        `A raiz é a pasta de ${name} onde as ferramentas de arquivo e o shell trabalham. Ela é guardada no host (cada aparelho tem a sua): aqui você vê a de lá e pode trocá-la.`
      )}
      <Card padded={false}>
        <Row
          title={`Raiz em ${name}`}
          subtitle={subtitle}
          right={
            rv.canChange ? (
              <TextButton
                title="Alterar…"
                onPress={() => setPicker(true)}
                testID="host-root-change"
              />
            ) : undefined
          }
          testID="host-root"
        />
      </Card>
      {rv.note ? (
        <Text style={st.hint} testID="host-root-note">
          {rv.note}
        </Text>
      ) : null}
      {shell ? (
        <Text style={st.hint} testID="host-root-shell">
          {`Shell: ${shell.name}${shell.version ? ` ${shell.version}` : ''} · ${view?.env?.device.os || ''}`.trim()}
        </Text>
      ) : null}
      <Group>
        <ToggleRow
          title="Confinar ferramentas à raiz"
          help="Tools de arquivo recusam caminhos fora dela."
          value={cfg.confineToRoot !== false}
          onChange={(confineToRoot) => patch({ confineToRoot })}
          testID="chat-confine"
        />
        <ToggleRow
          title="Shell em sandbox"
          help={sb.help}
          subtitle={sb.available === false ? 'Indisponível neste host' : undefined}
          value={!!cfg.sandboxBash}
          disabled={sandboxDisabled(sb, !!cfg.sandboxBash)}
          onChange={(sandboxBash) => patch({ sandboxBash })}
          testID="chat-sandbox"
        />
      </Group>
      {picker ? (
        <HostDirPicker chatId={chatId} hostName={name} onClose={() => setPicker(false)} />
      ) : null}
    </>
  )
}

/**
 * Seletor de pastas do host: parte da raiz atual (ou da home), sobe, entra, volta à home e à raiz
 * atual; "Usar esta pasta" grava com `chat.root`. As ocultas só aparecem quando pedidas.
 */
export function HostDirPicker({
  chatId,
  hostName,
  onClose
}: {
  chatId: string
  hostName: string
  onClose: () => void
}) {
  const st = useStyles()
  const toast = useToast()
  const [dirs, setDirs] = useState<HostDirs | null>(null)
  const [error, setError] = useState<string | null>(null)
  // a 1ª leitura (a raiz atual do chat) já começa em andamento
  const [busy, setBusy] = useState(true)
  const [saving, setSaving] = useState(false)
  const [hidden, setHidden] = useState(false)

  const apply = useCallback((r: Awaited<ReturnType<typeof hostEnv.dirs>>) => {
    setBusy(false)
    if (r.ok) {
      setDirs(r.dirs)
      setError(null)
    } else setError(r.message)
  }, [])
  const go = useCallback(
    async (path: string) => {
      setBusy(true)
      apply(await hostEnv.dirs(chatId, path))
    },
    [chatId, apply]
  )
  useEffect(() => {
    // a raiz atual do chat (sem raiz, o host abre a home)
    let alive = true
    void hostEnv.dirs(chatId, '').then((r) => alive && apply(r))
    return () => {
      alive = false
    }
  }, [chatId, apply])

  const use = async () => {
    if (!dirs) return
    setSaving(true)
    const r = await hostEnv.setRoot(chatId, dirs.dir)
    setSaving(false)
    if (r.ok) {
      toast(`Raiz trocada em ${hostName}`)
      onClose()
    } else toast(r.message || 'Não foi possível trocar a raiz.', 'danger')
  }

  const names = dirs ? visibleDirs(dirs, hidden) : []
  return (
    <Sheet
      visible
      onClose={onClose}
      title="Pasta raiz"
      subtitle={`Pastas de ${hostName}`}
      maxHeight="90%"
      testID="host-dir-picker"
      footer={
        <TextButton
          title={saving ? 'Trocando…' : 'Usar esta pasta'}
          onPress={() => void use()}
          disabled={!dirs || saving || busy}
          testID="host-dir-use"
        />
      }
    >
      <Text style={st.path} numberOfLines={2} testID="host-dir-path">
        {dirs ? homeAbbrev(dirs.dir, dirs.home) : '…'}
      </Text>
      {error ? (
        <Text style={st.error} testID="host-dir-error">
          {error}
        </Text>
      ) : null}
      <View style={st.actions}>
        <TextButton
          title="Subir"
          icon="arrow-up"
          disabled={!dirs?.parent || busy}
          onPress={() => dirs?.parent && void go(dirs.parent)}
          testID="host-dir-up"
        />
        <TextButton
          title="Home"
          icon="home-outline"
          disabled={busy}
          onPress={() => void go('~')}
          testID="host-dir-home"
        />
        <TextButton
          title="Raiz atual"
          icon="locate-outline"
          disabled={busy}
          onPress={() => void go('')}
          testID="host-dir-current"
        />
        <TextButton
          title={hidden ? 'Ocultar ocultas' : 'Mostrar ocultas'}
          icon={hidden ? 'eye-off-outline' : 'eye-outline'}
          tone="muted"
          onPress={() => setHidden((v) => !v)}
          testID="host-dir-hidden"
        />
      </View>
      {busy && !dirs ? <ActivityIndicator style={{ marginVertical: spacing.lg }} /> : null}
      {dirs && !names.length && !busy ? <Text style={st.hint}>Nenhuma subpasta aqui.</Text> : null}
      {names.map((n) => (
        <SheetItem
          key={n}
          icon="folder-outline"
          label={n}
          disabled={busy}
          onPress={() => dirs && void go(joinHost(dirs.dir, n))}
          testID={`host-dir-${n}`}
        />
      ))}
      {dirs?.truncated ? (
        <Text style={st.hint}>A pasta tem mais subpastas do que cabem na lista.</Text>
      ) : null}
    </Sheet>
  )
}

const useStyles = makeStyles((c) => ({
  hint: { color: c.subtle, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  error: { color: c.warning, fontSize: 14, lineHeight: 19, marginHorizontal: 10 },
  path: { color: c.fg, fontSize: 14, marginHorizontal: 10, marginBottom: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginHorizontal: 6 }
}))
