// Escolha de provedor + modelo (lista do /models do provedor com busca, ou id digitado) e o campo
// que a abre — usados no Novo chat, nas personas, no modelo padrão, no título automático e no
// resumidor do Smart-Approve. Só provedores de chat (a ElevenLabs é só voz).
import Ionicons from '@expo/vector-icons/Ionicons'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import { isChatProvider } from '@shared/providerKinds'
import type { ModelInfo, Provider } from '@shared/types'
import { describeError } from '@/account/errors'
import { modelLabel } from '@shared/models'
import { listModels, warmModelNames } from '@/agent/providers'
import { useModelLabel } from '@/chat/useModelLabel'
import { providerChoices, remoteNote, pickerPlan, type PickerPlan } from '@/remote/hostEnvUi'
import { useHostEnv, useHostModels } from '@/remote/hostEnvReact'
import { useRouter } from 'expo-router'
import { Chip, type ChipTone } from '@/ui/Help'
import { Sheet } from '@/ui/Sheet'
import { useSurface } from '@/ui/surface'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

export interface ModelsState {
  pid: string
  list: ModelInfo[] | null
  error: string | null
}

/** Modelos do provedor (cache de 5 min do providers.ts). */
export function useModels(provider: Provider | null): ModelsState {
  const [models, setModels] = useState<ModelsState>({ pid: '', list: null, error: null })
  useEffect(() => {
    if (!provider) return
    let alive = true
    listModels(provider)
      .then((list) => alive && setModels({ pid: provider.id, list, error: null }))
      .catch(
        (e: unknown) =>
          alive && setModels({ pid: provider.id, list: null, error: describeError(e) })
      )
    return () => {
      alive = false
    }
  }, [provider])
  return models
}

export const chatProvidersOf = (list: Provider[]): Provider[] => list.filter(isChatProvider)

