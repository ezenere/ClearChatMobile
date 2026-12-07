// Novo chat executado NESTE celular: persona (personas sincronizadas), provedor + modelo (provedores
// sincronizados; modelos pelo /models do provedor, com busca), parâmetros que o modelo aceita
// (@shared/modelParams) e as tools: as que o celular roda e, esmaecidas, as só do computador — a
// lista do chat é a mesma em todo aparelho (§4.3.6); o celular só manda ao modelo as que executa.
// Como vão (1.11.0): "Enviar tools compactadas" com o que vai junto, o chip "compacta"/"completa" e a
// definição de cada uma; 1.12.0: o modo efetivo com o provedor + modelo escolhidos (busca nativa do
// provedor ou versão local, com o motivo e o aviso), "adiada"/"carregada" e o item exato.
// Nada vira próprio do chat por causa do aparelho, só o que o usuário muda aqui. Roda aqui ao enviar.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { providerKind } from '@shared/providerKinds'
import { ENGINE_META } from '@shared/webSearchSettings'
import { withTool } from '@shared/deviceTools'
import type { ChatConfig, ChatParams, ToolName } from '@shared/types'
import { describeError } from '@/account/errors'
import { useSession } from '@/account/react'
import { readAt, settings as settingsService } from '@/settings/react'
import { ChatAvatar } from '@/chat/ChatBits'
import { useModelLabel } from '@/chat/useModelLabel'
import { store } from '@/data/native'
import { MOBILE_TOOLS } from '@/agent/request'
import { locationToolHelp, toolLabel } from '@/agent/toolLabels'
import { searchPlan } from '@/agent/tools/web'
import { hostStack } from '@/host/native'
import { kv } from '@/account/native'
import {
  rememberChoice,
  STORAGE_TEXT,
  storageOffer,
  type NewChatStorage
} from '@/host/storageChoice'
import { useLiveSupported } from '@/live/react'
import {
  finalizeNewChat,
  initialPresetId,
  presetFromPlain,
  resolveNewChat,
  type NewChatSettings
} from '@/host/newChat'
import { ComputerToolsGroup } from '@/settings/ComputerTools'
import { Group, GroupDivider, GroupRow } from '@/settings/config/common'
import { CompactToolsCard, ToolSendLine } from '@/settings/ToolsSend'
import { toolSearchViewOf } from '@/settings/toolSearchUi'
import { useToolSearchCapsVersion } from '@/settings/useToolSearch'
import { ModelPicker, useModels } from '@/settings/ModelPicker'
import { ParamsEditor, withParam } from '@/settings/ParamsEditor'
import { FieldLabel } from '@/settings/ui'
import { Button } from '@/ui/Button'
import { BottomBarButton } from '@/ui/BottomBar'
import { Card, ToggleRow } from '@/ui/Card'
import { Chip, Chips } from '@/ui/Help'
import { useToast } from '@/ui/Toast'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

const TOOL_HELP: Partial<Record<ToolName, string>> = {
  web_search: 'Pesquisa na web pelos buscadores configurados.',
  browse_url: 'Abre e lê páginas (sem executar JavaScript).',
  list_models: 'Lista os modelos dos seus provedores.',
  ask_user: 'Faz perguntas de múltipla escolha a você.',
  datetime: 'Data e hora do celular, no fuso dele.',
  weather: 'Previsão do tempo (Open-Meteo), num lugar ou onde você está.'
}

