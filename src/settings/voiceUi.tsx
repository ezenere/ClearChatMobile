// Peças das telas de voz: provedor de voz (só os que servem a capacidade — STT: OpenAI-compatível/
// OpenRouter; TTS: + ElevenLabs), modelo/voz pela listagem do provedor (catálogo vendorado do
// desktop: `/models` do OpenRouter, `/v1/models`/`/v1/voices` da ElevenLabs, lista embutida quando
// o provedor não lista) com id digitado, e um "Testar voz".
import Ionicons from '@expo/vector-icons/Ionicons'
import { useEffect, useState } from 'react'
import { useRouter } from 'expo-router'
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native'
import type { Provider } from '@shared/types'
import type { TtsSettings, VoiceCallDefaults } from '@shared/voice'
import type { VoiceCatalogView } from '@shared/voiceCatalog'
import { listVoiceCatalog } from '@vendor/desktop/voice/voiceCatalog'
import { store } from '@/data/native'
import {
  callTtsTagsSupport,
  readVoiceSettings,
  resolveTts,
  voiceProviders,
  type VoiceSettings,
  type VoiceSignature
} from '@/voice/endpoints'
import { expoPlayback } from '@/voice/nativeAudio'
import { playableAudio } from '@/voice/player'
import { synthesizeBlock } from '@vendor/desktop/voice/tts'
import { readAt, settings, useSettingsVersion } from '@/settings/react'
import { Multiline, NumberField, Segmented } from '@/settings/ui'
import { Button } from '@/ui/Button'
import { HelpButton } from '@/ui/Help'
import { Group } from './config/common'
import { Sheet, SheetItem } from '@/ui/Sheet'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

/**
 * Padrões globais da chamada (`voiceCallDefaults` — o que o ★ herda) e se a voz da chamada
 * interpreta tags de voz (o aviso do campo "Tags de voz"), relidos quando as Configurações mudam.
 */
export function useVoiceCallInheritance(): {
  defaults: VoiceCallDefaults
  tagsSupport: { supported: boolean; model: string | null }
  /** As settings de voz deste aparelho (o que a voz/transcrição da persona herda sem escolha). */
  device: VoiceSettings
  providers: Provider[]
} {
  const version = useSettingsVersion()
  return readAt(version, () => {
    const v = readVoiceSettings((id) => store.deviceSetting(id))
    const providers = settings.providers()
    return {
      defaults: v.voiceCallDefaults,
      tagsSupport: callTtsTagsSupport(v.tts, (id) => providers.find((p) => p.id === id) ?? null),
      device: v,
      providers
    }
  })
}

/** Idiomas do ditado/transcrição (o id vai à API; '' = detecção automática). */
export const DICTATION_LANGUAGES = [
  { id: 'pt-BR', name: 'Português (Brasil)' },
  { id: 'pt-PT', name: 'Português (Portugal)' },
  { id: 'en-US', name: 'Inglês' },
  { id: 'es-ES', name: 'Espanhol' },
  { id: 'fr-FR', name: 'Francês' },
  { id: 'de-DE', name: 'Alemão' },
  { id: 'it-IT', name: 'Italiano' }
]

/**
 * "Testar voz": sintetiza uma frase com as settings de fala dadas (as daqui ou as da voz de uma
 * persona) e toca. Erro legível (pt-BR).
 */
export async function testTtsVoice(
  tts: TtsSettings,
  providers: Provider[],
  text = 'Olá, isto é um teste.',
  /** Assinatura de app da persona/chat (headers de atribuição da request; ausente = a padrão). */
  signature?: VoiceSignature
): Promise<void> {
  const r = resolveTts(tts, (id) => providers.find((p) => p.id === id) ?? null, signature)
  if ('block' in r) throw new Error(r.block.reason)
  const clip = await synthesizeBlock({ text, settings: r.settings }, {})
  const a = playableAudio(clip)
  const h = await expoPlayback.play(a.audio, a.mime, 1)
  await h.done
}

