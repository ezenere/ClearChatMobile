// Escolhas de tela do ambiente do HOST num chat remoto (protocolo 1.28.0, §8.6 "Ambiente do host"):
// o que cada configuração mostra, esconde ou desabilita conforme o que o host disse — a parte pura
// (sem React Native), testada à parte. Os valores continuam sendo os da config do chat; aqui só se
// decide O QUE aparece (provedores utilizáveis, tipo de aparelho das tools, sandbox, raiz, janela).
import {
  COMPUTER_RUNTIME_TOOL_NAMES,
  COMPUTER_TOOL_NAMES,
  PHONE_TOOLS,
  toolDevice,
  type DeviceKind
} from '@shared/deviceTools'
import { isMobilePlatform, type HostDirs, type HostEnv } from '@shared/hostEnv'
import { isDeviceLoginKind, type ProviderKind } from '@shared/providerKinds'
import { TOOL_NAMES } from '@shared/tools'
import type { ModelInfo, ToolName } from '@shared/types'
import type { EnvStatus, EnvView, ModelsView } from './hostEnv'
import { hostSep } from './hostPaths'

// ---------------- o host ----------------

/** Tipo de aparelho do HOST (a perspectiva das tools: "celular" é o dele, não o de quem controla). */
export const hostKindOf = (platform: string | null | undefined): DeviceKind =>
  isMobilePlatform(platform) ? 'phone' : 'computer'

const OS_LABEL: Record<string, string> = {
  linux: 'Linux',
  windows: 'Windows',
  macos: 'macOS',
  android: 'Android',
  ios: 'iOS'
}
export const osLabel = (platform: string | null | undefined): string =>
  OS_LABEL[String(platform)] ?? 'sistema desconhecido'

/** Nota fixa do topo das configurações de um chat remoto. */
export const remoteNote = (host: string): string =>
  `Este chat roda em ${host}: modelos, pasta e o resto do ambiente são os de lá.`

// ---------------- provedores e seletor de modelo ----------------

export interface ProviderChoice {
  id: string
  name: string
  available: boolean
  /** Por que não (pt-BR) — só com `available: false`. */
  reason?: string
}

/**
 * Os provedores que o seletor oferece num chat remoto: os do HOST (`env.providers`), com os que ele
 * não consegue usar desabilitados e o motivo. Sem ambiente (host offline sem resposta anterior):
 * só o provedor atual do chat. Provedor da conta que o host não lista = indisponível ali.
 */
export function providerChoices(i: {
  /** Provedores de chat da conta (nome por id). */
  providers: readonly { id: string; name: string }[]
  env: Pick<HostEnv, 'providers'> | null
  current: string | null
  host: string
}): ProviderChoice[] {
  if (!i.env) {
    const cur = i.providers.find((p) => p.id === i.current)
    return cur ? [{ id: cur.id, name: cur.name, available: true }] : []
  }
  return i.providers.map((p) => {
    const e = i.env!.providers.find((x) => x.id === p.id)
    if (!e)
      return {
        id: p.id,
        name: p.name,
        available: false,
        reason: `${i.host} ainda não tem este provedor — sincronize a conta lá.`
      }
    return e.available
      ? { id: p.id, name: p.name, available: true }
      : {
          id: p.id,
          name: p.name,
          available: false,
          reason: e.reason || `${i.host} não consegue usar este provedor agora.`
        }
  })
}

export interface PickerPlan {
  chips: ProviderChoice[]
  /** O provedor aberto no seletor (null = nenhum escolhido/conhecido). */
  selected: ProviderChoice | null
  /** Uma linha por provedor desabilitado: "Nome: motivo". */
  disabledNotes: string[]
  /** Lista do provedor aberto (null = sem lista: só o valor atual e o ID livre). */
  models: ModelInfo[] | null
  /** "Usar “x”": só com o provedor aberto utilizável no host. */
  canTypeId: boolean
  loading: boolean
  /** Aviso (host offline/antigo/lista cortada, motivo do provedor) e erro da lista. */
  note: string | null
  error: string | null
}

