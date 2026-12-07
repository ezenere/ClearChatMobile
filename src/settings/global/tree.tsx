// Configurações do celular como árvore (`@/settings/tree`, 2026-12-04): a tela inicial com os grupos
// do desktop (Geral, Agente, Conexões) e, nas páginas longas, cada seção numa subpágina — Novos
// chats, Voz (Chamada de voz com as dela), Aprovações (um grupo de itens por página, Listas com uma
// página por lista) e Pesquisa na web (uma página por buscador com API). As telas que já são
// próprias (Personas, Memórias, Tempo e mapas…) entram com `href`: a busca da tela inicial acha
// todas, até as seções de dentro (pelos rótulos dos campos nas palavras-chave).
import {
  APPROVAL_ITEM_GROUPS,
  APPROVAL_LIST_ITEMS,
  ITEM_LABEL,
  modeLabel
} from '@shared/approvalPolicy'
import { APPEARANCE_MODES, THEME_COLORS } from '@shared/appearance'
import { DEFAULT_SYSTEM_PROMPT } from '@shared/defaults'
import { MEMORY_CATEGORIES } from '@shared/memory'
import { PLACES_PROVIDER_META, WEATHER_PROVIDER_META } from '@shared/mapsSettings'
import { providerKind } from '@shared/providerKinds'
import type { ApprovalSettings } from '@shared/types'
import { DEFAULT_DELAY_PHRASES } from '@shared/voice'
import { ENGINE_META, type ApiEngineId } from '@shared/webSearchSettings'
import { useSession } from '@/account/react'
import { modelDisplay } from '@/agent/modelNames'
import { store } from '@/data/native'
import { useLocationPrefs } from '@/location/react'
import { APPROVAL_LABEL, PRECISION_LABEL } from '@/location/settings'
import { usePushPrefs } from '@/push/react'
import { readAt, settings, useSettingsVersion } from '@/settings/react'
import { KIND_SHORT } from '@/settings/records'
import { DICTATION_LANGUAGES } from '@/settings/voiceUi'
import { activationDb, bargeInEnabled } from '@/voice/native'
import { readVoiceSettings, type VoiceSettings } from '@/voice/endpoints'
import {
  APPROVALS_HELP,
  ApprovalsSections,
  approvalGroupId,
  listHelp,
  readApprovals
} from '../pages/ApprovalsSections'
import {
  AUTO_TITLE_HELP,
  DEFAULTS_HELP,
  DefaultsSections,
  readDefaults
} from '../pages/DefaultsSections'
import { BARGE_HELP, CALL_HELP, VOICE_HELP, VoiceSections } from '../pages/VoiceSections'
import { WEB_HELP, WebSections } from '../pages/WebSections'
import { useTheme, type AppearanceSettings } from '@/ui/theme'
import type { SettingsNode } from '../tree/TreePage'

/** Resumos da tela inicial (o que cada página tem agora). */
export function settingsSummary() {
  const providers = settings.providers()
  const presets = settings.presets()
  const cols = (() => {
    try {
      return settings.collections()
    } catch {
      return []
    }
  })()
  const engines = settings.engines().filter((e) => e.enabled && !e.desktopOnly)
  const def = settings.setting<{ providerId?: string | null; model?: string | null }>(
    'defaultModel'
  )
  const memories = cols.reduce((n, c) => n + (c.count ?? 0), 0)
  return {
    providers: providers.length
      ? `${providers.length} · ${[...new Set(providers.map((p) => KIND_SHORT[providerKind(p)]))].join(', ')}`
      : 'Nenhum provedor',
    presets: presets.length
      ? presets
          .slice(0, 3)
          .map((p) => p.name)
          .join(', ') + (presets.length > 3 ? ` e mais ${presets.length - 3}` : '')
      : 'Nenhuma persona',
    memory: cols.length
      ? `${cols.length} ${cols.length === 1 ? 'coleção' : 'coleções'} em ${new Set(cols.map((c) => c.category)).size}/${MEMORY_CATEGORIES.length} categorias · ${memories} ${memories === 1 ? 'memória' : 'memórias'}`
      : 'Nenhuma coleção',
    web: engines.length
      ? engines.map((e) => ENGINE_META[e.id].label).join(' → ')
      : 'Nenhum buscador habilitado',
    maps: (() => {
      const m = settings.maps()
      return `Previsão: ${WEATHER_PROVIDER_META[m.weatherProvider].label} · Lugares: ${PLACES_PROVIDER_META[m.placesProvider].label}`
    })(),
    defaults: def?.model
      ? `Modelo padrão: ${modelDisplay(def.model, null, def.providerId)}`
      : 'Modelo padrão não definido',
    voice: (() => {
      const v = readVoiceSettings((id) => settings.setting(id))
      const name = (id: string | null) => providers.find((p) => p.id === id)?.name
      const stt =
        v.stt.mode === 'local'
          ? 'local (computador)'
          : (name(v.stt.api.providerId) ?? 'sem provedor')
      const tts =
        v.tts.backend !== 'api'
          ? 'local (computador)'
          : (name(v.tts.api.providerId) ?? 'sem provedor')
      return `Ditado e chamada · transcrição: ${stt} · fala: ${tts}`
    })()
  }
}

