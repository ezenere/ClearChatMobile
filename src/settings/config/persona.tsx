// Configurações → Personas → editar/criar (= editor do desktop, enxuto) em árvore (`./tree`,
// 2026-12-04): na raiz o ícone, o nome, a descrição, a busca e as abas do desktop como linhas —
// Modelo (par provedor + modelo ou "usar o padrão", parâmetros, system prompt), Chat (janela e
// compactação, assinatura do app, contexto, opções do computador), Tools (Ferramentas → também no
// celular / memória e skills / só no computador — mesma lista em todo aparelho, §4.3.6; Envio das
// tools: "Enviar tools compactadas" e o modo efetivo com o modelo da persona, 1.11.0/1.12.0), Memória
// (coleções ativas e onde grava — é a persona que define a memória dos chats novos) e Voz (fala,
// transcrição e a chamada de voz da persona — `VoiceConfigEditor` em partes). Cada seção numa
// subpágina (rotas `settings/persona/[id]/[...path]`); o rascunho fica no layout (`PersonaDraft`),
// então andar entre as páginas não perde nada, e o pé "Descartar alterações" / "Salvar persona" (só
// com algo a salvar) aparece em todas. Salvar não sai de onde você está.
// Campos não alterados seguem "Novos chats"; os que o celular não edita ficam como estão.
import { createContext, useContext, useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { APP_SIGNATURES, normalizeAppSignatureId } from '@shared/appSignatures'
import { compactToolsOn } from '@shared/compactTools'
import { DEFAULT_COMPACT_THRESHOLD, DEFAULT_SYSTEM_PROMPT } from '@shared/defaults'
import { COMPUTER_TOOL_NAMES, withTool } from '@shared/deviceTools'
import { normalizeMemoryConfig, type MemoryCollection } from '@shared/memory'
import {
  patchPresetConfig,
  presetEdited,
  type PresetConfig,
  type PresetFields
} from '@shared/presets'
import { TOOL_NAMES } from '@shared/tools'
import type { ChatConfig, Preset, ToolName } from '@shared/types'
import { normalizeVoiceCallConfig, type VoiceCallPromptMode } from '@shared/voice'
import { describeError } from '@/account/errors'
import { MOBILE_TOOLS } from '@/agent/request'
import { locationToolHelp, toolLabel } from '@/agent/toolLabels'
import { ChatAvatar } from '@/chat/ChatBits'
import { followersByPreset } from '@/data/inherit'
import { store } from '@/data/native'
import { LOCATION_TOOLS } from '@/location/service'
import { ComputerToolsGroup } from '@/settings/ComputerTools'
import { MemoryConfigEditor, type MemoryEditorPart } from '@/settings/MemoryConfigEditor'
import { ModelField, chatProvidersOf, useModels, type ModelsState } from '@/settings/ModelPicker'
import { ParamsEditor, withParam } from '@/settings/ParamsEditor'
import {
  ComputerOptions,
  ContextEditor,
  EnvironmentOption,
  SignatureEditor
} from '@/settings/PersonaAdvanced'
import { CompactToolsCard, OtherToolsGroup, ToolSendLine } from '@/settings/ToolsSend'
import { VoiceConfigEditor, type VoiceEditorPart } from '@/settings/VoiceConfigEditor'
import { readAt, settings } from '@/settings/react'
import { resolvePresetConfig } from '@/settings/records'
import { toolSearchViewOf } from '@/settings/toolSearchUi'
import { FieldLabel, IconPicker, Multiline, SettingsScreen } from '@/settings/ui'
import { useToolSearchCapsVersion } from '@/settings/useToolSearch'
import { useVoiceCallInheritance } from '@/settings/voiceUi'
import { BottomBarButton } from '@/ui/BottomBar'
import { TextButton } from '@/ui/Button'
import { Banner, Card, Divider, ToggleRow } from '@/ui/Card'
import { Chip, Chips } from '@/ui/Help'
import { TextField } from '@/ui/TextField'
import { useToast } from '@/ui/Toast'
import { spacing } from '@/ui/theme'
import { TreePage } from '../tree/TreePage'
import { MemoryBox, TOOL_HELP, configStyles, countOn, onOff } from './common'
import { configTree, type ConfigSpec } from './tree'

function loadDefaults() {
  return {
    defaultModel: settings.setting<{ providerId?: string | null; model?: string | null }>(
      'defaultModel'
    ),
    defaultSystemPrompt: settings.setting<string>('defaultSystemPrompt') ?? null
  }
}

/** Os campos do editor a partir da persona gravada (nova: os padrões do formulário). */
function fieldsOf(p: Preset | null): PresetFields {
  return {
    name: p?.name ?? '',
    icon: p?.icon || 'sparkles',
    description: p?.description ?? '',
    config: p?.config ?? {}
  }
}

function loadCollections(): MemoryCollection[] {
  try {
    return settings.collections()
  } catch {
    return []
  }
}

type Providers = ReturnType<typeof settings.providers>

export interface PersonaCtx {
  isNew: boolean
  /** A persona gravada: a aberta ou, depois de "Criar persona", a criada. */
  saved: Preset | null
  name: string
  setName: (v: string) => void
  icon: string
  setIcon: (v: string) => void
  description: string
  setDescription: (v: string) => void
  error: string | null
  draft: PresetConfig
  setDraft: (f: (d: PresetConfig) => PresetConfig) => void
  /** A config resolvida (o rascunho sobre "Novos chats"). */
  cfg: ReturnType<typeof resolvePresetConfig>['cfg']
  missingProvider: boolean
  patch: (p: Partial<ChatConfig>) => void
  unset: (...keys: (keyof ChatConfig)[]) => void
  providers: Providers
  provider: Providers[number] | null
  info: NonNullable<ModelsState['list']>[number] | null
  toolView: ReturnType<typeof toolSearchViewOf>
  cols: MemoryCollection[]
  voiceInherit: ReturnType<typeof useVoiceCallInheritance>
  /** Chats que seguem esta persona ao vivo. */
  following: number
  dirty: boolean
  save: () => void
  discard: () => void
  tools: ToolName[]
  toggleTool: (t: ToolName, on: boolean) => void
  /** "Também no celular" = as tools que o celular executa (MOBILE_TOOLS). */
  portable: ToolName[]
}

const Ctx = createContext<PersonaCtx | null>(null)

/** O rascunho da persona `id` ('new' = nova), compartilhado pelas páginas do editor. */
export function PersonaDraftProvider({ id, children }: { id: string; children: ReactNode }) {
  const isNew = id === 'new'
  const toast = useToast()
  // a persona gravada: a aberta ou, depois de "Criar persona", a criada — salvar não sai da tela e o
  // próximo salvar parte do que foi gravado agora
  const [saved, setSaved] = useState(() => (isNew ? null : settings.preset(id)))
  const [providers] = useState(() => settings.providers())
  const [defaults] = useState(loadDefaults)
  const [cols] = useState(loadCollections)
  const [name, setName] = useState(() => fieldsOf(saved).name)
  const [icon, setIcon] = useState(() => fieldsOf(saved).icon)
  const [description, setDescription] = useState(() => fieldsOf(saved).description)
  const [draft, setDraft] = useState<PresetConfig>(() => fieldsOf(saved).config)
  const [error, setError] = useState<string | null>(null)
  const voiceInherit = useVoiceCallInheritance()
  // chats que seguem esta persona ao vivo (1.10.0): mudar aqui muda os campos que eles não mudaram
  const [following] = useState(() => (isNew ? 0 : (followersByPreset(store).get(id) ?? 0)))
  const { cfg, missingProvider } = resolvePresetConfig(defaults, providers, draft)
  const patch = (p: Partial<ChatConfig>) => setDraft((d) => patchPresetConfig(d, p))
  const unset = (...keys: (keyof ChatConfig)[]) =>
    setDraft((d) => {
      const next = { ...d } as Record<string, unknown>
      for (const k of keys) delete next[k]
      return next as PresetConfig
    })

  const provider = chatProvidersOf(providers).find((p) => p.id === cfg.providerId) ?? null
  const models = useModels(provider)
  // busca nativa (1.12.0): o modo efetivo com o modelo da persona (só a config — sem histórico)
  const tv = useToolSearchCapsVersion()
  const toolView = readAt(tv, () =>
    toolSearchViewOf({ cfg, provider, model: cfg.model, models: models.list })
  )

  // o pé da tela (salvar/descartar) só aparece com algo a salvar; persona nova sempre
  const dirty = !saved || presetEdited(fieldsOf(saved), { name, icon, description, config: draft })
  const load = (p: Preset | null) => {
    const f = fieldsOf(p)
    setName(f.name)
    setIcon(f.icon)
    setDescription(f.description)
    setDraft(f.config)
  }

  const save = () => {
    try {
      const result = settings.savePreset(
        { name, description, icon, config: draft },
        saved?.id,
        saved
          ? {
              name: saved.name,
              description: saved.description,
              icon: saved.icon,
              config: saved.config
            }
          : undefined
      )
      toast(saved ? `Persona “${result.name}” salva` : `Persona “${result.name}” criada`)
      // fica na tela, com o que foi gravado (inclui o que outro aparelho mudou nos outros campos)
      setSaved(result)
      load(result)
      setError(null)
    } catch (e) {
      setError(describeError(e))
    }
  }

  const tools = cfg.enabledTools ?? []
  const value: PersonaCtx = {
    isNew,
    saved,
    name,
    setName,
    icon,
    setIcon,
    description,
    setDescription,
    error,
    draft,
    setDraft,
    cfg,
    missingProvider,
    patch,
    unset,
    providers,
    provider,
    info:
      models.pid === cfg.providerId ? (models.list?.find((m) => m.id === cfg.model) ?? null) : null,
    toolView,
    cols,
    voiceInherit,
    following,
    dirty,
    save,
    discard: () => load(saved),
    tools,
    // a lista inteira: as do computador e as desconhecidas ficam (§4.3.6)
    toggleTool: (t, on) => patch({ enabledTools: withTool(tools, t, on) }),
    portable: [...TOOL_NAMES, ...LOCATION_TOOLS].filter((t) => MOBILE_TOOLS.includes(t))
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

// ---------------------------------------------------------------- páginas

function PersonaHead({ c }: { c: PersonaCtx }) {
  const [icons, setIcons] = useState(false)
  return (
    <>
      <View style={st.head}>
        <Pressable
          onPress={() => setIcons((v) => !v)}
          accessibilityLabel="Escolher ícone"
          testID="persona-icon"
        >
          <ChatAvatar icon={c.icon} size={52} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <TextField
            testID="persona-name"
            label="Nome"
            value={c.name}
            onChangeText={c.setName}
            placeholder="Ex.: Revisor de código"
          />
        </View>
      </View>
      {icons ? (
        <Card>
          <IconPicker
            value={c.icon}
            onChange={(v) => {
              if (v) c.setIcon(v)
              setIcons(false)
            }}
          />
        </Card>
      ) : null}
      <TextField
        testID="persona-description"
        label="Descrição"
        value={c.description}
        onChangeText={c.setDescription}
        multiline
        submitBehavior="blurAndSubmit"
        placeholder="Opcional — para que serve esta persona"
      />
      {c.following ? (
        <Chips>
          <Chip
            label={c.following === 1 ? '1 chat segue' : `${c.following} chats seguem`}
            detail={`${c.following === 1 ? '1 chat segue' : `${c.following} chats seguem`} esta persona ao vivo: o que eles não mudaram para si muda junto.`}
            testID="persona-following"
          />
        </Chips>
      ) : null}
    </>
  )
}

const memoryPart = (part: MemoryEditorPart) =>
  function MemoryPart(c: PersonaCtx): ReactNode {
    const editor = (
      <MemoryConfigEditor
        cfg={normalizeMemoryConfig(c.cfg.memory)}
        cols={c.cols}
        onChange={(memory) => c.patch({ memory })}
        show={[part]}
      />
    )
    return part === 'collections' ? <MemoryBox>{editor}</MemoryBox> : editor
  }

const voicePart = (show: readonly VoiceEditorPart[]) =>
  function VoicePart(c: PersonaCtx): ReactNode {
    return (
      <VoiceConfigEditor
        value={c.cfg.voice}
        onChange={(voice) => c.patch({ voice })}
        providers={c.providers}
        defaults={c.voiceInherit.defaults}
        tagsSupport={c.voiceInherit.tagsSupport}
        device={c.voiceInherit.device}
        signature={{
          appSignature: c.cfg.appSignature ?? null,
          appSignatureCustom: c.cfg.appSignatureCustom ?? null
        }}
        chatTools={c.cfg.enabledTools ?? null}
        compactCfg={c.cfg}
        toolSearch={c.toolView}
        show={show}
      />
    )
  }

const PROMPT_MODE: Record<VoiceCallPromptMode, string> = {
  append: 'complementar',
  replace: 'substituto',
  none: 'nenhum'
}
const voiceOf = (c: PersonaCtx) => normalizeVoiceCallConfig(c.cfg.voice ?? null)
/** Valor próprio da persona ou "segue o padrão" (Configurações → Voz). */
const ownOr = (v: string | null | undefined) => v ?? 'segue o padrão'
const ownModel = (c: PersonaCtx) => !!c.draft.model?.trim() && !c.missingProvider
const ownSend = (c: PersonaCtx) =>
  c.draft.toolsCompact !== undefined || c.draft.toolsFull !== undefined

// ---------------------------------------------------------------- a árvore

const PERSONA_SPEC: ConfigSpec<PersonaCtx> = {
  model: {
    summary: (c) =>
      c.cfg.model ? `${c.cfg.model}${ownModel(c) ? '' : ' · segue “Novos chats”'}` : 'Modelo padrão'
  },
  'model/model': {
    summary: (c) =>
      c.missingProvider
        ? 'provedor apagado · usa o padrão'
        : ownModel(c)
          ? (c.cfg.model ?? null)
          : 'segue “Novos chats”',
    render: (c) => (
      <>
        <ModelField
          providers={c.providers}
          value={c.cfg.model ? { providerId: c.cfg.providerId, model: c.cfg.model } : null}
          onChange={(v) =>
            v
              ? c.patch({ providerId: v.providerId, model: v.model })
              : c.unset('providerId', 'model')
          }
          noneLabel="Usar o modelo padrão"
          note={
            c.missingProvider
              ? 'provedor apagado · usa o padrão'
              : ownModel(c)
                ? 'definido nesta persona'
                : 'segue “Novos chats”'
          }
          noteTone={c.missingProvider ? 'warning' : ownModel(c) ? 'accent' : 'neutral'}
          testID="persona-model"
        />
        {ownModel(c) || c.missingProvider ? (
          <TextButton
            title="Usar o padrão"
            icon="arrow-undo-outline"
            onPress={() => c.unset('providerId', 'model')}
            testID="persona-model-default"
          />
        ) : null}
      </>
    )
  },
  'model/params': {
    visible: (c) => !!c.provider && !!c.cfg.model,
    summary: (c) => {
      const n = Object.entries(c.cfg.params ?? {}).filter(
        ([k, v]) => k !== 'extraBody' && v != null
      ).length
      return n ? `${n} ${n === 1 ? 'definido' : 'definidos'}` : 'padrão do modelo'
    },
    render: (c) =>
      c.provider && c.cfg.model ? (
        <ParamsEditor
          provider={c.provider}
          model={c.cfg.model}
          info={c.info}
          params={c.cfg.params ?? {}}
          onParam={(k, v) => c.setDraft((d) => ({ ...d, params: withParam(d.params ?? {}, k, v) }))}
        />
      ) : null
  },
  'model/prompt': {
    summary: (c) =>
      c.draft.systemPrompt !== undefined ? 'definido nesta persona' : 'segue “Novos chats”',
    render: (c) => (
      <>
        <FieldLabel
          chips={
            <Chip
              label={
                c.draft.systemPrompt !== undefined
                  ? 'definido nesta persona'
                  : 'segue “Novos chats”'
              }
              tone={c.draft.systemPrompt !== undefined ? 'accent' : 'neutral'}
              testID="persona-system-prompt-source"
            />
          }
          right={
            c.draft.systemPrompt !== undefined ? (
              <TextButton
                title="Usar o padrão"
                icon="arrow-undo-outline"
                onPress={() => c.unset('systemPrompt')}
              />
            ) : undefined
          }
        >
          System prompt
        </FieldLabel>
        <Multiline
          testID="persona-system-prompt"
          value={c.cfg.systemPrompt ?? DEFAULT_SYSTEM_PROMPT}
          onChangeText={(systemPrompt) => c.patch({ systemPrompt })}
          minHeight={150}
        />
      </>
    )
  },

  chat: {
    summary: (c) =>
      `Compactar em ${Math.round((c.cfg.compactThreshold ?? DEFAULT_COMPACT_THRESHOLD) * 100)}% · ${APP_SIGNATURES.find((x) => x.id === normalizeAppSignatureId(c.cfg.appSignature))?.label ?? 'sem assinatura'}`
  },
  'chat/context': {
    summary: (c) => `Bloco de ambiente: ${onOff(c.cfg.envInPrompt)}`,
    render: (c) => <EnvironmentOption cfg={c.cfg} patch={c.patch} />
  },
  'chat/compaction': {
    summary: (c) =>
      `Sugerir em ${Math.round((c.cfg.compactThreshold ?? DEFAULT_COMPACT_THRESHOLD) * 100)}% · automática: ${c.cfg.autoCompact ? 'sim' : 'não'}`,
    render: (c) => <ContextEditor cfg={c.cfg} patch={c.patch} />
  },
  'chat/root': {
    summary: (c) =>
      `Confinar: ${c.cfg.confineToRoot !== false ? 'sim' : 'não'} · sandbox: ${c.cfg.sandboxBash ? 'sim' : 'não'}`,
    render: (c) => <ComputerOptions cfg={c.cfg} patch={c.patch} />
  },
  'chat/signature': {
    summary: (c) =>
      APP_SIGNATURES.find((s) => s.id === normalizeAppSignatureId(c.cfg.appSignature))?.label,
    render: (c) => <SignatureEditor cfg={c.cfg} patch={c.patch} />
  },

  tools: {
    summary: (c) =>
      `${c.tools.length} ${c.tools.length === 1 ? 'ligada' : 'ligadas'} · ${compactToolsOn(c.cfg) ? 'compactadas' : 'completas'}`
  },
  'tools/list': {
    summary: (c) => `${c.tools.length} ${c.tools.length === 1 ? 'ligada' : 'ligadas'}`
  },
  'tools/list/phone': {
    summary: (c) => countOn(c.portable, c.tools),
    render: (c) => (
      <Card padded={false}>
        {c.portable.map((t, i) => (
          <View key={t} style={configStyles.toolRow}>
            {i ? <Divider /> : null}
            <ToggleRow
              title={toolLabel(t)}
              help={TOOL_HELP[t] ?? locationToolHelp(t)}
              value={c.tools.includes(t)}
              onChange={(v) => c.toggleTool(t, v)}
              testID={`persona-tool-${t}`}
            />
            <ToolSendLine
              name={t}
              cfg={c.cfg}
              patch={c.patch}
              enabled={c.tools.includes(t)}
              view={c.toolView}
              testID={`persona-tool-send-${t}`}
            />
          </View>
        ))}
      </Card>
    )
  },
  'tools/list/other': {
    // só com a compactação ligada (= `OtherToolsGroup`)
    visible: (c) => compactToolsOn(c.cfg),
    summary: () => 'Como vão as tools da memória e das skills',
    render: (c) => (
      <OtherToolsGroup cfg={c.cfg} patch={c.patch} view={c.toolView} testID="persona-tools-other" />
    )
  },
  'tools/list/computer': {
    summary: (c) => countOn(COMPUTER_TOOL_NAMES, c.tools),
    render: (c) => (
      <ComputerToolsGroup
        tools={c.tools}
        onToggle={c.toggleTool}
        rowTestID={(t) => `persona-tool-${t}`}
        send={{ cfg: c.cfg, patch: c.patch, view: c.toolView }}
      />
    )
  },
  'tools/sending': {
    summary: (c) =>
      [
        compactToolsOn(c.cfg) ? 'compactadas' : 'completas',
        ownSend(c) ? 'definido nesta persona' : 'padrão do app'
      ].join(' · '),
    render: (c) => (
      <>
        <FieldLabel
          chips={
            <Chip
              label={ownSend(c) ? 'definido nesta persona' : 'padrão do app'}
              detail={
                ownSend(c)
                  ? 'Definido nesta persona (compactação e as que vão completas).'
                  : 'Segue o padrão do app: compactadas, nenhuma completa.'
              }
              tone={ownSend(c) ? 'accent' : 'neutral'}
              testID="persona-tools-send-source"
            />
          }
          right={
            ownSend(c) ? (
              <TextButton
                title="Usar o padrão"
                icon="arrow-undo-outline"
                onPress={() => c.unset('toolsCompact', 'toolsFull')}
                testID="persona-tools-send-default"
              />
            ) : undefined
          }
        >
          Envio das tools
        </FieldLabel>
        <CompactToolsCard
          cfg={c.cfg}
          onChange={(toolsCompact) => c.patch({ toolsCompact })}
          sent={c.portable.filter((t) => c.tools.includes(t))}
          view={c.toolView}
          testID="persona-tools-compact"
        />
      </>
    )
  },

  memory: {
    summary: (c) => {
      const m = normalizeMemoryConfig(c.cfg.memory)
      return m.enabled
        ? `ligada · ${m.collections.length} ${m.collections.length === 1 ? 'coleção ativa' : 'coleções ativas'}`
        : 'desligada'
    }
  },
  'memory/enabled': { render: memoryPart('enabled') },
  'memory/collections': {
    summary: (c) => {
      const n = normalizeMemoryConfig(c.cfg.memory).collections.length
      return `${n} ${n === 1 ? 'ativa' : 'ativas'}`
    },
    render: memoryPart('collections')
  },
  'memory/extraction': { render: memoryPart('extraction') },
  'memory/subagents': { render: memoryPart('subagents') },

  voice: {
    summary: (c) => {
      const v = voiceOf(c)
      return `Chamada: ${v.enabled == null ? 'segue o padrão' : onOff(v.enabled, 'ligada', 'desligada')}`
    }
  },
  'voice/tts': {
    summary: (c) => (voiceOf(c).tts ? 'definida nesta persona' : 'segue o padrão'),
    render: voicePart(['tts'])
  },
  'voice/stt': {
    summary: (c) => (voiceOf(c).stt ? 'definida nesta persona' : 'segue o padrão'),
    render: voicePart(['stt'])
  },
  'voice/call': {
    summary: (c) => {
      const v = voiceOf(c)
      return v.enabled == null ? 'segue o padrão' : onOff(v.enabled, 'ligada', 'desligada')
    },
    render: voicePart(['intro', 'enabled', 'end-call'])
  },
  'voice/call/model': {
    summary: (c) => voiceOf(c).model?.model ?? 'Igual ao chat',
    render: voicePart(['model'])
  },
  'voice/call/prompt': {
    summary: (c) => {
      const v = voiceOf(c)
      return ownOr(v.promptMode ? PROMPT_MODE[v.promptMode] : null)
    },
    render: voicePart(['prompt'])
  },
  'voice/call/tags': {
    summary: (c) => {
      const v = voiceOf(c)
      return ownOr(v.audioTags == null ? null : onOff(v.audioTags, 'ligadas', 'desligadas'))
    },
    render: voicePart(['tags'])
  },
  'voice/call/fillers': {
    summary: (c) => {
      const v = voiceOf(c)
      return ownOr(v.fillers ? onOff(v.fillers.enabled, 'ligados', 'desligados') : null)
    },
    render: voicePart(['fillers'])
  },
  'voice/call/tool-phrases': {
    summary: (c) => {
      const v = voiceOf(c)
      return ownOr(v.toolPhrases == null ? null : onOff(v.toolPhrases, 'ligadas', 'desligadas'))
    },
    render: voicePart(['tool-phrases'])
  },
  'voice/call/tools': {
    summary: (c) => {
      const t = voiceOf(c).tools?.enabledTools
      return t ? `${t.length} próprias` : 'as do chat'
    },
    render: voicePart(['tools'])
  }
}

const PERSONA_TREE = configTree(PERSONA_SPEC, {
  title: 'Persona',
  help: 'Campos não alterados seguem “Novos chats”. Os chats que seguem esta persona ao vivo mudam junto no que eles não mudaram para si.'
})

/** Uma página do editor de persona (`path` vazio = a raiz, com nome/ícone/descrição e a busca). */
export function PersonaEditorScreen({ path }: { path: string[] }) {
  const c = useContext(Ctx)
  if (!c || (!c.isNew && !c.saved))
    return (
      <SettingsScreen title="Persona">
        <Banner tone="warning">Esta persona não existe mais (pode ter sido apagada).</Banner>
      </SettingsScreen>
    )
  const footer = c.dirty ? (
    <BottomBarButton
      title={c.saved ? 'Salvar persona' : 'Criar persona'}
      icon="checkmark"
      disabled={!c.name.trim()}
      onPress={c.save}
      testID="persona-save"
      secondary={
        c.saved
          ? { title: 'Descartar alterações', onPress: c.discard, testID: 'persona-discard' }
          : undefined
      }
    />
  ) : undefined
  return (
    <TreePage
      root={PERSONA_TREE}
      ctx={c}
      path={path}
      base={`/settings/persona/${c.isNew ? 'new' : (c.saved?.id ?? 'new')}`}
      title={c.saved ? 'Persona' : 'Nova persona'}
      searchPlaceholder="Procurar na persona"
      testID={path.length ? `screen-persona-${path.join('-')}` : 'screen-persona'}
      notice={c.error ? <Banner tone="danger">{c.error}</Banner> : null}
      footer={footer}
      top={<PersonaHead c={c} />}
    />
  )
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md }
})
