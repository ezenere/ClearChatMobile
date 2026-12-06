// Escolha do servidor (§20.1, estilo Jellyfin): instância oficial ou self-host validado com
// GET <base>/api/info (protocolo compatível) — mostra o nome da instância antes de salvar.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { account } from '@/account/native'
import { hostOf, useAction, useSession } from '@/account/react'
import { OFFICIAL_SYNC_LABEL, type SyncServerInfo, type SyncServerKind } from '@shared/sync'
import { normalizeBaseUrl, SyncNetworkError } from '@vendor/desktop/sync/http'
import { UserError } from '@/account/errors'
import { BottomBarButton } from '@/ui/BottomBar'
import { Button } from '@/ui/Button'
import { Banner, Card } from '@/ui/Card'
import { Hero, Screen, ScreenHeader } from '@/ui/Screen'
import { TextField } from '@/ui/TextField'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

function Option({
  selected,
  onPress,
  icon,
  title,
  subtitle,
  testID
}: {
  selected: boolean
  onPress: () => void
  icon: 'cloud-outline' | 'server-outline'
  title: string
  subtitle: string
  testID: string
}) {
  const styles = useStyles()
  const { colors } = useTheme()
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={title}
      accessibilityState={{ selected }}
      style={({ pressed }) => [
        styles.option,
        selected && styles.optionOn,
        pressed && !selected && { backgroundColor: colors.hover }
      ]}
    >
      <View style={styles.optionIcon}>
        <Ionicons name={icon} size={18} color={selected ? colors.accentStrong : colors.subtle} />
      </View>
      <View style={styles.optionText}>
        <Text style={styles.optionTitle}>{title}</Text>
        <Text style={styles.optionSub}>{subtitle}</Text>
      </View>
      <View style={[styles.radio, selected && styles.radioOn]}>
        {selected ? <View style={styles.radioDot} /> : null}
      </View>
    </Pressable>
  )
}

export default function Server() {
  const s = useSession()
  const router = useRouter()
  const styles = useStyles()
  const { colors } = useTheme()
  const [kind, setKind] = useState<SyncServerKind>(s.server.kind)
  const [url, setUrl] = useState(s.server.kind === 'self' ? s.server.url : '')
  const [checked, setChecked] = useState<SyncServerInfo | null>(null)
  const check = useAction()
  const save = useAction()

  const verify = () =>
    void check.run(async () => {
      setChecked(null)
      try {
        setChecked(await account.probeServer(url))
      } catch (e) {
        // sem esquema vira https:// (§20.1): servidor local em http:// precisa do esquema explícito
        if (e instanceof SyncNetworkError && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url.trim()))
          throw new UserError(
            'Não foi possível conectar por https://. Se o servidor usa http:// (rede local), digite o endereço com http:// no início.'
          )
        throw e
      }
    })

  const urlChanged = (v: string) => {
    setUrl(v)
    setChecked(null)
    check.setError(null)
  }

  let normalized: string | null = null
  try {
    normalized = url.trim() ? normalizeBaseUrl(url) : null
  } catch {
    normalized = null
  }
  const verified = !!checked && checked.url === normalized

  const apply = () =>
    void save.run(async () => {
      await account.setServer(kind, kind === 'self' ? url : undefined)
      router.back()
    })

  return (
    <Screen
      testID="screen-server"
      header={<ScreenHeader title="Servidor" onBack={() => router.back()} />}
      footer={
        <BottomBarButton
          testID="server-save"
          title="Usar este servidor"
          icon="checkmark"
          loading={save.busy}
          disabled={kind === 'self' && !verified}
          onPress={apply}
        />
      }
    >
      <Hero
        title="Onde fica sua conta?"
        subtitle="O ClearChat sincroniza com a instância oficial ou com um servidor próprio (self-host). Seus dados vão cifrados ponta a ponta nos dois casos."
      />
      <Card padded={false}>
        <Option
          testID="server-official"
          selected={kind === 'official'}
          onPress={() => setKind('official')}
          icon="cloud-outline"
          title="ClearChat (oficial)"
          subtitle={OFFICIAL_SYNC_LABEL}
        />
        <View style={styles.divider} />
        <Option
          testID="server-self"
          selected={kind === 'self'}
          onPress={() => setKind('self')}
          icon="server-outline"
          title="Self-host"
          subtitle="Endereço do seu servidor"
        />
      </Card>

      {kind === 'self' ? (
        <Card>
          <TextField
            testID="server-url"
            label="Endereço do servidor"
            value={url}
            onChangeText={urlChanged}
            placeholder="https://chat.exemplo.com"
            icon="link-outline"
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={verify}
            error={check.error}
            hint="esquema://host[:porta][/caminho] — sem esquema, usa https://"
          />
          {verified && checked ? (
            <View style={styles.found} testID="server-found">
              <Ionicons name="checkmark-circle" size={20} color={colors.success} />
              <View style={{ flex: 1 }}>
                <Text style={styles.foundName}>{checked.name}</Text>
                <Text style={styles.foundSub}>
                  {hostOf(checked.url)}
                  {checked.protocol.version ? ` · protocolo ${checked.protocol.version}` : ''}
                </Text>
              </View>
            </View>
          ) : (
            <Button
              testID="server-verify"
              title={check.busy ? 'Verificando…' : 'Verificar servidor'}
              variant="secondary"
              icon="pulse-outline"
              loading={check.busy}
              disabled={!url.trim()}
              onPress={verify}
            />
          )}
        </Card>
      ) : null}

      {kind === 'self' && verified && checked?.insecure ? (
        <Banner tone="warning" title="Sem criptografia de transporte (http://)">
          Use só em rede local. Os dados continuam cifrados ponta a ponta, mas o login e os
          metadados trafegam abertos.
        </Banner>
      ) : null}
      {save.error ? <Banner tone="danger">{save.error}</Banner> : null}
    </Screen>
  )
}

// as duas opções = um grupo `surface` raio 16 sem borda com duas linhas de rádio (marcada
// `accentSoft`), tile de ícone neutro (DESIGN.md §5)
const useStyles = makeStyles((c) => ({
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 64,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md
  },
  optionOn: { backgroundColor: c.accentSoft },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.borderStrong,
    marginLeft: 60
  },
  optionIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center'
  },
  optionText: { flex: 1, gap: 2 },
  optionTitle: { color: c.fg, fontSize: 16, fontWeight: '500' },
  optionSub: { color: c.subtle, fontSize: 14 },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: c.faint,
    alignItems: 'center',
    justifyContent: 'center'
  },
  radioOn: { borderColor: c.accent },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: c.accent },
  found: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: 14,
    borderRadius: radius.md,
    backgroundColor: c.successSoft
  },
  foundName: { color: c.fg, fontSize: 16, fontWeight: '600' },
  foundSub: { color: c.subtle, fontSize: 13 }
}))