export interface GlobalCtx {
  /** Sem conta (tudo só neste celular). */
  local: boolean
  sum: ReturnType<typeof settingsSummary>
  notif: string
  location: string
  device: string | null
  a: ApprovalSettings
  d: ReturnType<typeof readDefaults>
  v: VoiceSettings
  providerName: (id: string | null | undefined) => string | null
  barge: boolean
  /** Resumo da Aparência (deste aparelho). */
  appearance: string
}

export function useGlobalCtx(): GlobalCtx {
  const s = useSession()
  const version = useSettingsVersion()
  const push = usePushPrefs()
  const loc = useLocationPrefs()
  const { appearance } = useTheme()
  const data = readAt(version, () => ({
    sum: settingsSummary(),
    a: readApprovals(),
    d: readDefaults(),
    v: readVoiceSettings((id) => store.deviceSetting(id), { activationDb: activationDb() }),
    providers: settings.providers()
  }))
  const local = s.phase === 'local'
  return {
    local,
    sum: data.sum,
    a: data.a,
    d: data.d,
    v: data.v,
    providerName: (id) => (id ? (data.providers.find((p) => p.id === id)?.name ?? null) : null),
    barge: bargeInEnabled(),
    appearance: appearanceSummary(appearance),
    device: s.device?.name ?? null,
    notif: local
      ? 'Precisa de uma conta'
      : push.enabled
        ? `Neste aparelho: ${[push.pending && 'pendências', push.reply && 'respostas', push.error && 'erros', push.hostOffline && 'host offline'].filter(Boolean).join(', ') || 'nenhum tipo'}`
        : 'Desligadas neste aparelho',
    location: `Neste aparelho: ${PRECISION_LABEL[loc.precision].toLowerCase()} · ${APPROVAL_LABEL[loc.approval].toLowerCase()}`
  }
}

const onOff = (on: boolean, m = 'ligado', f = 'desligado') => (on ? m : f)

/** "Escuro · Violeta" (a aparência é deste aparelho: vem do tema, não do sync). */
function appearanceSummary(a: AppearanceSettings): string {
  const mode = APPEARANCE_MODES.find((m) => m.id === a.mode)?.label ?? ''
  const color = THEME_COLORS.find((c) => c.id === a.color)?.label ?? ''
  return [mode, color, a.tinted && a.color !== 'mono' ? 'fundo tingido' : null]
    .filter(Boolean)
    .join(' · ')
}

const ENGINE_PAGES: ApiEngineId[] = ['brave-api', 'exa', 'tavily']