/** Catálogo de modelos/vozes do provedor (cache de 10 min no módulo vendorado). */
export function useVoiceCatalog(
  capability: 'stt' | 'tts',
  provider: Provider | null,
  enabled: boolean
): { view: VoiceCatalogView | null; loading: boolean; refresh: () => void } {
  const [tick, setTick] = useState(0)
  const [res, setRes] = useState<{ key: string; view: VoiceCatalogView } | null>(null)
  const pid = provider?.id ?? null
  const key = enabled && pid ? `${capability}:${pid}:${tick}` : null
  useEffect(() => {
    if (!key || !provider) return
    let alive = true
    void listVoiceCatalog(
      { capability, providerId: provider.id, ...(tick ? { refresh: true } : {}) },
      { provider: (id) => (id === provider.id ? provider : null) }
    ).then((view) => {
      if (alive) setRes({ key, view })
    })
    return () => {
      alive = false
    }
    // o provedor entra pelo id (objeto novo a cada leitura do cache)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return {
    view: provider && res && res.view.providerId === pid ? res.view : null,
    loading: !!key && res?.key !== key,
    refresh: () => setTick((t) => t + 1)
  }
}

/** Linha clicável com valor (abre uma folha). */
export function PickRow({
  icon,
  title,
  value,
  sub,
  onPress,
  testID,
  disabled
}: {
  icon: React.ComponentProps<typeof Ionicons>['name']
  title: string
  value: string
  sub?: string | null
  onPress: () => void
  testID?: string
  disabled?: boolean
}) {
  const st = useStyles()
  const { colors } = useTheme()
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        st.row,
        pressed && { backgroundColor: colors.hover },
        disabled && { opacity: 0.5 }
      ]}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      <View style={st.tile}>
        <Ionicons name={icon} size={18} color={colors.subtle} />
      </View>
      <View style={st.rowText}>
        <Text style={st.rowTitle}>{title}</Text>
        <Text style={st.rowValue} numberOfLines={1}>
          {value}
        </Text>
        {sub ? (
          <Text style={st.rowSub} numberOfLines={3}>
            {sub}
          </Text>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  )
}

/** Provedor de voz (sem nenhum = "Nenhum"). */
export function VoiceProviderField({
  capability,
  providers,
  value,
  onChange,
  testID
}: {
  capability: 'stt' | 'tts'
  providers: Provider[]
  value: string | null
  onChange: (id: string | null) => void
  testID?: string
}) {
  const st = useStyles()
  const [open, setOpen] = useState(false)
  const router = useRouter()
  const list = voiceProviders(providers, capability)
  const cur = value ? providers.find((p) => p.id === value) : null
  return (
    <>
      <PickRow
        icon="server-outline"
        title="Provedor"
        value={cur ? cur.name : value ? 'Provedor apagado' : 'Nenhum'}
        sub={
          value && !cur && list.length ? 'O provedor escolhido não existe neste aparelho.' : null
        }
        onPress={() => setOpen(true)}
        testID={testID}
      />
      {!list.length ? (
        // aviso com ação: o botão é o aviso (quais tipos servem → no detalhe do leitor de tela)
        <View style={st.warnPad}>
          <Button
            title={`Nenhum provedor serve ${capability === 'stt' ? 'transcrição' : 'fala'} · Cadastrar`}
            variant="warning"
            size="sm"
            onPress={() => router.push('/settings/providers')}
            accessibilityHint={
              capability === 'stt'
                ? 'Serve um provedor OpenAI-compatível ou OpenRouter'
                : 'Serve um provedor OpenAI-compatível, OpenRouter ou ElevenLabs'
            }
            testID={testID ? `${testID}-add` : undefined}
          />
        </View>
      ) : null}
      <Sheet visible={open} onClose={() => setOpen(false)} title="Provedor">
        <SheetItem
          icon="remove-circle-outline"
          label="Nenhum"
          onPress={() => {
            setOpen(false)
            onChange(null)
          }}
          testID={testID ? `${testID}-none` : undefined}
        />
        {list.map((p) => (
          <SheetItem
            key={p.id}
            icon={p.id === value ? 'radio-button-on' : 'radio-button-off'}
            label={p.name}
            detail={p.baseUrl}
            onPress={() => {
              setOpen(false)
              onChange(p.id)
            }}
            testID={testID ? `${testID}-${p.name}` : undefined}
          />
        ))}
      </Sheet>
    </>
  )
}