export default function NewChatScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const toast = useToast()
  const st = useStyles()
  const { colors } = useTheme()
  const [presets] = useState(() =>
    store
      .plainsOf('preset')
      .map((r) => presetFromPlain(r.id, r.plain))
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  )
  const [providers] = useState(() =>
    hostStack.providers().filter((p) => providerKind(p) !== 'elevenlabs')
  )
  const [settings] = useState<NewChatSettings>(() => ({
    defaultModel: store.setting('defaultModel') ?? null,
    defaultSystemPrompt: store.setting<string>('defaultSystemPrompt') ?? null,
    defaultPresetId: store.setting<string>('defaultPresetId') ?? null
  }))
  const [presetId, setPresetId] = useState<string | null>(() =>
    initialPresetId(presets, settings.defaultPresetId)
  )
  const preset = presets.find((p) => p.id === presetId) ?? null
  const base = useMemo(
    () => resolveNewChat(settings, providers, preset),
    [settings, providers, preset]
  )
  const [providerId, setProviderId] = useState(base.providerId)
  const [model, setModel] = useState(base.model)
  const [params, setParams] = useState<ChatParams>(base.params ?? {})
  const [tools, setTools] = useState<ToolName[]>(base.enabledTools)
  // como as tools vão (1.11.0): o que a persona (ou o padrão do app) define
  const [send, setSend] = useState<Pick<ChatConfig, 'toolsCompact' | 'toolsFull'>>({
    toolsCompact: base.toolsCompact,
    toolsFull: base.toolsFull
  })
  const sendCfg = { ...send, nativeTools: base.nativeTools }
  const patchSend = (p: Partial<ChatConfig>) =>
    setSend((s) => ({
      toolsCompact: p.toolsCompact ?? s.toolsCompact,
      toolsFull: p.toolsFull ?? s.toolsFull
    }))
  const [picker, setPicker] = useState(false)
  const [creating, setCreating] = useState(false)
  const local = useSession().phase === 'local'
  // §23.1/§23.10: "Salvar online" · "Só neste aparelho" (padrão = a última escolha daqui)
  const liveSupported = useLiveSupported()
  const offer = storageOffer(kv, !local, liveSupported)
  const [storagePick, setStoragePick] = useState<NewChatStorage | null>(null)
  const storage: NewChatStorage = offer.show ? (storagePick ?? offer.storage) : offer.storage
  /** Sem modelo padrão (começo do uso): o modelo escolhido aqui vira o padrão dos próximos. */
  const noDefault = !settings.defaultModel?.model
  const [saveDefault, setSaveDefault] = useState(true)

  /** Trocar de persona: o resto volta ao que ela define. */
  const pickPreset = (id: string) => {
    const b = resolveNewChat(settings, providers, presets.find((p) => p.id === id) ?? null)
    setPresetId(id)
    setProviderId(b.providerId)
    setModel(b.model)
    setParams(b.params ?? {})
    setTools(b.enabledTools)
    setSend({ toolsCompact: b.toolsCompact, toolsFull: b.toolsFull })
  }

  const provider = providers.find((p) => p.id === providerId) ?? null
  const models = useModels(provider)
  const modelList = models.pid === providerId ? models.list : null
  const info = modelList?.find((m) => m.id === model) ?? null
  // o nome do modelo (1.21.0), não a chave — a chave fica embaixo
  const modelName = useModelLabel(model, info?.name, providerId)
  const engines = searchPlan((id) => store.setting(id)).map((e) => ENGINE_META[e.id].label)
  // busca nativa (1.12.0): o modo com o provedor + modelo + tools do formulário (o da 1ª request)
  const tv = useToolSearchCapsVersion()
  const toolView = readAt(tv, () =>
    toolSearchViewOf({
      cfg: { ...base, providerId, model: model.trim(), params, enabledTools: tools, ...send },
      provider,
      model,
      models: modelList
    })
  )

  const create = async () => {
    if (!provider || !model.trim()) {
      toast('Escolha o modelo do chat.', 'danger')
      return
    }
    setCreating(true)
    try {
      const config = finalizeNewChat(
        base,
        { providerId, model: model.trim(), params, tools, presetId, ...send },
        providers
      )
      if (noDefault && saveDefault)
        settingsService.setSetting('defaultModel', { providerId, model: model.trim() })
      if (offer.show) rememberChoice(kv, storage)
      const { chat } = hostStack.repo.createChat({ config, title: '', storage })
      router.replace({ pathname: '/chat/[id]', params: { id: chat.id } })
    } catch (e) {
      toast(describeError(e), 'danger')
      setCreating(false)
    }
  }

  return (
    <View style={[st.root, { paddingTop: insets.top }]} testID="screen-new-chat">
      <View style={st.header}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={8}
          style={({ pressed }) => [st.iconBtn, pressed && { backgroundColor: colors.hover }]}
          accessibilityLabel="Voltar"
          testID="new-back"
        >
          <Ionicons name="chevron-back" size={24} color={colors.fg} />
        </Pressable>
        <View style={st.headText}>
          <Text style={st.title} numberOfLines={1}>
            Novo chat
          </Text>
          <Text style={st.sub} numberOfLines={1}>
            {storage === 'live' && !local
              ? 'Executado e guardado só neste celular'
              : 'Executado neste celular'}
          </Text>
        </View>
      </View>
      <View style={st.sheet}>
        <ScrollView
          contentContainerStyle={st.body}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {!providers.length ? (
            // aviso com ação: o botão é o aviso
            <View testID="new-no-provider">
              <Button
                title="Nenhum provedor · Adicionar"
                variant="warning"
                onPress={() =>
                  router.replace({ pathname: '/settings/provider/[id]', params: { id: 'new' } })
                }
                accessibilityHint={
                  local
                    ? 'Cadastre um provedor (OpenRouter, Anthropic ou OpenAI-compatible) com a sua chave de API — ela fica só neste celular.'
                    : 'Cadastre um provedor (OpenRouter, Anthropic ou OpenAI-compatible) — aqui ou no computador; ele sincroniza com a chave cifrada.'
                }
                testID="new-add-provider"
              />
            </View>
          ) : null}

          {presets.length ? (
            <>
              <FieldLabel>Persona</FieldLabel>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={st.chips}
              >
                {presets.map((p) => {
                  const on = p.id === presetId
                  return (
                    <Pressable
                      key={p.id}
                      onPress={() => pickPreset(p.id)}
                      style={({ pressed }) => [
                        st.persona,
                        on ? st.personaOn : pressed && { backgroundColor: colors.active }
                      ]}
                      testID={`persona-${p.name}`}
                      accessibilityState={{ selected: on }}
                    >
                      <ChatAvatar icon={p.icon} size={30} />
                      <Text style={[st.personaText, on && st.personaTextOn]} numberOfLines={1}>
                        {p.name || 'Persona'}
                      </Text>
                    </Pressable>
                  )
                })}
              </ScrollView>
              {preset?.description ? <Text style={st.hint}>{preset.description}</Text> : null}
            </>
          ) : null}

          <FieldLabel>Modelo</FieldLabel>
          <Card padded={false}>
            <Pressable
              onPress={() => setPicker(true)}
              style={({ pressed }) => [st.modelRow, pressed && { backgroundColor: colors.hover }]}
              testID="new-model"
              disabled={!providers.length}
            >
              <View style={st.tile}>
                <Ionicons name="hardware-chip-outline" size={18} color={colors.subtle} />
              </View>
              <View style={st.flex}>
                <Text style={st.cardTitle} numberOfLines={1}>
                  {modelName || 'Escolher modelo'}
                </Text>
                <Text style={st.cardSub} numberOfLines={1}>
                  {provider ? provider.name : 'Sem provedor'}
                  {model && modelName !== model ? ` · ${model}` : ''}
                  {info?.contextLength
                    ? ` · ${Math.round(info.contextLength / 1000)}k de contexto`
                    : ''}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.faint} />
            </Pressable>
            {provider && noDefault ? (
              <>
                <GroupDivider />
                <GroupRow>
                  <ToggleRow
                    title="Usar como modelo padrão"
                    help="Os próximos chats já abrem com este modelo (Configurações → Novos chats)."
                    value={saveDefault}
                    onChange={setSaveDefault}
                    testID="new-save-default"
                  />
                </GroupRow>
              </>
            ) : null}
          </Card>

          {provider ? (
            <>
              <FieldLabel>Parâmetros</FieldLabel>
              <ParamsEditor
                provider={provider}
                model={model}
                info={info}
                params={params}
                onParam={(k, v) => setParams((p) => withParam(p, k, v))}
              />
            </>
          ) : null}

          {offer.show ? (
            <>
              <FieldLabel
                testID="new-storage"
                help={`${STORAGE_TEXT.online.title}: ${STORAGE_TEXT.online.detail}\n\n${STORAGE_TEXT.live.title}: ${STORAGE_TEXT.live.detail}`}
              >
                Onde guardar
              </FieldLabel>
              <View style={st.seg} testID="new-storage">
                {(['online', 'live'] as const).map((k) => {
                  const on = storage === k
                  return (
                    <Pressable
                      key={k}
                      onPress={() => setStoragePick(k)}
                      style={[st.segItem, on && st.segOn]}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      testID={`new-storage-${k}`}
                    >
                      <Ionicons
                        name={k === 'online' ? 'cloud-outline' : 'phone-portrait-outline'}
                        size={16}
                        color={on ? colors.fg : colors.subtle}
                      />
                      <Text style={[st.segText, on && st.segTextOn]} numberOfLines={1}>
                        {STORAGE_TEXT[k].title}
                      </Text>
                    </Pressable>
                  )
                })}
              </View>
            </>
          ) : null}

          <FieldLabel>Ferramentas</FieldLabel>
          <CompactToolsCard
            cfg={sendCfg}
            onChange={(toolsCompact) => patchSend({ toolsCompact })}
            sent={MOBILE_TOOLS.filter((t) => tools.includes(t))}
            view={toolView}
            testID="new-tools-compact"
          />
          <Group>
            {MOBILE_TOOLS.map((t) => (
              <View key={t}>
                <ToggleRow
                  title={toolLabel(t)}
                  help={TOOL_HELP[t] ?? locationToolHelp(t)}
                  value={tools.includes(t)}
                  onChange={(v) => setTools((x) => withTool(x, t, v))}
                  testID={`tool-${t}`}
                />
                <ToolSendLine
                  name={t}
                  cfg={sendCfg}
                  patch={patchSend}
                  enabled={tools.includes(t)}
                  view={toolView}
                  testID={`new-tool-send-${t}`}
                />
              </View>
            ))}
            {tools.includes('web_search') ? (
              <View style={st.enginesRow}>
                <Chips>
                  <Chip
                    label={
                      engines.length ? `buscadores: ${engines.join(' → ')}` : 'nenhum buscador'
                    }
                    tone={engines.length ? 'neutral' : 'warning'}
                    detail={
                      engines.length
                        ? 'A ordem e as chaves ficam em Configurações → Pesquisa na web.'
                        : 'Nenhum buscador habilitado nas configurações sincronizadas (Configurações → Pesquisa na web).'
                    }
                    testID="new-engines"
                  />
                </Chips>
              </View>
            ) : null}
          </Group>
          <ComputerToolsGroup
            tools={tools}
            onToggle={(t, v) => setTools((x) => withTool(x, t, v))}
            send={{ cfg: sendCfg, patch: patchSend, view: toolView }}
          />
        </ScrollView>
        <BottomBarButton
          title="Começar conversa"
          icon="chatbubble-ellipses-outline"
          loading={creating}
          disabled={!provider || !model.trim()}
          onPress={() => void create()}
          testID="new-create"
        />
      </View>
      <ModelPicker
        visible={picker}
        onClose={() => setPicker(false)}
        providers={providers}
        providerId={providerId}
        model={model}
        models={modelList}
        error={models.pid === providerId ? models.error : null}
        onProvider={(id) => {
          setProviderId(id)
          setModel('')
        }}
        onModel={(m) => {
          setModel(m)
          setPicker(false)
        }}
      />
    </View>
  )
}