/** O que o seletor de modelo mostra para o provedor aberto (`pid`) num chat remoto. */
export function pickerPlan(i: {
  choices: readonly ProviderChoice[]
  pid: string
  models: Pick<ModelsView, 'models' | 'note' | 'error' | 'loading'> | null
  /** Nota do ambiente (host offline sem ambiente, antigo…) — vale quando a lista não traz a dela. */
  envNote?: string | null
}): PickerPlan {
  const selected = i.choices.find((c) => c.id === i.pid) ?? null
  const disabledNotes = i.choices
    .filter((c) => !c.available)
    .map((c) => `${c.name}: ${c.reason ?? 'indisponível no host.'}`)
  if (selected && !selected.available)
    return {
      chips: [...i.choices],
      selected,
      disabledNotes,
      models: null,
      canTypeId: false,
      loading: false,
      // o motivo já está em `disabledNotes` (uma linha por provedor desabilitado)
      note: null,
      error: null
    }
  const m = i.models
  return {
    chips: [...i.choices],
    selected,
    disabledNotes,
    models: m?.models ?? null,
    canTypeId: true,
    loading: !!m?.loading && !m.models,
    note: m?.note ?? i.envNote ?? null,
    error: m?.error ?? null
  }
}

// ---------------- parâmetros e janela ----------------

/**
 * Parâmetros do modelo num chat remoto: com `ModelInfo` do host, o editor (`paramRules` lê a lista
 * dele); motor/ChatGPT sem ela não têm regra conhecida aqui (o host é quem diz o que aceitam) — não
 * se oferecem campos que ele não usa.
 */
export function paramsPlan(i: {
  remote: boolean
  kind: ProviderKind
  info: ModelInfo | null
}): 'editor' | 'host-only' {
  return i.remote && !i.info && isDeviceLoginKind(i.kind) ? 'host-only' : 'editor'
}

export const PARAMS_HOST_ONLY_NOTE =
  'Os parâmetros e os níveis de raciocínio deste modelo são os que o host informa; sem a lista dele aqui, não dá para saber quais ele aceita.'

const fmtTokens = (n: number): string =>
  n >= 1_000_000
    ? `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0).replace('.', ',')}M`
    : n >= 1000
      ? `${Math.round(n / 1000)}k`
      : String(n)

/** Linha de referência da janela efetiva no host (a manual do chat continua sendo do chat). */
export function hostWindowText(i: {
  contextWindow: number | null | undefined
  status: EnvStatus
  host: string
}): string {
  if (i.contextWindow && (i.status === 'host' || i.status === 'stale'))
    return `Janela efetiva em ${i.host}: ${fmtTokens(i.contextWindow)} tokens${i.status === 'stale' ? ' (última resposta)' : ''}.`
  if (i.status === 'host') return `${i.host} não informou a janela deste modelo.`
  return `A janela efetiva vem do host (${i.host}); não há resposta dele agora.`
}

// ---------------- tools (perspectiva do tipo de aparelho do HOST) ----------------

export interface HostToolGroups {
  /** Primeiro grupo: as de qualquer aparelho (+ as do celular, se o host é um celular). */
  main: ToolName[]
  /** Esmaecidas no primeiro grupo: as só do celular, quando o host é um computador. */
  mainDim: ToolName[]
  /** Segundo grupo: as do computador (arquivos, terminal, processos e agendamentos). */
  other: ToolName[]
  /** O segundo grupo vai esmaecido: o host é um celular. */
  otherDim: boolean
  titles: { main: string; other: string }
}

const GENERAL_TOOLS: readonly ToolName[] = TOOL_NAMES.filter((t) => toolDevice(t) === null)
const COMPUTER_ONLY: readonly ToolName[] = [...COMPUTER_TOOL_NAMES, ...COMPUTER_RUNTIME_TOOL_NAMES]