/** Modelo ou voz da listagem do provedor, com id digitado. */
export function CatalogField({
  title,
  icon,
  value,
  items,
  loading,
  error,
  hint,
  onChange,
  onRefresh,
  emptyLabel,
  allowEmpty,
  testID
}: {
  title: string
  icon: React.ComponentProps<typeof Ionicons>['name']
  value: string
  items: { id: string; name?: string; detail?: string }[]
  loading?: boolean
  error?: string | null
  hint?: string | null
  onChange: (v: string) => void
  onRefresh?: () => void
  emptyLabel: string
  allowEmpty?: boolean
  testID?: string
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const cur = items.find((i) => i.id === value)
  const filtered = q.trim()
    ? items.filter((i) => `${i.id} ${i.name ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    : items
  const typed = q.trim()
  return (
    <>
      <PickRow
        icon={icon}
        title={title}
        value={
          value ? (cur?.name && cur.name !== value ? `${cur.name} · ${value}` : value) : emptyLabel
        }
        sub={error ?? null}
        onPress={() => {
          setQ('')
          setOpen(true)
        }}
        testID={testID}
      />
      <Sheet visible={open} onClose={() => setOpen(false)} title={title} maxHeight="90%">
        {/* dica de preenchimento (de onde vem a lista, colar o id…) dentro do seletor */}
        {hint ? (
          <Text style={st.hint} testID={testID ? `${testID}-hint` : undefined}>
            {hint}
          </Text>
        ) : null}
        <View style={st.search}>
          <Ionicons name="search" size={18} color={colors.subtle} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Buscar ou digitar o id"
            placeholderTextColor={colors.faint}
            style={st.searchInput}
            autoCapitalize="none"
            autoCorrect={false}
            testID={testID ? `${testID}-search` : undefined}
          />
          {loading ? <ActivityIndicator size={14} color={colors.subtle} /> : null}
          {onRefresh ? (
            <Pressable onPress={onRefresh} hitSlop={8} accessibilityLabel="Atualizar a lista">
              <Ionicons name="refresh" size={18} color={colors.subtle} />
            </Pressable>
          ) : null}
        </View>
        {error ? <Text style={st.err}>{error}</Text> : null}
        {typed && !items.some((i) => i.id === typed) ? (
          <SheetItem
            icon="create-outline"
            label={`Usar “${typed}”`}
            onPress={() => {
              setOpen(false)
              onChange(typed)
            }}
            testID={testID ? `${testID}-typed` : undefined}
          />
        ) : null}
        {allowEmpty ? (
          <SheetItem
            icon="remove-circle-outline"
            label={emptyLabel}
            onPress={() => {
              setOpen(false)
              onChange('')
            }}
          />
        ) : null}
        {filtered.slice(0, 200).map((i) => (
          <SheetItem
            key={i.id}
            icon={i.id === value ? 'radio-button-on' : 'radio-button-off'}
            label={i.name || i.id}
            detail={
              [i.name && i.name !== i.id ? i.id : null, i.detail].filter(Boolean).join(' · ') ||
              undefined
            }
            onPress={() => {
              setOpen(false)
              onChange(i.id)
            }}
            testID={testID ? `${testID}-item-${i.id}` : undefined}
          />
        ))}
      </Sheet>
    </>
  )
}

const useStyles = makeStyles((c) => ({
  // linha de grupo com tile de ícone neutro (= ListItem): título do campo e o valor embaixo
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 56
  },
  tile: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center'
  },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { color: c.fg, fontSize: 16 },
  rowValue: { color: c.subtle, fontSize: 14, lineHeight: 19 },
  rowSub: { color: c.subtle, fontSize: 13, lineHeight: 18 },
  warnPad: { paddingHorizontal: spacing.lg, paddingBottom: spacing.md },
  // busca da folha: pílula sem borda (`hover` aparece sobre a folha nos dois esquemas)
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 44,
    marginHorizontal: 4,
    marginBottom: spacing.sm,
    borderRadius: radius.pill,
    backgroundColor: c.hover,
    paddingHorizontal: 14
  },
  searchInput: { flex: 1, color: c.fg, fontSize: 16, paddingVertical: 0 },
  err: { color: c.danger, fontSize: 13, marginHorizontal: spacing.sm, marginBottom: 6 },
  hint: {
    color: c.subtle,
    fontSize: 13,
    lineHeight: 18,
    marginHorizontal: spacing.sm,
    marginBottom: spacing.sm
  },
  pLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  pLabel: { color: c.fg, fontSize: 16 },
  pLabelStack: { color: c.subtle, fontSize: 13, fontWeight: '500' }
}))

/**
 * Parâmetros do modelo de voz (specs vendorados do desktop): só os escolhidos são gravados. Um grupo
 * próprio (números e escolhas como linhas); os de texto vêm depois, soltos, com o rótulo em cima.
 */
export function VoiceParamsEditor({
  specs,
  values,
  onChange,
  testID
}: {
  specs: import('@shared/voiceParams').VoiceParamSpec[]
  values: import('@shared/voiceParams').VoiceParamValues
  onChange: (key: string, v: import('@shared/voiceParams').VoiceParamValue | null) => void
  testID?: string
}) {
  if (!specs.length) return null
  const tidOf = (key: string) => (testID ? `${testID}-${key}` : undefined)
  const rows = specs.filter(
    (s) => s.kind === 'number' || s.kind === 'boolean' || s.kind === 'select'
  )
  const texts = specs.filter((s) => !rows.includes(s))
  return (
    <View style={{ gap: spacing.md }}>
      {rows.length ? (
        <Group>
          {rows.map((s) => {
            const cur = values[s.key]
            const tid = tidOf(s.key)
            if (s.kind === 'number')
              return (
                <NumberField
                  key={s.key}
                  label={s.label}
                  value={typeof cur === 'number' ? cur : null}
                  onChange={(v) => onChange(s.key, v ?? null)}
                  min={s.min ?? 0}
                  max={s.max ?? 1}
                  int={(s.decimals ?? 2) === 0}
                  placeholder={s.unsetLabel ?? (s.neutral != null ? String(s.neutral) : 'padrão')}
                  help={s.help || undefined}
                  testID={tid}
                />
              )
            const options =
              s.kind === 'boolean'
                ? [
                    { value: '__unset', label: 'Padrão' },
                    { value: 'true', label: 'Sim' },
                    { value: 'false', label: 'Não' }
                  ]
                : [
                    { value: '__unset', label: s.unsetLabel ?? 'Padrão' },
                    ...(s.options ?? []).map((o) => ({ value: o.value, label: o.label }))
                  ]
            return (
              <View key={s.key} style={{ gap: spacing.sm, paddingVertical: spacing.sm }}>
                <ParamLabel label={s.label} help={s.help} testID={tid} />
                <Segmented
                  options={options}
                  value={cur === undefined ? '__unset' : String(cur)}
                  onChange={(o) =>
                    onChange(
                      s.key,
                      o === '__unset' ? null : s.kind === 'boolean' ? o === 'true' : o
                    )
                  }
                  testID={tid}
                />
              </View>
            )
          })}
        </Group>
      ) : null}
      {texts.map((s) => {
        const cur = values[s.key]
        const tid = tidOf(s.key)
        return (
          <View key={s.key} style={{ gap: spacing.sm }}>
            <ParamLabel label={s.label} help={s.help} testID={tid} stack />
            <Multiline
              value={typeof cur === 'string' ? cur : ''}
              onChangeText={(t) => onChange(s.key, t.trim() ? t : null)}
              placeholder={s.placeholder}
              minHeight={60}
              testID={tid}
            />
          </View>
        )
      })}
    </View>
  )
}

/** Rótulo de um parâmetro com a ajuda dele no (?) (`stack`: acima de um texto longo, 13/500). */
function ParamLabel({
  label,
  help,
  testID,
  stack
}: {
  label: string
  help?: string
  testID?: string
  stack?: boolean
}) {
  const st = useStyles()
  return (
    <View style={[st.pLabelRow, stack && { marginLeft: 4 }]}>
      <Text style={stack ? st.pLabelStack : st.pLabel}>{label}</Text>
      {help ? (
        <HelpButton title={label} testID={testID ? `${testID}-help` : undefined}>
          {help}
        </HelpButton>
      ) : null}
    </View>
  )
}
