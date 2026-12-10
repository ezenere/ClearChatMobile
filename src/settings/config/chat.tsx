// Configurações de um chat (herança ao vivo da persona, protocolo 1.10.0 — §4.3.6; = abas Modelo ·
// Chat · Tools · Memória do painel do desktop) em árvore (`./tree`, 2026-12-04): a raiz com a busca e
// as abas como linhas; cada seção do desktop numa subpágina (Tools → Ferramentas → Também no celular,
// Tools → Aprovações → Terminal e web…), rotas `chat-config/[id]/[...path]`. Só a organização mudou:
// os campos e o que cada um faz são os da tela única de antes.
// Os campos que o chat não mudou seguem a persona de origem AO VIVO (e, onde ela não define, "Novos
// chats"); um campo mudado aqui vira deste chat — marcado com "↺ neste chat" (tocar mostra o valor que
// voltaria e de onde ele vem, com "Voltar a herdar"); a linha de cada página diz quantos campos dela
// são deste chat. A persona é um seletor (Chat → Persona): outra persona mantém os campos deste chat;
// "Nenhuma" congela os valores atuais (explicado e confirmado ali mesmo). Nas opções, a ★ marca o
// valor herdado e escolhê-la volta a herdar — nunca uma opção "herdar" duplicada.
// Chats do cache (executados aqui ou em outro dispositivo): grava o registro `chat` (LWW, §7.5).
// Chats só ao vivo de outro host (`?live=1`, §23.7 — segue nas subpáginas): cada mudança vai ao host
// por `chat.update`. Tudo que a tela mostra é a config EFETIVA — o mesmo que vai ao modelo (nada
// escondido). As tools só do computador (§4.3.6) ficam na lista do chat, esmaecidas e alternáveis,
// com a nota de que o celular não as manda ao modelo. Tools compactadas (1.11.0) e busca nativa
// (1.12.0): Tools → Envio das tools e o chip/definição de cada tool. Os campos que o celular não edita
// aparecem só para leitura, cada um na seção dele no desktop.
// Chat que roda em OUTRO dispositivo (online com host remoto ou só ao vivo, protocolo 1.28.0 —
// §8.6 "Ambiente do host"): este celular é só o controle remoto. Os valores seguem sendo os do chat;
// o que depende da máquina vem do host (`host.env`/`models.list`/`fs.dirs`/`chat.root`): provedores
// utilizáveis e modelos (com a `ModelInfo` dele), parâmetros e níveis de raciocínio, janela, raiz,
// sandbox, skills e os grupos de tools pelo tipo de aparelho DO HOST. Não existem aqui as prévias da
// request montadas com o ambiente deste aparelho (definição das tools, "O que vai junto", chips de
// compactação, bloco de ambiente) nem a voz do chat; nada de GET /models só por abrir a tela.
import { useLocalSearchParams } from 'expo-router'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import Ionicons from '@expo/vector-icons/Ionicons'
import { Text, View } from 'react-native'
import { APP_SIGNATURES, normalizeAppSignatureId } from '@shared/appSignatures'
import { ITEM_LABEL, modeLabel } from '@shared/approvalPolicy'
import { readUnit, type InheritConfig } from '@shared/chatInherit'
import { compactToolsOn } from '@shared/compactTools'
import { DEFAULT_COMPACT_THRESHOLD, DEFAULT_SYSTEM_PROMPT } from '@shared/defaults'
import { COMPUTER_TOOL_NAMES, withTool, type DeviceKind } from '@shared/deviceTools'
import { normalizeMemoryConfig, type MemoryCollection } from '@shared/memory'
import type { ParamKey } from '@shared/modelParams'
import { providerKind } from '@shared/providerKinds'
import { TOOL_NAMES } from '@shared/tools'
import type { ChatConfig, ReasoningEffort, ToolName } from '@shared/types'
import { describeError } from '@/account/errors'
import { modelDisplay } from '@/agent/modelNames'
import { MOBILE_TOOLS } from '@/agent/request'
import { locationToolHelp, toolLabel } from '@/agent/toolLabels'
import { ChatAvatar } from '@/chat/ChatBits'
import {
  ChatInheritProvider,
  InheritInline,
  InheritLabel,
  type ChatInheritCtx
} from '@/chat/InheritMark'
import {
  inheritView,
  ownCountText,
  personaPatch,
  revertPatch,
  unitLabel,
  unitValueText,
  type InheritView
} from '@/chat/inheritUi'
import { chatTitle } from '@/data/decode'
import { chatRecordFrom, effectiveOf, inheritEnvOf, presetConfigOf } from '@/data/inherit'
import { engine, store } from '@/data/native'
import { hostStack } from '@/host/native'
import { live } from '@/live/native'
import { useLiveVersion } from '@/live/react'
import type { EnvView, ModelsView } from '@/remote/hostEnv'
import { useHostEnv, useHostKey, useHostModels, hostEnv } from '@/remote/hostEnvReact'
import {
  dimGroupNote,
  hostCwdPath,
  hostKindOf,
  hostToolGroups,
  hostWindowText,
  paramsPlan,
  PARAMS_HOST_ONLY_NOTE,
  remoteNote,
  rootView
} from '@/remote/hostEnvUi'
import { remote } from '@/remote/native'
import type { HostRef } from '@/remote/types'
import { ComputerToolsGroup } from '@/settings/ComputerTools'
import { HostRootPage } from '@/settings/HostRoot'
import { HostSkillsList } from '@/settings/HostSkills'
import { HostToolGroup } from '@/settings/HostTools'
import { MemoryConfigEditor, type MemoryEditorPart } from '@/settings/MemoryConfigEditor'
import { ModelField, chatProvidersOf, useModels, type ModelsState } from '@/settings/ModelPicker'
import { ParamsEditor } from '@/settings/ParamsEditor'
import {
  autoCompactText,
  ComputerOptions,
  ContextEditor,
  EnvironmentOption,
  SignatureEditor,
  type LabelFn
} from '@/settings/PersonaAdvanced'
import { CompactToolsCard, OtherToolsGroup, ToolSendLine } from '@/settings/ToolsSend'
import { readAt, settings, useSettingsVersion } from '@/settings/react'
import { toolSearchViewOf } from '@/settings/toolSearchUi'
import { FieldLabel, Multiline, Row, SettingsScreen } from '@/settings/ui'
import { useToolSearchCapsVersion } from '@/settings/useToolSearch'
import { Button, TextButton } from '@/ui/Button'
import { Banner, Card, ToggleRow } from '@/ui/Card'
import { Chip } from '@/ui/Help'
import { Sheet, SheetItem } from '@/ui/Sheet'
import { useToast } from '@/ui/Toast'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'
import { TreePage, type SettingsNode } from '../tree/TreePage'
import { Group, MemoryBox, TOOL_HELP, countOn, onOff } from './common'
import { CONFIG_APPROVAL_GROUPS, configTree, remoteSpecOf, type ConfigSpec } from './tree'