/**
 * Os grupos de tools de um chat remoto SEGUNDO O HOST (§4.3.6): num computador valem as dele
 * (arquivos, terminal, agendamentos) e a localização aparece esmaecida como "só no celular"; num
 * celular valem as do celular e as do computador aparecem esmaecidas. A lista do chat é a mesma em
 * todo aparelho — aqui só muda como ela é apresentada.
 */
export function hostToolGroups(kind: DeviceKind): HostToolGroups {
  return kind === 'computer'
    ? {
        main: [...GENERAL_TOOLS],
        mainDim: [...PHONE_TOOLS],
        other: [...COMPUTER_ONLY],
        otherDim: false,
        titles: { main: 'Em qualquer aparelho', other: 'Do computador' }
      }
    : {
        main: [...GENERAL_TOOLS, ...PHONE_TOOLS],
        mainDim: [],
        other: [...COMPUTER_ONLY],
        otherDim: true,
        titles: { main: 'Do celular', other: 'Só no computador' }
      }
}

/** Nota do grupo esmaecido (as tools do OUTRO tipo de aparelho que o host). */
export function dimGroupNote(kind: DeviceKind, host: string): string {
  return kind === 'computer'
    ? `Não vão ao modelo quando o chat roda em ${host} (um computador). Ligadas, valem se ele rodar num celular.`
    : `Não vão ao modelo quando o chat roda em ${host} (um celular). Ligadas, valem se ele rodar num computador.`
}

/** Ajuda de tools que dependem de onde o chat roda (data/hora e tempo são as do HOST). */
export function hostToolHelp(tool: ToolName, kind: DeviceKind): string | undefined {
  if (tool === 'datetime') return 'Data e hora do host, no fuso dele.'
  if (tool === 'weather')
    return kind === 'computer'
      ? 'Previsão do tempo (Open-Meteo) para o lugar que o modelo informar — o computador do host não sabe onde você está.'
      : 'Previsão do tempo (Open-Meteo), num lugar ou onde o celular do host está.'
  return undefined
}

// ---------------- sandbox, raiz e skills ----------------

export interface SandboxChoice {
  /** true = o host tem o sandbox; false = não tem (o motivo vai em `help`); null = não se sabe. */
  available: boolean | null
  help: string
}

/** "Shell em sandbox" pela disponibilidade e pelo SO do host (só Linux com bubblewrap). */
export function sandboxChoice(i: {
  platform: string | null | undefined
  env: Pick<HostEnv, 'bwrap' | 'shell' | 'device'> | null
  status: EnvStatus
  host: string
}): SandboxChoice {
  if (isMobilePlatform(i.platform))
    return { available: false, help: `${i.host} é um celular: não há shell nem sandbox.` }
  const known = !!i.env && (i.status === 'host' || i.status === 'stale')
  if (!known)
    return {
      available: null,
      help: 'Linux com bubblewrap: só a raiz é gravável. O host não informou se ele tem o sandbox.'
    }
  const env = i.env!
  const os = env.device.platform
  if (os !== 'linux')
    return {
      available: false,
      help: `O sandbox só existe no Linux (com bubblewrap); ${i.host} é ${osLabel(os)}.`
    }
  if (!env.bwrap)
    return {
      available: false,
      help: `Falta o bubblewrap (bwrap) em ${i.host}: sem ele o shell não roda em sandbox.`
    }
  return { available: true, help: 'Linux com bubblewrap: só a raiz é gravável.' }
}

/** Sem sandbox no host: a chave só se desliga (o valor é do chat; ligar não teria efeito). */
export const sandboxDisabled = (c: SandboxChoice, value: boolean): boolean =>
  c.available === false && !value

