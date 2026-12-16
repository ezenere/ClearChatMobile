// Loop do agente no celular — porta de ClearChatDesktop/src/main/agent/runner.ts com a mesma
// semântica de turno: mensagem → request → stream (draft) → mensagem assistant persistida
// (modelo, tokens, custo, duração, raciocínio) → tools (aprovação/Smart-Approve/listas,
// questionário) → resultados → repete; fila e ⚡ forçar; Parar (parcial com `interrupted`, tools
// sem resposta canceladas); card de falha de conexão; erro persistido; regenerar/editar/trocar de
// versão/editar/apagar mensagens; subagentes (bloqueantes e em segundo plano, callbacks, mensagens
// entre pai/filhos/irmãos com limite); memória (índice congelado por sessão, tools, extração);
// entre chats (list_chats, get_chat_info, send_to_chat — local ou por comando ao host do destino);
// read_history; compactação (pedida, automática pelo contexto e "compactar e tentar de novo") e
// título automático; chamada de voz (overrides do turno, `end_call`, `meta.voice`, marcadores e o
// histórico só com o que foi ouvido — `amendVoiceTurn`), a coleta automática de contexto do
// Smart-Approve (resumidor vendorado) e a busca nativa de tools (protocolo 1.12.0 — `native` e
// `meta.toolSearch` gravados, queda para a versão local lembrada no aparelho, `pause_turn`, custo pelo
// /generation do OpenRouter). Sem React Native.
import {
  approvalRoute,
  blockedText,
  checkItemLabel,
  effectiveMode,
  evaluateLists,
  isListItem,
  normalizeApprovalSettings,
  smartListPlan,
  TOOL_ITEM,
  userDeniedText,
  validateListEntry,
  type ApprovalItemDecision
} from '@shared/approvalPolicy'
import { ASK_USER_NOT_ANSWERED, formatAskUserResult, parseAskUserArgs } from '@shared/askUser'
import { contentText, isAppPart, messageAttachments, messageSkills } from '@shared/attachments'
import {
  AUTO_TITLE_DEFAULTS,
  AUTO_TITLE_MEMORY_HEADER,
  AUTO_TITLE_SETTING,
  autoTitleEnabled,
  normalizeAutoTitleSettings,
  type AutoTitleRecord,
  type AutoTitleSettings
} from '@shared/autoTitle'
import {
  activePath,
  buildTree,
  isBranchEditable,
  lastTurnAnchor,
  pruneSel,
  selectionToReach,
  turnAnchor,
  turnResponse,
  type BranchSel
} from '@shared/branches'
import {
  activeHistory,
  autoCompactThreshold,
  compactThreshold,
  contextUsage,
  hasCompactableHistory,
  isContextLengthError,
  isDisplayOnly,
  resolveContextWindow
} from '@shared/context'
import { DEFAULT_COMPACT_PROMPT } from '@shared/defaults'
import {
  interChatRateError,
  interChatRates,
  interChatText,
  type InterChatSendMeta,
  nextInterChatHops,
  splitInterChatText,
  wouldCreateWaitCycle,
  type WaitEdge
} from '@shared/interChat'
import { clampToolOutput, LIMITS } from '@shared/limits'
import type { MemoryExtractionResult } from '@shared/memory'
import {
  INTERRUPT_MARKER_META,
  interruptMarkerMessage,
  needsInterruptMark
} from '@shared/interrupted'
import { modelNameFor, providerNameFor, sessionProviderId } from '@shared/models'
import { modelNameOf } from './modelNames'
import { connectionErrorText, isConnectionFailure } from '@shared/network'
import { capturedTextFor, effectiveEnvironment } from '@shared/contextCapture'
import { applyVoiceCallChat } from '@shared/voice'
import { spokenPrefix } from '@shared/voiceTurn'
import { END_CALL_RESULT, type VoiceMessageMeta } from '@shared/voiceCallMarks'
import { providerKind } from '@shared/providerKinds'
import { ContextCaptureService } from '@vendor/desktop/agent/contextCapture'
import {
  isSiblingKind,
  siblingBroadcastText,
  siblingMessageText,
  splitSiblingText
} from '@shared/siblings'
import {
  argsSummary,
  normalizeSmartApprove,
  overrideMessageText,
  smartRejectText,
  effectiveJudgeMaxTokens
} from '@shared/smartApprove'
import { buildJudgeExtras, isTypedUserMessage } from '@shared/smartApproveContext'
import { MEMORY_TOOL_NAMES, SEARCH_TOOL, type ToolDefinition } from '@shared/tools'
import { compactToolErrorText, runSearchTool, withFullDefinition } from '@shared/compactTools'
import {
  isNativeMode,
  isNativeRejection,
  nativeTurnFrom,
  withoutStaleNative,
  type NativeToolSearchMode,
  type ToolSearchCaps
} from '@shared/toolSearch'
import { runDatetimeTool } from '@shared/datetime'
import { runWeatherTool } from '@shared/weather'
import { googleWeatherProvider } from '@shared/googleWeather'
import {
  GOOGLE_MAPS_KEY_SETTING,
  normalizeMapsKey,
  normalizeWeatherProvider,
  WEATHER_PROVIDER_SETTING
} from '@shared/mapsSettings'
import type {
  AgentEvent,
  ApiMessage,
  ApprovalCheck,
  ApprovalListItem,
  ApprovalRecord,
  AskUserRecord,
  AttachmentInfo,
  Chat,
  ContentPart,
  MessageMeta,
  ModelInfo,
  Provider,
  QuestionAnswer,
  QueuedMessage,
  Session,
  SessionStatus,
  SmartApproveRecord,
  StoredMessage,
  ToolCall,
  ToolName,
  ToolSearchMode
} from '@shared/types'
import { TOOL_ALIASES } from '@shared/types'
import { adapterFor } from '@vendor/desktop/agent/adapters'
import { runAutoTitle, type AutoTitleDeps } from '@vendor/desktop/agent/autoTitle'
import {
  buildCompactionRequest,
  cleanSummary,
  COMPACTION_MODES,
  compactionMeta
} from '@vendor/desktop/agent/compaction'
import {
  accToDraft,
  fetchGenerationCost,
  finalizeToolCalls,
  LlmHttpError,
  markReasoning,
  newAccumulator,
  reasoningDuration,
  streamChat,
  throttle,
  type StreamAccumulator
} from '@vendor/desktop/agent/llm'
import { addOverride, runJudge, takeOverride } from '@vendor/desktop/agent/smartApprove'
import {
  callbackText,
  formatSiblingExchanges,
  formatSiblingList,
  formatSubagentList,
  fmtDuration,
  parentMessageText,
  ReportRegistry,
  resolveMessageTarget,
  resolveSubagentRef,
  siblingPairKey,
  SlidingWindowLimiter,
  subtreeIds,
  type Report,
  type RunOutcome,
  type SiblingExchange,
  type SubagentRow
} from '@vendor/desktop/agent/subagents'
import { formatTextToolResult, parseTextToolCalls } from '@vendor/desktop/agent/textTools'
import {
  extractionSummaryText,
  runExtraction,
  type ExtractionTrigger
} from '@vendor/desktop/memory/extraction'
import { getChatInfoTool, listChatsTool } from '@vendor/desktop/tools/chats'
import { readHistoryTool } from '@vendor/desktop/tools/history'
import { runMemoryTool } from '@vendor/desktop/tools/memory'
import {
  delegateEmptyText,
  delegateErrorText,
  delegateFailureText,
  listModelsTool,
  resolveSubagentTarget,
  type FailureInfo
} from '@vendor/desktop/tools/models'
import { classifyProviderFailure } from '@shared/providerFailure'
import { isActiveSubagent, recentActions } from '@shared/subagentList'
import type { ChatRepo } from '@/host/repo'
import type { MemoryService } from '@/memory/service'
import { buildUserContent, referencedFiles, validateAttachments } from './attachments'
import type { HistoryStore } from './historyStore'
import {
  AgentBus,
  ApprovalRegistry,
  callWithNetworkRetry,
  QuestionRegistry,
  QueueRegistry,
  RetryRegistry,
  type RetryOutcome
} from './registries'
import {
  availableTools,
  buildRequest,
  currentEnv,
  modelInfoFor,
  setRequestedIdSource,
  toolsPlan,
  voiceCallContextFor,
  type BuildOptions,
  type BuiltRequest,
  filterParams,
  parseExtraBody
} from './request'
import { resolveAskUserQuestions } from './tools/askUser'
import {
  abortError,
  parseToolArgs,
  runToolImpl,
  truncate,
  truncateHeadTail,
  type ChatListEntry,
  type ToolContext
} from './tools/util'
import { browseUrl, webSearch } from './tools/web'
import { headerChoice, senderHeader } from './interChatHeader'
import { isLocationTool, usesLocationApproval, type LocationService } from '@/location/service'
import { EARLY_TOOLS, EarlyToolQueue, type EarlyCall } from '@shared/earlyTools'
import {
  delegateTaskMeta,
  effortReport,
  parseDelegateEffort,
  REASONING_EFFORTS
} from '@shared/delegate'

export const CANCELLED_TEXT = '[Interrompido pelo usuário antes de concluir]'
export const DENIED_TEXT = 'O usuário negou a execução desta ferramenta.'
const MAX_DEPTH = 2
/** Máximo de `pause_turn` seguidos (a busca do servidor pausou o turno) antes de encerrar. */
const MAX_PAUSE_TURNS = 3
/** Cortes por max_tokens seguidos que o turno ainda devolve ao modelo (no seguinte, termina). */
const MAX_LENGTH_CUTS = 2

/**
 * Entrega de send_to_chat (o host decide pelo estado do chat de destino, §8): executado/executável
 * aqui → local (janela aberta antes); executado por outro dispositivo online — chat online com host
 * `online` ou só ao vivo anunciado por um computador (1.26.0) → comando `send` ao host dele (§8.6),
 * sem espera pela resposta; senão recusa com texto claro (sem fila, §8.7).
 */
export type InterChatRoute =
  { kind: 'local' } | { kind: 'remote'; hostName: string } | { kind: 'refuse'; error: string }

export interface InterChatRouter {
  route(chatId: string): InterChatRoute
  /** Abre a janela de escrita do chat de destino executado aqui. Erro legível (pt-BR). */
  ensureLocal(chatId: string): Promise<void>
  /**
   * Um chat só ao vivo de outro dispositivo não está nos registros daqui: a sessão principal e as
   * tools dele vêm do host (`history.list { type: 'chat' }`), com o `epoch` conferido (§8.6). Falha com
   * texto legível (host reiniciou → tentar de novo).
   */
  liveTarget?(chatId: string): Promise<{ sessionId: string; canSend: boolean }>
  /**
   * Comando `send` ao host do destino (`sessionId` = a sessão principal do chat). Nunca espera a
   * resposta do outro lado (§8.6, desde 1.26.0).
   */
  sendRemote(
    chatId: string,
    sessionId: string,
    text: string,
    meta: InterChatSendMeta
  ): Promise<{ queued: boolean }>
  /**
   * O chat de ORIGEM é alcançável a partir de outro dispositivo (online ou só ao vivo anunciado)?
   * Um chat "Só neste aparelho" (§23.10) não é: a mensagem vai sem a dica de resposta (§8.6).
   */
  reachable?(originChatId: string): boolean
  /** Estado para list_chats de um chat executado em outro dispositivo (null = ocioso/desconhecido). */
  remoteStatus?(chatId: string): ChatListEntry['status'] | null
}

/** Chat para list_chats/send_to_chat (todos os sincronizados). */
export interface ChatSummary {
  id: string
  title: string
  model: string
  updatedAt: number
  /**
   * Executado agora por OUTRO dispositivo (1.26.0): o nome dele. Ausente = neste celular (ou que ele
   * pode executar).
   */
  device?: string
  /** Estado já conhecido (chat só ao vivo: vem do anúncio); ausente = o runner calcula. */
  status?: ChatListEntry['status']
  /** Resolvível pelo id (e recusado com o motivo no envio), mas fora do list_chats: offline, em tolerância ou divergente. */
  hidden?: boolean
  /** Chat só ao vivo de outro dispositivo: não está nos registros (sem `Chat`/sessão neste celular). */
  liveOnly?: boolean
}

/** Arquivos do store de anexos no aparelho (baixados sob demanda, §14). */
export interface RunnerFiles {
  /** Garante o arquivo no aparelho (baixa do servidor se preciso). */
  ensure(file: string): Promise<void>
  /** base64 do arquivo (já no aparelho). */
  readBase64(file: string): Promise<string>
  /** Texto UTF-8 (anexos de texto vão inline). */
  readText(file: string): Promise<string>
  size(file: string): number | null
  /** Grava bytes novos no store (imagens do questionário); devolve `<sha256>.<ext>`. */
  save(data: Uint8Array, ext: string): Promise<string>
}

export interface RunnerDeps {
  repo: ChatRepo
  bus?: AgentBus
  provider: (id: string) => Provider | null
  /** Provedores de chat sincronizados (list_models, nomes nas definições). */
  chatProviders: () => Provider[]
  /** `value` de um registro `setting` (aprovações, Smart-Approve, pesquisa na web). */
  setting: (id: string) => unknown
  /** "+ whitelist"/"+ blacklist" no card: grava as listas globais (setting `approvalLists`). */
  addListEntries?: (
    entries: { item: ApprovalListItem; list: 'allow' | 'deny'; entry: string }[]
  ) => void
  files: RunnerFiles
  listModels: (p: Provider) => Promise<ModelInfo[]>
  /** Chamada ao modelo (testes trocam por um provedor falso). Padrão: streamChat vendorado. */
  stream?: typeof streamChat
  log?: (msg: string) => void
  /** Intervalo do draft (ms). */
  draftMs?: number
  /** Memória (índice local + snapshot por sessão); ausente = sem memória no celular. */
  memory?: MemoryService
  /** read_history em outros chats (cache local). */
  historyStore?: () => HistoryStore
  /** Todos os chats sincronizados (list_chats, send_to_chat). */
  listChats?: () => ChatSummary[]
  /** Entrega de send_to_chat em outro chat (local ou ao host remoto). */
  interChat?: InterChatRouter
  now?: () => number
  /** get_location / nearby_places (src/location); ausente = sem as tools de localização. */
  location?: LocationService
  /** Coleta de contexto do Smart-Approve: chamada ao modelo (testes) e espera (padrão do desktop). */
  capture?: {
    call?: ConstructorParameters<typeof ContextCaptureService>[0]['call']
    debounceMs?: number
  }
  /**
   * Busca nativa de tools (1.12.0): falhas lembradas DESTE aparelho (`toolSearchCaps`, local, nunca
   * sincronizado — src/agent/toolSearchCaps.ts). Ausente = a queda acontece, mas não é lembrada.
   */
  toolSearchCaps?: {
    get(): ToolSearchCaps
    markFailure(
      providerId: string,
      model: string,
      mode: NativeToolSearchMode,
      error: string
    ): ToolSearchCaps
  }
  /** Espera do custo pelo GET /generation do OpenRouter (testes: [0]). Padrão do desktop. */
  generationWaits?: number[]
}

/** Entrada de `amendVoiceTurn` (= desktop `VoiceTurnAmend`). */
export interface VoiceTurnAmend {
  userMessageId: string
  dropUser: boolean
  spoken: Record<string, string[]> | (() => Record<string, string[]>)
}

interface CompactRequest {
  reason: 'manual' | 'auto'
  /** Depois de compactar, continua o turno ("Compactar e tentar de novo"). */
  retry?: boolean
}

/**
 * `failure` (protocolo 1.23.0, §4.3.8): falha classificada da chamada (sem crédito / limite de uso)
 * + o par dela — vai na mensagem de erro e o pai de um subagente recebe só a frase (= desktop).
 */
type CompactionResult =
  | { kind: 'ok' }
  | { kind: 'skipped' }
  | { kind: 'aborted' }
  | { kind: 'error'; error: string; failure?: FailureInfo }

type TurnWait = (LoopOutcome | { kind: 'timeout' } | { kind: 'undelivered' }) & { run?: RunState }

type LoopOutcome =
  | { kind: 'final'; text: string }
  | { kind: 'aborted'; partial: string }
  | { kind: 'error'; error: string; failure?: FailureInfo }

type StepResult =
  | { kind: 'final'; text: string }
  | { kind: 'continue' }
  | { kind: 'aborted'; partial: string }
  | { kind: 'error'; error: string; networkCancelled?: boolean; failure?: FailureInfo }

interface RunState {
  /** Respostas seguidas com `stop_reason: pause_turn` (busca do servidor pausada) — máx. 3. */
  pauseTurns?: number
  /** Respostas seguidas cortadas por max_tokens no meio de tool calls — MAX_LENGTH_CUTS. */
  lengthCuts?: number
  sessionId: string
  chatId: string
  depth: number
  controller: AbortController
  stopRequested: boolean
  /**
   * Parada que não é o usuário cortando o turno (nova versão, a chamada de voz ajustando o
   * histórico, chat/subagente apagado ou abandonado, conta trancada, app indo para o segundo plano):
   * nada de marcador da interrupção (= desktop `RunState.quiet`).
   */
  quiet?: boolean
  forced: QueuedMessage[]
  done: Promise<LoopOutcome>
  /** Status final de uma parada (ex.: `interrupted` ao ir para o segundo plano). */
  stopStatus?: SessionStatus
  /** Compactação pedida/agendada: roda no próximo limite de passo. */
  compact: CompactRequest | null
  /** Loop iniciado só para compactar (ocioso): termina depois, salvo fila/⚡/retry. */
  compactOnly: boolean
  /** Já houve compactação automática desde a última chamada bem-sucedida (evita laço). */
  autoCompactTried: boolean
  /** Execução de subsessão que reporta ao pai por callback (segundo plano / retomada). */
  report?: Report
}

interface ToolOutcome {
  content: string
  parts?: ContentPart[]
  status: 'ok' | 'error' | 'denied' | 'cancelled'
  smartApprove?: SmartApproveRecord
  smartOverride?: boolean
  approval?: ApprovalRecord
  askUser?: AskUserRecord
  subSessionId?: string
  /** send_to_chat: chat de destino resolvido. */
  targetChatId?: string
  /** delegate_task em segundo plano. */
  background?: boolean
  /** memory_write/rewrite/delete: o que mudou (card da tool). */
  memoryChanges?: MessageMeta['memoryChanges']
  durationMs: number
}

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/** Um chat só ao vivo de outro dispositivo (§23.4): não está nos registros daqui. */
type LiveRef = { liveOnly: true; id: string; title: string }

/**
 * Resultado de um send_to_chat para OUTRO dispositivo (§8.6, desde 1.26.0): a mensagem vai e a tool
 * responde na hora, sem tom de erro — nunca há espera, mesmo com wait_for_reply; a resposta, se o
 * agente de lá quiser, chega como mensagem entre chats e acorda este chat (só com o app aberto).
 */
export function remoteDeliveredText(
  tname: string,
  host: string,
  queued: boolean,
  waited: boolean
): string {
  const base = queued
    ? `Mensagem enfileirada no chat ${tname} (executado no ${host}): ele está ocupado; será entregue no próximo passo dele.`
    : `Mensagem entregue ao chat ${tname} (executado no ${host}): iniciou um turno lá.`
  const noWait = waited
    ? ' Você pediu wait_for_reply, mas chats em outro dispositivo não têm espera (a rede pode oscilar): não há o que aguardar.'
    : ''
  return `${base}${noWait} Não há resposta automática: encerre o turno ou continue o que estiver fazendo; se o agente de lá quiser responder, a resposta chega como uma mensagem entre chats e te acorda (o celular só recebe com o app aberto).`
}
const hasPendingBranch = (sel: BranchSel | undefined): boolean =>
  !!sel && Object.values(sel).includes(null)

/**
 * `model` (o que o provedor respondeu, senão o pedido) + `modelName` + `providerName` (protocolo
 * 1.21.0, §4.3.8 — = desktop `modelMeta`) de uma resposta, pelo provedor que de fato atendeu (o da
 * chamada de voz, se ela trocou o modelo), com o modelo pedido como fallback do nome (apelido
 * resolvido). Sem nome aqui, o repo (`withModelName`) ainda tenta pelo provedor da sessão.
 */
function modelMeta(
  provider: Provider | null,
  responded: string | undefined,
  requested: string
): Pick<MessageMeta, 'model' | 'modelName' | 'providerName'> {
  const model = responded ?? requested
  const pid = provider?.id ?? null
  const name = modelNameFor(
    model,
    modelNameOfProvider(pid, model) ??
      (requested !== model ? modelNameOfProvider(pid, requested) : undefined)
  )
  const providerName = providerNameFor(provider?.name)
  if (model !== requested) rememberRequested(providerName, model, requested)
  return {
    model,
    ...(name ? { modelName: name } : {}),
    ...(providerName ? { providerName } : {})
  }
}

/**
 * Id PEDIDO por (provedor, id respondido) — só memória (protocolo 1.23.0, aviso de troca; = desktop):
 * o `model` gravado é o que o provedor respondeu (apelido resolvido, snapshot datado) e o aviso da
 * chamada em curso só conhece o pedido; com isto o texto do aviso é o mesmo antes e depois de a
 * resposta ser gravada (o prefixo do cache não muda) e a comparação da chamada em curso usa o id
 * pedido. Depois de reabrir o app, até a 1ª resposta de cada modelo, vale o gravado.
 */
const requestedIds = new Map<string, string>()
const requestedKey = (provider: string | undefined, responded: string): string =>
  `${provider ?? ''}\u0000${responded}`