export const GLOBAL_TREE: SettingsNode<GlobalCtx> = {
  id: 'settings',
  title: 'Configurações',
  children: [
    // ---------------- Geral ----------------
    {
      id: 'defaults',
      group: 'Geral',
      title: 'Novos chats',
      icon: 'add-circle-outline',
      testID: 'settings-defaults',
      help: DEFAULTS_HELP,
      keywords: ['padrões', 'chat novo'],
      summary: (c) => c.sum.defaults,
      children: [
        {
          id: 'persona',
          title: 'Persona padrão',
          keywords: ['persona padrão do novo chat'],
          summary: (c) =>
            c.d.presets.find((p) => p.id === c.d.defaultPresetId)?.name ??
            'Nenhuma (só os padrões)',
          render: () => <DefaultsSections part="persona" />
        },
        {
          id: 'model',
          title: 'Modelo padrão',
          summary: (c) =>
            c.d.defaultModel
              ? `${c.providerName(c.d.defaultModel.providerId) ?? '?'} · ${modelDisplay(c.d.defaultModel.model, null, c.d.defaultModel.providerId)}`
              : 'Não definido',
          render: () => <DefaultsSections part="model" />
        },
        {
          id: 'prompt',
          title: 'System prompt padrão',
          keywords: ['system prompt', 'instruções'],
          summary: (c) => (c.d.prompt === DEFAULT_SYSTEM_PROMPT ? 'padrão' : 'personalizado'),
          render: () => <DefaultsSections part="prompt" />
        },
        {
          id: 'title',
          title: 'Título automático',
          help: AUTO_TITLE_HELP,
          keywords: [
            'título',
            'usar as memórias',
            'limite de tokens',
            'prompt de geração do título'
          ],
          summary: (c) =>
            c.d.autoTitle.model
              ? `Modelo: ${modelDisplay(c.d.autoTitle.model, null, c.d.autoTitle.providerId)}`
              : 'desligado',
          render: () => <DefaultsSections part="title" />
        },
        {
          id: 'spill',
          group: 'Ferramentas',
          inline: true,
          title: 'Saída grande vai para arquivo',
          keywords: ['ferramentas', 'limite de saída'],
          render: () => <DefaultsSections part="spill" />
        }
      ]
    },
    {
      id: 'personas',
      group: 'Geral',
      title: 'Personas',
      icon: 'people-outline',
      href: '/settings/personas',
      testID: 'settings-personas',
      keywords: ['persona', 'presets'],
      summary: (c) => c.sum.presets
    },
    {
      id: 'appearance',
      group: 'Geral',
      title: 'Aparência',
      icon: 'color-palette-outline',
      href: '/settings/appearance',
      testID: 'settings-appearance',
      keywords: [
        'tema',
        'modo escuro',
        'modo claro',
        'cores',
        'cor do tema',
        'fundo tingido',
        'balões',
        'visual'
      ],
      summary: (c) => c.appearance
    },
    {
      id: 'voice',
      group: 'Geral',
      title: 'Voz',
      icon: 'mic-outline',
      testID: 'settings-voice',
      help: VOICE_HELP,
      keywords: ['áudio', 'microfone'],
      summary: (c) => c.sum.voice,
      render: () => <VoiceSections part="intro" />,
      children: [
        {
          id: 'dictation',
          title: 'Ditado',
          keywords: ['idioma', 'parar sozinho', 'segurar para falar', 'nível de ativação'],
          summary: (c) =>
            DICTATION_LANGUAGES.find((l) => l.id === c.v.audioInput.language)?.name ??
            'Idioma: detectar automaticamente',
          render: () => <VoiceSections part="dictation" />
        },
        {
          id: 'stt',
          title: 'Transcrição',
          keywords: ['voz → texto', 'stt', 'modelo de transcrição', 'texto ao vivo', 'parcial'],
          summary: (c) =>
            c.v.stt.mode === 'local'
              ? 'local (só no computador)'
              : [c.providerName(c.v.stt.api.providerId) ?? 'sem provedor', c.v.stt.api.model]
                  .filter(Boolean)
                  .join(' · '),
          render: () => <VoiceSections part="stt" />
        },
        {
          id: 'tts',
          title: 'Fala',
          keywords: ['texto → voz', 'tts', 'modelo de fala', 'voz', 'testar voz', 'kokoro'],
          summary: (c) =>
            c.v.tts.backend !== 'api'
              ? 'local (só no computador)'
              : [
                  c.providerName(c.v.tts.api.providerId) ?? 'sem provedor',
                  c.v.tts.api.model,
                  c.v.tts.api.voice
                ]
                  .filter(Boolean)
                  .join(' · '),
          render: () => <VoiceSections part="tts" />
        },
        {
          id: 'call',
          title: 'Chamada de voz',
          help: CALL_HELP,
          keywords: ['chamada', 'telefone', 'o agente pode encerrar a chamada'],
          summary: (c) =>
            onOff(c.v.voiceCallDefaults.enabled, 'disponível', 'desligada') +
            (c.v.voiceCallDefaults.model ? ` · ${c.v.voiceCallDefaults.model.model}` : ''),
          render: () => <VoiceSections part="call" />,
          children: [
            {
              id: 'model',
              title: 'Modelo da chamada',
              summary: (c) => c.v.voiceCallDefaults.model?.model ?? 'Igual ao chat',
              render: () => <VoiceSections part="call-model" />
            },
            {
              id: 'fillers',
              title: 'Preâmbulos',
              keywords: ['deixa eu ver', 'espera do preâmbulo'],
              summary: (c) => onOff(c.v.voiceCallDefaults.fillers.enabled, 'ligados', 'desligados'),
              render: () => <VoiceSections part="fillers" />
            },
            {
              id: 'delay',
              title: 'Frases de espera',
              keywords: ['manter viva', 'obrigado por aguardar'],
              summary: (c) =>
                onOff(
                  (c.v.voiceCallDefaults.delayPhrases ?? DEFAULT_DELAY_PHRASES).enabled,
                  'ligadas',
                  'desligadas'
                ),
              render: () => <VoiceSections part="delay" />
            },
            {
              id: 'tool-phrases',
              title: 'Frases de ferramenta',
              keywords: ['vou pesquisar isso'],
              summary: (c) =>
                onOff(c.v.voiceCallDefaults.toolPhrases.enabled, 'ligadas', 'desligadas'),
              render: () => <VoiceSections part="tool-phrases" />
            },
            {
              id: 'barge',
              title: 'Falar por cima da resposta',
              help: BARGE_HELP,
              keywords: ['interromper', 'abaixar a voz', 'volume', 'barge-in'],
              render: () => <VoiceSections part="barge" />
            },
            {
              id: 'tags',
              title: 'Tags de voz',
              keywords: ['risos', 'sussurra', 'instrução das tags'],
              summary: (c) => onOff(!!c.v.voiceCallDefaults.audioTags, 'ligadas', 'desligadas'),
              render: () => <VoiceSections part="tags" />
            },
            {
              id: 'turn',
              title: 'Fim do turno',
              keywords: ['adaptativo', 'transcrição especulativa', 'frase inacabada', 'afirmação'],
              summary: (c) =>
                onOff(c.v.voiceCallDefaults.turn.adaptive, 'adaptativo', 'por silêncio'),
              render: () => <VoiceSections part="turn" />
            }
          ]
        },
        {
          id: 'device',
          title: 'Neste aparelho',
          keywords: ['fone de ouvido', 'falar por cima', 'clipes', 'gerar clipes'],
          summary: (c) => `Falar por cima: ${onOff(c.barge)}`,
          render: () => <VoiceSections part="device" />
        }
      ]
    },
    {
      id: 'notifications',
      group: 'Geral',
      title: 'Notificações',
      icon: 'notifications-outline',
      href: '/settings/notifications',
      testID: 'settings-notifications',
      keywords: ['push', 'avisos', 'pendências', 'respostas prontas', 'erros', 'host offline'],
      summary: (c) => c.notif
    },

    // ---------------- Agente ----------------
    {
      id: 'approvals',
      group: 'Agente',
      title: 'Aprovações',
      icon: 'shield-checkmark-outline',
      testID: 'settings-approvals',
      help: APPROVALS_HELP,
      keywords: ['permissões', 'perguntar', 'sempre permitir'],
      children: [
        ...APPROVAL_ITEM_GROUPS.map((g): SettingsNode<GlobalCtx> => ({
          id: approvalGroupId(g.title),
          title: g.title,
          keywords: g.items.map((i) => ITEM_LABEL[i]),
          summary: (c) =>
            g.items.map((i) => `${ITEM_LABEL[i]}: ${modeLabel(i, c.a.modes[i])}`).join(' · '),
          render: () => <ApprovalsSections part={{ kind: 'group', id: approvalGroupId(g.title) }} />
        })),
        {
          id: 'phone',
          title: 'Neste celular',
          keywords: ['localização'],
          summary: (c) => c.location,
          render: () => <ApprovalsSections part={{ kind: 'phone' }} />
        },
        {
          id: 'smart',
          title: 'Smart-Approve',
          keywords: [
            'juiz',
            'aceitar edições dentro da raiz',
            'descrição do ambiente',
            'coleta automática de contexto',
            'modelo do resumidor'
          ],
          summary: (c) =>
            `Edições na raiz: ${onOff(c.a.smart.acceptEditsInRoot, 'aceitas', 'perguntam')} · coleta: ${onOff(c.a.smart.capture.enabled, 'ligada', 'desligada')}`,
          render: () => <ApprovalsSections part={{ kind: 'smart' }} />
        },
        {
          id: 'lists',
          title: 'Listas',
          keywords: ['whitelist', 'blacklist'],
          summary: (c) =>
            APPROVAL_LIST_ITEMS.map(
              (it) => `${ITEM_LABEL[it]}: ${c.a.lists[it].allow.length + c.a.lists[it].deny.length}`
            ).join(' · '),
          children: APPROVAL_LIST_ITEMS.map((item): SettingsNode<GlobalCtx> => ({
            id: item,
            title: ITEM_LABEL[item],
            help: listHelp(item),
            keywords: ['whitelist', 'blacklist', 'lista'],
            summary: (c) =>
              `${c.a.lists[item].allow.length} na whitelist · ${c.a.lists[item].deny.length} na blacklist`,
            render: () => <ApprovalsSections part={{ kind: 'list', item }} />
          }))
        }
      ]
    },
    {
      id: 'memory',
      group: 'Agente',
      title: 'Memórias',
      icon: 'library-outline',
      href: '/settings/memory',
      testID: 'settings-memory',
      keywords: ['coleções', 'perfil', 'tópicos', 'áreas', 'pessoas', 'preferências'],
      summary: (c) => c.sum.memory
    },
    {
      id: 'web',
      group: 'Agente',
      title: 'Pesquisa na web',
      icon: 'globe-outline',
      testID: 'settings-web',
      help: WEB_HELP,
      keywords: ['buscadores', 'web_search', 'intervalo mínimo entre pesquisas'],
      summary: (c) => c.sum.web,
      render: () => <WebSections part={{ kind: 'page' }} />,
      children: ENGINE_PAGES.map((id): SettingsNode<GlobalCtx> => ({
        id,
        title: ENGINE_META[id].label,
        hidden: true,
        keywords: ['chave de api', 'resultados por pesquisa', 'buscador'],
        render: () => <WebSections part={{ kind: 'engine', id }} />
      }))
    },
    {
      id: 'maps',
      group: 'Agente',
      title: 'Tempo e mapas',
      icon: 'partly-sunny-outline',
      href: '/settings/maps',
      testID: 'settings-maps',
      keywords: ['previsão do tempo', 'lugares próximos', 'google maps', 'open-meteo'],
      summary: (c) => c.sum.maps
    },
    {
      id: 'location',
      group: 'Agente',
      title: 'Localização',
      icon: 'location-outline',
      href: '/settings/location',
      testID: 'settings-location',
      keywords: ['precisão', 'gps', 'permissão'],
      summary: (c) => c.location
    },

    // ---------------- Conexões ----------------
    {
      id: 'providers',
      group: 'Conexões',
      title: 'Provedores',
      icon: 'server-outline',
      href: '/settings/providers',
      testID: 'settings-providers',
      keywords: ['api key', 'chave', 'base url', 'openrouter', 'anthropic', 'openai'],
      summary: (c) => c.sum.providers
    },
    {
      id: 'devices',
      group: 'Conexões',
      title: 'Dispositivos',
      icon: 'phone-portrait-outline',
      href: '/settings/devices',
      testID: 'settings-devices',
      visible: (c) => !c.local,
      summary: (c) => c.device
    },
    {
      id: 'account',
      group: 'Conexões',
      title: 'Conta',
      icon: 'person-circle-outline',
      href: '/settings/account',
      testID: 'settings-account',
      keywords: ['senha', 'sair', 'chave de recuperação', 'biometria'],
      visible: (c) => !c.local
    }
  ]
}