interface Source {
  title: string
  record: InheritConfig
  /** Muda a config (patch com a semântica da herança — quem guarda o chat interpreta). */
  apply: (patch: Partial<InheritConfig>) => Promise<void>
  /** Chat só ao vivo de outro host: o nome dele (as mudanças vão por `chat.update`). */
  liveHost: string | null
}

/** Resposta do host mais nova que isto não é pedida de novo ao navegar entre as páginas da config. */
const RECENT_MS = 30_000

/** Versão que sobe quando o registro deste chat muda (pull, ao vivo, escrita local). */
function useChatVersion(chatId: string): number {
  const [v, setV] = useState(0)
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null
    const off = engine.subscribe((e) => {
      if (e.kind !== 'data' || (!e.all && !e.chats.includes(chatId))) return
      if (t) clearTimeout(t)
      t = setTimeout(() => setV((x) => x + 1), 40)
    })
    return () => {
      off()
      if (t) clearTimeout(t)
    }
  }, [chatId])
  return v
}

function readSource(chatId: string, isLive: boolean): Source | null {
  if (isLive) {
    const l = live.history(chatId)?.loaded
    const entry = live.entry(chatId)
    if (!l) return null
    return {
      title: chatTitle(l.chat.title),
      record: chatRecordFrom(store, l.chat.config),
      apply: async (patch) => {
        await remote.chatUpdate(chatId, { config: patch as Record<string, unknown> })
      },
      liveHost: entry?.host.name ?? 'o host'
    }
  }
  const p = store.getPlain('chat', chatId)
  if (!p) return null
  const record = hostStack.repo.record(chatId)
  if (!record) return null
  return {
    title: chatTitle(typeof p.title === 'string' ? p.title : ''),
    record,
    apply: async (patch) => hostStack.repo.updateChat(chatId, { config: patch }),
    liveHost: null
  }
}

/** Texto longo salvo ao sair do campo (e ao sair da tela); muda de fora → acompanha. */
function useDraft(
  value: string,
  save: (v: string) => void
): [string, (v: string) => void, () => void] {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  const latest = useRef({ text, value, save })
  if (value !== seen) {
    setSeen(value)
    setText(value)
  }
  useEffect(() => {
    latest.current = { text, value, save }
  })
  const commit = useCallback(() => {
    const l = latest.current
    if (l.text !== l.value) l.save(l.text)
  }, [])
  useEffect(() => commit, [commit])
  return [text, setText, commit]
}

type Providers = ReturnType<typeof settings.providers>
type Presets = ReturnType<typeof settings.presets>

/** O ambiente do host de um chat remoto, como a tela o usa. */
export interface RemoteCtx {
  host: HostRef
  /** Tipo de aparelho do HOST (computador/celular). */
  kind: DeviceKind
  /** `host.env` (null = nenhuma resposta e nada deduzido: só o valor atual e o ID livre). */
  view: EnvView | null
  /** Lista de modelos do provedor do chat, como o host a vê. */
  models: ModelsView | null
  /** A raiz que o host publicou no registro/anúncio. */
  hostCwd: string | null
  /** Skills do snapshot do stream (host antigo). */
  snapshotSkills: { name: string; description: string }[]
}

export interface ToolGroupsCtx {
  main: ToolName[]
  mainDim: ToolName[]
  other: ToolName[]
  otherDim: boolean
}

export interface ChatCtx {
  id: string
  src: Source
  record: InheritConfig
  eff: InheritConfig
  view: InheritView
  inherit: ChatInheritCtx
  presetId: string | null
  origin: Presets[number] | null
  presets: Presets
  providers: Providers
  providerName: (pid: string) => string | null
  provider: Providers[number] | null
  info: NonNullable<ModelsState['list']>[number] | null
  toolView: ReturnType<typeof toolSearchViewOf> | null
  cols: MemoryCollection[]
  run: (p: Partial<InheritConfig>, ok?: string) => void
  patch: (p: Partial<ChatConfig>) => void
  revert: (units: readonly string[]) => void
  label: LabelFn
  tools: ToolName[]
  toggleTool: (t: ToolName, on: boolean) => void
  /** As tools que o celular executa ("também no celular"). */
  portable: ToolName[]
  /**
   * Chat que roda em OUTRO dispositivo (1.28.0): o host e o que ele informou. null = roda neste
   * celular (nada muda).
   */
  remote: RemoteCtx | null
  /** Os grupos de tools das páginas "phone"/"computer" (pelo tipo de aparelho do host, se remoto). */
  groups: ToolGroupsCtx
  paramUnits: string[]
  approvalUnits: string[]
}