// DESIGN.md §4: cabeçalho na moldura (voltar 40 + título 17/600 à esquerda com subtítulo 13), corpo
// na folha; grupos `surface` raio 16 sem borda; escolhas em pílula/segmentado sem borda
const useStyles = makeStyles((c, t) => ({
  root: { flex: 1, backgroundColor: c.frame },
  header: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headText: { flex: 1, paddingRight: spacing.lg },
  title: { color: c.fg, fontSize: 17, lineHeight: 22, fontWeight: '600' },
  sub: { color: c.subtle, fontSize: 13, lineHeight: 17 },
  sheet: {
    flex: 1,
    backgroundColor: c.bg,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden'
  },
  body: { padding: spacing.lg, paddingBottom: spacing.xl, gap: spacing.sm },
  flex: { flex: 1, gap: 2 },
  hint: { color: c.subtle, fontSize: 14, lineHeight: 20, marginHorizontal: 4 },
  chips: { gap: spacing.sm, paddingVertical: 2 },
  persona: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingLeft: 6,
    paddingRight: 14,
    height: 42,
    borderRadius: radius.pill,
    backgroundColor: c.hover,
    maxWidth: 200
  },
  personaOn: { backgroundColor: c.accentSoft },
  personaText: { color: c.muted, fontSize: 14, fontWeight: '500', flexShrink: 1 },
  personaTextOn: { color: c.accentStrong },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 60,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md
  },
  tile: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cardTitle: { color: c.fg, fontSize: 16, fontWeight: '500' },
  cardSub: { color: c.subtle, fontSize: 14 },
  // = Segmented de settings/ui (com ícone)
  seg: {
    flexDirection: 'row',
    borderRadius: radius.md,
    backgroundColor: c.hover,
    padding: 3,
    gap: 3
  },
  segItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 34,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 9
  },
  segOn:
    t.scheme === 'dark'
      ? { backgroundColor: c.active }
      : {
          backgroundColor: c.surface,
          shadowColor: '#000',
          shadowOpacity: 0.08,
          shadowRadius: 3,
          shadowOffset: { width: 0, height: 1 },
          elevation: 1
        },
  segText: { color: c.muted, fontSize: 14, fontWeight: '500' },
  segTextOn: { color: c.fg },
  enginesRow: { paddingVertical: spacing.sm }
}))