export function ModelPicker({
  visible,
  onClose,
  providers,
  providerId,
  model,
  models,
  error,
  onProvider,
  onModel,
  noneLabel,
  onNone,
  host
}: {
  visible: boolean
  onClose: () => void
  providers: { id: string; name: string }[]
  providerId: string
  model: string
  models: ModelInfo[] | null
  error: string | null
  onProvider: (id: string) => void
  onModel: (id: string) => void
  /** Opção "nenhum"/"usar o padrão" no topo (ex.: título automático desligado). */
  noneLabel?: string
  onNone?: () => void
  /**
   * Chat que roda em OUTRO dispositivo (1.28.0): provedores do host (os que ele não usa vão
   * desabilitados, com o motivo), modelos do host e o ID livre quando não há lista.
   */
  host?: {
    hostName: string
    plan: PickerPlan
  }
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const [q, setQ] = useState('')
  const needle = q.trim().toLowerCase()
  const shown = (models ?? [])
    .filter(
      (m) =>
        !needle ||
        m.id.toLowerCase().includes(needle) ||
        (m.name ?? '').toLowerCase().includes(needle)
    )
    .slice(0, 300)
  return (
    <Sheet visible={visible} onClose={onClose} title="Modelo" testID="model-picker" maxHeight="90%">
      {noneLabel && onNone ? (
        <Pressable
          onPress={onNone}
          style={({ pressed }) => [st.modelRow, pressed && st.pressed]}
          testID="model-none"
        >
          <Ionicons name="remove-circle-outline" size={20} color={colors.subtle} />
          <Text style={[st.modelId, st.flex, !model && { color: colors.accentStrong }]}>
            {noneLabel}
          </Text>
        </Pressable>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={st.chips}
      >
        {providers.map((p) => {
          const on = p.id === providerId
          const off = !!host && host.plan.chips.find((c) => c.id === p.id)?.available === false
          return (
            <Pressable
              key={p.id}
              onPress={() => !off && onProvider(p.id)}
              disabled={off}
              accessibilityState={{ disabled: off, selected: on }}
              style={({ pressed }) => [
                st.chip,
                on && st.chipOn,
                pressed && !on && !off && st.chipPressed,
                off && st.chipOff
              ]}
              testID={`provider-${p.name}`}
            >
              <Text style={[st.chipText, on && st.chipTextOn]}>{p.name}</Text>
            </Pressable>
          )
        })}
      </ScrollView>
      {host ? (
        <View style={st.hostBox} testID="model-picker-host">
          <Text style={st.hint}>{remoteNote(host.hostName)}</Text>
          {host.plan.disabledNotes.map((t) => (
            <Text key={t} style={[st.hint, { color: colors.warning }]} testID="model-provider-off">
              {t}
            </Text>
          ))}
          {host.plan.note ? (
            <Text style={st.hint} testID="model-host-note">
              {host.plan.note}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={st.search}>
        <Ionicons name="search" size={18} color={colors.subtle} />
        <TextInput
          testID="model-search"
          value={q}
          onChangeText={setQ}
          placeholder="Buscar ou digitar o id do modelo"
          placeholderTextColor={colors.faint}
          autoCapitalize="none"
          autoCorrect={false}
          style={st.searchInput}
        />
      </View>
      {q.trim() && !shown.some((m) => m.id === q.trim()) && (host?.plan.canTypeId ?? true) ? (
        <Pressable
          onPress={() => onModel(q.trim())}
          style={({ pressed }) => [st.modelRow, pressed && st.pressed]}
          testID="model-use-typed"
        >
          <Ionicons name="create-outline" size={20} color={colors.subtle} />
          <Text style={[st.modelId, st.flex]}>Usar “{q.trim()}”</Text>
        </Pressable>
      ) : null}
      {error ? <Text style={[st.hint, { color: colors.warning }]}>{error}</Text> : null}
      {(host ? host.plan.loading : !models && !error && providerId) ? (
        <ActivityIndicator color={colors.subtle} style={{ marginVertical: 16 }} />
      ) : null}
      {shown.map((m) => (
        <Pressable
          key={m.id}
          onPress={() => onModel(m.id)}
          style={({ pressed }) => [st.modelRow, pressed && st.pressed]}
          testID={`model-${m.id}`}
        >
          <View style={st.flex}>
            {/* o nome do modelo; a chave (id) embaixo, com o contexto */}
            <Text
              style={[st.modelId, m.id === model && { color: colors.accentStrong }]}
              numberOfLines={1}
            >
              {modelLabel(m.id, m.name)}
            </Text>
            <Text style={st.sub} numberOfLines={1}>
              {[
                m.id,
                m.contextLength ? `${Math.round(m.contextLength / 1000)}k` : null,
                m.supportsTools === false ? 'sem tools' : null
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
          {m.id === model ? (
            <Ionicons name="checkmark" size={20} color={colors.accentStrong} />
          ) : null}
        </Pressable>
      ))}
    </Sheet>
  )
}

/**
 * Campo "Modelo" completo: linha com o modelo atual e a folha de escolha. `value` null = sem modelo
 * (mostra `placeholder`); com `noneLabel`, a folha oferece voltar a "nenhum".
 */
export function ModelField({
  providers,
  value,
  onChange,
  placeholder = 'Escolher modelo',
  noneLabel,
  testID,
  note,
  noteTone = 'neutral',
  remoteChat
}: {
  providers: Provider[]
  value: { providerId: string | null; model: string | null } | null
  onChange: (v: { providerId: string; model: string } | null) => void
  placeholder?: string
  noneLabel?: string
  testID?: string
  /** Fato curto sobre o valor (chip: "segue “Novos chats”", "definido nesta persona"). */
  note?: string | null
  noteTone?: ChipTone
  /**
   * Chat que roda em OUTRO dispositivo (1.28.0, §8.6 "Ambiente do host"): o id do chat. Os provedores
   * e os modelos são os do host (`host.env`/`models.list`) — nada de GET /models neste aparelho.
   */
  remoteChat?: string
}) {
  const st = useStyles()
  const { colors } = useTheme()
  // numa folha (`elevated`) o grupo usa `hover` — `surface` sumiria no claro (ui/surface.ts)
  const onSheet = useSurface() === 'sheet'
  const router = useRouter()
  const chat = chatProvidersOf(providers)
  const [open, setOpen] = useState(false)
  const [pid, setPid] = useState<string>(value?.providerId ?? chat[0]?.id ?? '')
  // valor trocado de fora (outro dispositivo): o provedor da folha acompanha (ajuste no render)
  const [seen, setSeen] = useState(value?.providerId ?? null)
  if ((value?.providerId ?? null) !== seen) {
    setSeen(value?.providerId ?? null)
    if (value?.providerId) setPid(value.providerId)
  }
  const provider = chat.find((p) => p.id === pid) ?? null
  // chat remoto: a lista vem do host (ou, host celular/antigo, só as de API que este aparelho busca);
  // sem `remoteChat` nada disso roda (hooks sem efeito) e vale o GET /models de sempre
  const models = useModels(open && !remoteChat ? provider : null)
  const envView = useHostEnv(remoteChat ?? null, open)
  const hostName = envView?.host.name ?? 'o host'
  const hostCurrent = useHostModels(remoteChat ?? null, value?.providerId ?? null, false)
  const hostOpen = useHostModels(remoteChat ?? null, open ? pid : null, open)
  const current = value?.providerId ? chat.find((p) => p.id === value.providerId) : null
  const missing = !!value?.providerId && !current
  const choices = remoteChat
    ? providerChoices({
        providers: chat,
        env: envView?.env ?? null,
        current: value?.providerId ?? null,
        host: hostName
      })
    : null
  const plan = choices
    ? pickerPlan({ choices, pid, models: hostOpen, envNote: envView?.note ?? null })
    : null
  const currentOff = choices?.find((c) => c.id === value?.providerId)
  const info = remoteChat
    ? (hostCurrent?.models?.find((m) => m.id === value?.model) ?? null)
    : models.pid === value?.providerId
      ? models.list?.find((m) => m.id === value?.model)
      : null
  // o nome do modelo no título (1.21.0): a lista em cache do provedor (aquecida sem abrir a folha);
  // num chat remoto não se busca nada aqui — os nomes chegam com a lista do host
  useEffect(() => {
    if (!remoteChat) warmModelNames(current)
  }, [current, remoteChat])
  const name = useModelLabel(value?.model, info?.name, value?.providerId)
  return (
    <>
      <Pressable
        // sem provedor de chat: o aviso é a ação (cadastrar)
        onPress={() => (chat.length ? setOpen(true) : router.push('/settings/providers'))}
        style={({ pressed }) => [
          st.card,
          onSheet && st.cardOnSheet,
          !chat.length && st.cardWarn,
          pressed && (chat.length ? { backgroundColor: colors.active } : { opacity: 0.7 })
        ]}
        testID={testID}
        accessibilityRole="button"
      >
        <View style={[st.tile, !chat.length && st.tileWarn]}>
          <Ionicons
            name="hardware-chip-outline"
            size={18}
            color={chat.length ? colors.subtle : colors.warning}
          />
        </View>
        <View style={st.cardText}>
          <Text style={[st.cardTitle, !chat.length && { color: colors.warning }]} numberOfLines={1}>
            {value?.model && !missing
              ? name
              : chat.length
                ? placeholder
                : '⚠ Sem provedor de chat · Cadastrar'}
          </Text>
          {missing || current ? (
            <Text style={st.sub} numberOfLines={2}>
              {missing
                ? 'O provedor deste modelo não existe mais.'
                : `${current!.name}${name !== value?.model ? ` · ${value?.model}` : ''}${info?.contextLength ? ` · ${Math.round(info.contextLength / 1000)}k de contexto` : ''}`}
            </Text>
          ) : null}
          {currentOff && !currentOff.available ? (
            <Text
              style={[st.sub, { color: colors.warning }]}
              testID={testID ? `${testID}-off` : undefined}
            >
              {`Indisponível em ${hostName}: ${currentOff.reason ?? 'o host não consegue usar este provedor agora.'}`}
            </Text>
          ) : null}
          {note ? (
            <View style={{ marginTop: 4 }}>
              <Chip label={note} tone={noteTone} testID={testID ? `${testID}-note` : undefined} />
            </View>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.faint} />
      </Pressable>
      <ModelPicker
        visible={open}
        onClose={() => setOpen(false)}
        providers={choices ?? chat}
        providerId={pid}
        model={value?.providerId === pid ? (value?.model ?? '') : ''}
        models={plan ? plan.models : models.pid === pid ? models.list : null}
        error={plan ? plan.error : models.pid === pid ? models.error : null}
        onProvider={setPid}
        onModel={(m) => {
          onChange({ providerId: pid, model: m })
          setOpen(false)
        }}
        noneLabel={noneLabel}
        onNone={
          noneLabel
            ? () => {
                onChange(null)
                setOpen(false)
              }
            : undefined
        }
        host={plan ? { hostName, plan } : undefined}
      />
    </>
  )
}

const useStyles = makeStyles((c) => ({
  flex: { flex: 1 },
  hint: { color: c.subtle, fontSize: 13, lineHeight: 18, marginHorizontal: 10 },
  // provedores: pílulas de 36 (`hover`; o escolhido `accentSoft` + `accentStrong`), sem borda
  chips: { gap: spacing.sm, paddingVertical: 4, paddingHorizontal: 4 },
  chip: {
    height: 36,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: c.hover
  },
  chipPressed: { backgroundColor: c.active },
  chipOn: { backgroundColor: c.accentSoft },
  chipOff: { opacity: 0.45 },
  hostBox: { gap: 4, marginBottom: 4 },
  chipText: { color: c.muted, fontSize: 14, fontWeight: '500' },
  chipTextOn: { color: c.accentStrong },
  // o campo: um grupo de uma linha (tile neutro, modelo 16, provedor 14 subtle, ›)
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 64,
    borderRadius: radius.lg,
    backgroundColor: c.surface
  },
  cardOnSheet: { backgroundColor: c.hover },
  cardWarn: { backgroundColor: c.warningSoft },
  tile: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center'
  },
  tileWarn: { backgroundColor: c.warningSoft },
  cardText: { flex: 1, gap: 2 },
  cardTitle: { color: c.fg, fontSize: 16 },
  sub: { color: c.subtle, fontSize: 14, lineHeight: 19 },
  // busca da folha: pílula de 44 sem borda (`hover` aparece sobre a folha nos dois esquemas)
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginVertical: spacing.sm,
    marginHorizontal: 4,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: c.hover
  },
  searchInput: { flex: 1, color: c.fg, fontSize: 16, paddingVertical: 0 },
  // linhas da folha (= SheetItem): sem divisores, pressionado `hover` raio 12
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 52,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: radius.md
  },
  pressed: { backgroundColor: c.hover },
  modelId: { color: c.fg, fontSize: 16 }
}))