/** Tudo que as páginas do chat usam — relido a cada mudança do chat, das settings ou do ao vivo. */
function useChatCtx(id: string, isLive: boolean): ChatCtx | null {
  const toast = useToast()
  const sv = useSettingsVersion()
  const cv = useChatVersion(id)
  const lv = useLiveVersion()
  const tv = useToolSearchCapsVersion()
  // chat que roda em outro dispositivo (1.28.0): o host dele dá o ambiente (provedores, modelos,
  // raiz…); `hostKey` muda com o host e com o estado online/offline dele
  const hostKey = useHostKey(id)
  const isRemote = isLive || !!hostKey
  // cada página da árvore é uma tela com o seu contexto: respostas de poucos segundos não se repetem
  const envView = useHostEnv(isRemote ? id : null, true, RECENT_MS)
  // as versões são os gatilhos de releitura (o React Compiler memoiza chamadas a objetos externos)
  const src = readAt(sv + cv + lv, () => readSource(id, isLive))
  const providers = readAt(sv, () => settings.providers())
  const presets = readAt(sv, () => settings.presets())
  const [cols] = useState<MemoryCollection[]>(() => {
    try {
      return settings.collections()
    } catch {
      return []
    }
  })
  const env = readAt(sv, () => inheritEnvOf(store))
  const record = src?.record ?? null
  const presetId = record?.presetId ?? null
  const origin = presetId ? (presets.find((p) => p.id === presetId) ?? null) : null
  const personaCfg = readAt(sv, () => presetConfigOf(store, presetId))
  const providerName = (pid: string) => providers.find((p) => p.id === pid)?.name ?? null
  const view = record
    ? inheritView(
        record,
        origin && personaCfg ? { name: origin.name, config: personaCfg } : null,
        env,
        providerName
      )
    : null
  const eff: InheritConfig | null = record ? effectiveOf(store, record, env) : null
  const provider = eff
    ? (chatProvidersOf(providers).find((p) => p.id === eff.providerId) ?? null)
    : null
  // a lista de modelos: do HOST num chat remoto (nada de GET /models só por abrir a tela; as de API
  // de um host celular/antigo o serviço busca por conta própria), a deste aparelho nos outros
  const localModels = useModels(isRemote ? null : provider)
  const hostModels = useHostModels(isRemote ? id : null, provider?.id ?? null, true, RECENT_MS)
  const models: ModelsState = isRemote
    ? {
        pid: provider?.id ?? '',
        list: hostModels?.models ?? null,
        error: hostModels?.error ?? null
      }
    : localModels
  // busca nativa (1.12.0): o modo efetivo deste chat + modelo (o mesmo resolvedor da request; o
  // histórico da principal decide a mídia enviada — chats ao vivo de outro host, sem ele). Num chat
  // remoto a request é a do host: nada se calcula aqui.
  const toolView = readAt(cv + tv, () => {
    if (!eff || isRemote) return null
    const sid = isLive ? null : (hostStack.repo.chat(id)?.mainSessionId ?? null)
    return toolSearchViewOf({
      cfg: eff,
      provider,
      model: eff.model,
      chatId: id,
      ...(sid
        ? {
            sessionId: sid,
            history: hostStack.repo.path(sid),
            noReplay: hostStack.runner.noReplayIds(sid)
          }
        : {}),
      models: models.list
    })
  })
  if (!src || !record || !eff || !view) return null

  const run = (p: Partial<InheritConfig>, ok?: string) => {
    src
      .apply(p)
      .then(() => ok && toast(ok))
      .catch((e: unknown) => toast(describeError(e), 'danger'))
  }
  const revert = (units: readonly string[]) => {
    if (!units.length) return
    run(
      revertPatch(record, units),
      units.length === 1
        ? `${unitLabel(units[0])}: segue a persona de novo`
        : `${units.length} campos seguem a persona de novo`
    )
  }
  const tools = eff.enabledTools ?? []
  const patch = (p: Partial<ChatConfig>) => run(p)
  const own = view.own
  const portable: ToolName[] = [
    ...TOOL_NAMES,
    ...(MOBILE_TOOLS.filter((t) => !TOOL_NAMES.includes(t)) as ToolName[])
  ].filter((t) => MOBILE_TOOLS.includes(t))
  const hostRef: HostRef = envView?.host ??
    hostEnv.hostOf(id) ?? {
      deviceId: '',
      name: src.liveHost ?? 'o host',
      platform: '',
      online: false
    }
  const kind = hostKindOf(hostRef.platform)
  const hostGroups = hostToolGroups(kind)
  const remoteCtx: RemoteCtx | null = isRemote
    ? {
        host: hostRef,
        kind,
        view: envView,
        models: hostModels,
        hostCwd: isLive
          ? (live.entry(id)?.info.hostCwd ?? null)
          : hostCwdPath(store.getPlain('chat', id)?.hostCwd, hostRef.deviceId),
        snapshotSkills: remote.view(id)?.skills ?? []
      }
    : null
  return {
    id,
    src,
    record,
    eff,
    view,
    inherit: { view, revert },
    presetId,
    origin,
    presets,
    providers,
    providerName,
    provider,
    info:
      models.pid === eff.providerId ? (models.list?.find((m) => m.id === eff.model) ?? null) : null,
    toolView,
    remote: remoteCtx,
    groups: remoteCtx
      ? {
          main: hostGroups.main,
          mainDim: hostGroups.mainDim,
          other: hostGroups.other,
          otherDim: hostGroups.otherDim
        }
      : { main: portable, mainDim: [], other: [...COMPUTER_TOOL_NAMES], otherDim: true },
    cols,
    run,
    patch,
    revert,
    label: (title, units, right, help) => (
      <InheritLabel key={title} title={title} units={units} right={right} help={help} />
    ),
    tools,
    // a lista inteira: as do computador e as desconhecidas ficam (§4.3.6)
    toggleTool: (t, on) => patch({ enabledTools: withTool(tools, t, on) }),
    portable,
    paramUnits: Object.keys(eff.params ?? {})
      .concat(Object.keys(record.params ?? {}))
      .filter((k) => k !== 'extraBody')
      .map((k) => `params.${k}`),
    approvalUnits: [
      ...new Set([
        ...Object.keys(eff.approvalModes ?? {}),
        ...own.filter((u) => u.startsWith('approvalModes.')).map((u) => u.slice(14))
      ])
    ].map((k) => `approvalModes.${k}`)
  }
}