function rememberRequested(
  provider: string | undefined,
  responded: string,
  requested: string
): void {
  if (requestedIds.size > 500) requestedIds.clear()
  requestedIds.set(requestedKey(provider, responded), requested)
}
setRequestedIdSource((p) =>
  p.model ? requestedIds.get(requestedKey(p.providerName, p.model)) : undefined
)

/**
 * Falha classificada de uma chamada (protocolo 1.23.0, §4.3.8; = desktop `failureInfo`): sem crédito
 * na conta do provedor (`credit`) ou limite de uso de uma assinatura (`limit`), com o par da chamada
 * que falhou (vai na mensagem de erro — o aviso da próxima request e a frase do resultado do
 * subagente saem dela). A classificação vem do erro (`LlmHttpError` já classificado pelo corpo cru)
 * ou do texto. O celular não tem a cota dos motores de assinatura (nem os roda): `resetsAt`/`window`
 * só quando o próprio erro traz. Vazio = outro erro.
 */
function failureInfo(e: unknown, provider: Provider, requested: string): { failure?: FailureInfo } {
  try {
    const f =
      e instanceof LlmHttpError && e.failure
        ? e.failure
        : classifyProviderFailure({
            kind: providerKind(provider),
            status: e instanceof LlmHttpError ? e.status : undefined,
            text: errMsg(e)
          })
    if (!f) return {}
    return { failure: { failure: f, ...modelMeta(provider, undefined, requested) } }
  } catch {
    return {}
  }
}

/** Nome na lista em cache DESTE provedor (sem cair na de outro — o pedido pode ser de outro). */
const modelNameOfProvider = (pid: string | null, model: string): string | undefined =>
  pid ? modelNameOf(pid, model) : undefined

const BUSY: readonly SessionStatus[] = [
  'running',
  'awaiting_approval',
  'awaiting_input',
  'awaiting_retry',
  'waiting'
]

/** Troca o texto de uma mensagem do usuário mantendo anexos/skills (= desktop). */
function withUserText(content: ApiMessage['content'], text: string): string | ContentPart[] {
  if (content == null || typeof content === 'string') return text
  const keep = content.filter(isAppPart)
  if (!keep.length) {
    if (!content.length) return text
    const first = content.find((p) => p.type === 'text') ?? { type: 'text' as const, text: '' }
    return [{ ...first, text } as ContentPart]
  }
  return text.trim() ? [...keep, { type: 'text', text }] : keep
}

export class Runner {
  readonly bus: AgentBus
  readonly queue: QueueRegistry
  readonly approvals: ApprovalRegistry
  readonly questions: QuestionRegistry
  readonly retries: RetryRegistry
  private runs = new Map<string, RunState>()
  private readonly d: RunnerDeps
  private readonly repo: ChatRepo
  private textCache = new Map<string, string>()
  /** Execuções de subsessões que reportam ao pai por callback (segundo plano / retomadas). */
  readonly reports = new ReportRegistry()
  /** Resolvida depois que o callback de cada execução foi tratado (por id do Report). */
  private reportSettled = new Map<number, Promise<void>>()
  /** Subagentes dormindo (status 'waiting'): acorda quando chega mensagem/callback. */
  private wakers = new Map<string, () => void>()
  /** Esperas em andamento (send_to_chat com wait_for_reply): chat que espera → chat aguardado. */
  private waitEdges: (WaitEdge & { id: number })[] = []
  private waitSeq = 0
  /** Limite anti pingue-pongue entre irmãos (em memória). */
  readonly siblingLimiter = new SlidingWindowLimiter()
  /** Extrações de memória em andamento (uma por sessão). */
  private extracting = new Map<string, { chatId: string; p: Promise<MemoryExtractionResult> }>()
  private windowCache = new Map<string, { at: number; models: ModelInfo[] | null }>()
  private titleInflight = new Map<string, Promise<string>>()
  /** Compactação ativa por sessão (para o snapshot do espelho local). */
  private compactionState = new Map<string, { state: 'scheduled' | 'running'; text?: string }>()
  /** Smart-Approve → coleta automática de contexto (resumidor; `contextCapture.ts` vendorado). */
  readonly capture: ContextCaptureService
  /**
   * Modo das tools da última request bem-sucedida de cada sessão (@shared/toolSearch): a execução
   * das tools segue o MESMO modo (na versão local a `tool_search` existe e uma compacta com
   * argumentos inválidos ganha a definição; nos nativos, não). Só memória (= desktop).
   */
  private toolModes = new Map<string, ToolSearchMode>()
  /** Mensagens cujo `native` o provedor recusou nesta sessão (não são mais reenviadas). Só memória. */
  private rejectedReplays = new Map<string, Set<string>>()

  constructor(deps: RunnerDeps) {
    this.d = deps
    this.repo = deps.repo
    this.bus = deps.bus ?? new AgentBus()
    const emit = this.bus.emit
    this.queue = new QueueRegistry(emit)
    this.approvals = new ApprovalRegistry(emit)
    this.questions = new QuestionRegistry(emit)
    this.retries = new RetryRegistry(emit)
    this.capture = new ContextCaptureService({
      getChat: (id) => this.repo.chat(id),
      getSession: (id) => this.repo.session(id),
      history: (id) => this.repo.path(id),
      getProvider: (id) => this.d.provider(id),
      globalModes: () => this.approvalSettings().modes,
      defaults: () => this.approvalSettings().smart,
      save: (chatId, fn) => this.saveCaptured(chatId, fn),
      ...(deps.capture?.call ? { call: deps.capture.call } : {}),
      ...(deps.capture?.debounceMs !== undefined ? { debounceMs: deps.capture.debounceMs } : {}),
      log: (...a) => this.log(a.map((x) => (typeof x === 'string' ? x : String(x))).join(' '))
    })
  }

  /** Grava a descrição capturada na config do chat (sincroniza como o resto da config). */
  private saveCaptured(
    chatId: string,
    fn: (st: Chat['config']['capturedContext']) => NonNullable<Chat['config']['capturedContext']>
  ): void {
    const chat = this.repo.chat(chatId)
    if (!chat) return
    this.repo.updateChat(chatId, { config: { capturedContext: fn(chat.config.capturedContext) } })
    const updated = this.repo.chat(chatId)
    if (updated) this.emit({ type: 'chat-updated', chat: updated })
  }

  /** Edição sua da descrição capturada (sessionId null = a do chat) — = desktop. */
  setCapturedContext(chatId: string, sessionId: string | null, text: string): void {
    this.capture.setText(chatId, sessionId, text)
  }

  /** Cadeia de subagentes pais (sem a principal) — para a descrição herdada (= desktop). */
  private parentChain(session: Session): string[] {
    const out: string[] = []
    let cur: Session | null = session
    for (let i = 0; cur?.parentSessionId && i < 4; i++) {
      const p = this.repo.session(cur.parentSessionId)
      if (!p || p.depth === 0) break
      out.push(p.id)
      cur = p
    }
    return out
  }

  private emit(e: AgentEvent): void {
    if (e.type === 'compaction') {
      if (e.state) this.compactionState.set(e.sessionId, { state: e.state, text: e.text })
      else this.compactionState.delete(e.sessionId)
    }
    this.bus.emit(e)
  }

  private log(msg: string): void {
    this.d.log?.(msg)
  }

  // ---------------- estado ----------------

  isRunning(sessionId: string): boolean {
    return this.runs.has(sessionId)
  }

  runningSessions(): string[] {
    return [...this.runs.keys()]
  }

  /** Chats com sessão rodando ou aprovação/questionário/retry pendente (§8.5: janela aberta). */
  busyChats(): Set<string> {
    const out = new Set<string>()
    for (const st of this.runs.values()) out.add(st.chatId)
    for (const a of this.approvals.list()) out.add(a.chatId)
    for (const q of this.questions.list()) out.add(q.chatId)
    for (const r of this.retries.list()) out.add(r.chatId)
    for (const x of this.extracting.values()) out.add(x.chatId)
    return out
  }

  /** Compactação agendada/rodando numa sessão (espelho local). */
  compaction(sessionId: string): { state: 'scheduled' | 'running'; text?: string } | null {
    return this.compactionState.get(sessionId) ?? null
  }

  private now(): number {
    return this.d.now?.() ?? Date.now()
  }

  private setStatus(sessionId: string, status: SessionStatus): void {
    const s = this.repo.setStatus(sessionId, status)
    if (s) this.emit({ type: 'session-updated', session: s })
  }

  private append(sessionId: string, message: ApiMessage, meta: MessageMeta = {}): StoredMessage {
    const before = this.repo.session(sessionId)?.branchSel
    const m = this.repo.append(sessionId, message, meta)
    this.emit({ type: 'message-added', message: m })
    const s = this.repo.session(sessionId)
    if (s) {
      this.repo.touch(s.chatId)
      // coleta automática de contexto: mensagem digitada (ou do agente pai, no subagente)
      if (
        message.role === 'user' &&
        (isTypedUserMessage(m) || (s.depth > 0 && meta.kind === 'parent-message'))
      )
        this.capture.onUserMessage(sessionId)
      if (hasPendingBranch(before) && !hasPendingBranch(s.branchSel))
        this.emit({ type: 'session-updated', session: s })
    }
    return m
  }

  private appendError(sessionId: string, error: string, failure?: FailureInfo): void {
    if (!this.repo.session(sessionId)) return
    try {
      this.append(
        sessionId,
        { role: 'assistant', content: error },
        // 1.23.0: a falha classificada vai junto com o par da chamada que falhou (o aviso da
        // próxima request e a frase do resultado do subagente saem daqui — @shared/modelNotices)
        { synthetic: true, kind: 'error', error, ...(failure ?? {}) }
      )
    } catch (e) {
      this.log(`appendError: ${errMsg(e)}`)
    }
  }

  /**
   * Mensagem só de exibição (marcador da chamada de voz — `meta.kind 'voice-call'`): persistida e
   * emitida como as demais, NUNCA enviada à API (`isDisplayOnly`; no registro vai com a codificação
   * do §4.3.8 — `repo.ts`). Null = não gravada.
   */
  appendDisplayMessage(
    sessionId: string,
    content: string,
    meta: MessageMeta
  ): StoredMessage | null {
    if (!this.repo.session(sessionId)) return null
    try {
      return this.append(sessionId, { role: 'assistant', content }, { ...meta, synthetic: true })
    } catch (e) {
      this.log(`appendDisplayMessage: ${errMsg(e)}`)
      return null
    }
  }

  /** `meta.voice` da resposta do assistente num turno da chamada de voz (= desktop). */
  private voiceReplyMeta(
    chat: Chat,
    session: Session,
    content: string | null,
    partial = false
  ): Pick<MessageMeta, 'voice'> {
    const call = voiceCallContextFor(chat, session)
    if (!call?.callId) return {}
    const voice: VoiceMessageMeta = { source: 'call', callId: call.callId }
    if (content?.trim()) voice.spoken = partial ? 'partial' : true
    if (call.ttsModel) voice.ttsModel = call.ttsModel
    return { voice }
  }

  private clearPendingBranch(sessionId: string): void {
    const s = this.repo.session(sessionId)
    if (!s || !hasPendingBranch(s.branchSel)) return
    const next: BranchSel = {}
    for (const [k, v] of Object.entries(s.branchSel ?? {})) if (v !== null) next[k] = v
    const u = this.repo.setBranchSel(sessionId, next)
    if (u) this.emit({ type: 'session-updated', session: u })
  }