/** `~` no lugar da home do host (`C:\Users\u\p` → `~\p`; fora da home: o caminho como veio). */
export function homeAbbrev(path: string, home: string): string {
  if (!path || !home) return path
  const sep = hostSep(home)
  const h = home.replace(/[\\/]+$/, '')
  const win = sep === '\\'
  const eq = (a: string, b: string): boolean =>
    win ? a.toLowerCase() === b.toLowerCase() : a === b
  if (eq(path, h)) return '~'
  if (path.length > h.length && eq(path.slice(0, h.length), h) && /[\\/]/.test(path[h.length]))
    return `~${path.slice(h.length)}`
  return path
}

export interface RootView {
  /** 'path' = há raiz; 'unset' = o host não tem (sem pasta definida); 'phone' = host celular; 'unknown' = sem resposta. */
  kind: 'path' | 'unset' | 'phone' | 'unknown'
  /** O caminho para mostrar (com `~`). */
  display: string | null
  confine: boolean | null
  /** "Alterar" (seletor de pastas do host): só com o host online e ≥ 1.28.0. */
  canChange: boolean
  note: string | null
}

/**
 * A página "Diretório raiz" de um chat remoto: a raiz do HOST (com a home dele), nunca uma pasta
 * deste aparelho. `hostCwd` = a raiz que o host publicou no registro/anúncio (vale quando ele não
 * responde ao `host.env`: antigo ou offline sem resposta).
 */
export function rootView(i: {
  view: Pick<EnvView, 'status' | 'env' | 'host'> | null
  hostCwd: string | null
  platform: string | null | undefined
  host: string
}): RootView {
  if (isMobilePlatform(i.platform))
    return {
      kind: 'phone',
      display: null,
      confine: null,
      canChange: false,
      note: `${i.host} é um celular: os chats dele não têm pasta de trabalho.`
    }
  const st = i.view?.status ?? 'none'
  const env = i.view?.env ?? null
  if ((st === 'host' || st === 'stale') && env) {
    const home = env.home
    const online = st === 'host'
    if (!env.root)
      return {
        kind: 'unset',
        display: null,
        confine: null,
        canChange: online,
        note: `${i.host} não definiu uma pasta para este chat.`
      }
    return {
      kind: 'path',
      display: homeAbbrev(env.root.cwd, home),
      confine: env.root.confine,
      canChange: online,
      note: online ? null : `${i.host} está offline: a última raiz informada por ele.`
    }
  }
  const published = i.hostCwd ? i.hostCwd : null
  const note =
    st === 'old'
      ? `Atualize o app no ${i.host} para ver e trocar a raiz daqui.`
      : `${i.host} não respondeu agora: só o valor atual.`
  return {
    kind: published ? 'path' : 'unknown',
    display: published,
    confine: null,
    canChange: false,
    note
  }
}

/**
 * A raiz que o host publicou no registro `chat` (`hostCwd: { deviceId, path }`, §4.3.6) ou no anúncio
 * (`hostCwd: string`): só vale a do host atual do chat (outro `deviceId` = a de um aparelho antigo).
 */
export function hostCwdPath(v: unknown, hostDeviceId?: string | null): string | null {
  if (typeof v === 'string') return v || null
  if (!v || typeof v !== 'object') return null
  const o = v as { deviceId?: unknown; path?: unknown }
  if (typeof o.path !== 'string' || !o.path) return null
  if (hostDeviceId && typeof o.deviceId === 'string' && o.deviceId !== hostDeviceId) return null
  return o.path
}

/** Pastas de uma resposta do `fs.dirs` para listar (as ocultas só quando pedidas). */
export function visibleDirs(d: Pick<HostDirs, 'entries'>, showHidden: boolean): string[] {
  return d.entries.filter((e) => showHidden || !e.hidden).map((e) => e.name)
}

/** Skills do host (`host.env`) para mostrar: ativas primeiro, na ordem em que o host as deu. */
export function skillsView(env: Pick<HostEnv, 'skills'> | null): {
  enabled: HostEnv['skills']
  disabled: HostEnv['skills']
} {
  const all = env?.skills ?? []
  return { enabled: all.filter((s) => s.enabled), disabled: all.filter((s) => !s.enabled) }
}