// ---------------------------------------------------------------- páginas

/** Linha de apoio (fato curto sobre o host) sob um controle. */
function Hint({ children, testID }: { children: ReactNode; testID?: string }) {
  const st = useStyles()
  return (
    <Text style={st.hint} testID={testID}>
      {children}
    </Text>
  )
}

/** Topo das configurações de um chat remoto: onde ele roda e o que o host disse (offline, antigo…). */
function RemoteBanner({ c }: { c: ChatCtx }) {
  if (!c.remote) return null
  const note = c.remote.view?.note
  return (
    <>
      <Banner tone="info" testID="chat-remote-note">
        {remoteNote(c.remote.host.name)}
      </Banner>
      {note ? (
        <Banner tone="warning" testID="chat-remote-env-note">
          {note}
        </Banner>
      ) : null}
    </>
  )
}

function PersonaPage({ c }: { c: ChatCtx }) {
  const st = useStyles()
  const { colors } = useTheme()
  const [picker, setPicker] = useState(false)
  const [confirmNone, setConfirmNone] = useState(false)
  const { view, origin, presetId, run, revert } = c
  const own = view.own
  const whereNote = c.src.liveHost
    ? ` As mudanças vão para ${c.src.liveHost}, que guarda o chat.`
    : ''
  return (
    <>
      <FieldLabel
        help={`O que você não muda aqui acompanha a persona ao vivo (e, onde ela não define, “Novos chats”). Campos sem marca seguem a persona; ↺ neste chat = deste chat. Trocar de persona mantém os campos deste chat; “Nenhuma” congela os valores atuais.${whereNote}`}
        testID="chat-persona-label"
        chips={
          <Chip
            label={
              view.active
                ? 'segue ao vivo'
                : view.legacy
                  ? 'cópia da criação'
                  : view.missing
                    ? 'persona ausente aqui'
                    : 'sem persona'
            }
            tone={view.active ? 'accent' : view.missing ? 'warning' : 'neutral'}
            detail={
              view.active
                ? `Segue “${view.personaName}” ao vivo: o que você não mudou aqui acompanha a persona.`
                : view.legacy
                  ? `Cópia de “${origin?.name}” feita na criação — passa a herdar ao vivo na próxima sincronização.`
                  : view.missing
                    ? 'A persona deste chat não existe neste aparelho: valem os valores do próprio chat.'
                    : 'Sem persona: todos os valores são deste chat. Escolha uma para herdar dela ao vivo (os campos que você mudou continuam deste chat).'
            }
            testID="persona-inherit-state"
          />
        }
      >
        Persona
      </FieldLabel>
      <Card padded={false}>
        <Row
          left={<ChatAvatar icon={origin?.icon} size={36} />}
          title={origin ? origin.name || 'Persona' : presetId ? '(persona apagada)' : 'Nenhuma'}
          onPress={() => setPicker(true)}
          right={<Ionicons name="chevron-forward" size={18} color={colors.faint} />}
          testID="chat-persona"
        />
      </Card>
      {confirmNone ? (
        <View style={st.warn} testID="persona-none-confirm">
          <Text style={st.warnText}>
            Sem persona, este chat fica com os valores que usa agora
            {origin ? ` (os herdados de “${origin.name}” são copiados para ele)` : ''} e deixa de
            acompanhar mudanças da persona e de “Novos chats”. Os campos que você já mudou continuam
            marcados — valem de novo se escolher uma persona depois.
          </Text>
          <View style={st.warnActions}>
            <Button
              title="Cancelar"
              variant="secondary"
              size="sm"
              full={false}
              onPress={() => setConfirmNone(false)}
              testID="persona-none-cancel"
            />
            <Button
              title="Ficar sem persona"
              size="sm"
              full={false}
              onPress={() => {
                setConfirmNone(false)
                run(personaPatch(null), 'Chat sem persona: valores atuais congelados')
              }}
              testID="persona-none-apply"
            />
          </View>
        </View>
      ) : (
        <View style={{ gap: 6 }} testID="persona-inherit-note">
          {view.active ? (
            <View style={st.ownLine}>
              <Chip
                label={own.length ? ownCountText(own.length) : 'nenhum campo próprio'}
                tone={own.length ? 'accent' : 'neutral'}
                testID="inherit-own-count"
              />
              {own.length ? (
                <TextButton
                  title="Voltar a herdar tudo"
                  icon="arrow-undo"
                  onPress={() => revert(own)}
                  testID="inherit-revert-all"
                />
              ) : null}
            </View>
          ) : null}
        </View>
      )}
      <Sheet
        visible={picker}
        onClose={() => setPicker(false)}
        title="Persona do chat"
        subtitle="Outra persona: os campos deste chat continuam; os outros passam a segui-la."
        testID="persona-picker"
      >
        {c.presets.map((p) => (
          <SheetItem
            key={p.id}
            icon={p.id === presetId ? 'radio-button-on' : 'radio-button-off'}
            label={p.name || 'Persona'}
            detail={p.description || undefined}
            onPress={() => {
              setPicker(false)
              setConfirmNone(false)
              if (p.id !== presetId)
                run(personaPatch(p.id), `Agora segue “${p.name}” — os campos deste chat continuam`)
            }}
            testID={`persona-pick-${p.name}`}
          />
        ))}
        <SheetItem
          icon={!presetId ? 'radio-button-on' : 'radio-button-off'}
          label="Nenhuma"
          detail="Congela os valores atuais; não acompanha nenhuma persona"
          onPress={() => {
            setPicker(false)
            if (presetId) setConfirmNone(true)
          }}
          testID="persona-pick-none"
        />
      </Sheet>
    </>
  )
}