  /** Tools do último assistant sem resposta ganham resultado sintético cancelado (= desktop). */
  repairTail(sessionId: string): void {
    const msgs = this.repo.path(sessionId)
    let idx = -1
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i].message
      if (isDisplayOnly(msgs[i].meta)) continue
      if (m.role === 'assistant') {
        idx = i
        break
      }
      if (m.role === 'user') return
    }
    if (idx === -1) return
    const a = msgs[idx].message
    if (a.role !== 'assistant' || !a.tool_calls?.length) return
    const answered = new Set(
      msgs
        .slice(idx + 1)
        .map((m) => (m.message.role === 'tool' ? m.message.tool_call_id : null))
        .filter(Boolean)
    )
    for (const tc of a.tool_calls) {
      if (answered.has(tc.id)) continue
      this.append(
        sessionId,
        {
          role: 'tool',
          tool_call_id: tc.id,
          content: tc.function.name === 'ask_user' ? ASK_USER_NOT_ANSWERED : CANCELLED_TEXT
        },
        { synthetic: true, kind: 'tool-cancelled', toolStatus: 'cancelled' }
      )
    }
  }

  /** Título provisório (1ª mensagem truncada) de um chat novo; devolve o título gravado ou null. */
  private maybeSetTitle(session: Session, text: string): string | null {
    if (session.depth !== 0) return null
    const chat = this.repo.chat(session.chatId)
    if (!chat || (chat.title && chat.title !== 'Novo chat')) return null
    if (this.repo.path(session.id).some((m) => m.message.role === 'user')) return null
    const line = text.replace(/\s+/g, ' ').trim()
    if (!line) return null
    const title = line.length > 50 ? line.slice(0, 50).trimEnd() + '…' : line
    this.repo.updateChat(chat.id, { title })
    return title
  }

  private async readTextFile(file: string): Promise<string> {
    const hit = this.textCache.get(file)
    if (hit !== undefined) return hit
    await this.d.files.ensure(file)
    const t = await this.d.files.readText(file)
    this.textCache.set(file, t)
    return t
  }

  private async appendUser(
    session: Session,
    text: string,
    meta: MessageMeta = {},
    attachments: AttachmentInfo[] = [],
    skillParts: ContentPart[] = []
  ): Promise<StoredMessage> {
    // mensagem de outro chat: o título (se ainda não houver) vem do corpo, sem o cabeçalho
    const titleText = meta.kind === 'inter-chat' ? splitInterChatText(text).body : text
    const names = attachments.map((a) => a.name)
    const provisional = this.maybeSetTitle(session, titleText.trim() ? titleText : names.join(', '))
    const texts = new Map<string, string>()
    for (const a of attachments)
      if (a.kind === 'text') texts.set(a.file, await this.readTextFile(a.file))
    const content = buildUserContent(text, attachments, skillParts, (f) => texts.get(f) ?? '')
    const stored = this.append(session.id, { role: 'user', content }, meta)
    // título automático (Configurações → Novos chats): só a 1ª mensagem DIGITADA, em segundo plano
    if (provisional !== null && isTypedFirstMessage(meta))
      this.scheduleAutoTitle(session.chatId, text, names, provisional, stored.id)
    return stored
  }

  // ---------------- loop ----------------

  private startLoop(
    session: Session,
    parentSignal?: AbortSignal,
    init: { compact?: CompactRequest; compactOnly?: boolean } = {}
  ): RunState {
    const st: RunState = {
      sessionId: session.id,
      chatId: session.chatId,
      depth: session.depth,
      controller: new AbortController(),
      stopRequested: false,
      forced: [],
      done: Promise.resolve({ kind: 'final', text: '' }),
      compact: init.compact ?? null,
      compactOnly: !!init.compactOnly,
      autoCompactTried: false
    }
    if (parentSignal) {
      if (parentSignal.aborted) st.controller.abort()
      else parentSignal.addEventListener('abort', () => st.controller.abort(), { once: true })
    }
    this.runs.set(session.id, st)
    this.setStatus(session.id, 'running')
    st.done = this.runLoop(st).catch((e): LoopOutcome => {
      const error = `Erro interno: ${errMsg(e)}`
      this.log(`runner: ${errMsg(e)}`)
      this.appendError(st.sessionId, error)
      this.finish(st, 'error')
      this.emit({ type: 'error', sessionId: st.sessionId, error })
      return { kind: 'error', error }
    })
    return st
  }

  private finish(st: RunState, status: SessionStatus): void {
    if (this.runs.get(st.sessionId) === st) this.runs.delete(st.sessionId)
    if (st.compact) {
      st.compact = null
      this.emit({ type: 'compaction', sessionId: st.sessionId, state: null })
    }
    this.clearPendingBranch(st.sessionId)
    this.setStatus(st.sessionId, status)
  }

  private async injectForced(st: RunState): Promise<void> {
    for (const f of st.forced.splice(0)) {
      const s = this.repo.session(st.sessionId)
      if (s)
        await this.appendUser(s, f.text, { kind: 'forced', ...f.meta }, f.attachments, f.skillParts)
    }
  }

  /**
   * Parada manual que pode gravar o marcador da interrupção (@shared/interrupted, protocolo 1.21.0
   * §4.3.8 — = desktop): não numa parada "quieta" (`st.quiet`), num loop só de compactação nem num
   * regenerate que ainda não gravou nada (a parada volta à versão que já existia —
   * `clearPendingBranch`).
   */
  private canMarkInterrupt(st: RunState): boolean {
    if (st.quiet || st.compactOnly) return false
    const s = this.repo.session(st.sessionId)
    return !!s && !hasPendingBranch(s.branchSel)
  }

  /**
   * Parada manual no meio do turno sem nada gravado que a registre (entre uma chamada e outra,
   * compactando): o marcador (`kind: 'interrupt-notice'`), para a request seguinte levar o aviso ao
   * modelo (`needsInterruptMark`). A parada pensando grava o marcador no próprio `step` (com o
   * raciocínio e o modelo da chamada).
   */
  private markInterrupted(st: RunState): void {
    if (!this.canMarkInterrupt(st)) return
    const sent = activeHistory(this.repo.path(st.sessionId)).filter((m) => !isDisplayOnly(m.meta))
    if (!needsInterruptMark(sent)) return
    this.append(st.sessionId, interruptMarkerMessage(), { ...INTERRUPT_MARKER_META })
  }

  /**
   * Abort (Parar/⚡) em qualquer ponto do loop: injeta forçados e continua, ou encerra. `mark` =
   * registra a parada no histórico (`markInterrupted`); false no card de falha de conexão cancelado
   * (o turno terminou como erro, não foi cortado).
   */
  private async onAborted(
    st: RunState,
    partial: string,
    mark = true
  ): Promise<'continue' | LoopOutcome> {
    this.repairTail(st.sessionId)
    if (mark) this.markInterrupted(st)
    if (!st.stopRequested && st.forced.length && this.repo.session(st.sessionId)) {
      st.controller = new AbortController()
      st.compactOnly = false
      this.setStatus(st.sessionId, 'running')
      await this.injectForced(st)
      return 'continue'
    }
    this.finish(st, st.stopStatus ?? (st.depth === 0 ? 'idle' : 'interrupted'))
    return { kind: 'aborted', partial }
  }

  private async runLoop(st: RunState): Promise<LoopOutcome> {
    let lastText = ''
    for (;;) {
      // ---- compactação no limite de passo (pedida, agendada ou automática) ----
      if (!st.compact && !st.autoCompactTried && (await this.shouldAutoCompact(st)))
        st.compact = { reason: 'auto' }
      if (st.compact) {
        const req = st.compact
        st.compact = null
        if (req.reason === 'auto') st.autoCompactTried = true
        const signal = st.controller.signal
        let cr: CompactionResult
        try {
          cr = await this.runCompaction(st, signal)
        } catch (e) {
          cr = signal.aborted ? { kind: 'aborted' } : { kind: 'error', error: errMsg(e) }
        }
        if (signal.aborted || cr.kind === 'aborted') {
          const r = await this.onAborted(st, '')
          if (r === 'continue') continue
          return r
        }
        if (cr.kind === 'error') {
          const error = `Falha ao compactar: ${cr.error}`
          this.appendError(st.sessionId, error, cr.failure)
          this.emit({ type: 'error', sessionId: st.sessionId, error })
          if (st.compactOnly) {
            this.finish(st, 'error')
            return { kind: 'error', error, ...(cr.failure ? { failure: cr.failure } : {}) }
          }
        }
        if (st.compactOnly) {
          st.compactOnly = false
          const more =
            (req.retry && cr.kind !== 'error') ||
            st.forced.length > 0 ||
            this.queue.has(st.sessionId)
          if (!more) {
            this.finish(st, st.depth === 0 ? 'idle' : 'done')
            return { kind: 'final', text: lastText }
          }
          await this.injectForced(st)
        }
      }

      for (const q of this.queue.drain(st.sessionId)) {
        const s = this.repo.session(st.sessionId)
        if (s)
          await this.appendUser(
            s,
            q.text,
            { kind: 'queued', ...q.meta },
            q.attachments,
            q.skillParts
          )
      }
      const signal = st.controller.signal
      let res: StepResult
      try {
        res = await this.step(st, signal)
      } catch (e) {
        res = signal.aborted
          ? { kind: 'aborted', partial: '' }
          : { kind: 'error', error: errMsg(e) }
      }
      if (res.kind === 'error' && res.networkCancelled) {
        this.repairTail(st.sessionId)
        this.appendError(st.sessionId, res.error)
        this.emit({ type: 'error', sessionId: st.sessionId, error: res.error })
        if (signal.aborted && !st.stopRequested && st.forced.length) {
          const r = await this.onAborted(st, '', false)
          if (r === 'continue') continue
          return r
        }
        this.finish(st, 'error')
        return { kind: 'error', error: res.error }
      }
      if (signal.aborted || res.kind === 'aborted') {
        const r = await this.onAborted(st, res.kind === 'aborted' ? res.partial : lastText)
        if (r === 'continue') continue
        return r
      }
      if (res.kind === 'error') {
        // contexto estourado: compacta e tenta de novo (subsessões sempre; principal com autoCompact)
        if (isContextLengthError(res.error) && !st.autoCompactTried) {
          const chat = this.repo.chat(st.chatId)
          if (chat && autoCompactAllowed(chat, st.depth)) {
            st.compact = { reason: 'auto' }
            continue
          }
        }
        this.repairTail(st.sessionId)
        this.appendError(st.sessionId, res.error, res.failure)
        this.finish(st, 'error')
        this.emit({ type: 'error', sessionId: st.sessionId, error: res.error })
        return { kind: 'error', error: res.error, ...(res.failure ? { failure: res.failure } : {}) }
      }
      st.autoCompactTried = false // houve chamada bem-sucedida (usage nova)
      if (res.kind === 'continue') continue
      lastText = res.text
      // compactação agendada durante o último passo: roda agora e encerra o turno (salvo fila/⚡)
      if (st.compact) {
        st.compactOnly = true
        continue
      }
      if (st.forced.length) {
        await this.injectForced(st)
        continue
      }
      if (this.queue.has(st.sessionId)) continue
      // subagente com filhos em segundo plano pendentes: dorme até os callbacks; só reporta ao pai
      // quando encerrar um turno sem filhos pendentes
      if (st.depth > 0 && this.reports.pending(st.sessionId).length) {
        const aborted = await this.sleepWhilePending(st)
        if (aborted) {
          const r = await this.onAborted(st, res.text)
          if (r === 'continue') continue
          return r
        }
        if (this.queue.has(st.sessionId)) continue
      }
      this.finish(st, st.depth === 0 ? 'idle' : 'done')
      return { kind: 'final', text: res.text }
    }
  }

  private providerFor(chat: Chat, session: Session): Provider | null {
    return this.d.provider(sessionProviderId(chat.config, session))
  }

  /** Anexos citados no histórico: garante no aparelho e carrega em base64 para a request. */
  private async loadAttachments(history: StoredMessage[]): Promise<Map<string, string>> {
    const files = referencedFiles(history.map((m) => m.message))
    const out = new Map<string, string>()
    for (const f of files) {
      await this.d.files.ensure(f)
      out.set(f, await this.d.files.readBase64(f))
    }
    return out
  }

  private async buildFor(
    chat: Chat,
    session: Session,
    provider: Provider,
    more: BuildOptions = {}
  ): Promise<BuiltRequest> {
    const history = this.repo.path(session.id)
    const data = await this.loadAttachments(history)
    return buildRequest(chat, session, history, provider, {
      ...this.noReplayOf(session.id),
      ...more,
      read: (file, name) => {
        const v = data.get(file)
        if (v === undefined) throw new Error(`Anexo não encontrado no aparelho: "${name ?? file}".`)
        return v
      }
    })
  }

  /**
   * Busca nativa (1.12.0): respostas desta sessão cujo `native` o provedor recusou (não são mais
   * reenviadas) — as telas de tools mostram as adiadas efetivas com a mesma conta da request.
   */
  noReplayIds(sessionId: string): ReadonlySet<string> | undefined {
    return this.rejectedReplays.get(sessionId)
  }

  /** Busca nativa (1.12.0): mensagens cujo `native` o provedor já recusou nesta sessão. */
  private noReplayOf(sessionId: string): BuildOptions {
    const ids = this.rejectedReplays.get(sessionId)
    return ids ? { noReplay: ids } : {}
  }

  /**
   * Custo de uma resposta da Messages API do OpenRouter cujo stream não trouxe `usage.cost`: GET
   * /generation (grátis) em segundo plano e atualiza o meta da mensagem (nunca lança) — = desktop.
   */
  private async fillGenerationCost(
    provider: Provider,
    messageId: string,
    genId: string
  ): Promise<void> {
    try {
      const cost = await fetchGenerationCost(
        provider.baseUrl,
        adapterFor(providerKind(provider)).getHeaders(provider),
        genId,
        this.d.generationWaits ? { waits: this.d.generationWaits } : {}
      )
      if (cost == null) return
      const m = this.repo.get(messageId)
      if (!m?.meta.usage || m.meta.usage.cost != null) return
      const updated = this.repo.update(m.id, m.message, {
        ...m.meta,
        usage: { ...m.meta.usage, cost }
      })
      this.emit({ type: 'message-updated', message: updated })
    } catch (e) {
      this.log(`custo pelo /generation: ${errMsg(e)}`)
    }
  }

  private async step(st: RunState, signal: AbortSignal): Promise<StepResult> {
    const session = this.repo.session(st.sessionId)
    if (!session) return { kind: 'error', error: 'Sessão não encontrada (chat apagado?).' }
    const chat = this.repo.chat(session.chatId)
    if (!chat) return { kind: 'error', error: 'Chat não encontrado.' }
    // chamada de voz ativa: os overrides do turno (modelo/params, tools, voicePrompt) valem só nas
    // requests/tools deste turno — o chat salvo e o histórico não mudam (= desktop)
    const call = voiceCallContextFor(chat, session)
    let provider: Provider | null
    if (call?.model) {
      provider = this.d.provider(call.model.providerId)
      if (!provider)
        return {
          kind: 'error',
          error: `Provider "${call.model.providerId}" da chamada de voz não está configurado.`
        }
    } else provider = this.providerFor(chat, session)
    if (!provider) return { kind: 'error', error: 'Nenhum provider configurado para este chat.' }
    const baseSession =
      session.depth === 0 ? { ...session, model: chat.config.model || session.model } : session
    const reqSession = call?.model ? { ...baseSession, model: call.model.model } : baseSession
    if (!reqSession.model)
      return { kind: 'error', error: 'Nenhum modelo selecionado para este chat.' }
    const reqChat = call
      ? applyVoiceCallChat(chat, call, {
          kind: providerKind(provider),
          info: modelInfoFor(provider.id, reqSession.model)
        })
      : chat
    // memória: o índice vai congelado por sessão (snapshot no 1º request; registro `session`)
    if (session.depth === 0) this.ensureSnapshot(chat, session)
    let req: BuiltRequest
    try {
      req = await this.buildFor(reqChat, reqSession, provider)
    } catch (e) {
      return { kind: 'error', error: errMsg(e) }
    }
    /** Queda da busca nativa nesta chamada (o modo nativo recusado e por quê). */
    let fallback = null as { from: NativeToolSearchMode; reason: string } | null
    let acc: StreamAccumulator = newAccumulator()
    // execução antecipada (@shared/earlyTools — = desktop): tool só de leitura que roda sem
    // perguntar começa assim que a chamada fecha no stream, enquanto o modelo continua; o resultado
    // entra no histórico no fim, na ordem (e o card mostra "pronta" até lá)
    const newEarly = (): EarlyToolQueue<ToolOutcome> =>
      new EarlyToolQueue<ToolOutcome>({
        eligible: (c) => this.earlyEligible(chat, session, c),
        run: async (c) => {
          const o = await this.executeTool(session, c.id, c.name, c.arguments, signal)
          if (!signal.aborted)
            this.emit({
              type: 'tool-running',
              sessionId: session.id,
              toolCallId: c.id,
              running: false,
              early: true
            })
          return o
        }
      })
    let early = newEarly()
    /** Resposta descartada/recusada/cancelada: os resultados antecipados não valem (só leitura). */
    const dropEarly = (): void => {
      const old = early
      if (!old.startedIds.length) return
      old.discard()
      early = newEarly()
      void old.settle().then(() => {
        for (const id of old.startedIds)
          this.emit({ type: 'tool-running', sessionId: session.id, toolCallId: id, running: false })
      })
    }
    const draft = throttle(
      () => this.emit({ type: 'draft', sessionId: session.id, draft: accToDraft(acc) }),
      this.d.draftMs ?? 40
    )
    const stream = this.d.stream ?? streamChat
    let t0 = Date.now()
    let first = true
    const send = async (): Promise<void> => {
      await stream(req, signal, acc, () => {
        markReasoning(acc, Date.now())
        draft.call()
        early.offer(acc.toolCalls)
      })
    }
    /** Refaz a chamada com outra request (o parcial é descartado — nada foi persistido). */
    const redo = async (more: BuildOptions): Promise<void> => {
      const next = await this.buildFor(reqChat, reqSession, provider, more)
      draft.cancel()
      this.emit({ type: 'draft', sessionId: session.id, draft: null })
      req = next
      dropEarly()
      acc = newAccumulator()
      t0 = Date.now()
      await send()
    }
    const r = await callWithNetworkRetry({
      signal,
      attempt: async () => {
        if (!first) {
          const fresh = this.repo.chat(chat.id) ?? chat
          req = await this.buildFor(
            call ? applyVoiceCallChat(fresh, call, { kind: providerKind(provider) }) : fresh,
            reqSession,
            provider,
            fallback ? { modeOverride: 'local' } : {}
          )
          dropEarly()
          acc = newAccumulator()
          t0 = Date.now()
        }
        first = false
        try {
          await send()
        } catch (e) {
          // Busca nativa recusada pelo provedor (1.12.0, §4.3.6 "Queda"; = desktop): uma repetição
          // sem o reenvio dos blocos nativos (se houve) e, se ainda recusar, UMA na versão local. A
          // falha só é lembrada (24 h, neste aparelho) se a versão local der certo; erro que também
          // acontece na local é do pedido, não da busca nativa.
          const ts = req.toolSearch
          if (
            signal.aborted ||
            !ts ||
            !isNativeMode(ts.mode) ||
            !(e instanceof LlmHttpError) ||
            !isNativeRejection(e.status, e.message)
          )
            throw e
          const nativeMode = ts.mode
          let nativeErr: LlmHttpError = e
          if (ts.replayed > 0) {
            try {
              await redo({ replay: false })
              // o reenvio era o problema: esses blocos não vão mais nesta sessão
              const ids = this.rejectedReplays.get(session.id) ?? new Set<string>()
              for (const m of this.repo.path(session.id))
                if (m.message.role === 'assistant' && m.message.native) ids.add(m.id)
              this.rejectedReplays.set(session.id, ids)
              return
            } catch (e2) {
              if (
                signal.aborted ||
                !(e2 instanceof LlmHttpError) ||
                !isNativeRejection(e2.status, e2.message)
              )
                throw e2
              nativeErr = e2
            }
          }
          await redo({ modeOverride: 'local' })
          const short = nativeErr.message.replace(/^Erro HTTP /, 'HTTP ').slice(0, 200)
          fallback = { from: nativeMode, reason: `a busca nativa foi recusada: ${short}` }
          try {
            this.d.toolSearchCaps?.markFailure(provider.id, reqSession.model, nativeMode, short)
          } catch (err) {
            this.log(`toolSearchCaps: ${errMsg(err)}`)
          }
        }
      },
      isNetwork: isConnectionFailure,
      onDiscard: () => {
        draft.cancel()
        this.emit({ type: 'draft', sessionId: session.id, draft: null })
        dropEarly()
        acc = newAccumulator()
      },
      ask: (e) => this.awaitRetryDecision(st, session, chat, provider, e, signal)
    })
    const withReasoningMs = (): Pick<MessageMeta, 'reasoningMs'> => {
      const ms = reasoningDuration(acc, Date.now())
      return ms != null ? { reasoningMs: ms } : {}
    }
    if (r.kind !== 'ok') {
      draft.cancel()
      this.emit({ type: 'draft', sessionId: session.id, draft: null })
      dropEarly()
      if (r.kind === 'error' && r.network)
        return { kind: 'error', error: errMsg(r.error), networkCancelled: true }
      if (r.kind === 'aborted' || signal.aborted) {
        if (acc.content.trim()) {
          this.append(
            session.id,
            {
              role: 'assistant',
              content: acc.content,
              ...(acc.reasoning.trim() ? { reasoning: acc.reasoning } : {})
            },
            {
              interrupted: true,
              ...modelMeta(provider, acc.model, reqSession.model),
              durationMs: Date.now() - t0,
              ...withReasoningMs(),
              ...this.voiceReplyMeta(chat, session, acc.content, true)
            }
          )
        } else if (this.canMarkInterrupt(st)) {
          // parou pensando (antes de qualquer texto): o marcador (§4.3.8) — a tela mostra só
          // "Interrompida pelo usuário" e o raciocínio, se houve; a request seguinte leva o aviso ao
          // modelo (@shared/interrupted); ele mesmo nunca vai como mensagem
          this.append(session.id, interruptMarkerMessage(acc.reasoning), {
            ...INTERRUPT_MARKER_META,
            ...modelMeta(provider, acc.model, reqSession.model),
            durationMs: Date.now() - t0,
            ...withReasoningMs(),
            ...this.voiceReplyMeta(chat, session, '', true)
          })
        }
        return { kind: 'aborted', partial: acc.content }
      }
      // sem crédito / limite de uso (1.23.0): a mensagem de erro leva a falha classificada
      return {
        kind: 'error',
        error: errMsg(r.error),
        ...failureInfo(r.error, provider, reqSession.model)
      }
    }
    draft.cancel()
    this.emit({ type: 'draft', sessionId: session.id, draft: null })

    const calls: ToolCall[] = finalizeToolCalls(acc).map((t) => ({
      id: t.id,
      type: 'function',
      function: { name: t.name, arguments: t.arguments }
    }))
    // busca nativa (1.12.0, §4.3.8): os blocos da resposta (sem pensamento) só quando vieram blocos
    // de ferramenta do servidor — reenviados no próximo request ao mesmo provedor/modelo
    const ts = req.toolSearch
    const kind = providerKind(provider)
    const native =
      ts && isNativeMode(ts.mode) && (kind === 'anthropic' || kind === 'openrouter')
        ? nativeTurnFrom(acc.blocks, { providerId: provider.id, kind, model: reqSession.model })
        : null
    const assistant: ApiMessage = {
      role: 'assistant',
      content: acc.content ? acc.content : calls.length ? null : '',
      ...(calls.length ? { tool_calls: calls } : {}),
      ...(acc.reasoning.trim() ? { reasoning: acc.reasoning } : {}),
      ...(native ? { native } : {})
    }
    const meta: MessageMeta = {
      ...modelMeta(provider, acc.model, reqSession.model),
      durationMs: Date.now() - t0,
      ...withReasoningMs()
    }
    if (acc.usage) meta.usage = acc.usage
    if (ts && ts.mode !== 'off') {
      meta.toolSearch = fallback
        ? { mode: 'local', fallbackFrom: fallback.from, reason: fallback.reason }
        : { mode: ts.mode, ...(ts.reason ? { reason: ts.reason } : {}) }
    }
    if (ts) this.toolModes.set(session.id, ts.mode)
    Object.assign(meta, this.voiceReplyMeta(chat, session, acc.content))
    const saved = this.append(session.id, assistant, meta)
    // Messages API do OpenRouter sem `usage.cost` no stream: o custo vem do GET /generation (grátis)
    if (
      req.api === 'messages' &&
      kind === 'openrouter' &&
      acc.generationId &&
      meta.usage &&
      meta.usage.cost == null
    )
      void this.fillGenerationCost(provider, saved.id, acc.generationId)

    // resposta cortada pelo limite de tokens ou interrompida por recusa: as tool calls dela podem ter
    // parado no meio dos argumentos (com `eager_input_streaming` o servidor não os confere) — nenhuma
    // roda; cada uma ganha o resultado de erro (o histórico continua válido). Corte por max_tokens:
    // o erro volta ao modelo e o turno segue (ele refaz em partes menores — um subagente que parasse
    // aqui entregaria ao pai só o texto de antes da chamada); MAX_LENGTH_CUTS seguidos → termina.
    // Recusa: termina. = desktop
    if (calls.length && (acc.finishReason === 'length' || acc.finishReason === 'content_filter')) {
      const cut = acc.finishReason === 'length'
      const cuts = cut ? (st.lengthCuts ?? 0) + 1 : 0
      const retry = cut && cuts <= MAX_LENGTH_CUTS
      const why = !cut
        ? 'o provedor interrompeu a resposta (recusa) — as chamadas de ferramenta dela não rodam'
        : retry
          ? 'a resposta do modelo foi cortada pelo limite de tokens de saída (max_tokens) no meio dos argumentos — nada rodou. Refaça em partes menores (ex.: um arquivo grande em pedaços: crie com o começo e acrescente o resto em chamadas seguintes)'
          : `a resposta do modelo foi cortada pelo limite de tokens de saída (max_tokens) ${cuts} vezes seguidas — os argumentos podem estar incompletos; aumente max_tokens ou peça de novo`
      // recusa: nada da resposta vale (as antecipadas, só de leitura, são descartadas); corte: as
      // chamadas que fecharam e já rodaram antes do corte ficam com o resultado delas
      if (!cut) dropEarly()
      for (const c of calls) {
        const pre = cut ? early.take(c.id) : null
        if (pre) {
          this.appendToolOutcome(session, c, await pre)
          this.emit({
            type: 'tool-running',
            sessionId: session.id,
            toolCallId: c.id,
            running: false
          })
          continue
        }
        this.append(
          session.id,
          { role: 'tool', tool_call_id: c.id, content: `Erro: não executada: ${why}.` },
          { toolStatus: 'error', durationMs: 0 }
        )
      }
      st.pauseTurns = 0
      st.lengthCuts = retry ? cuts : 0
      if (retry) return { kind: 'continue' }
      return { kind: 'final', text: acc.content }
    }
    st.lengthCuts = 0

    // busca do servidor pausada (`pause_turn`): pede de novo, sem mensagem nova do usuário — o
    // provedor retoma do `server_tool_use` no fim do turno (máx. MAX_PAUSE_TURNS seguidos)
    if (acc.finishReason === 'pause_turn' && !calls.length) {
      st.pauseTurns = (st.pauseTurns ?? 0) + 1
      if (st.pauseTurns <= MAX_PAUSE_TURNS) return { kind: 'continue' }
    }
    st.pauseTurns = 0

    if (calls.length) {
      /** `end_call` rodou: o turno termina aqui (sem nova chamada ao modelo — a chamada vai cair). */
      let hungUp = false
      for (const call of calls) {
        if (signal.aborted) break
        // começou durante o stream (só leitura, sem perguntar): o resultado dela, sem rodar de novo
        const pre = early.take(call.id)
        const o = pre
          ? await pre
          : await this.executeTool(
              session,
              call.id,
              call.function.name,
              call.function.arguments,
              signal
            )
        this.appendToolOutcome(session, call, o)
        // o card sai do "pronta" (o resultado está no histórico)
        if (pre)
          this.emit({
            type: 'tool-running',
            sessionId: session.id,
            toolCallId: call.id,
            running: false
          })
        if (call.function.name === 'end_call' && o.status === 'ok') hungUp = true
        if (o.status === 'cancelled' && signal.aborted) break
      }
      if (signal.aborted) {
        dropEarly()
        return { kind: 'aborted', partial: '' }
      }
      if (hungUp) return { kind: 'final', text: acc.content }
      return { kind: 'continue' }
    }

    // modo texto (sem tools nativas)
    const history = this.repo.path(session.id)
    const avail = availableTools(reqChat, session, history)
    if (!reqChat.config.nativeTools && avail.length && acc.content) {
      // a `tool_search` (tools compactadas, 1.11.0; o modo texto é sempre a versão local) também
      // vale no fallback do JSON sem as tags
      const known: string[] = [...avail]
      if (toolsPlan(reqChat, session, history).compacted.length) known.push(SEARCH_TOOL)
      const parsed = parseTextToolCalls(acc.content, known)
      if (parsed.length) {
        const parts: string[] = []
        let subSessionId: string | undefined
        for (let i = 0; i < parsed.length; i++) {
          const p = parsed[i]
          if (signal.aborted) {
            parts.push(formatTextToolResult(p.name, CANCELLED_TEXT))
            continue
          }
          if (p.error) {
            parts.push(formatTextToolResult(p.name, `Erro: ${p.error}`))
            continue
          }
          const id = `text_${Date.now().toString(36)}_${i}`
          const o = await this.executeTool(session, id, p.name, p.args, signal)
          if (o.subSessionId) subSessionId = o.subSessionId
          parts.push(formatTextToolResult(p.name, o.content))
        }
        this.append(
          session.id,
          { role: 'user', content: parts.join('\n\n') },
          { synthetic: true, ...(subSessionId ? { subSessionId } : {}) }
        )
        if (signal.aborted) return { kind: 'aborted', partial: '' }
        return { kind: 'continue' }
      }
    }
    return { kind: 'final', text: acc.content }
  }

  private async awaitRetryDecision(
    st: RunState,
    session: Session,
    chat: Chat,
    provider: Provider,
    error: unknown,
    signal: AbortSignal
  ): Promise<RetryOutcome> {
    if (signal.aborted) return 'cancel'
    this.setStatus(session.id, 'awaiting_retry')
    const outcome = await this.retries.request(
      {
        chatId: chat.id,
        sessionId: session.id,
        error: connectionErrorText(error),
        model: session.model || chat.config.model,
        providerName: provider.name
      },
      signal
    )
    if (outcome === 'retry' && !signal.aborted && this.runs.get(st.sessionId) === st)
      this.setStatus(session.id, 'running')
    return signal.aborted ? 'cancel' : outcome
  }

  // ---------------- tools ----------------

  private approvalSettings() {
    return normalizeApprovalSettings(
      this.d.setting('approvalModes'),
      this.d.setting('approvalLists'),
      this.d.setting('smartApproveDefaults')
    )
  }

  /** Teto do resultado de uma tool: override da chamada de voz (sessão da chamada) ou o do chat. */
  private toolOutputLimit(chat: Chat, session?: Pick<Session, 'id' | 'depth'>): number {
    const call = session ? voiceCallContextFor(chat, session) : null
    return clampToolOutput(call?.tools?.maxToolOutputChars ?? chat.config.maxToolOutputChars)
  }

  private async listsGate(
    chatId: string,
    sessionId: string,
    toolCallId: string,
    name: ToolName,
    item: ApprovalListItem,
    args: Record<string, unknown>,
    signal: AbortSignal,
    smart?: SmartApproveRecord,
    mode?: 'always' | 'smart' | 'lists'
  ): Promise<{ outcome?: Omit<ToolOutcome, 'durationMs'>; record: ApprovalRecord }> {
    for (let round = 0; ; round++) {
      const ev = evaluateLists(item, args, this.approvalSettings().lists, {})
      const allowed = ev.check.items
        .filter((i) => i.verdict === 'allow' && i.entry)
        .map((i) => ({ text: i.text, entry: i.entry! }))
      const record: ApprovalRecord = {
        item,
        mode: mode ?? (smart ? 'smart' : 'lists'),
        ...(allowed.length ? { allowed } : {})
      }
      if (ev.blocked) {
        const { text, entry, where } = ev.blocked
        return {
          record: { ...record, blocked: { text: where ? `${text} — ${where}` : text, entry } },
          outcome: { content: blockedText(item, ev.blocked), status: 'denied' }
        }
      }
      if (ev.allAllowed) return { record }
      this.setStatus(sessionId, 'awaiting_approval')
      const outcome = await this.approvals.request(
        {
          chatId,
          sessionId,
          toolCallId,
          toolName: name,
          args,
          check: ev.check,
          ...(smart ? { smartApprove: smart } : {})
        },
        signal
      )
      if (!signal.aborted) this.setStatus(sessionId, 'running')
      if (signal.aborted || outcome.kind === 'cancel')
        return { record, outcome: { content: CANCELLED_TEXT, status: 'cancelled' } }
      if (outcome.kind === 'reeval') {
        if (round > 50) return { record, outcome: { content: CANCELLED_TEXT, status: 'cancelled' } }
        continue
      }
      const pending = ev.check.items
        .map((it, index) => ({ it, index }))
        .filter(({ it }) => it.verdict !== 'allow')
      const decisions = new Map((outcome.items ?? []).map((d) => [d.index, d]))
      const entries: { item: ApprovalListItem; list: 'allow' | 'deny'; entry: string }[] = []
      let denied: string | undefined
      const userAllowed: string[] = []
      for (const { it, index } of pending) {
        const d = decisions.get(index)
        const allow = d ? d.allow : outcome.kind === 'allow'
        if (d?.pattern?.trim())
          entries.push({ item, list: allow ? 'allow' : 'deny', entry: d.pattern.trim() })
        if (allow) userAllowed.push(checkItemLabel(it))
        else denied ??= checkItemLabel(it)
      }
      if (entries.length) {
        try {
          this.d.addListEntries?.(entries)
        } catch (e) {
          this.log(`listas de aprovação: ${errMsg(e)}`)
        }
      }
      if (denied !== undefined || outcome.kind === 'deny') {
        const text = denied ?? (pending[0] ? checkItemLabel(pending[0].it) : '')
        return {
          record: { ...record, denied: text, ...(userAllowed.length ? { userAllowed } : {}) },
          outcome: { content: userDeniedText(text), status: 'denied' }
        }
      }
      return { record: { ...record, ...(userAllowed.length ? { userAllowed } : {}) } }
    }
  }

  /** O resultado de uma tool no histórico (logo depois da mensagem do assistente, na ordem). */
  private appendToolOutcome(session: Session, call: ToolCall, o: ToolOutcome): void {
    const tmeta: MessageMeta = { toolStatus: o.status, durationMs: o.durationMs }
    if (o.subSessionId) tmeta.subSessionId = o.subSessionId
    if (o.targetChatId) tmeta.targetChatId = o.targetChatId
    if (o.background) tmeta.background = true
    if (o.memoryChanges?.length) tmeta.memoryChanges = o.memoryChanges
    if (o.smartApprove) tmeta.smartApprove = o.smartApprove
    if (o.smartOverride) tmeta.smartOverride = true
    if (o.approval) tmeta.approval = o.approval
    if (o.askUser) tmeta.askUser = o.askUser
    if (o.status === 'cancelled') {
      tmeta.synthetic = true
      tmeta.kind = 'tool-cancelled'
    }
    this.append(
      session.id,
      { role: 'tool', tool_call_id: call.id, content: o.parts?.length ? o.parts : o.content },
      tmeta
    )
  }

  /**
   * A chamada pode rodar antes do fim da resposta (@shared/earlyTools — = desktop): tool só de
   * leitura, disponível na sessão, que roda SEM perguntar (a mesma rota de aprovação da execução);
   * o que usa a posição do aparelho (aprovação de localização — a `weather` sem lugar) nunca.
   */
  private earlyEligible(chat: Chat, session: Session, c: EarlyCall): boolean {
    const name = (TOOL_ALIASES[c.name] ?? c.name) as ToolName
    if (!EARLY_TOOLS.has(name)) return false
    let args: Record<string, unknown>
    try {
      args = c.arguments.trim() ? (JSON.parse(c.arguments) as Record<string, unknown>) : {}
    } catch {
      return false
    }
    if (usesLocationApproval(name, args)) return false
    const voiceCall = voiceCallContextFor(chat, session)
    const gateChat = voiceCall ? applyVoiceCallChat(chat, voiceCall) : chat
    if (!availableTools(gateChat, session).includes(name)) return false
    return approvalRoute(chat.config, this.approvalSettings().modes, name).kind === 'run'
  }

  private async executeTool(
    session: Session,
    toolCallId: string,
    rawName: string,
    rawArgs: string | Record<string, unknown>,
    signal: AbortSignal
  ): Promise<ToolOutcome> {
    const t0 = Date.now()
    let smart: SmartApproveRecord | undefined
    let smartOverride = false
    let approval: ApprovalRecord | undefined
    // tool que foi compacta (protocolo 1.11.0, = desktop): roda com os argumentos como vierem; se
    // falhar e os argumentos não seguem o esquema, o erro ganha a definição completa
    let argCheck: { def: ToolDefinition; args: Record<string, unknown> } | undefined
    const done = (o: Omit<ToolOutcome, 'durationMs'>): ToolOutcome => ({
      ...o,
      ...(argCheck && o.status === 'error'
        ? { content: compactToolErrorText(o.content, argCheck.def, argCheck.args) }
        : {}),
      ...(smart ? { smartApprove: smart } : {}),
      ...(smartOverride ? { smartOverride: true } : {}),
      ...(approval ? { approval } : {}),
      durationMs: Date.now() - t0
    })
    const chat = this.repo.chat(session.chatId)
    if (!chat) return done({ content: 'Erro: chat não encontrado.', status: 'error' })
    const name = (TOOL_ALIASES[rawName] ?? rawName) as ToolName
    // chamada de voz: as tools do turno (`voice.tools.enabledTools`) valem também na execução
    const voiceCall = voiceCallContextFor(chat, session)
    const gateChat = voiceCall ? applyVoiceCallChat(chat, voiceCall) : chat
    // tools compactadas (protocolo 1.11.0, @shared/compactTools — = desktop): o mesmo plano da
    // request — a `tool_search` devolve as definições completas das enviadas (as do celular como o
    // celular as manda); uma tool que foi compacta roda com os argumentos como vierem e, se falhar
    // fora do esquema, o erro ganha a definição completa (sem o histórico: compacta ou não só
    // depende da config; a tool_search o lê para listar exatamente as enviadas). Busca nativa
    // (1.12.0): o modo da última request da sessão — nos nativos não há tool_search (uma chamada a
    // ela vinda do histórico → "não está disponível") nem tools compactas.
    const toolMode = this.toolModes.get(session.id) ?? 'local'
    const plan = toolsPlan(gateChat, session, undefined, undefined, toolMode)
    if (name === SEARCH_TOOL && plan.compacted.length) {
      let sargs: Record<string, unknown>
      try {
        sargs = parseToolArgs(rawArgs)
      } catch (e) {
        return done({ content: `Erro: ${errMsg(e)}`, status: 'error' })
      }
      const sent = toolsPlan(gateChat, session, this.repo.path(session.id), undefined, toolMode)
      return done(runSearchTool(sargs, sent.full))
    }
    if (!availableTools(gateChat, session).includes(name))
      return done({
        content: `Erro: a ferramenta "${rawName}" não está disponível nesta sessão.`,
        status: 'error'
      })
    const compactDef = plan.compacted.includes(name)
      ? plan.full.find((d) => d.function.name === name)
      : undefined
    let args: Record<string, unknown>
    try {
      args = parseToolArgs(rawArgs)
    } catch (e) {
      const text = `Erro: ${errMsg(e)}`
      return done({
        content: compactDef ? withFullDefinition(text, compactDef) : text,
        status: 'error'
      })
    }
    if (compactDef) argCheck = { def: compactDef, args }
    // chamada de voz: `end_call` não pede aprovação (só encerra a chamada — o VoiceCallManager vê o
    // resultado ok e desliga quando a despedida terminar de tocar)
    if (name === 'end_call') return done({ content: END_CALL_RESULT, status: 'ok' })
    const settings = this.approvalSettings()
    // localização: aprovação do APARELHO (Perguntar/Sempre/Nunca — Configurações → Localização), não
    // os modos sincronizados; só pergunta quando a posição do aparelho é usada (também a `weather`
    // sem lugar, 1.16.0)
    const loc = isLocationTool(name) || name === 'weather' ? this.d.location : undefined
    let route: ReturnType<typeof approvalRoute> =
      name === 'ask_user'
        ? { kind: 'run' as const }
        : usesLocationApproval(name, args)
          ? loc?.needsApproval(name, args)
            ? { kind: 'user' as const }
            : { kind: 'run' as const }
          : approvalRoute(chat.config, settings.modes, name)
    const item = TOOL_ITEM[name]
    const mode = item ? effectiveMode(chat.config, settings.modes, item) : null
    if (route.kind !== 'run' && takeOverride(session.id, name, args)) {
      smartOverride = true
      route = { kind: 'run' }
    }
    let smartCheck: ApprovalCheck | undefined
    if (route.kind === 'judge') {
      const sa = normalizeSmartApprove(chat.config.smartApprove)
      let judgeIdx: number[] | undefined
      if (isListItem(item)) {
        const plan = smartListPlan(item, args, settings.lists, {
          judgeWhitelisted: sa.judgeWhitelisted,
          safety: {}
        })
        const allowed = plan.ev.check.items
          .filter((i) => i.verdict === 'allow' && i.entry)
          .map((i) => ({ text: i.text, entry: i.entry! }))
        approval = { item, mode: 'smart', ...(allowed.length ? { allowed } : {}) }
        if (plan.kind === 'blocked') {
          const { text, entry, where } = plan.ev.blocked!
          approval.blocked = { text: where ? `${text} — ${where}` : text, entry }
          return done({ content: blockedText(item, plan.ev.blocked!), status: 'denied' })
        }
        if (plan.kind === 'run') route = { kind: 'run' }
        else if (plan.kind === 'protected') route = { kind: 'lists' }
        else {
          smartCheck = plan.ev.check
          judgeIdx = plan.judgeIdx
        }
      }
      if (route.kind === 'judge') {
        this.emit({
          type: 'tool-running',
          sessionId: session.id,
          toolCallId,
          running: true,
          judging: true
        })
        try {
          // o juiz espera o resumo da sessão (descrição atualizada); teto de 20 s → julga assim mesmo
          await this.capture.waitIdle(session.id)
          if (signal.aborted) return done({ content: CANCELLED_TEXT, status: 'cancelled' })
          const fresh = this.repo.chat(chat.id) ?? chat
          const history = this.repo.path(session.id)
          smart = await runJudge({
            sa,
            provider: sa.providerId ? this.d.provider(sa.providerId) : null,
            chatConfig: chat.config,
            maxTokens: effectiveJudgeMaxTokens(sa, this.approvalSettings().smart),
            sessionId: session.id,
            ctx: {
              tool: name,
              args,
              cwd: '',
              confine: true,
              sandbox: false,
              history,
              ...(smartCheck && judgeIdx ? { check: smartCheck, judgeIdx } : {}),
              extra: buildJudgeExtras({
                history,
                cwd: '',
                ...(item ? { item } : {}),
                check: smartCheck,
                judgeIdx,
                lists: settings.lists
              }),
              environment: {
                user: effectiveEnvironment(fresh.config.smartApprove, settings.smart),
                captured: capturedTextFor(
                  fresh.config.capturedContext,
                  session.depth > 0 ? session.id : null,
                  this.parentChain(session)
                )
              }
            },
            signal
          })
        } finally {
          this.emit({ type: 'tool-running', sessionId: session.id, toolCallId, running: false })
        }
        if (signal.aborted) return done({ content: CANCELLED_TEXT, status: 'cancelled' })
        if (smart.decision === 'reject')
          return done({ content: smartRejectText(smart.model, smart.reason), status: 'denied' })
        if (smart.decision === 'approve') {
          route = { kind: 'run' }
          if (approval && smart.judged?.length) approval.judgeAllowed = smart.judged
        } else if (smartCheck && smartCheck.items.some((i) => i.verdict !== 'allow')) {
          route = { kind: 'lists' }
        } else route = { kind: 'user' }
      }
    }
    if (route.kind === 'lists' && !isListItem(item)) route = { kind: 'user' }
    if (route.kind === 'lists' && isListItem(item)) {
      const r = await this.listsGate(
        chat.id,
        session.id,
        toolCallId,
        name,
        item,
        args,
        signal,
        mode === 'smart' ? smart : undefined,
        mode ?? undefined
      )
      approval = r.record
      if (r.outcome) return done(r.outcome)
    } else if (route.kind === 'user') {
      this.setStatus(session.id, 'awaiting_approval')
      const outcome = await this.approvals.request(
        {
          chatId: chat.id,
          sessionId: session.id,
          toolCallId,
          toolName: name,
          args,
          ...(smart ? { smartApprove: smart } : {}),
          ...('smartMissing' in route && route.smartMissing ? { smartMissing: true } : {})
        },
        signal
      )
      if (!signal.aborted) this.setStatus(session.id, 'running')
      if (outcome.kind === 'deny') {
        if (item && mode)
          approval = { ...(approval ?? { item, mode }), denied: argsSummary(name, args) }
        return done({ content: DENIED_TEXT, status: 'denied' })
      }
      if (outcome.kind !== 'allow' || signal.aborted)
        return done({ content: CANCELLED_TEXT, status: 'cancelled' })
      if (item && mode)
        approval = { ...(approval ?? { item, mode }), userAllowed: [argsSummary(name, args)] }
    } else if (route.kind === 'run' && item && mode === 'always' && !smartOverride) {
      approval = { item, mode: 'always' }
    }
    if (signal.aborted) return done({ content: CANCELLED_TEXT, status: 'cancelled' })

    if (name === 'ask_user')
      return done(await this.runAskUser(session, chat, toolCallId, args, signal))
    if (name === 'delegate_task')
      return done(await this.runDelegate(session, chat, toolCallId, args, signal))
    if (name === 'send_to_chat') return done(await this.runSendToChat(session, chat, args, signal))
    if (name === 'check_subagents') return done(this.runCheckSubagents(session, chat, args))
    if (name === 'wait_subagents')
      return done(await this.runWaitSubagents(session, chat, args, signal))
    if (name === 'cancel_subagent') return done(await this.runCancelSubagent(session, chat, args))
    if (name === 'message_subagent')
      return done(await this.runMessageSubagent(session, chat, args, signal))
    if (MEMORY_TOOL_NAMES.includes(name)) {
      const mem = this.d.memory
      if (!mem)
        return done({ content: 'Erro: a memória não está ativa neste chat.', status: 'error' })
      const r = runMemoryTool(name, args, {
        store: mem.store,
        am: mem.active(chat, session),
        by: { updatedBy: 'model', chatId: chat.id }
      })
      return done({
        content: r.content,
        status: r.status,
        ...(r.changes?.length ? { memoryChanges: r.changes } : {})
      })
    }

    this.emit({ type: 'tool-running', sessionId: session.id, toolCallId, running: true })
    let latest = ''
    const out = throttle(
      () =>
        this.emit({
          type: 'tool-running',
          sessionId: session.id,
          toolCallId,
          running: true,
          output: latest.length > 20_000 ? latest.slice(-20_000) : latest
        }),
      150
    )
    try {
      const provider = this.providerFor(chat, session)
      const ctx: ToolContext = {
        signal,
        maxOutput: this.toolOutputLimit(chat, session),
        cacheKey: session.id,
        chatId: chat.id,
        sessionId: session.id,
        onOutput: (partial) => {
          latest = partial
          out.call()
        },
        ...(name === 'list_models'
          ? {
              models: {
                providerName: provider?.name ?? '',
                current: chat.config.model,
                list: () =>
                  provider
                    ? this.d.listModels(provider)
                    : Promise.reject(new Error('sem provedor')),
                providers: this.d.chatProviders().map((p) => ({
                  id: p.id,
                  name: p.name,
                  isSession: p.id === provider?.id,
                  list: () => this.d.listModels(p)
                }))
              }
            }
          : {}),
        // read_history também: chat_id só ao vivo de outro dispositivo → erro que aponta o send_to_chat
        ...(name === 'get_chat_info' || name === 'list_chats' || name === 'read_history'
          ? { chats: this.chatToolsCtx(chat, session) }
          : {}),
        ...(name === 'read_history'
          ? {
              history: () => this.repo.path(session.id),
              ...(this.d.historyStore ? { historyStore: this.d.historyStore() } : {})
            }
          : {})
      }
      const impl =
        name === 'web_search'
          ? (a: Record<string, unknown>, c: ToolContext) => webSearch(a, c, this.d.setting)
          : name === 'browse_url'
            ? browseUrl
            : name === 'list_models'
              ? listModelsTool
              : name === 'get_chat_info'
                ? getChatInfoTool
                : name === 'list_chats'
                  ? listChatsTool
                  : name === 'read_history'
                    ? readHistoryTool
                    : name === 'datetime'
                      ? // data/hora DESTE aparelho, no fuso dele (1.11.0; sem aprovação)
                        async (a: Record<string, unknown>) => runDatetimeTool(a)
                      : name === 'weather'
                        ? // previsão do tempo (1.16.0): sem lugar, a posição deste celular (a
                          // aprovação de localização já passou acima); o OSM é a reserva do nome
                          (a: Record<string, unknown>, c: ToolContext) =>
                            runWeatherTool(a, {
                              fetch: (url, init) => fetch(url, init),
                              signal: c.signal,
                              onOutput: c.onOutput,
                              ...this.weatherProvider(),
                              ...(loc
                                ? {
                                    devicePosition: () => loc.devicePoint(c),
                                    fallbackGeocoder: (q: string, sig: AbortSignal) =>
                                      loc.searchPlace(q, sig)
                                  }
                                : {})
                            })
                        : loc && isLocationTool(name)
                          ? (a: Record<string, unknown>, c: ToolContext) => loc.run(name, a, c)
                          : null
      if (!impl)
        return done({
          content: `Erro: ferramenta "${name}" indisponível no celular.`,
          status: 'error'
        })
      const r = await runToolImpl(impl, args, ctx)
      return done({ content: r.content, status: r.status })
    } catch (e) {
      if (signal.aborted || (e as Error).name === 'AbortError')
        return done({ content: CANCELLED_TEXT, status: 'cancelled' })
      return done({ content: `Erro: ${errMsg(e)}`, status: 'error' })
    } finally {
      out.cancel()
      this.emit({ type: 'tool-running', sessionId: session.id, toolCallId, running: false })
    }
  }

  /** Provedor da tool `weather` (Configurações → Tempo e mapas; sincronizado): o Google com a chave. */
  private weatherProvider(): { provider?: ReturnType<typeof googleWeatherProvider> } {
    const key = normalizeMapsKey(this.d.setting(GOOGLE_MAPS_KEY_SETTING))
    return key &&
      normalizeWeatherProvider(this.d.setting(WEATHER_PROVIDER_SETTING), true) === 'google'
      ? { provider: googleWeatherProvider(key) }
      : {}
  }

  private async runAskUser(
    session: Session,
    chat: Chat,
    toolCallId: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<Omit<ToolOutcome, 'durationMs'>> {
    if (session.depth !== 0)
      return {
        content:
          'Erro: subagentes não podem perguntar ao usuário. Decida sozinho ou devolva a dúvida no resultado final.',
        status: 'error'
      }
    const parsed = parseAskUserArgs(args)
    if ('error' in parsed) return { content: parsed.error, status: 'error' }
    let resolved
    try {
      resolved = await resolveAskUserQuestions(parsed.questions, {
        save: (data, ext) => this.d.files.save(data, ext),
        signal
      })
    } catch (e) {
      if (signal.aborted) return { content: ASK_USER_NOT_ANSWERED, status: 'cancelled' }
      return { content: `Erro: ${errMsg(e)}`, status: 'error' }
    }
    const { questions, notes } = resolved
    const tail = notes.length ? `\n\n${notes.join('\n')}` : ''
    const rec = (r: Omit<AskUserRecord, 'questions' | 'notes'>): AskUserRecord => ({
      questions,
      ...r,
      ...(notes.length ? { notes } : {})
    })
    if (signal.aborted)
      return {
        content: ASK_USER_NOT_ANSWERED + tail,
        status: 'cancelled',
        askUser: rec({ outcome: 'cancelled' })
      }
    this.setStatus(session.id, 'awaiting_input')
    const outcome = await this.questions.request(
      {
        chatId: chat.id,
        sessionId: session.id,
        toolCallId,
        questions,
        ...(notes.length ? { notes } : {})
      },
      signal
    )
    if (outcome.kind === 'cancel' || signal.aborted)
      return {
        content: ASK_USER_NOT_ANSWERED + tail,
        status: 'cancelled',
        askUser: rec({ outcome: 'cancelled' })
      }
    this.setStatus(session.id, 'running')
    return {
      content: truncateHeadTail(
        formatAskUserResult(questions, outcome.answers, notes),
        this.toolOutputLimit(chat),
        0.5
      ),
      status: 'ok',
      askUser: rec({ outcome: 'answered', answers: outcome.answers })
    }
  }

  // ---------------- entrega / fila ----------------

  /**
   * Entrega uma mensagem `role: user` a uma sessão como se o usuário a digitasse (= desktop):
   * rodando (ou dormindo) → fila, injetada no próximo limite de passo; ociosa → inicia um turno.
   * Subsessão retomada → a nova resposta final volta ao pai como callback. `wake=false` só registra
   * a mensagem numa sessão parada (não inicia turno).
   */
  private async deliverToSession(
    session: Session,
    text: string,
    meta: MessageMeta,
    wake = true,
    attachments: AttachmentInfo[] = [],
    skillParts: ContentPart[] = []
  ): Promise<{ queuedId?: string; run?: RunState }> {
    const cur = this.runs.get(session.id)
    if (cur) {
      const q = this.queue.enqueue(session.id, text, attachments, meta, skillParts)
      this.wakeSession(session.id)
      return { queuedId: q.id, run: cur }
    }
    this.repairTail(session.id)
    await this.appendUser(session, text, meta, attachments, skillParts)
    if (!wake) return {}
    // outra entrega iniciou o loop enquanto esta gravava: a mensagem já está no histórico dele
    const raced = this.runs.get(session.id)
    if (raced) return { run: raced }
    const run = this.startLoop(session)
    if (session.depth > 0 && session.parentSessionId) this.attachReport(run, session, true)
    return { run }
  }

  /** Mensagem do usuário: rodando → fila; ociosa → turno; subagente concluído → retoma. */
  async send(
    sessionId: string,
    text: string,
    attachmentsInput?: AttachmentInfo[],
    meta: MessageMeta = {}
  ): Promise<{ queued: boolean }> {
    const session = this.repo.session(sessionId)
    if (!session) throw new Error('Sessão não encontrada.')
    const attachments = validateAttachments(attachmentsInput, (f) => this.d.files.size(f))
    text = typeof text === 'string' ? text : ''
    if (!text.trim() && !attachments.length) throw new Error('Mensagem vazia.')
    const r = await this.deliverToSession(session, text, meta, true, attachments)
    return { queued: !!r.queuedId }
  }

  getQueue(sessionId: string): QueuedMessage[] {
    return this.queue.get(sessionId)
  }

  private isQueued(sessionId: string, queuedId: string): boolean {
    return this.queue.get(sessionId).some((q) => q.id === queuedId)
  }

  forceSend(queuedId: string): void {
    const item = this.queue.take(queuedId)
    if (!item) return
    const st = this.runs.get(item.sessionId)
    if (st && !st.stopRequested) {
      st.forced.push(item)
      st.controller.abort()
      return
    }
    const session = this.repo.session(item.sessionId)
    if (!session) return
    if (st) {
      this.queue.requeueFront(item.sessionId, [item])
      return
    }
    void this.deliverToSession(
      session,
      item.text,
      item.meta ?? {},
      true,
      item.attachments,
      item.skillParts
    )
  }

  removeQueued(queuedId: string): void {
    this.queue.take(queuedId)
  }

  /** Devolve itens guardados à fila (segundo plano → primeiro plano); não inicia turno. */
  restoreQueue(sessionId: string, items: QueuedMessage[]): void {
    if (this.repo.session(sessionId)) this.queue.requeueFront(sessionId, items)
  }

  /**
   * Tira os itens DO USUÁRIO da fila de todas as sessões do chat (repasse na troca de host, §8.8,
   * e fila guardada no segundo plano). Callbacks de subagentes ficam (viram mensagem no `stopChat`).
   */
  takeChatQueues(chatId: string): QueuedMessage[] {
    const out: QueuedMessage[] = []
    for (const sid of this.queue.sessions()) {
      if (this.repo.session(sid)?.chatId !== chatId) continue
      for (const q of this.queue.get(sid)) {
        if (q.meta?.kind === 'subagent-callback') continue
        this.queue.take(q.id)
        out.push(q)
      }
    }
    return out
  }

  private waitDone(st: RunState, ms = 15_000): Promise<void> {
    return Promise.race([
      st.done.then(() => undefined),
      new Promise<void>((r) => setTimeout(r, ms))
    ])
  }

  /**
   * Parar (botão, controle remoto, comando `stop`). `quiet` = parada interna que não é o usuário
   * cortando o turno (nova versão, ajuste da chamada de voz): sem o marcador da interrupção
   * (`RunState.quiet`).
   */
  async stop(sessionId: string, opts: { quiet?: boolean } = {}): Promise<void> {
    // Parar também cancela o resumo da coleta de contexto (nada roda até a próxima mensagem sua)
    this.capture.cancel(sessionId)
    const session = this.repo.session(sessionId)
    // subagente: para ele e todos os descendentes (inclusive os em segundo plano)
    if (session && session.depth > 0) return this.stopSubtree(session)
    const st = this.runs.get(sessionId)
    if (!st) return
    st.stopRequested = true
    if (opts.quiet) st.quiet = true
    if (st.forced.length) this.queue.requeueFront(sessionId, st.forced.splice(0))
    st.controller.abort()
    await this.waitDone(st)
  }

  /**
   * Para tudo do chat (parciais persistidos como no Parar) — troca de host, segundo plano, perda do
   * host. Subagentes em segundo plano não acordam ninguém: os callbacks deles entram como mensagem
   * no pai já parado (sem novo turno). `clearQueues` descarta o que sobrou nas filas. `quiet` = não é
   * o usuário cortando o turno (chat apagado, conta trancada, app indo para o segundo plano): sem o
   * marcador da interrupção; o host passando o chat (§8.8) é parada manual e grava (§4.3.8).
   */
  async stopChat(
    chatId: string,
    clearQueues = false,
    status?: SessionStatus,
    quiet = false
  ): Promise<void> {
    this.capture.cancelChat(chatId)
    const ids = new Set(this.repo.sessions(chatId).map((s) => s.id))
    for (const r of this.reports.all()) if (ids.has(r.sessionId) && !r.outcome) r.silent = true
    const sts = [...this.runs.values()].filter((s) => s.chatId === chatId)
    for (const st of sts) {
      st.stopRequested = true
      if (quiet) st.quiet = true
      if (status) st.stopStatus = status
      if (st.forced.length) this.queue.requeueFront(st.sessionId, st.forced.splice(0))
      st.controller.abort()
    }
    await Promise.all(sts.map((st) => this.waitDone(st, 5000)))
    await Promise.all(
      this.reports
        .all()
        .filter((r) => ids.has(r.sessionId))
        .map((r) => this.reportSettled.get(r.id) ?? Promise.resolve())
    )
    // callbacks que entraram na fila de um pai que estava parando: viram mensagem agora
    for (const sid of ids) {
      if (this.runs.has(sid)) continue
      for (const q of this.queue.get(sid)) {
        if (q.meta?.kind !== 'subagent-callback') continue
        this.queue.take(q.id)
        try {
          this.repairTail(sid)
          this.append(sid, { role: 'user', content: q.text }, q.meta)
        } catch (e) {
          this.log(`callback de subagente: ${errMsg(e)}`)
        }
      }
    }
    if (clearQueues) for (const sid of ids) this.queue.clear(sid)
  }

  /** "Parar subagentes" do chat (a sessão principal continua). */
  async stopSubagents(chatId: string): Promise<void> {
    const tops = this.repo.sessions(chatId).filter((s) => s.depth === 1)
    await Promise.all(tops.map((s) => this.stopSubtree(s)))
  }

  // ---------------- aprovações / questionários / retry ----------------

  approve(requestId: string, decision: 'allow' | 'deny', items?: ApprovalItemDecision[]): void {
    const req = this.approvals.get(requestId)
    if (!req) throw new Error('Esta aprovação não está mais pendente.')
    if (items?.length && req.check) {
      const list = req.check.item as ApprovalListItem
      for (const d of items) {
        if (!req.check.items[d.index]) throw new Error(`Item ${d.index} inexistente.`)
        if (d.pattern != null) {
          const err = validateListEntry(list, d.pattern)
          if (err) throw new Error(`Padrão inválido "${d.pattern}": ${err}`)
        }
      }
    }
    this.approvals.resolve(requestId, { kind: decision === 'allow' ? 'allow' : 'deny', items })
  }

  /** "Executar mesmo assim" num resultado rejeitado pelo Smart-Approve (= desktop). */
  async smartOverride(messageId: string): Promise<void> {
    const msg = this.repo.get(messageId)
    if (!msg || msg.message.role !== 'tool') throw new Error('Mensagem não encontrada.')
    const rec = msg.meta.smartApprove
    if (!rec || rec.decision !== 'reject')
      throw new Error('Esta chamada não foi rejeitada pelo Smart-Approve.')
    if (rec.overridden) return
    const session = this.repo.session(msg.sessionId)
    if (!session) throw new Error('Sessão não encontrada.')
    const toolCallId = msg.message.tool_call_id
    let call: ToolCall | undefined
    for (const m of this.repo.listAll(session.id)) {
      if (m.message.role === 'assistant')
        call = m.message.tool_calls?.find((t) => t.id === toolCallId) ?? call
      if (call) break
    }
    if (!call) throw new Error('Chamada original não encontrada no histórico.')
    const args = parseToolArgs(call.function.arguments)
    const tool = call.function.name as ToolName
    addOverride(session.id, tool, args)
    const updated = this.repo.update(msg.id, msg.message, {
      ...msg.meta,
      smartApprove: { ...rec, overridden: true }
    })
    this.emit({ type: 'message-updated', message: updated })
    await this.deliverToSession(session, overrideMessageText(tool, args), {})
  }

  answerQuestion(id: string, answers: QuestionAnswer[]): void {
    this.questions.answer(id, answers)
  }

  /** Cancelar o questionário = Parar (o agente não continua). */
  async cancelQuestion(id: string): Promise<void> {
    const q = this.questions.get(id)
    if (!q) return
    if (this.runs.has(q.sessionId)) await this.stop(q.sessionId)
    this.questions.cancel(id)
  }

  retry(id: string): void {
    if (!this.retries.get(id)) throw new Error('Esta falha de conexão não está mais pendente.')
    this.retries.resolve(id, 'retry')
  }

  cancelRetry(id: string): void {
    this.retries.resolve(id, 'cancel')
  }

  // ---------------- versões / edição ----------------

  private isSessionBusy(s: Session): boolean {
    return this.runs.has(s.id) || BUSY.includes(s.status)
  }

  private async stopForBranch(sessionId: string): Promise<void> {
    // quieta: a resposta em andamento vai virar outra versão (o parcial com texto ainda fica)
    if (this.runs.has(sessionId)) await this.stop(sessionId, { quiet: true })
    if (this.runs.has(sessionId)) throw new Error('A sessão ainda está parando; tente novamente.')
  }

  /** Nova versão (irmã) de uma mensagem digitada na principal, e roda o turno. */
  async editBranch(messageId: string, message: ApiMessage): Promise<void> {
    const cur = this.repo.get(messageId)
    if (!cur) throw new Error('Mensagem não encontrada.')
    const session = this.repo.session(cur.sessionId)
    if (!session) throw new Error('Sessão não encontrada.')
    if (!isBranchEditable(cur, session.depth))
      throw new Error('Só mensagens digitadas na sessão principal viram uma nova versão.')
    if (!message || typeof message !== 'object' || message.role !== 'user')
      throw new Error('Mensagem inválida.')
    const content = withUserText(cur.message.content, contentText(message.content))
    if (!contentText(content).trim() && !(Array.isArray(content) && content.length))
      throw new Error('Mensagem vazia.')
    await this.stopForBranch(session.id)
    // caminho novo = ancestrais da original + a versão nova; o resto do caminho atual sai
    const now = this.repo.session(session.id) ?? session
    const tree = buildTree(this.repo.listAll(session.id))
    const keep = new Set<string>()
    for (let p = tree.parentOf.get(cur.id) ?? null; p; p = tree.parentOf.get(p) ?? null) keep.add(p)
    const abandoned = activePath(tree, now.branchSel ?? {}).filter((m) => !keep.has(m.id))
    await this.stopAbandonedSubagents(session, abandoned)
    if (this.runs.has(session.id)) throw new Error('A sessão voltou a rodar; tente novamente.')
    // a versão nova mantém os anexos (withUserText) e o arquivo selecionado da original (1.13.0)
    const m = this.repo.addSibling(
      cur.id,
      { role: 'user', content },
      cur.meta.openFile ? { openFile: cur.meta.openFile } : {}
    )
    this.emit({ type: 'message-added', message: m })
    const s = this.repo.session(session.id) ?? session
    this.emit({ type: 'session-updated', session: s })
    this.repo.touch(session.chatId)
    this.startLoop(s)
  }

  /** Nova versão da resposta do turno que contém `messageId` (padrão: o último). */
  async regenerate(sessionId: string, messageId?: string): Promise<void> {
    const session = this.repo.session(sessionId)
    if (!session) throw new Error('Sessão não encontrada.')
    if (session.depth !== 0) throw new Error('Subsessões são somente leitura.')
    await this.stopForBranch(sessionId)
    const path = this.repo.path(sessionId)
    if (messageId && !path.some((m) => m.id === messageId))
      throw new Error('Esta mensagem não está na versão ativa da conversa.')
    const prompt = messageId ? turnAnchor(path, messageId) : lastTurnAnchor(path)
    if (!prompt) throw new Error('Não há mensagem do usuário para regenerar.')
    const after = path.slice(path.findIndex((m) => m.id === prompt.id) + 1)
    const response = turnResponse(path, prompt.id)
    if (
      after.length &&
      after.length === response.length &&
      response.every((m) => isDisplayOnly(m.meta))
    ) {
      for (const m of response) await this.deleteMessage(m.id)
    } else if (after.length) {
      await this.stopAbandonedSubagents(session, after)
      if (this.runs.has(sessionId)) throw new Error('A sessão voltou a rodar; tente novamente.')
      const cur = this.repo.session(sessionId)
      if (!cur) return
      const s = this.repo.setBranchSel(sessionId, { ...cur.branchSel, [prompt.id]: null })
      if (s) this.emit({ type: 'session-updated', session: s })
    }
    if (this.runs.has(sessionId)) return
    this.startLoop(this.repo.session(sessionId) ?? session)
  }

  /**
   * Troca de versão (recusada com a sessão ocupada ou com subagente em segundo plano rodando na
   * parte que sai ou entra no caminho).
   */
  selectBranch(messageId: string): Session {
    const cur = this.repo.get(messageId)
    if (!cur) throw new Error('Mensagem não encontrada.')
    const session = this.repo.session(cur.sessionId)
    if (!session) throw new Error('Sessão não encontrada.')
    if (this.isSessionBusy(session))
      throw new Error('Aguarde o agente terminar para trocar de versão.')
    const tree = buildTree(this.repo.listAll(session.id))
    const before = activePath(tree, session.branchSel ?? {})
    const next = activePath(
      tree,
      pruneSel(tree, selectionToReach(tree, session.branchSel ?? {}, cur.id))
    )
    const live = this.liveSubSessionsOf(session, [
      ...leftBehind(before, next),
      ...leftBehind(next, before)
    ])
    if (live.length)
      throw new Error(
        `${live.length === 1 ? 'Há um subagente' : `Há ${live.length} subagentes`} em segundo plano rodando nesta versão — aguarde terminar ou pare antes de trocar de versão.`
      )
    const s = this.repo.select(cur.id)
    this.emit({ type: 'session-updated', session: s })
    return s
  }

  editMessage(id: string, message: ApiMessage): StoredMessage {
    const cur = this.repo.get(id)
    if (!cur) throw new Error('Mensagem não encontrada.')
    // `native` (blocos do provedor, 1.12.0) que não bate mais com o texto editado sai (§4.3.8)
    const m = this.repo.update(id, withoutStaleNative(message))
    this.emit({ type: 'message-updated', message: m })
    return m
  }

  /**
   * Chamada de voz (= desktop `resumeVoiceTurn`): a fala que parou o turno (turno continuado) era
   * ruído/"uhum" — o MESMO turno volta a rodar do histórico já ajustado, sem mensagem nova. Só na
   * sessão principal ociosa cujo histórico espera o assistente (termina numa mensagem do usuário ou
   * num resultado de tool). true = voltou a rodar.
   */
  resumeVoiceTurn(sessionId: string): boolean {
    const session = this.repo.session(sessionId)
    if (!session || session.depth !== 0 || this.isSessionBusy(session)) return false
    const sent = activeHistory(this.repo.path(sessionId)).filter((m) => !isDisplayOnly(m.meta))
    const last = sent[sent.length - 1]
    if (!last || last.message.role === 'assistant') return false
    this.startLoop(session)
    return true
  }

  /**
   * Chamada de voz: para o turno em andamento (se rodando) e ajusta o histórico ao que o usuário
   * OUVIU (= desktop `amendVoiceTurn`): `dropUser` (turno continuado, sem tools) apaga a mensagem do
   * usuário e tudo depois dela; senão cada assistente depois dela fica só com o prefixo falado
   * (`interrupted: true`; cortado no meio da frase ganha "…") e o resto NÃO ouvido vai para
   * `meta.voice.unheard` (só exibição — nunca ao modelo); sem nada falado e sem tool_calls sai.
   * Idempotente.
   */
  async amendVoiceTurn(
    sessionId: string,
    input: VoiceTurnAmend
  ): Promise<{ removed: number; truncated: number }> {
    // quieta: o histórico é ajustado aqui ao que foi ouvido (nada nunca falado fica)
    if (this.runs.has(sessionId)) await this.stop(sessionId, { quiet: true })
    const spokenBy = typeof input.spoken === 'function' ? input.spoken() : input.spoken
    const path = this.repo.path(sessionId)
    const idx = path.findIndex((m) => m.id === input.userMessageId)
    if (idx < 0 || path[idx].message.role !== 'user') return { removed: 0, truncated: 0 }
    const after = path.slice(idx + 1)
    const usedTools = after.some(
      (m) =>
        m.message.role === 'tool' ||
        (m.message.role === 'assistant' && (m.message.tool_calls?.length ?? 0) > 0)
    )
    let removed = 0
    let truncated = 0
    if (input.dropUser && !usedTools) {
      for (const m of [...after].reverse()) {
        await this.deleteMessage(m.id)
        removed++
      }
      await this.deleteMessage(input.userMessageId)
      return { removed: removed + 1, truncated }
    }
    for (const m of after) {
      if (m.message.role !== 'assistant' || isDisplayOnly(m.meta)) continue
      const content = typeof m.message.content === 'string' ? m.message.content : ''
      const spoken = spokenPrefix(content, spokenBy[m.id] ?? [])
      const hasCalls = (m.message.tool_calls?.length ?? 0) > 0
      if (!spoken.trim() && !hasCalls) {
        await this.deleteMessage(m.id)
        removed++
        continue
      }
      if (spoken === content) continue
      // cortada no meio (barge-in em palavras): "…" no fim do que foi ouvido — é o que o modelo vê
      const heard = spoken.trim() && !/[.!?…]["'”»)\]]*$/.test(spoken) ? `${spoken}…` : spoken
      if (m.meta.interrupted && content === heard) continue // idempotente (já ajustada)
      // o resto NÃO ouvido fica só para exibição (`meta.voice.unheard` — nunca vai ao modelo)
      const unheard = content.startsWith(spoken) ? content.slice(spoken.length).trim() : ''
      const voice =
        m.meta.voice || unheard
          ? {
              voice: {
                ...(m.meta.voice ?? { source: 'call' as const }),
                ...(spoken.trim() ? { spoken: 'partial' as const } : {}),
                ...(unheard ? { unheard } : {})
              }
            }
          : {}
      if (voice.voice && !spoken.trim()) delete voice.voice.spoken
      // `native` (busca nativa, 1.12.0) que não bate mais com o texto ouvido sai (§4.3.8)
      const updated = this.repo.update(
        m.id,
        withoutStaleNative({ ...m.message, content: hasCalls && !spoken ? null : heard }),
        { ...m.meta, interrupted: true, ...voice }
      )
      this.emit({ type: 'message-updated', message: updated })
      truncated++
    }
    this.repairTail(sessionId)
    return { removed, truncated }
  }

  /** Apaga uma mensagem + as subsessões que ela originou (delegate_task). */
  async deleteMessage(id: string): Promise<void> {
    const r = this.repo.remove(id)
    if (!r) return
    this.emit({ type: 'message-deleted', sessionId: r.message.sessionId, messageId: id })
    for (const x of r.reparented) this.emit({ type: 'message-updated', message: x })
    if (r.selChanged) {
      const s = this.repo.session(r.message.sessionId)
      if (s) this.emit({ type: 'session-updated', session: s })
    }
    await this.deleteSubSessionsOf([r.message])
  }

  // ---------------- compactação (pedida) ----------------

  /**
   * Compactar (só a principal; subsessões compactam sozinhas). Ociosa → roda já (loop só de
   * compactação); rodando → agenda para o próximo limite de passo.
   */
  compact(sessionId: string, opts: { retry?: boolean } = {}): { scheduled: boolean } {
    const session = this.repo.session(sessionId)
    if (!session) throw new Error('Sessão não encontrada.')
    if (session.depth !== 0)
      throw new Error('Subsessões são somente leitura (compactam automaticamente).')
    const req: CompactRequest = { reason: 'manual', retry: !!opts.retry }
    const st = this.runs.get(sessionId)
    if (st) {
      if (st.stopRequested) throw new Error('A sessão está parando; tente novamente.')
      st.compact = req
      this.emit({ type: 'compaction', sessionId, state: 'scheduled' })
      return { scheduled: true }
    }
    this.repairTail(sessionId)
    if (!hasCompactableHistory(this.repo.path(sessionId)))
      throw new Error('Nada para compactar ainda (nenhuma resposta desde a última compactação).')
    this.startLoop(session, undefined, { compact: req, compactOnly: true })
    return { scheduled: false }
  }

  /** Estado do contexto da sessão (medidor do menu de compactação). */
  async contextInfo(sessionId: string): Promise<{
    used: number | null
    window: number | null
    threshold: number
    /** Limite da compactação automática (1.21.0: `autoCompactThreshold`, senão o da sugestão). */
    autoThreshold: number
    auto: boolean
  }> {
    const session = this.repo.session(sessionId)
    const chat = session && this.repo.chat(session.chatId)
    if (!session || !chat) throw new Error('Sessão não encontrada.')
    const usage = contextUsage(this.repo.path(sessionId))
    return {
      used: usage?.used ?? null,
      window: await this.contextWindowFor(chat, session),
      threshold: compactThreshold(chat.config),
      autoThreshold: autoCompactThreshold(chat.config),
      auto: !!chat.config.autoCompact
    }
  }

  // ---------------- memória (extração) ----------------

  /** "Extrair memórias agora" (só a principal). Uma extração por sessão de cada vez. */
  extractMemory(
    sessionId: string,
    trigger: ExtractionTrigger = 'manual'
  ): Promise<MemoryExtractionResult> {
    const cur = this.extracting.get(sessionId)
    if (cur) return cur.p
    const session = this.repo.session(sessionId)
    if (!session) return Promise.reject(new Error('Sessão não encontrada.'))
    const p = this.extract(sessionId, trigger).finally(() => this.extracting.delete(sessionId))
    this.extracting.set(sessionId, { chatId: session.chatId, p })
    return p
  }

  private async extract(
    sessionId: string,
    trigger: ExtractionTrigger
  ): Promise<MemoryExtractionResult> {
    const session = this.repo.session(sessionId)
    if (!session) throw new Error('Sessão não encontrada.')
    const chat = this.repo.chat(session.chatId)
    if (!chat) throw new Error('Chat não encontrado.')
    if (session.depth !== 0) throw new Error('A extração de memórias só roda na sessão principal.')
    const svc = this.d.memory
    if (!svc) throw new Error('A memória não está disponível neste aparelho.')
    const cfg = svc.active(chat, session).config.extraction
    const providerId = cfg.model
      ? (cfg.providerId ?? sessionProviderId(chat.config, session))
      : sessionProviderId(chat.config, session)
    const provider = providerId ? this.d.provider(providerId) : null
    const model = cfg.model ?? (chat.config.model || session.model)
    const out = await runExtraction({
      service: svc,
      chat,
      sessionId,
      history: this.repo.path(sessionId),
      provider,
      model,
      trigger,
      ...(this.d.stream ? { stream: this.d.stream } : {})
    })
    if (out.empty) return { ...out.record, error: 'Nada novo na conversa desde a última extração.' }
    if (!out.record.error) svc.writeState(sessionId, { lastExtractedSeq: out.maxSeq })
    if (this.repo.session(sessionId)) {
      try {
        this.append(
          sessionId,
          { role: 'assistant', content: extractionSummaryText(out.record) },
          { synthetic: true, kind: 'memory-extraction', memoryExtraction: out.record }
        )
      } catch (e) {
        this.log(`card da extração: ${errMsg(e)}`)
      }
    }
    return out.record
  }

  /** Depois de uma compactação: snapshot renovado no próximo request; extração automática (se ligada). */
  private afterCompaction(sessionId: string): void {
    const svc = this.d.memory
    if (!svc) return
    try {
      const session = this.repo.session(sessionId)
      const chat = session && this.repo.chat(session.chatId)
      if (!session || !chat) return
      svc.clearSnapshot(sessionId)
      const am = svc.active(chat, session)
      if (session.depth !== 0 || !am.active || !am.canWrite || !am.config.extraction.auto) return
      void this.extractMemory(sessionId, 'compaction').catch((e) =>
        this.log(`extração automática: ${errMsg(e)}`)
      )
    } catch (e) {
      this.log(`memória (pós-compactação): ${errMsg(e)}`)
    }
  }

  private ensureSnapshot(chat: Chat, session: Session): void {
    try {
      this.d.memory?.ensureSnapshot(chat, session)
    } catch (e) {
      this.log(`memória (snapshot): ${errMsg(e)}`)
    }
  }

  // ---------------- título automático ----------------

  private autoTitleSettings(): AutoTitleSettings {
    return normalizeAutoTitleSettings(this.d.setting(AUTO_TITLE_SETTING))
  }

  private autoTitleDeps(): AutoTitleDeps {
    return {
      settings: () => this.autoTitleSettings(),
      chat: (id) => this.repo.chat(id),
      provider: (id) => this.d.provider(id),
      memory: (chat) => {
        const svc = this.d.memory
        if (!svc) return null
        const am = svc.active(chat, { depth: 0 })
        if (!am.active) return null
        return svc.renderIndex(am, {
          maxChars: AUTO_TITLE_DEFAULTS.memoryChars,
          header: AUTO_TITLE_MEMORY_HEADER
        })
      },
      setTitle: (chatId, title) => this.repo.updateChat(chatId, { title }),
      record: (messageId, rec: AutoTitleRecord) => {
        const m = this.repo.get(messageId)
        if (!m) return
        const updated = this.repo.update(m.id, m.message, { ...m.meta, autoTitle: rec })
        this.emit({ type: 'message-updated', message: updated })
      },
      ...(this.d.stream ? { stream: this.d.stream } : {}),
      log: (msg) => this.log(msg)
    }
  }

  /** 1ª mensagem digitada de um chat novo virou o título provisório: gera o título em segundo plano. */
  private scheduleAutoTitle(
    chatId: string,
    text: string,
    attachments: string[],
    expectTitle: string,
    messageId: string
  ): void {
    if (!autoTitleEnabled(this.autoTitleSettings())) return
    setTimeout(() => {
      runAutoTitle(
        {
          chatId,
          sessionId: this.repo.chat(chatId)?.mainSessionId || undefined,
          text,
          attachments,
          expectTitle,
          messageId,
          trigger: 'auto'
        },
        this.autoTitleDeps()
      ).catch((e) => this.log(`título automático: ${errMsg(e)}`))
    }, 0)
  }

  /** "Gerar título" (menu do chat): de novo a partir da 1ª mensagem; erros legíveis. */
  generateTitle(chatId: string): Promise<string> {
    const cur = this.titleInflight.get(chatId)
    if (cur) return cur
    const p = (async (): Promise<string> => {
      if (!autoTitleEnabled(this.autoTitleSettings()))
        throw new Error('Escolha o “Modelo para o título” em Configurações → Novos chats.')
      const chat = this.repo.chat(chatId)
      if (!chat) throw new Error('Chat não encontrado.')
      const path = chat.mainSessionId ? this.repo.path(chat.mainSessionId) : []
      const users = path.filter((m) => m.message.role === 'user' && m.meta.kind !== 'compaction')
      const first =
        users.find((m) => isTypedFirstMessage(m.meta)) ??
        users.find((m) => !m.meta.synthetic || m.meta.kind === 'inter-chat')
      if (!first) throw new Error('O chat ainda não tem mensagem para dar nome.')
      const raw = first.message.role === 'user' ? contentText(first.message.content) : ''
      const out = await runAutoTitle(
        {
          chatId,
          sessionId: chat.mainSessionId || undefined,
          text: first.meta.kind === 'inter-chat' ? splitInterChatText(raw).body : raw,
          attachments: [
            ...messageAttachments(first.message).map((a) => a.name),
            ...messageSkills(first.message).map((s) => `Skill ${s.name}`)
          ],
          expectTitle: chat.title,
          messageId: first.id,
          trigger: 'manual'
        },
        this.autoTitleDeps()
      )
      if (out.status === 'error') throw new Error(`Não foi possível gerar o título: ${out.error}`)
      if (out.status === 'skipped')
        throw new Error('Escolha o “Modelo para o título” em Configurações → Novos chats.')
      if (out.status === 'kept' && out.reason === 'renamed')
        throw new Error('O chat foi renomeado enquanto o título era gerado — mantido o seu.')
      return out.title
    })().finally(() => this.titleInflight.delete(chatId))
    this.titleInflight.set(chatId, p)
    return p
  }

  // ---------------- compactação (execução) ----------------

  /** Janela de contexto da sessão (override do chat / contextLength do modelo via /models, em cache). */
  private async contextWindowFor(chat: Chat, session: Session): Promise<number | null> {
    const provider = this.providerFor(chat, session)
    let models: ModelInfo[] | null = null
    if (provider) {
      const c = this.windowCache.get(provider.id)
      if (c && this.now() - c.at < 5 * 60_000) models = c.models
      else {
        try {
          models = await this.d.listModels(provider)
        } catch {
          models = null
        }
        this.windowCache.set(provider.id, { at: this.now(), models })
      }
    }
    const s =
      session.depth === 0 ? { ...session, model: chat.config.model || session.model } : session
    return resolveContextWindow(chat.config, s, models)
  }

  private async shouldAutoCompact(st: RunState): Promise<boolean> {
    const session = this.repo.session(st.sessionId)
    const chat = session && this.repo.chat(session.chatId)
    if (!session || !chat || !autoCompactAllowed(chat, session.depth)) return false
    const history = this.repo.path(session.id)
    if (!hasCompactableHistory(history)) return false
    const usage = contextUsage(history)
    if (!usage) return false
    const window = await this.contextWindowFor(chat, session)
    // limite próprio da automática (protocolo 1.21.0, §4.3.6); sem ele, o da sugestão
    return !!window && usage.used >= autoCompactThreshold(chat.config) * window
  }

  /**
   * Resume o histórico ativo com o mesmo modelo (request normal + prompt de compactação no fim),
   * transmitindo o resumo (evento `compaction`), e persiste a fronteira `role: user` (= desktop).
   * Abortar (Parar/⚡) cancela sem salvar nada.
   */
  private async runCompaction(st: RunState, signal: AbortSignal): Promise<CompactionResult> {
    const session = this.repo.session(st.sessionId)
    if (!session) return { kind: 'error', error: 'Sessão não encontrada.' }
    const chat = this.repo.chat(session.chatId)
    if (!chat) return { kind: 'error', error: 'Chat não encontrado.' }
    const provider = this.providerFor(chat, session)
    if (!provider) return { kind: 'error', error: 'Nenhum provider configurado para este chat.' }
    this.repairTail(session.id)
    const history = this.repo.path(session.id)
    if (!hasCompactableHistory(history)) return { kind: 'skipped' }
    const reqSession =
      session.depth === 0 ? { ...session, model: chat.config.model || session.model } : session
    const window = await this.contextWindowFor(chat, session)
    const prompt = chat.config.compactPrompt?.trim()
      ? chat.config.compactPrompt
      : DEFAULT_COMPACT_PROMPT
    let data: Map<string, string>
    try {
      data = await this.loadAttachments(history)
    } catch (e) {
      return { kind: 'error', error: errMsg(e) }
    }
    const env = {
      ...currentEnv(),
      read: (file: string, name?: string) => {
        const v = data.get(file)
        if (v === undefined) throw new Error(`Anexo não encontrado no aparelho: "${name ?? file}".`)
        return v
      }
    }
    const stream = this.d.stream ?? streamChat
    this.emit({ type: 'compaction', sessionId: session.id, state: 'running', text: '' })
    const t0 = this.now()
    try {
      let acc = newAccumulator()
      let toolChoiceNone = false
      let emptyRetries = 0
      /** Busca nativa recusada nesta compactação → as próximas tentativas vão na versão local. */
      let toolMode: ToolSearchMode | undefined
      let usedMode: ToolSearchMode = 'local'
      for (let i = 0; i < COMPACTION_MODES.length;) {
        let req: BuiltRequest
        try {
          req = buildCompactionRequest(
            chat,
            reqSession,
            history,
            provider,
            prompt,
            {
              mode: COMPACTION_MODES[i],
              window,
              toolChoiceNone,
              ...(toolMode ? { toolMode } : {})
            },
            env
          )
        } catch (e) {
          return { kind: 'error', error: errMsg(e) }
        }
        usedMode = req.toolSearch?.mode ?? 'local'
        acc = newAccumulator()
        const cur = acc
        const tick = throttle(
          () =>
            this.emit({
              type: 'compaction',
              sessionId: session.id,
              state: 'running',
              text: cur.content
            }),
          60
        )
        try {
          await stream(req, signal, acc, tick.call)
        } catch (e) {
          tick.cancel()
          if (signal.aborted) return { kind: 'aborted' }
          const error = errMsg(e)
          // busca nativa recusada (1.12.0): repete na versão local (sem lembrar — é a compactação)
          if (
            !toolMode &&
            isNativeMode(usedMode) &&
            e instanceof LlmHttpError &&
            isNativeRejection(e.status, e.message)
          ) {
            toolMode = 'local'
            continue
          }
          if (isContextLengthError(error) && i < COMPACTION_MODES.length - 1) {
            i++
            continue
          }
          // sem crédito / limite de uso (1.23.0): a mensagem de erro leva a falha classificada
          return { kind: 'error', error, ...failureInfo(e, provider, reqSession.model) }
        }
        tick.cancel()
        if (!acc.content.trim()) {
          // 1ª: tool_choice 'none' (o modelo tentou chamar tool); 2ª: só repete; depois desiste
          if (!toolChoiceNone) {
            toolChoiceNone = true
            continue
          }
          if (emptyRetries < 1) {
            emptyRetries++
            continue
          }
          const why = [
            acc.finishReason ? `finish_reason=${acc.finishReason}` : '',
            acc.reasoning.trim() ? `só raciocínio (${acc.reasoning.length} caracteres)` : '',
            acc.toolCalls.length ? `tentou chamar ${acc.toolCalls.length} tool(s)` : ''
          ]
            .filter(Boolean)
            .join(', ')
          return {
            kind: 'error',
            error: `o modelo não retornou um resumo${why ? ` (${why})` : ''}.`
          }
        }
        break
      }
      if (signal.aborted) return { kind: 'aborted' }
      const summary = cleanSummary(acc.content)
      const m = compactionMeta(
        chat,
        reqSession,
        history,
        summary,
        acc.usage?.completionTokens,
        env,
        usedMode
      )
      const meta: MessageMeta = {
        synthetic: true,
        kind: 'compaction',
        summaryOf: m.summaryOf,
        compactedCount: m.compactedCount,
        contextEstimate: m.contextEstimate,
        ...modelMeta(provider, acc.model, reqSession.model),
        durationMs: this.now() - t0
      }
      const before = contextUsage(history)
      if (before) meta.usageBefore = before.used
      if (acc.usage) meta.compactUsage = acc.usage
      if (m.insertBeforeSeq != null) {
        // mensagens do usuário ainda sem resposta ficam depois da fronteira (intactas)
        const r = this.repo.insertAt(
          session.id,
          m.insertBeforeSeq,
          { role: 'user', content: m.text },
          meta
        )
        for (const x of r.shifted) this.emit({ type: 'message-updated', message: x })
        this.emit({ type: 'message-added', message: r.message })
        if (r.selChanged) {
          const s = this.repo.session(session.id)
          if (s) this.emit({ type: 'session-updated', session: s })
        }
        this.repo.touch(session.chatId)
      } else this.append(session.id, { role: 'user', content: m.text }, meta)
      // memória: o índice congelado é renovado no próximo request; extração automática (se ligada)
      this.afterCompaction(session.id)
      return { kind: 'ok' }
    } finally {
      this.emit({ type: 'compaction', sessionId: session.id, state: null })
    }
  }

  // ---------------- subagentes ----------------

  /** Provedores de chat + o da sessão (resolução do delegate_task). */
  private resolveSubagent(
    chat: Chat,
    session: Session,
    args: Record<string, unknown>
  ): ReturnType<typeof resolveSubagentTarget> {
    return resolveSubagentTarget({
      providers: this.d.chatProviders().map((p) => ({ id: p.id, name: p.name })),
      callerProviderId: sessionProviderId(chat.config, session),
      callerModel: session.depth === 0 ? chat.config.model || session.model : session.model,
      provider: args.provider,
      model: args.model,
      listModels: (pid) => {
        const p = this.d.provider(pid)
        return p ? this.d.listModels(p) : Promise.reject(new Error('provedor não encontrado'))
      }
    })
  }

  private async runDelegate(
    session: Session,
    chat: Chat,
    toolCallId: string,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<Omit<ToolOutcome, 'durationMs'>> {
    if (session.depth >= MAX_DEPTH)
      return { content: 'Erro: profundidade máxima de subagentes atingida.', status: 'error' }
    const task = typeof args.task === 'string' ? args.task.trim() : ''
    if (!task) return { content: 'Erro: argumento obrigatório "task" ausente.', status: 'error' }
    // `worktree` (1.25.0, só no computador — sem git aqui): o celular não o oferece e o ignora se vier
    // (o subagente roda como sempre — §4.3.6 "Subagente isolado num worktree")
    const background = args.background === true || args.background === 'true'
    // esforço de raciocínio só deste subagente (protocolo 1.18.0); inválido → erro legível
    const effort = parseDelegateEffort(args.reasoning_effort)
    if (effort === undefined)
      return {
        content: `Erro: reasoning_effort inválido — use um destes: ${REASONING_EFFORTS.join(', ')}.`,
        status: 'error'
      }
    const target = await this.resolveSubagent(chat, session, args)
    if ('error' in target) return { content: target.error, status: 'error' }
    const { model, providerId } = target
    const providerName = this.d.provider(providerId)?.name ?? providerId
    const note = target.note ? `[nota: ${target.note}]\n\n` : ''
    const rawTitle =
      (typeof args.title === 'string' && args.title.trim()) || task.replace(/\s+/g, ' ')
    const title = rawTitle.length > 60 ? rawTitle.slice(0, 60).trimEnd() + '…' : rawTitle
    const child = this.repo.createSession({
      chatId: chat.id,
      parentSessionId: session.id,
      parentToolCallId: toolCallId,
      depth: (session.depth + 1) as 1 | 2,
      model,
      providerId,
      title,
      task,
      status: 'running'
    })
    this.emit({ type: 'session-created', session: child })
    const taskMsg = this.append(
      child.id,
      { role: 'user', content: task },
      {
        synthetic: true,
        ...delegateTaskMeta(effort)
      }
    )
    // coleta de contexto: a descrição do subagente = a do pai + a tarefa (o juiz dele usa esta)
    this.capture.deriveForSubagent(session, child, task, taskMsg)

    if (background) {
      // sem o signal do pai: Parar/⚡ na sessão pai não derrubam subagentes em segundo plano
      const bst = this.startLoop(child)
      this.attachReport(bst, child, false)
      return {
        content: `${note}Subagente iniciado em segundo plano (id ${child.id}, ${providerName} · ${model}${effort ? ` · esforço ${effort}` : ''}). Você receberá o resultado automaticamente quando ele terminar.`,
        status: 'ok',
        subSessionId: child.id,
        background: true
      }
    }

    const cst = this.startLoop(child, signal)
    const outcome = await cst.done
    const max = this.toolOutputLimit(chat)
    if (outcome.kind === 'final')
      return {
        content: note + truncateHeadTail(outcome.text.trim() || delegateEmptyText(model), max, 0.5),
        status: 'ok',
        subSessionId: child.id
      }
    if (signal.aborted)
      return { content: CANCELLED_TEXT, status: 'cancelled', subSessionId: child.id }
    if (outcome.kind === 'aborted') {
      const partial = outcome.partial.trim()
      return {
        content: `[Subagente interrompido pelo usuário]${partial ? `\n\nResposta parcial:\n${truncate(partial)}` : ''}`,
        status: 'cancelled',
        subSessionId: child.id
      }
    }
    return {
      // 1.23.0: falha classificada → só a frase (sem a nota nem o HTTP cru) — = desktop
      content: outcome.failure
        ? delegateErrorText(model, outcome.error, outcome.failure)
        : note + delegateFailureText(model, outcome.error),
      status: 'error',
      subSessionId: child.id
    }
  }

  private wakeSession(sessionId: string): void {
    this.wakers.get(sessionId)?.()
  }

  /**
   * Subagente que encerrou o turno com filhos em segundo plano pendentes: status 'waiting' até
   * chegar mensagem/callback na fila (ou não haver mais pendentes). true = abortado.
   */
  private async sleepWhilePending(st: RunState): Promise<boolean> {
    this.setStatus(st.sessionId, 'waiting')
    while (
      this.reports.pending(st.sessionId).length &&
      !this.queue.has(st.sessionId) &&
      !st.controller.signal.aborted
    ) {
      const sig = st.controller.signal
      await new Promise<void>((resolve) => {
        const done = (): void => {
          if (this.wakers.get(st.sessionId) === done) this.wakers.delete(st.sessionId)
          sig.removeEventListener('abort', done)
          resolve()
        }
        this.wakers.set(st.sessionId, done)
        sig.addEventListener('abort', done, { once: true })
      })
    }
    const aborted = st.controller.signal.aborted
    if (!aborted) this.setStatus(st.sessionId, 'running')
    return aborted
  }

  /** A execução `run` da subsessão reporta ao pai por callback quando terminar. */
  private attachReport(run: RunState, session: Session, update: boolean): Report {
    const r = this.reports.add({
      sessionId: session.id,
      parentSessionId: session.parentSessionId ?? '',
      title: session.title,
      model: session.model,
      update
    })
    run.report = r
    this.reportSettled.set(
      r.id,
      run.done.then((o) => this.onReportDone(r, o))
    )
    return r
  }

  /**
   * Fim de uma execução que reporta ao pai: entrega o callback (fila se o pai estiver rodando;
   * acorda o pai se estiver ocioso), salvo se reivindicado/apagado. Parada em cascata (`silent`):
   * registra sem acordar o pai.
   */
  private async onReportDone(r: Report, o: LoopOutcome): Promise<void> {
    try {
      if (this.reports.complete(r, o as RunOutcome)) {
        const parent = this.repo.session(r.parentSessionId)
        const chat = parent && this.repo.chat(parent.chatId)
        if (parent && chat) {
          const text = callbackText(r, o as RunOutcome, this.toolOutputLimit(chat))
          const d = await this.deliverToSession(parent, text, callbackMeta(r), !r.silent)
          this.reports.sent(r, d.queuedId)
        }
      }
    } catch (e) {
      this.log(`callback de subagente: ${errMsg(e)}`)
    } finally {
      this.reportSettled.delete(r.id)
      this.wakeSession(r.parentSessionId)
      this.reports.prune()
    }
  }

  /** Para uma subsessão e todos os descendentes; os callbacks dos descendentes não acordam ninguém. */
  private async stopSubtree(session: Session): Promise<void> {
    const ids = subtreeIds(this.repo.sessions(session.chatId), [session.id])
    for (const id of ids) this.capture.cancel(id)
    const set = new Set(ids)
    for (const r of this.reports.all())
      if (set.has(r.sessionId) && r.sessionId !== session.id && !r.outcome) r.silent = true
    const sts = ids.map((id) => this.runs.get(id)).filter((x): x is RunState => !!x)
    for (const st of sts) {
      st.stopRequested = true
      if (st.forced.length) this.queue.requeueFront(st.sessionId, st.forced.splice(0))
      st.controller.abort()
    }
    await Promise.all(sts.map((st) => this.waitDone(st)))
  }

  /** Subsessões (raízes) criadas pelos delegate_task destas mensagens da sessão `parent`. */
  private subSessionRoots(parent: Session, msgs: StoredMessage[]): string[] {
    const callIds = new Set<string>()
    const subIds = new Set<string>()
    for (const m of msgs) {
      if (m.meta.subSessionId) subIds.add(m.meta.subSessionId)
      if (m.message.role === 'assistant')
        for (const tc of m.message.tool_calls ?? []) callIds.add(tc.id)
    }
    if (!subIds.size && !callIds.size) return []
    return this.repo
      .sessions(parent.chatId)
      .filter(
        (s) =>
          s.parentSessionId === parent.id &&
          (subIds.has(s.id) || (s.parentToolCallId != null && callIds.has(s.parentToolCallId)))
      )
      .map((s) => s.id)
  }

  private liveSubSessionsOf(parent: Session, msgs: StoredMessage[]): string[] {
    const roots = this.subSessionRoots(parent, msgs)
    return roots.length
      ? subtreeIds(this.repo.sessions(parent.chatId), roots).filter((id) => this.runs.has(id))
      : []
  }

  /**
   * Parte abandonada da conversa (versão nova): subagentes nascidos nela que ainda rodam param SEM
   * callback; callbacks deles já na fila da principal saem. As subsessões continuam salvas.
   */
  private async stopAbandonedSubagents(parent: Session, abandoned: StoredMessage[]): Promise<void> {
    const roots = this.subSessionRoots(parent, abandoned)
    if (!roots.length) return
    const ids = subtreeIds(this.repo.sessions(parent.chatId), roots)
    const set = new Set(ids)
    this.reports.drop(ids)
    for (const q of this.queue.get(parent.id))
      if (q.meta?.kind === 'subagent-callback' && set.has(q.meta.subSessionId ?? ''))
        this.queue.take(q.id)
    const live = ids.map((id) => this.runs.get(id)).filter((x): x is RunState => !!x)
    for (const st of live) {
      st.stopRequested = true
      st.quiet = true
      if (st.forced.length) this.queue.requeueFront(st.sessionId, st.forced.splice(0))
      st.controller.abort()
    }
    await Promise.all(live.map((st) => this.waitDone(st, 5000)))
  }

  /** Apaga as subsessões criadas pelos delegate_task destas mensagens (evita órfãs). */
  private async deleteSubSessionsOf(removed: StoredMessage[]): Promise<void> {
    if (!removed.length) return
    const parent = this.repo.session(removed[0].sessionId)
    if (!parent) return
    const roots = this.subSessionRoots(parent, removed)
    if (!roots.length) return
    const ids = subtreeIds(this.repo.sessions(parent.chatId), roots)
    this.reports.drop(ids)
    const live = ids.map((id) => this.runs.get(id)).filter((x): x is RunState => !!x)
    for (const st of live) {
      st.stopRequested = true
      st.quiet = true
      st.forced = []
      st.controller.abort()
    }
    await Promise.all(live.map((st) => this.waitDone(st, 5000)))
    for (const id of ids) {
      for (const a of this.approvals.list())
        if (a.sessionId === id) this.approvals.resolve(a.id, { kind: 'cancel' })
      this.queue.clear(id)
    }
    // filhos antes dos pais
    this.repo.deleteSessions(parent.chatId, [...ids].reverse())
    for (const id of ids)
      this.emit({ type: 'session-deleted', sessionId: id, chatId: parent.chatId })
  }

  /** Última atividade de uma subsessão (texto curto para check_subagents). */
  private sessionTail(sessionId: string): string {
    const msgs = this.repo.path(sessionId)
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i].message
      if (msgs[i].meta.kind === 'error') return `erro: ${msgs[i].meta.error ?? ''}`
      if (m.role === 'assistant') {
        if (m.content?.trim()) return m.content
        if (m.tool_calls?.length)
          return `chamando ${m.tool_calls.map((t) => t.function.name).join(', ')}`
      }
      if (m.role === 'tool')
        return `resultado de tool (${contentText(m.content).length} caracteres)`
    }
    return ''
  }

  private children(parentSessionId: string | null): Session[] {
    if (!parentSessionId) return []
    const parent = this.repo.session(parentSessionId)
    return parent
      ? this.repo.sessions(parent.chatId).filter((s) => s.parentSessionId === parentSessionId)
      : []
  }

  private runCheckSubagents(
    session: Session,
    chat: Chat,
    args: Record<string, unknown> = {}
  ): Omit<ToolOutcome, 'durationMs'> {
    if (args.messages === true || args.messages === 'true')
      return this.runSiblingExchanges(session, chat, args)
    const all = isTrue(args.all)
    // só as sessões que existem: um `meta.subSessionId` de sessão apagada (limpeza do host, §4.3.6
    // 1.25.0) não aparece nem com all=true
    const kids = this.children(session.id)
    // padrão: só os ativos (@shared/subagentList — = desktop); all=true lista todos
    const shown = all ? kids : kids.filter((k) => isActiveSubagent(k.status, this.runs.has(k.id)))
    const pm = this.repo.path(session.id)
    const rows: SubagentRow[] = shown.map((k) => {
      const rep = this.reports.latest(k.id)
      const toolMsg = pm.find((m) => m.message.role === 'tool' && m.meta.subSessionId === k.id)
      const background = !!toolMsg?.meta.background
      const running = this.runs.has(k.id)
      const hasCallback = pm.some(
        (m) => m.meta.kind === 'subagent-callback' && m.meta.subSessionId === k.id
      )
      const msgs = this.repo.path(k.id)
      let result: SubagentRow['result']
      if (running) result = rep ? 'pending' : 'none'
      else if (rep) result = rep.claimed || rep.callbackSent ? 'delivered' : 'pending'
      else if (background || hasCallback) result = hasCallback ? 'delivered' : 'none'
      else result = toolMsg ? 'tool' : 'none'
      return {
        id: k.id,
        title: k.title,
        model: k.model,
        status: k.status,
        background,
        startedAt: k.createdAt,
        finishedAt: running
          ? undefined
          : (rep?.finishedAt ?? msgs.at(-1)?.createdAt ?? k.createdAt),
        result,
        tail: this.sessionTail(k.id),
        // as últimas ações (tool + argumento principal) no lugar de "resultado de tool (N caracteres)"
        actions: recentActions(msgs)
      }
    })
    let content = formatSubagentList(rows, this.now(), { total: kids.length, all })
    if (session.depth > 0 && session.parentSessionId) {
      const sibs = this.children(session.parentSessionId).filter((s) => s.id !== session.id)
      content += `\n\n${formatSiblingList(sibs.map((s) => ({ id: s.id, title: s.title, status: s.status })))}`
    }
    return { content: truncateHeadTail(content, this.toolOutputLimit(chat), 0.5), status: 'ok' }
  }

  private runSiblingExchanges(
    session: Session,
    chat: Chat,
    args: Record<string, unknown>
  ): Omit<ToolOutcome, 'durationMs'> {
    const kids = this.children(session.id)
    let only: string | null = null
    const ref = typeof args.id === 'string' ? args.id.trim() : ''
    if (ref) {
      const res = this.resolveOwnSubagent(session, chat, ref)
      if ('error' in res) return { content: res.error, status: 'error' }
      only = res.ok.id
    }
    const byId = new Map(kids.map((k) => [k.id, k]))
    const refOf = (id: string): { id: string; title: string } => ({
      id,
      title: byId.get(id)?.title ?? this.repo.session(id)?.title ?? '(apagado)'
    })
    const direct: SiblingExchange[] = []
    const broadcasts = new Map<string, SiblingExchange>()
    const add = (
      to: string,
      meta: MessageMeta,
      text: string,
      at: number,
      queued: boolean
    ): void => {
      if (!isSiblingKind(meta.kind) || !meta.fromSessionId) return
      const body = splitSiblingText(text).body
      if (meta.kind === 'sibling-broadcast' && meta.broadcastId) {
        const b = broadcasts.get(meta.broadcastId)
        if (b) {
          b.to.push(refOf(to))
          b.at = Math.min(b.at, at)
          b.queued = b.queued && queued
        } else
          broadcasts.set(meta.broadcastId, {
            at,
            from: refOf(meta.fromSessionId),
            to: [refOf(to)],
            broadcast: true,
            text: body,
            queued
          })
        return
      }
      direct.push({
        at,
        from: refOf(meta.fromSessionId),
        to: [refOf(to)],
        broadcast: false,
        text: body,
        queued
      })
    }
    for (const k of kids) {
      for (const m of this.repo.path(k.id))
        if (m.message.role === 'user')
          add(k.id, m.meta, contentText(m.message.content), m.createdAt, false)
      for (const q of this.queue.get(k.id)) if (q.meta) add(k.id, q.meta, q.text, q.createdAt, true)
    }
    let items = [...direct, ...broadcasts.values()]
    if (only) items = items.filter((it) => it.from.id === only || it.to.some((t) => t.id === only))
    return {
      content: formatSiblingExchanges(items, chat.id, this.toolOutputLimit(chat)),
      status: 'ok'
    }
  }

  private resolveOwnSubagent(
    session: Session,
    chat: Chat,
    ref: string
  ): { ok: Session } | { error: string } {
    const r = resolveSubagentRef(this.repo.sessions(chat.id), session.id, ref)
    if (r === null)
      return {
        error: `Erro: subagente não encontrado: "${ref}". Use check_subagents para ver os ids.`
      }
    if (r === 'ambiguous')
      return { error: `Erro: "${ref}" corresponde a mais de um subagente. Use o id completo.` }
    if (r === 'not-owned')
      return {
        error: `Erro: "${ref}" não é um subagente desta sessão — só é possível falar com os próprios subagentes (diretos ou descendentes). Use check_subagents.`
      }
    return { ok: r }
  }

  /** Reivindica o resultado de uma execução: sem callback (retira da fila do pai, se já estava lá). */
  private claimReport(r: Report): string {
    const c = this.reports.claim(r)
    if (c.queuedId && this.queue.take(c.queuedId)) return ''
    return c.sent ? ' (já tinha chegado antes como mensagem)' : ''
  }

  private async runWaitSubagents(
    session: Session,
    chat: Chat,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<Omit<ToolOutcome, 'durationMs'>> {
    const rawIds = Array.isArray(args.ids)
      ? args.ids.filter((x): x is string => typeof x === 'string' && !!x.trim())
      : typeof args.ids === 'string' && args.ids.trim()
        ? [args.ids]
        : []
    const mode = args.mode === 'any' ? 'any' : 'all'
    const timeoutS = clampWaitS(args.timeout_s)
    const max = this.toolOutputLimit(chat)
    let targets: Report[]
    if (rawIds.length) {
      targets = []
      for (const id of rawIds) {
        const res = this.resolveOwnSubagent(session, chat, id)
        if ('error' in res) return { content: res.error, status: 'error' }
        const rep = this.reports.latest(res.ok.id)
        if (!rep || rep.parentSessionId !== session.id)
          return {
            content: `Erro: o subagente ${subTitle(res.ok)} não está em segundo plano nesta sessão (estado: ${res.ok.status}). Use check_subagents.`,
            status: 'error'
          }
        if (!targets.includes(rep)) targets.push(rep)
      }
    } else {
      targets = this.reports
        .forParent(session.id)
        .filter(
          (r) =>
            !r.claimed &&
            (!r.outcome ||
              !r.callbackSent ||
              (!!r.callbackQueuedId && this.isQueued(session.id, r.callbackQueuedId)))
        )
    }
    if (!targets.length)
      return { content: '[nenhum subagente em segundo plano pendente nesta sessão]', status: 'ok' }
    const running = targets.filter((r) => !r.outcome)
    let timedOut = false
    if (running.length) {
      const settled = running.map((r) => this.reportSettled.get(r.id) ?? Promise.resolve())
      const all: Promise<unknown> = mode === 'all' ? Promise.all(settled) : Promise.race(settled)
      try {
        timedOut = (await raceDone(all, timeoutS * 1000, signal)) === 'timeout'
      } catch (e) {
        if (signal.aborted || (e as Error).name === 'AbortError')
          return {
            content: `${CANCELLED_TEXT} Os subagentes continuam rodando; os resultados chegarão como mensagem.`,
            status: 'cancelled'
          }
        throw e
      }
    }
    const finished = targets.filter((r) => r.outcome)
    const parts: string[] = []
    const per = Math.max(1000, Math.floor((max - 400) / Math.max(1, targets.length)))
    for (const r of targets) {
      if (r.outcome) parts.push(callbackText(r, r.outcome, per) + this.claimReport(r))
      else
        parts.push(
          `[Subagente "${r.title}" (id ${r.sessionId}) ainda rodando · ${fmtDuration(this.now() - r.startedAt)} — o resultado chegará como mensagem]`
        )
    }
    const head = timedOut
      ? `[tempo esgotado após ${timeoutS}s: ${finished.length} de ${targets.length} subagentes terminaram]`
      : `[${finished.length} de ${targets.length} subagentes terminaram]`
    return { content: truncateHeadTail(`${head}\n\n${parts.join('\n\n')}`, max, 0.5), status: 'ok' }
  }

  private async runCancelSubagent(
    session: Session,
    chat: Chat,
    args: Record<string, unknown>
  ): Promise<Omit<ToolOutcome, 'durationMs'>> {
    const ref = typeof args.id === 'string' ? args.id.trim() : ''
    if (!ref) return { content: 'Erro: argumento obrigatório "id" ausente.', status: 'error' }
    const res = this.resolveOwnSubagent(session, chat, ref)
    if ('error' in res) return { content: res.error, status: 'error' }
    const target = res.ok
    if (!this.runs.has(target.id))
      return {
        content: `O subagente ${subTitle(target)} não está em execução (estado: ${target.status}).`,
        status: 'ok',
        subSessionId: target.id
      }
    const rep = this.runs.get(target.id)?.report
    await this.stopSubtree(target)
    return {
      content: `Subagente ${subTitle(target)} cancelado (com os subagentes dele).${rep ? ' O cancelamento chegará como mensagem de resultado.' : ''}`,
      status: 'ok',
      subSessionId: target.id
    }
  }

  /**
   * Espera o turno da sessão que vai tratar a mensagem entregue terminar. Ficou na fila e o loop
   * acabou sem entregá-la (Parar) → 'undelivered'.
   */
  private async waitForTurn(
    sessionId: string,
    queuedId: string | undefined,
    signal: AbortSignal,
    ms: number
  ): Promise<TurnWait> {
    const deadline = this.now() + ms
    for (;;) {
      if (signal.aborted) throw abortError()
      const st = this.runs.get(sessionId)
      if (!st) {
        if (queuedId && this.isQueued(sessionId, queuedId)) return { kind: 'undelivered' }
        return { kind: 'final', text: this.lastAssistantText(sessionId) }
      }
      const r = await raceDone(st.done, deadline - this.now(), signal)
      if (r === 'timeout') return { kind: 'timeout', run: st }
      if (queuedId && this.isQueued(sessionId, queuedId)) {
        const again = this.runs.get(sessionId)
        if (again && again !== st) continue
        return { kind: 'undelivered' }
      }
      return { ...r, run: st }
    }
  }

  private lastAssistantText(sessionId: string): string {
    const msgs = this.repo.path(sessionId)
    for (let i = msgs.length - 1; i >= 0; i--) {
      const m = msgs[i]
      if (m.message.role === 'assistant' && !isDisplayOnly(m.meta)) return m.message.content ?? ''
    }
    return ''
  }

  private async runMessageSubagent(
    session: Session,
    chat: Chat,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<Omit<ToolOutcome, 'durationMs'>> {
    const ref = typeof args.id === 'string' ? args.id.trim() : ''
    const message = typeof args.message === 'string' ? args.message.trim() : ''
    const wait = args.wait_for_reply === true || args.wait_for_reply === 'true'
    if (args.broadcast === true || args.broadcast === 'true') {
      if (!message)
        return {
          content: 'Erro: argumento obrigatório "message" ausente ou vazio.',
          status: 'error'
        }
      return this.runSiblingBroadcast(session, message, wait, isTrue(args.include_finished))
    }
    if (!ref)
      return {
        content:
          'Erro: argumento obrigatório "id" ausente (ou use broadcast=true para todos os irmãos).',
        status: 'error'
      }
    if (!message)
      return { content: 'Erro: argumento obrigatório "message" ausente ou vazio.', status: 'error' }
    const res = resolveMessageTarget(this.repo.sessions(chat.id), session.id, ref)
    if (res === null)
      return {
        content: `Erro: subagente não encontrado: "${ref}". Use check_subagents para ver os ids.`,
        status: 'error'
      }
    if (res === 'ambiguous')
      return {
        content: `Erro: "${ref}" corresponde a mais de um subagente. Use o id completo.`,
        status: 'error'
      }
    if (res === 'not-owned')
      return {
        content: `Erro: "${ref}" não é um subagente desta sessão nem um irmão — message_subagent só alcança os próprios subagentes (diretos ou descendentes) e, num subagente, os irmãos (criados pelo mesmo agente pai). Use check_subagents.`,
        status: 'error'
      }
    if (res.relation === 'sibling')
      return this.runSiblingMessage(session, res.target, message, wait)
    const target = res.target
    const timeoutS = clampWaitS(args.timeout_s)
    const d = await this.deliverToSession(target, parentMessageText(message), {
      kind: 'parent-message',
      fromSessionId: session.id
    })
    const out = (
      content: string,
      status: ToolOutcome['status'] = 'ok'
    ): Omit<ToolOutcome, 'durationMs'> => ({ content, status, subSessionId: target.id })
    const name = subTitle(target)
    if (!wait)
      return out(
        d.queuedId
          ? `Mensagem enfileirada para o subagente ${name}: ele está rodando e a recebe no próximo passo.`
          : `Mensagem entregue ao subagente ${name}: ele retomou o trabalho; a nova resposta final chegará como mensagem.`
      )
    let r: TurnWait
    try {
      r = await this.waitForTurn(target.id, d.queuedId, signal, timeoutS * 1000)
    } catch (e) {
      if (signal.aborted || (e as Error).name === 'AbortError')
        return out(
          `${CANCELLED_TEXT} A mensagem já tinha sido entregue ao subagente ${name}; a resposta chegará como mensagem.`,
          'cancelled'
        )
      throw e
    }
    // a resposta volta aqui: o callback dessa execução não é injetado de novo
    const rep = r.run?.report
    if (rep && rep.parentSessionId === session.id && r.kind !== 'timeout') this.claimReport(rep)
    const max = this.toolOutputLimit(chat)
    switch (r.kind) {
      case 'final':
        return out(
          truncateHeadTail(
            `Resposta do subagente ${name}:\n\n${r.text.trim() || delegateEmptyText(target.model)}`,
            max,
            0.5
          )
        )
      case 'timeout':
        return out(
          `[O subagente ${name} ainda está rodando após ${timeoutS}s; a resposta chegará como mensagem.]`
        )
      case 'undelivered':
        return out(
          `[A mensagem ficou na fila do subagente ${name}: ele foi parado antes de recebê-la.]`,
          'error'
        )
      case 'aborted':
        return out(`[O subagente ${name} foi interrompido antes de responder.]`, 'error')
      default:
        // 1.23.0: falha classificada → só a frase (= desktop)
        return out(delegateErrorText(target.model, r.error, r.failure), 'error')
    }
  }

  private async runSiblingMessage(
    session: Session,
    target: Session,
    message: string,
    wait: boolean
  ): Promise<Omit<ToolOutcome, 'durationMs'>> {
    if (wait) return { content: NO_SIBLING_WAIT, status: 'error' }
    const name = subTitle(target)
    const retryS = this.siblingLimiter.take(
      siblingPairKey(session.id, target.id),
      LIMITS.siblingMaxPerWindow,
      LIMITS.siblingWindowS * 1000
    )
    if (retryS)
      return {
        content: `Erro: você e o irmão ${name} já trocaram ${LIMITS.siblingMaxPerWindow} mensagens no último minuto (limite anti pingue-pongue). Você poderá enviar outra em ${retryS} s. Melhor: termine a sua tarefa e devolva o resultado — o agente pai coordena o resto.`,
        status: 'error'
      }
    const d = await this.deliverToSession(
      target,
      siblingMessageText(session.title, session.id, message),
      { kind: 'sibling-message', fromSessionId: session.id }
    )
    return {
      content: d.queuedId
        ? `Mensagem enfileirada para o irmão ${name}: ele está rodando e a recebe no próximo passo. Se precisar responder, ele usa message_subagent e a resposta chega como mensagem nova — não espere por ela se puder seguir.`
        : `Mensagem entregue ao irmão ${name}: ele estava parado e retomou o trabalho (a nova resposta final dele vai ao agente pai). Se precisar responder, ele usa message_subagent e a resposta chega como mensagem nova.`,
      status: 'ok',
      subSessionId: target.id
    }
  }

  private async runSiblingBroadcast(
    session: Session,
    message: string,
    wait: boolean,
    includeFinished: boolean
  ): Promise<Omit<ToolOutcome, 'durationMs'>> {
    if (wait)
      return {
        content: NO_SIBLING_WAIT.replace(
          'entre subagentes irmãos',
          'com broadcast (nem entre irmãos)'
        ),
        status: 'error'
      }
    const sibs =
      session.depth > 0 && session.parentSessionId
        ? this.children(session.parentSessionId).filter((s) => s.id !== session.id)
        : []
    if (!sibs.length)
      return {
        content:
          'Erro: você não tem subagentes irmãos (outras subsessões criadas pelo mesmo agente pai) — não há para quem enviar o broadcast.',
        status: 'error'
      }
    const active = sibs.filter((s) => this.runs.has(s.id))
    const stopped = sibs.filter((s) => !this.runs.has(s.id))
    const targets = includeFinished ? sibs : active
    const list = (xs: Session[]): string => xs.map((s) => subTitle(s)).join(', ')
    if (!targets.length)
      return {
        content: `Nenhum irmão ativo agora: o broadcast não foi enviado. Parados (ociosos/concluídos): ${list(stopped)}. Use include_finished=true para retomá-los (cada um roda de novo e gasta tokens) ou envie a um só com id.`,
        status: 'ok'
      }
    const retryS = this.siblingLimiter.take(
      `broadcast|${session.id}`,
      LIMITS.siblingBroadcastMaxPerWindow,
      LIMITS.siblingWindowS * 1000
    )
    if (retryS)
      return {
        content: `Erro: você já enviou ${LIMITS.siblingBroadcastMaxPerWindow} broadcasts no último minuto. Poderá enviar outro em ${retryS} s — ou mande direto a um irmão (message_subagent com id), ou termine a sua tarefa e deixe o agente pai coordenar.`,
        status: 'error'
      }
    const broadcastId = crypto.randomUUID()
    const text = siblingBroadcastText(session.title, session.id, message)
    const queued: Session[] = []
    const resumed: Session[] = []
    for (const t of targets) {
      const d = await this.deliverToSession(t, text, {
        kind: 'sibling-broadcast',
        fromSessionId: session.id,
        broadcastId
      })
      ;(d.queuedId ? queued : resumed).push(t)
    }
    const lines = [
      `Broadcast entregue a ${targets.length} ${targets.length === 1 ? 'irmão' : 'irmãos'}.`,
      queued.length ? `Na fila (rodando; recebem no próximo passo): ${list(queued)}.` : '',
      resumed.length
        ? `Retomados (estavam parados; a nova resposta final de cada um vai ao agente pai): ${list(resumed)}.`
        : '',
      !includeFinished && stopped.length
        ? `Pulados por estarem parados (ociosos/concluídos): ${list(stopped)} — include_finished=true os retomaria.`
        : '',
      'Só quem for o destinatário responde, com message_subagent direto a você; a resposta chega como mensagem nova. Siga a sua tarefa enquanto isso.'
    ]
    return { content: lines.filter(Boolean).join('\n'), status: 'ok' }
  }

  // ---------------- entre chats ----------------

  /** Estado de um chat para list_chats: pendências locais > rodando aqui > host remoto > ocioso. */
  private chatStatus(chatId: string): ChatListEntry['status'] {
    if (this.approvals.list().some((a) => a.chatId === chatId)) return 'awaiting_approval'
    if (this.questions.list().some((q) => q.chatId === chatId)) return 'awaiting_input'
    if (this.retries.list().some((q) => q.chatId === chatId)) return 'awaiting_retry'
    for (const st of this.runs.values()) if (st.chatId === chatId) return 'running'
    return this.d.interChat?.remoteStatus?.(chatId) ?? 'idle'
  }

  private chatToolsCtx(chat: Chat, session: Session): ToolContext['chats'] {
    return {
      self: () => ({
        chatId: chat.id,
        title: chat.title,
        sessionId: session.id,
        mainSessionId: chat.mainSessionId,
        depth: session.depth,
        parentSessionId: session.parentSessionId,
        sessionTitle: session.title,
        model: session.depth === 0 ? chat.config.model || session.model : session.model,
        providerName: this.providerFor(chat, session)?.name ?? '',
        root: '(nenhum — chat executado no celular)',
        createdAt: chat.createdAt,
        reasoning: (() => {
          // o esforço que vale nesta sessão (o do subagente — delegate_task — ou o do chat) e o
          // que vai de fato depois do ajuste ao modelo (= desktop)
          const provider = this.providerFor(chat, session)
          return effortReport(
            chat.config.params,
            session.depth,
            this.repo.path(session.id),
            provider
              ? (p) =>
                  filterParams(
                    p,
                    providerKind(provider),
                    provider.id,
                    session.model,
                    parseExtraBody(p.extraBody)
                  ).send
              : undefined
          )
        })()
      }),
      // seção 1 = os chats deste celular; seção 2 = os executados agora por outro dispositivo (com o
      // nome dele em `device`). Offline, em tolerância ou divergente: fora (`hidden`)
      list: () =>
        (this.d.listChats?.() ?? [])
          .filter((c) => !c.hidden)
          .map((c) => ({
            id: c.id,
            title: c.title,
            model: c.model,
            status: c.status ?? this.chatStatus(c.id),
            updatedAt: c.updatedAt,
            self: c.id === chat.id,
            ...(c.device ? { device: c.device } : {})
          }))
    }
  }

  /**
   * Id exato ou prefixo único (≥ 4 caracteres). Um chat só ao vivo de outro dispositivo não está nos
   * registros: vem da lista (`liveOnly`) e só tem id e título.
   */
  private resolveChatRef(ref: string): Chat | LiveRef | 'ambiguous' | null {
    const exact = this.repo.chat(ref)
    if (exact) return exact
    const all = this.d.listChats?.() ?? []
    const r = ref.toLowerCase()
    const live = (c: ChatSummary): LiveRef => ({ liveOnly: true, id: c.id, title: c.title })
    const byId = all.find((c) => c.liveOnly && c.id === ref)
    if (byId) return live(byId)
    if (r.length < 4) return null
    const m = all.filter((c) => c.id.startsWith(r))
    if (m.length > 1) return 'ambiguous'
    if (m.length !== 1) return null
    return m[0].liveOnly ? live(m[0]) : this.repo.chat(m[0].id)
  }

  private async runSendToChat(
    session: Session,
    chat: Chat,
    args: Record<string, unknown>,
    signal: AbortSignal
  ): Promise<Omit<ToolOutcome, 'durationMs'>> {
    const fail = (content: string, targetChatId?: string): Omit<ToolOutcome, 'durationMs'> => ({
      content,
      status: 'error',
      ...(targetChatId ? { targetChatId } : {})
    })
    const ref = typeof args.chat_id === 'string' ? args.chat_id.trim() : ''
    const message = typeof args.message === 'string' ? args.message.trim() : ''
    if (!ref)
      return fail('Erro: argumento obrigatório "chat_id" ausente. Use list_chats para ver os ids.')
    if (!message) return fail('Erro: argumento obrigatório "message" ausente ou vazio.')
    const found = this.resolveChatRef(ref)
    if (found === 'ambiguous')
      return fail(
        `Erro: "${ref}" corresponde a mais de um chat. Use o id completo (veja list_chats).`
      )
    if (!found) return fail(`Erro: chat não encontrado: "${ref}". Use list_chats para ver os ids.`)
    if (found.id === chat.id)
      return fail(
        'Erro: não é possível enviar uma mensagem para o próprio chat. Para falar com o usuário, responda normalmente.',
        found.id
      )
    // chat só ao vivo de outro dispositivo: sem registros aqui (nem `Chat`, nem sessão)
    const target = 'liveOnly' in found ? null : found
    const targetId = found.id
    const tname = `"${found.title || 'Novo chat'}" (id ${targetId})`
    const targetSession = target ? this.repo.session(target.mainSessionId) : null
    if (target && !targetSession)
      return fail(`Erro: o chat ${tname} não tem sessão principal.`, targetId)

    // saltos da cadeia (só exibição; o limite é a janela por par, logo antes da entrega)
    const { hops } = nextInterChatHops(this.repo.path(chat.mainSessionId))
    const wait = args.wait_for_reply === true || args.wait_for_reply === 'true'
    const rawT = typeof args.timeout_s === 'number' ? args.timeout_s : Number(args.timeout_s)
    const timeoutS =
      Number.isFinite(rawT) && rawT > 0
        ? Math.min(LIMITS.interChatMaxTimeoutS, Math.max(1, Math.round(rawT)))
        : LIMITS.interChatDefaultTimeoutS
    const route: InterChatRoute = this.d.interChat?.route(targetId) ?? { kind: 'local' }
    if (route.kind === 'refuse')
      return fail(`Erro: ${route.error} A mensagem NÃO foi enviada.`, targetId)
    const remote = route.kind === 'remote'
    // sem registros aqui e sem como alcançar o host: nada a entregar
    if (!target && !remote)
      return fail(`Erro: chat não encontrado: "${ref}". Use list_chats para ver os ids.`)
    // espera só entre chats deste aparelho: um destino em outro dispositivo nunca espera (a rede
    // pode oscilar no meio, §8.6, desde 1.26.0)
    const waitLocal = wait && !remote
    if (waitLocal && wouldCreateWaitCycle(this.waitEdges, chat.id, targetId))
      return fail(
        `Erro: ciclo de espera — o chat ${tname} já está aguardando (direta ou indiretamente) uma resposta deste chat; aguardá-lo travaria os dois. A mensagem NÃO foi enviada. Responda normalmente (sua resposta final volta para ele) ou envie sem wait_for_reply.`,
        targetId
      )
    // chat só ao vivo: a sessão principal e as tools vêm do host (epoch conferido, §8.6)
    let liveTarget: { sessionId: string; canSend: boolean } | null = null
    if (remote && !target) {
      try {
        liveTarget = (await this.d.interChat?.liveTarget?.(targetId)) ?? null
      } catch (e) {
        return fail(
          `Erro: não foi possível ler o chat ${tname} no ${route.hostName}: ${errMsg(e)} A mensagem NÃO foi enviada.`,
          targetId
        )
      }
      if (!liveTarget)
        return fail(`Erro: chat não encontrado: "${ref}". Use list_chats para ver os ids.`)
    }
    // a dica de resposta só quando o destino consegue alcançar este chat (§8.6 "Pode responder?"):
    // neste aparelho sempre; em outro dispositivo só se este chat for online/anunciado — um "Só neste
    // aparelho" nunca é alcançável
    const header = senderHeader(
      chat.title,
      chat.id,
      headerChoice({
        wait,
        remote,
        originReachable: this.d.interChat?.reachable?.(chat.id) ?? false,
        // as tools de um chat só ao vivo vêm do host (`liveTarget`); as dos outros, dos registros
        targetCanSend: liveTarget
          ? liveTarget.canSend
          : !target ||
            !targetSession ||
            availableTools(target, targetSession).includes('send_to_chat')
      })
    )
    const meta: MessageMeta = {
      kind: 'inter-chat',
      fromChatId: chat.id,
      fromSessionId: session.id,
      fromChatTitle: chat.title,
      interChatHops: hops
    }
    // Janela por par de chats (1.27.0): conferir e registrar sem await no meio (dois envios em
    // paralelo não passam juntos); a entrega que falhar desfaz o registro.
    const rate = interChatRates.check(chat.id, targetId)
    if (!rate.allowed) return fail(interChatRateError(rate, tname), targetId)
    const undoRate = interChatRates.record(chat.id, targetId)
    const edge = waitLocal ? { id: ++this.waitSeq, from: chat.id, to: targetId } : null
    if (edge) this.waitEdges.push(edge)
    const done = (
      content: string,
      status: ToolOutcome['status'] = 'ok'
    ): Omit<ToolOutcome, 'durationMs'> => ({ content, status, targetChatId: targetId })
    const text = interChatText(header, message)
    try {
      const max = this.toolOutputLimit(chat)
      if (remote) {
        // outro dispositivo executa o destino: comando `send` ao host dele (§8.6) com a origem
        // (`meta`, ≥ 1.6.0) — o host grava como mensagem entre chats e conta os saltos. Sem espera
        // pela resposta: ela, se vier, chega como mensagem (e acorda este chat).
        let q: { queued: boolean }
        try {
          q = await this.d.interChat!.sendRemote(
            targetId,
            (targetSession?.id ?? liveTarget?.sessionId)!,
            text,
            {
              kind: 'inter-chat',
              fromChatId: chat.id,
              fromSessionId: session.id,
              fromChatTitle: chat.title,
              interChatHops: hops
            }
          )
        } catch (e) {
          undoRate()
          return fail(
            `Erro: não foi possível entregar ao chat ${tname} no ${route.hostName}: ${errMsg(e)} A mensagem NÃO foi enviada.`,
            targetId
          )
        }
        return done(remoteDeliveredText(tname, route.hostName, q.queued, wait))
      }
      try {
        await this.d.interChat?.ensureLocal(targetId)
      } catch (e) {
        undoRate()
        return fail(`Erro: ${errMsg(e)} A mensagem NÃO foi enviada ao chat ${tname}.`, targetId)
      }
      let d: { queuedId?: string; run?: RunState }
      try {
        d = await this.deliverToSession(targetSession!, text, meta)
      } catch (e) {
        undoRate()
        throw e
      }
      if (!wait)
        return done(
          d.queuedId
            ? `Mensagem enfileirada no chat ${tname}: ele está ocupado; será entregue no próximo passo dele. A resposta não volta automaticamente.`
            : `Mensagem entregue ao chat ${tname}: iniciou um turno lá. A resposta não volta automaticamente (use wait_for_reply=true para aguardar).`
        )
      let r: TurnWait
      try {
        r = await this.waitForTurn(targetSession!.id, d.queuedId, signal, timeoutS * 1000)
      } catch (e) {
        if (signal.aborted || (e as Error).name === 'AbortError')
          return done(
            `${CANCELLED_TEXT} A mensagem já tinha sido entregue ao chat ${tname}; a resposta ficará lá.`,
            'cancelled'
          )
        throw e
      }
      switch (r.kind) {
        case 'final':
          return done(
            truncateHeadTail(
              `Resposta do chat ${tname}:\n\n${r.text.trim() || '(o chat terminou o turno sem texto)'}`,
              max,
              0.5
            )
          )
        case 'timeout':
          return done(
            `[O chat ${tname} ainda está rodando após ${timeoutS}s; a resposta ficará no chat ${targetId}. A mensagem foi entregue — não reenvie; verifique depois com list_chats.]`
          )
        case 'undelivered':
          return done(
            `[A mensagem ficou na fila do chat ${tname}: o turno dele foi interrompido antes de entregá-la.]`,
            'error'
          )
        case 'aborted': {
          const partial = r.partial.trim()
          return done(
            `[O turno do chat ${tname} foi interrompido antes de terminar.]${partial ? `\n\nResposta parcial:\n${truncate(partial, max)}` : ''}`,
            'error'
          )
        }
        default:
          return done(`Erro no chat ${tname}: ${r.error}`, 'error')
      }
    } finally {
      if (edge) {
        const i = this.waitEdges.findIndex((e) => e.id === edge.id)
        if (i !== -1) this.waitEdges.splice(i, 1)
      }
    }
  }

  // ---------------- janela aberta ----------------

  /**
   * Ao abrir a janela (virar host, reabrir o app): status transitório gravado sem execução local
   * vira `interrupted` e tools sem resposta são canceladas (= markStaleInterrupted do desktop);
   * subagente em segundo plano que ficou rodando num fechamento abrupto: o pai recebe
   * "(interrompido: o app foi fechado)", sem ser acordado (= initRunner do desktop).
   */
  normalizeStale(chatId: string): void {
    const stale: Session[] = []
    for (const s of this.repo.sessions(chatId)) {
      if (this.runs.has(s.id) || !BUSY.includes(s.status)) continue
      try {
        this.repairTail(s.id)
        this.clearPendingBranch(s.id)
      } catch (e) {
        this.log(`normalizar sessão: ${errMsg(e)}`)
      }
      this.setStatus(s.id, 'interrupted')
      stale.push(s)
    }
    for (const s of stale) {
      try {
        if (s.depth === 0 || !s.parentSessionId) continue
        const pm = this.repo.path(s.parentSessionId)
        const tool = pm.find((m) => m.message.role === 'tool' && m.meta.subSessionId === s.id)
        if (!tool?.meta.background) continue
        const idx = pm.indexOf(tool)
        if (
          pm
            .slice(idx + 1)
            .some((m) => m.meta.kind === 'subagent-callback' && m.meta.subSessionId === s.id)
        )
          continue
        this.append(
          s.parentSessionId,
          {
            role: 'user',
            content: callbackText(
              { title: s.title, sessionId: s.id, model: s.model, update: false },
              { kind: 'app-closed' }
            )
          },
          callbackMeta({ sessionId: s.id, update: false })
        )
      } catch (e) {
        this.log(`callback de subagente interrompido: ${errMsg(e)}`)
      }
    }
  }
}

/** Subsessões compactam sempre ao atingir o limite; a principal só com autoCompact. */
function autoCompactAllowed(chat: Chat, depth: number): boolean {
  return depth > 0 || !!chat.config.autoCompact
}

/**
 * Mensagem digitada pelo usuário (não de outro chat, callback, sintética…) — a mesma regra do
 * desktop (isTypedFirstMessage) para o título automático.
 */
export const isTypedFirstMessage = (meta: MessageMeta): boolean =>
  !meta.synthetic && (!meta.kind || meta.kind === 'queued' || meta.kind === 'forced')

const callbackMeta = (r: Pick<Report, 'sessionId' | 'update'>): MessageMeta => ({
  kind: 'subagent-callback',
  synthetic: true,
  subSessionId: r.sessionId,
  ...(r.update ? { callbackUpdate: true } : {})
})

const subTitle = (s: Pick<Session, 'title' | 'id'>): string =>
  `"${s.title || 'Subagente'}" (id ${s.id})`

const clampWaitS = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) && n > 0
    ? Math.min(LIMITS.subagentWaitMaxS, Math.max(1, Math.round(n)))
    : LIMITS.subagentWaitDefaultS
}

const isTrue = (v: unknown): boolean => v === true || v === 'true'

const NO_SIBLING_WAIT =
  'Erro: wait_for_reply não vale entre subagentes irmãos (dois irmãos esperando um pelo outro travariam). Envie sem wait_for_reply: o irmão responde com message_subagent e a resposta chega como mensagem nova.'

/** O que está em `from` e sai do caminho ao passar para `to`. */
const leftBehind = (from: StoredMessage[], to: StoredMessage[]): StoredMessage[] => {
  const keep = new Set(to.map((m) => m.id))
  return from.filter((m) => !keep.has(m.id))
}

/** Fim de `done`, timeout (ms) ou abort do chamador (rejeita com AbortError). */
function raceDone<T>(done: Promise<T>, ms: number, signal: AbortSignal): Promise<T | 'timeout'> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(abortError())
    if (ms <= 0) return resolve('timeout')
    const cleanup = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
    }
    const onAbort = (): void => {
      cleanup()
      reject(abortError())
    }
    const timer = setTimeout(() => {
      cleanup()
      resolve('timeout')
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
    void done.then((o) => {
      cleanup()
      resolve(o)
    })
  })
}

export { abortError }