function PromptPage({ c }: { c: ChatCtx }) {
  const { view } = c
  const [prompt, setPrompt, commitPrompt] = useDraft(
    c.eff.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
    (v) => c.patch({ systemPrompt: v })
  )
  return (
    <>
      {c.label(
        'System prompt',
        ['systemPrompt'],
        view.isOwn('systemPrompt') ? (
          <Chip label="deste chat" tone="accent" testID="chat-system-prompt-source" />
        ) : view.active ? (
          <Chip
            label={`herdado · ${view.source('systemPrompt')}`}
            detail="Editar aqui torna o campo deste chat."
            testID="chat-system-prompt-source"
          />
        ) : undefined,
        'Vai ao modelo exatamente como está escrito aqui.'
      )}
      <Multiline
        testID="chat-system-prompt"
        value={prompt}
        onChangeText={setPrompt}
        onBlur={commitPrompt}
        minHeight={150}
      />
    </>
  )
}

/** Campos sem editor no celular: o valor efetivo e de onde ele vem. */
function ReadOnlyUnits({ c, units }: { c: ChatCtx; units: readonly string[] }) {
  const st = useStyles()
  if (!units.length) return null
  return (
    <>
      <FieldLabel help="Estes campos se editam no computador; aqui aparecem os valores que o chat usa.">
        Editados no computador
      </FieldLabel>
      <Group>
        {units.map((u) => (
          <View key={u}>
            <InheritInline units={[u]} testID={`inherit-mark-${u}`}>
              <View style={st.other}>
                <Text style={st.otherTitle}>{unitLabel(u)}</Text>
                <Text style={st.otherValue} numberOfLines={3}>
                  {unitValueText(u, readUnit(c.eff, u), c.providerName)}
                </Text>
                {c.view.active && !c.view.isOwn(u) ? (
                  <Chip label={`herdado · ${c.view.source(u)}`} />
                ) : null}
              </View>
            </InheritInline>
          </View>
        ))}
      </Group>
    </>
  )
}

const memoryPart = (part: MemoryEditorPart) =>
  function MemoryPart(c: ChatCtx): ReactNode {
    const editor = (
      <MemoryConfigEditor
        cfg={normalizeMemoryConfig(c.eff.memory)}
        cols={c.cols}
        onChange={(memory) => c.patch({ memory })}
        show={[part]}
      />
    )
    return part === 'collections' ? <MemoryBox>{editor}</MemoryBox> : editor
  }

// ---------------------------------------------------------------- unidades e resumos

const REQUEST_UNITS = ['cacheEnabled', 'params.extraBody']
const SMART_UNITS = ['smartApprove', 'acceptEditsInRoot']
const SENDING_UNITS = ['toolsCompact', 'nativeTools', 'toolsInPrompt', 'toolsPromptText']
const COMPACTION_UNITS = [
  'contextWindow',
  'compactThreshold',
  'autoCompact',
  'autoCompactThreshold',
  'compactPrompt'
]
const toolUnits = (list: readonly string[]) =>
  list.flatMap((t) => [`enabledTools.${t}`, `toolsFull.${t}`])

/** As unidades da herança de cada página (a linha conta as que são deste chat). */
const UNITS: Record<string, (c: ChatCtx) => readonly string[]> = {
  'model/model': () => ['model'],
  'model/params': (c) => c.paramUnits,
  'model/prompt': () => ['systemPrompt'],
  'model/request': () => REQUEST_UNITS,
  'chat/context': () => ['envInPrompt'],
  'chat/compaction': () => COMPACTION_UNITS,
  'chat/root': () => ['confineToRoot', 'sandboxBash'],
  'chat/signature': () => ['appSignature'],
  'tools/list/phone': (c) => toolUnits([...c.groups.main, ...c.groups.mainDim]),
  'tools/list/computer': (c) => toolUnits(c.groups.other),
  ...Object.fromEntries(
    CONFIG_APPROVAL_GROUPS.map((g) => [
      `tools/approvals/${g.id}`,
      () => g.items.map((i) => `approvalModes.${i}`)
    ])
  ),
  'tools/skills': () => ['skills'],
  'tools/smart': () => SMART_UNITS,
  'tools/subagents': () => ['subagentSystemPrompt'],
  'tools/sending': () => SENDING_UNITS,
  'tools/limits': () => ['maxToolOutputChars'],
  memory: () => ['memory']
}

/** As unidades de uma página e de tudo abaixo dela. */
function unitsUnder(path: string, c: ChatCtx): string[] {
  return Object.entries(UNITS)
    .filter(([p]) => p === path || p.startsWith(`${path}/`))
    .flatMap(([, f]) => f(c))
}

/** Resumo + "↺ N campos deste chat" (quando a página tem campos próprios). */
const sum =
  (path: string, base: (c: ChatCtx) => string | null | undefined) =>
  (c: ChatCtx): string | null => {
    const own = c.view.active ? new Set(unitsUnder(path, c).filter(c.view.isOwn)).size : 0
    const mark = own ? `↺ ${own === 1 ? '1 campo deste chat' : `${own} campos deste chat`}` : null
    return [base(c), mark].filter(Boolean).join(' · ') || null
  }

const read = (c: ChatCtx, u: string) => unitValueText(u, readUnit(c.eff, u), c.providerName)
/** "Nome do modelo (Provedor)" — o nome (1.21.0), não a chave; sem nome conhecido, o id sem o prefixo. */
const modelText = (c: ChatCtx) => {
  const m = c.eff.model
  if (!m) return 'sem modelo'
  const name = modelDisplay(m, c.info?.name, c.eff.providerId)
  const p = c.eff.providerId ? c.providerName(c.eff.providerId) : null
  return p ? `${name} (${p})` : name
}

// ---------------------------------------------------------------- a árvore

const CHAT_SPEC: ConfigSpec<ChatCtx> = {
  model: { summary: sum('model', modelText) },
  'model/model': {
    summary: sum('model/model', modelText),
    render: (c) => (
      <>
        {c.label('Modelo', ['model'])}
        <ModelField
          providers={c.providers}
          value={c.eff.model ? { providerId: c.eff.providerId, model: c.eff.model } : null}
          onChange={(v) => v && c.patch({ providerId: v.providerId, model: v.model })}
          note={
            c.view.active && !c.view.isOwn('model')
              ? `herdado · ${c.view.source('model')}`
              : undefined
          }
          remoteChat={c.remote ? c.id : undefined}
          testID="chat-model"
        />
      </>
    )
  },
  'model/params': {
    visible: (c) => !!c.provider && !!c.eff.model,
    summary: sum('model/params', (c) => {
      const n = Object.entries(c.eff.params ?? {}).filter(
        ([k, v]) => k !== 'extraBody' && v != null
      ).length
      return n ? `${n} ${n === 1 ? 'definido' : 'definidos'}` : 'padrão do modelo'
    }),
    render: (c) =>
      c.provider && c.eff.model ? (
        <>
          {c.label('Parâmetros', c.paramUnits)}
          {paramsPlan({ remote: !!c.remote, kind: providerKind(c.provider), info: c.info }) ===
          'host-only' ? (
            <Hint testID="chat-params-host-only">{PARAMS_HOST_ONLY_NOTE}</Hint>
          ) : (
            <ParamsEditor
              provider={c.provider}
              model={c.eff.model}
              info={c.info}
              params={c.eff.params ?? {}}
              // o objeto inteiro (o `chat.update` troca a chave inteira, §23.7); null = remover
              onParam={(k, v) =>
                c.patch({
                  params: { ...(c.eff.params ?? {}), [k]: v ?? null } as ChatConfig['params']
                })
              }
              wrap={(k: ParamKey, row: ReactNode) => (
                <InheritInline units={[`params.${k}`]} testID={`inherit-mark-param-${k}`}>
                  {row}
                </InheritInline>
              )}
              inheritedEffort={
                c.view.active
                  ? {
                      value: c.view.inherited('params.reasoning_effort') as
                        ReasoningEffort | undefined,
                      own: c.view.isOwn('params.reasoning_effort'),
                      revert: () => c.revert(['params.reasoning_effort'])
                    }
                  : undefined
              }
            />
          )}
        </>
      ) : null
  },
  'model/prompt': {
    summary: sum('model/prompt', (c) =>
      (c.eff.systemPrompt ?? DEFAULT_SYSTEM_PROMPT) === DEFAULT_SYSTEM_PROMPT
        ? 'padrão'
        : 'personalizado'
    ),
    render: (c) => <PromptPage c={c} />
  },
  'model/request': {
    summary: sum('model/request', (c) => `Cache: ${read(c, 'cacheEnabled')}`),
    render: (c) => <ReadOnlyUnits c={c} units={REQUEST_UNITS} />
  },

  chat: {
    summary: sum('chat', (c) =>
      c.origin ? `Persona: ${c.origin.name}` : c.presetId ? '(persona apagada)' : 'Sem persona'
    )
  },
  'chat/persona': {
    summary: (c) =>
      [
        c.origin ? c.origin.name || 'Persona' : c.presetId ? '(persona apagada)' : 'Nenhuma',
        c.view.active ? 'segue ao vivo' : null,
        c.view.active && c.view.own.length ? ownCountText(c.view.own.length) : null
      ]
        .filter(Boolean)
        .join(' · '),
    render: (c) => <PersonaPage c={c} />
  },
  'chat/context': {
    summary: sum('chat/context', (c) => `Bloco de ambiente: ${onOff(c.eff.envInPrompt)}`),
    render: (c) => (
      <EnvironmentOption
        cfg={c.eff}
        patch={c.patch}
        label={c.label}
        remoteHost={c.remote?.host.name}
      />
    )
  },
  'chat/compaction': {
    summary: sum(
      'chat/compaction',
      (c) =>
        `Sugerir em ${Math.round((c.eff.compactThreshold ?? DEFAULT_COMPACT_THRESHOLD) * 100)}% · ${autoCompactText(c.eff)}`
    ),
    render: (c) => (
      <ContextEditor
        cfg={c.eff}
        patch={c.patch}
        label={c.label}
        where="neste chat"
        hostWindow={
          c.remote
            ? hostWindowText({
                contextWindow: c.remote.view?.env?.contextWindow,
                status: c.remote.view?.status ?? 'none',
                host: c.remote.host.name
              })
            : undefined
        }
      />
    )
  },
  'chat/root': {
    summary: sum('chat/root', (c) => {
      const flags = `Confinar: ${c.eff.confineToRoot !== false ? 'sim' : 'não'} · sandbox: ${c.eff.sandboxBash ? 'sim' : 'não'}`
      if (!c.remote) return flags
      // a raiz é a do HOST (com a home dele), nunca uma pasta deste aparelho
      const rv = rootView({
        view: c.remote.view,
        hostCwd: c.remote.hostCwd,
        platform: c.remote.host.platform,
        host: c.remote.host.name
      })
      return [rv.kind === 'phone' ? 'Sem pasta (host celular)' : rv.display, flags]
        .filter(Boolean)
        .join(' · ')
    }),
    render: (c) =>
      c.remote ? (
        <HostRootPage
          chatId={c.id}
          view={c.remote.view}
          hostCwd={c.remote.hostCwd}
          cfg={c.eff}
          patch={c.patch}
          label={c.label}
        />
      ) : (
        <ComputerOptions cfg={c.eff} patch={c.patch} label={c.label} />
      )
  },
  'chat/signature': {
    summary: sum(
      'chat/signature',
      (c) => APP_SIGNATURES.find((s) => s.id === normalizeAppSignatureId(c.eff.appSignature))?.label
    ),
    render: (c) => (
      <SignatureEditor
        cfg={c.eff}
        patch={c.patch}
        label={c.label}
        inherited={
          c.view.active
            ? {
                id: String(
                  (c.view.inherited('appSignature') as { appSignature?: string } | undefined)
                    ?.appSignature ?? ''
                ),
                own: c.view.isOwn('appSignature'),
                revert: () => c.revert(['appSignature'])
              }
            : undefined
        }
      />
    )
  },

  tools: {
    summary: sum(
      'tools',
      (c) =>
        `${c.tools.length} ${c.tools.length === 1 ? 'ligada' : 'ligadas'} · ${compactToolsOn(c.eff) ? 'compactadas' : 'completas'}`
    )
  },
  'tools/list': {
    summary: sum(
      'tools/list',
      (c) => `${c.tools.length} ${c.tools.length === 1 ? 'ligada' : 'ligadas'}`
    )
  },
  'tools/list/phone': {
    summary: sum('tools/list/phone', (c) => countOn(c.groups.main, c.tools)),
    render: (c) =>
      c.remote ? (
        <>
          <HostToolGroup
            names={c.groups.main}
            tools={c.tools}
            onToggle={c.toggleTool}
            kind={c.remote.kind}
            rowTestID={(t) => `chat-tool-${t}`}
            testID="chat-host-tools"
            wrap={(t, row) => (
              <InheritInline units={[`enabledTools.${t}`]} testID={`inherit-mark-tool-${t}`}>
                {row}
              </InheritInline>
            )}
          />
          <HostToolGroup
            names={c.groups.mainDim}
            tools={c.tools}
            onToggle={c.toggleTool}
            kind={c.remote.kind}
            dim
            title="Só no celular"
            note={dimGroupNote(c.remote.kind, c.remote.host.name)}
            rowTestID={(t) => `chat-tool-${t}`}
            testID="chat-host-tools-phone"
            wrap={(t, row) => (
              <InheritInline units={[`enabledTools.${t}`]} testID={`inherit-mark-tool-${t}`}>
                {row}
              </InheritInline>
            )}
          />
        </>
      ) : (
        <Group>
          {c.portable.map((t) => (
            <View key={t}>
              <InheritInline units={[`enabledTools.${t}`]} testID={`inherit-mark-tool-${t}`}>
                <ToggleRow
                  title={toolLabel(t)}
                  help={TOOL_HELP[t] ?? locationToolHelp(t)}
                  value={c.tools.includes(t)}
                  onChange={(v) => c.toggleTool(t, v)}
                  testID={`chat-tool-${t}`}
                />
                <ToolSendLine
                  name={t}
                  cfg={c.eff}
                  patch={c.patch}
                  enabled={c.tools.includes(t)}
                  view={c.toolView}
                  testID={`chat-tool-send-${t}`}
                />
              </InheritInline>
            </View>
          ))}
        </Group>
      )
  },
  'tools/list/other': {
    // só com a compactação ligada (= `OtherToolsGroup`)
    visible: (c) => compactToolsOn(c.eff),
    summary: () => 'Como vão as tools da memória e das skills',
    render: (c) => <OtherToolsGroup cfg={c.eff} patch={c.patch} view={c.toolView} />
  },
  'tools/list/computer': {
    summary: sum('tools/list/computer', (c) => countOn(c.groups.other, c.tools)),
    render: (c) =>
      c.remote ? (
        <HostToolGroup
          names={c.groups.other}
          tools={c.tools}
          onToggle={c.toggleTool}
          kind={c.remote.kind}
          dim={c.groups.otherDim}
          title={c.groups.otherDim ? 'Só no computador' : 'Do computador'}
          note={
            c.groups.otherDim
              ? dimGroupNote(c.remote.kind, c.remote.host.name)
              : `Valem neste chat: ${c.remote.host.name} as executa (arquivos, terminal, processos e agendamentos).`
          }
          rowTestID={(t) => `chat-tool-${t}`}
          testID="chat-host-tools-computer"
          wrap={(t, row) => (
            <InheritInline units={[`enabledTools.${t}`]} testID={`inherit-mark-tool-${t}`}>
              {row}
            </InheritInline>
          )}
        />
      ) : (
        <ComputerToolsGroup
          tools={c.tools}
          onToggle={c.toggleTool}
          rowTestID={(t) => `chat-tool-${t}`}
          send={{ cfg: c.eff, patch: c.patch, view: c.toolView }}
          wrap={(t, row) => (
            <InheritInline units={[`enabledTools.${t}`]} testID={`inherit-mark-tool-${t}`}>
              {row}
            </InheritInline>
          )}
        />
      )
  },
  'tools/approvals': {
    summary: sum('tools/approvals', (c) => {
      const n = Object.values(c.eff.approvalModes ?? {}).filter(Boolean).length
      return n ? `${n} ${n === 1 ? 'definido' : 'definidos'} no chat` : 'padrão global'
    }),
    // itens que não estão em nenhum grupo (de uma versão mais nova): ficam aqui
    render: (c) => (
      <ReadOnlyUnits
        c={c}
        units={c.approvalUnits.filter(
          (u) =>
            !CONFIG_APPROVAL_GROUPS.some((g) => g.items.some((i) => `approvalModes.${i}` === u))
        )}
      />
    )
  },
  ...Object.fromEntries(
    CONFIG_APPROVAL_GROUPS.map((g) => [
      `tools/approvals/${g.id}`,
      {
        summary: sum(`tools/approvals/${g.id}`, (c) => {
          const set = g.items.filter((i) => c.eff.approvalModes?.[i])
          return set.length
            ? set
                .map((i) => `${ITEM_LABEL[i]}: ${modeLabel(i, c.eff.approvalModes![i]!)}`)
                .join(' · ')
            : 'padrão global'
        }),
        render: (c: ChatCtx) => (
          <ReadOnlyUnits c={c} units={g.items.map((i) => `approvalModes.${i}`)} />
        )
      }
    ])
  ),
  'tools/skills': {
    summary: sum('tools/skills', (c) => read(c, 'skills')),
    render: (c) => (
      <>
        <ReadOnlyUnits c={c} units={['skills']} />
        {c.remote ? (
          <HostSkillsList view={c.remote.view} snapshot={c.remote.snapshotSkills} />
        ) : null}
      </>
    )
  },
  'tools/smart': {
    summary: sum('tools/smart', (c) => read(c, 'smartApprove')),
    render: (c) => <ReadOnlyUnits c={c} units={SMART_UNITS} />
  },
  'tools/subagents': {
    summary: sum('tools/subagents', (c) => read(c, 'subagentSystemPrompt')),
    render: (c) => <ReadOnlyUnits c={c} units={['subagentSystemPrompt']} />
  },
  'tools/sending': {
    summary: sum('tools/sending', (c) =>
      compactToolsOn(c.eff)
        ? ['compactadas', c.toolView?.label].filter(Boolean).join(' · ')
        : 'completas'
    ),
    render: (c) => (
      <>
        <CompactToolsCard
          cfg={c.eff}
          onChange={(toolsCompact) => c.patch({ toolsCompact })}
          sent={c.portable.filter((t) => c.tools.includes(t))}
          view={c.toolView}
          preview={!c.remote}
          wrap={(row) => (
            <InheritInline units={['toolsCompact']} testID="inherit-mark-toolsCompact">
              {row}
            </InheritInline>
          )}
          testID="chat-tools-compact"
        />
        <ReadOnlyUnits c={c} units={['nativeTools', 'toolsInPrompt', 'toolsPromptText']} />
      </>
    )
  },
  'tools/limits': {
    summary: sum('tools/limits', (c) => read(c, 'maxToolOutputChars')),
    render: (c) => <ReadOnlyUnits c={c} units={['maxToolOutputChars']} />
  },

  memory: {
    summary: sum('memory', (c) => {
      const m = normalizeMemoryConfig(c.eff.memory)
      return m.enabled
        ? `ligada · ${m.collections.length} ${m.collections.length === 1 ? 'coleção ativa' : 'coleções ativas'}`
        : 'desligada'
    }),
    // a memória é uma unidade só: com ela deste chat, o rótulo com a marca "↺ neste chat"
    render: (c) => (c.view.active && c.view.isOwn('memory') ? c.label('Memória', ['memory']) : null)
  },
  'memory/enabled': { render: memoryPart('enabled') },
  'memory/collections': {
    summary: (c) => {
      const n = normalizeMemoryConfig(c.eff.memory).collections.length
      return `${n} ${n === 1 ? 'ativa' : 'ativas'}`
    },
    render: memoryPart('collections')
  },
  'memory/extraction': { render: memoryPart('extraction') },
  'memory/subagents': { render: memoryPart('subagents') }
}

const CHAT_TREE_ROOT = {
  title: 'Configurações do chat',
  help: 'O que você não muda aqui acompanha a persona ao vivo (Chat → Persona). ↺ neste chat = campo deste chat; tocar mostra o valor que voltaria e “Voltar a herdar”.'
}
const CHAT_TREE = configTree(CHAT_SPEC, CHAT_TREE_ROOT)

/**
 * Chat que roda em outro dispositivo: as mesmas páginas, sem a voz e sem as prévias da request
 * (`remoteSpecOf`), com os grupos de tools nomeados pelo tipo de aparelho do HOST.
 */
const remoteTree = (kind: DeviceKind): SettingsNode<ChatCtx> => {
  const titles = hostToolGroups(kind).titles
  return configTree(
    remoteSpecOf(CHAT_SPEC, {
      'tools/list/phone': { title: titles.main },
      'tools/list/computer': { title: titles.other }
    }),
    CHAT_TREE_ROOT
  )
}
const CHAT_TREE_REMOTE: Record<DeviceKind, SettingsNode<ChatCtx>> = {
  computer: remoteTree('computer'),
  phone: remoteTree('phone')
}

/** Uma página das configurações do chat (`path` vazio = a raiz, com a busca). */
export function ChatConfigScreen({ path }: { path: string[] }) {
  const { id, live: liveParam } = useLocalSearchParams<{ id: string; live?: string }>()
  const isLive = liveParam === '1'
  const st = useStyles()
  const c = useChatCtx(id, isLive)
  if (!c)
    return (
      <SettingsScreen title="Configurações do chat" testID="screen-chat-config">
        <Banner tone="warning">
          {isLive
            ? 'O histórico deste chat ao vivo ainda não chegou do host.'
            : 'Este chat não existe mais (pode ter sido apagado).'}
        </Banner>
      </SettingsScreen>
    )
  return (
    <ChatInheritProvider value={c.inherit}>
      <TreePage
        root={c.remote ? CHAT_TREE_REMOTE[c.remote.kind] : CHAT_TREE}
        ctx={c}
        path={path}
        base={`/chat-config/${id}`}
        routeQuery={isLive ? 'live=1' : undefined}
        searchPlaceholder="Procurar nas configurações do chat"
        testID={path.length ? `screen-chat-config-${path.join('-')}` : 'screen-chat-config'}
        top={
          <>
            <Text style={st.chatTitle} numberOfLines={2}>
              {c.src.title}
            </Text>
            <RemoteBanner c={c} />
          </>
        }
      />
    </ChatInheritProvider>
  )
}

const useStyles = makeStyles((c) => ({
  hint: { color: c.subtle, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  chatTitle: {
    color: c.fg,
    fontSize: 17,
    fontWeight: '600',
    marginTop: -spacing.xs,
    marginLeft: 4
  },
  ownLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm },
  // confirmação de "Nenhuma": alerta de aviso sem borda (= Banner warning)
  warn: {
    borderRadius: radius.md,
    backgroundColor: c.warningSoft,
    paddingVertical: spacing.md,
    paddingHorizontal: 14,
    gap: spacing.md
  },
  warnText: { color: c.fg, fontSize: 14, lineHeight: 20 },
  warnActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: spacing.sm },
  other: { paddingVertical: 6, gap: 2 },
  otherTitle: { color: c.fg, fontSize: 16 },
  otherValue: { color: c.subtle, fontSize: 14, lineHeight: 19 }
}))
