// Uma linha da conversa, no visual do MessageList do desktop (DESIGN.md §6): balão do usuário (com
// anexos, "da fila"/"enviada agora", voz), resposta do assistente SEM balão (raciocínio recolhível,
// Markdown, passos das tools, rodapé com modelo/tokens/cache/custo/duração), resumo de compactação,
// erro, marcadores de chamada, mensagens de outros chats/agente pai/irmãos, resultado de subagente,
// extração de memória. Raciocínio e tools vão no trilho do agente (bolinha · passo, a linha ligando as
// respostas seguidas do turno — ./rail.ts); texto fica normal. A hora do texto fica sempre à direita;
// informações e opções (modelo · tokens · custo · tempo, copiar) aparecem ao TOCAR na mensagem (uma
// por vez — o celular não tem o hover do desktop) e, num passo de tool, ao abri-lo; o toque longo
// continua abrindo as ações.
// Raciocínio sem texto (bloco omitido da Messages API): "Pensando… · N s" no rascunho e
// "Raciocínio · N s" na mensagem gravada, só o cabeçalho (= desktop d1a8965).
// Busca nativa de tools (1.12.0): o chip "buscou tools: …" de cada busca do provedor (blocos de
// `native`) e o modo em que a resposta foi gerada no rodapé (`meta.toolSearch`).
// Arquivo selecionado (1.13.0): a linha "Arquivo selecionado: <caminho>" acima do balão (toque longo
// → folha com o texto EXATO enviado ao modelo) e os `@caminho` do texto destacados; num chat de
// outro dispositivo o toque confere no host e abre o visualizador (`onOpenPath`).
import Ionicons from '@expo/vector-icons/Ionicons'
import {
  createContext,
  memo,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode
} from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import type { SiblingInfo } from '@shared/branches'
import { contentText, messageAttachments, toolContentText } from '@shared/attachments'
import { splitInterChatText } from '@shared/interChat'
import { isSiblingKind, splitSiblingText } from '@shared/siblings'
import type { NativeTurn, Session, StoredMessage, StreamDraft } from '@shared/types'
import { nativeSearchChip, nativeSearches, toolSearchMetaLabel } from '@shared/toolSearch'
import { callUsageLines, voiceBadgeText } from '@shared/voiceCallMarks'
import { liveDimFrom } from '@shared/heardText'
import { dayLabel } from '@vendor/renderer/dates'
import { CHANGE_LABEL, extractionOf } from '@vendor/renderer/memory'
import type { ReasoningClock } from '@vendor/renderer/reasoning'
import { callMarkLabel, readVoiceCallMark } from '@vendor/site/data/voice'
import { alpha, font, makeStyles, radius, useTheme } from '@/ui/theme'
import { MessageAttachments } from './Attachments'
import { formatCost, formatDuration, formatTokens } from './format'
import { Markdown } from './Markdown'
import { EndCallLine, ToolCard, type ToolLive } from './ToolCard'
import type { ToolRun } from '@/remote/mirror'
import type { VoiceFollow } from '@/voice/follow'
import type { Row } from './viewModel'
import {
  draftReasoningUi,
  draftThinking,
  savedReasoningUi,
  type DraftReasoningUi,
  type ReasoningHeaderUi
} from './reasoningUi'
import {
  BranchSwitcher,
  CopyButton,
  DayPill,
  InRail,
  MonoBlock,
  MsgTime,
  StepBody,
  StepHead
} from './ui'
import { RAIL_KINDS, toolDotTone, type BlockKind, type DotTone, type RailLink } from './rail'
import { prettyJson } from './toolSummary'
import { mentionSegments, openFileLineOf, type OpenFileLine } from './chatPaths'
import { Sheet, SheetItem } from '@/ui/Sheet'

export interface RowContext {
  depth: number
  siblings: Map<string, SiblingInfo>
  results: Map<string, StoredMessage>
  childByToolCall: Map<string, Session>
  localOverride: boolean
  now: number
  onSelectBranch: (msgId: string) => void
  onOpenSession: (sessionId: string) => void
  chatTitle: (chatId: string) => string | null
  /** Controle remoto (§8.6, §11): estado ao vivo e ações. Ausente = somente leitura. */
  live?: RowLive
  /**
   * Chamada de voz executada NESTE aparelho: a leitura ao vivo (o que ainda não foi falado da
   * resposta fica esmaecido). Ausente = controle remoto/ao vivo (só as tags e o resto não ouvido).
   */
  voiceFollow?: VoiceFollow
  /**
   * Caminho citado tocado (arquivo selecionado, `@caminho`) num chat executado em outro
   * dispositivo com os arquivos do host ao alcance: confere e abre no visualizador. Ausente = só
   * o destaque (chat executado aqui não tem arquivos de host).
   */
  onOpenPath?: (path: string) => void
}

export interface RowLive {
  /** Tools rodando na sessão vista (por toolCallId). */
  tools: Record<string, ToolRun>
  /** Tool calls esperando aprovação/resposta (por toolCallId). */
  awaiting: Record<string, 'approval' | 'question'>
  onSmartOverride?: (messageId: string) => void
  /** Toque longo numa mensagem → folha de ações. */
  onLongPress?: (msg: StoredMessage) => void
  /** "Apagar" no passo aberto do trilho (confirmação na tela). Ausente = sem a opção. */
  onDelete?: (msg: StoredMessage) => void
}

function toolLive(c: RowContext, id: string): ToolLive | undefined {
  if (!c.live) return undefined
  const run = c.live.tools[id]
  const awaiting = c.live.awaiting[id] ?? null
  return run || awaiting ? { run, awaiting } : undefined
}

export const RowCtx = createContext<RowContext | null>(null)
const useRow = (): RowContext => {
  const c = useContext(RowCtx)
  if (!c) throw new Error('RowCtx ausente')
  return c
}

const noSubscribe = () => () => undefined

// ---------------- metadados no toque ----------------
// A mensagem com a linha de metadados à vista (uma por vez: abrir uma fecha a anterior). Store de
// módulo: cada linha assina só o "sou eu?" — tocar re-renderiza as duas linhas que mudaram.

let metaOpenId: string | null = null
const metaListeners = new Set<() => void>()

function subscribeMeta(l: () => void): () => void {
  metaListeners.add(l)
  return () => {
    metaListeners.delete(l)
  }
}

function toggleMeta(id: string): void {
  metaOpenId = metaOpenId === id ? null : id
  for (const l of metaListeners) l()
}

/** Os metadados desta mensagem estão à vista? */
function useMetaShown(id: string): boolean {
  return useSyncExternalStore(subscribeMeta, () => metaOpenId === id)
}

/**
 * Leitura ao vivo de uma resposta da chamada: offset em `text` a partir do qual ainda não foi falado
 * (null = não é ela que está sendo falada) — avança palavra por palavra pela posição do player.
 */
function useLiveDim(text: string, sessionId: string): number | null {
  const f = useRow().voiceFollow
  return useSyncExternalStore(f ? f.subscribe : noSubscribe, () => {
    if (!f) return null
    const s = f.get()
    if (s.sessionId !== sessionId || !s.current) return null
    return liveDimFrom(text, s.heard, s.current)
  })
}

/** Resposta falada na chamada: itálico, tags de voz esmaecidas e a leitura ao vivo. */
function VoiceMarkdown({
  text,
  sessionId,
  selectable
}: {
  text: string
  sessionId: string
  selectable?: boolean
}) {
  const dimFrom = useLiveDim(text, sessionId)
  return <Markdown text={text} italic voiceTags dimFrom={dimFrom} selectable={selectable} />
}

function Switcher({ msg }: { msg: StoredMessage }) {
  const c = useRow()
  const info = c.siblings.get(msg.id)
  if (!info) return null
  return <BranchSwitcher info={info} onSelect={c.onSelectBranch} local={c.localOverride} />
}

function VoiceBadge({ msg, role }: { msg: StoredMessage; role: 'user' | 'assistant' }) {
  const { colors } = useTheme()
  const v = msg.meta.voice
  if (!v) return null
  return (
    <View accessibilityLabel={voiceBadgeText(v, role)} testID="voice-badge">
      <Ionicons
        name={role === 'assistant' ? 'volume-medium-outline' : 'mic-outline'}
        size={14}
        color={colors.faint}
        style={v.source === 'dictation' ? { opacity: 0.7 } : undefined}
      />
    </View>
  )
}

// ---------------- usuário ----------------

function OriginLabel({
  icon,
  children
}: {
  icon: React.ComponentProps<typeof Ionicons>['name']
  children: ReactNode
}) {
  const st = useStyles()
  const { colors } = useTheme()
  return (
    <View style={st.origin}>
      <Ionicons name={icon} size={12} color={colors.accentStrong} />
      <Text style={st.originText} numberOfLines={1}>
        {children}
      </Text>
    </View>
  )
}

/** "Arquivo selecionado: <caminho>" acima do balão; toque longo → o texto exato enviado ao modelo. */
function OpenFileLineView({ line }: { line: OpenFileLine }) {
  const st = useStyles()
  const { colors } = useTheme()
  const c = useRow()
  const [info, setInfo] = useState(false)
  const open = c.onOpenPath
  return (
    <>
      <Pressable
        onPress={() => (open ? open(line.path) : setInfo(true))}
        onLongPress={() => setInfo(true)}
        delayLongPress={320}
        hitSlop={6}
        style={st.openFile}
        accessibilityRole="button"
        accessibilityLabel={line.label}
        accessibilityHint={
          open ? 'Abre o arquivo; toque longo mostra o texto enviado ao modelo' : undefined
        }
        testID="msg-open-file"
      >
        <Ionicons name="document-text-outline" size={12} color={colors.subtle} />
        <Text style={st.openFileLabel}>Arquivo selecionado:</Text>
        <Text
          style={[st.openFilePath, open && st.openFileLink]}
          numberOfLines={1}
          ellipsizeMode="middle"
          testID="msg-open-file-path"
        >
          {line.path}
        </Text>
      </Pressable>
      <Sheet
        visible={info}
        onClose={() => setInfo(false)}
        title="Arquivo selecionado"
        subtitle={line.path}
        testID="open-file-sheet"
      >
        <View style={st.sheetBlock}>
          <MonoBlock
            label="Enviado ao modelo depois da mensagem"
            text={line.modelText}
            tone="hover"
          />
        </View>
        {open ? (
          <SheetItem
            icon="open-outline"
            label="Abrir o arquivo"
            detail="Confere no host e abre no visualizador"
            onPress={() => {
              setInfo(false)
              open(line.path)
            }}
            testID="open-file-open"
          />
        ) : null}
      </Sheet>
    </>
  )
}

/**
 * Texto do balão com os `@caminho` destacados (tocáveis num chat de outro dispositivo). No balão do
 * usuário o destaque usa a cor do texto do balão (legível no Sólido de qualquer cor).
 */
function MentionText({ text, onBubble }: { text: string; onBubble: boolean }) {
  const st = useStyles()
  const c = useRow()
  const parts = mentionSegments(text)
  if (!parts) return <>{text}</>
  const open = c.onOpenPath
  return (
    <>
      {parts.map((p, i) =>
        'mention' in p ? (
          <Text
            key={i}
            style={[st.mention, onBubble && st.mentionOnBubble]}
            onPress={open ? () => open(p.mention.path) : undefined}
            accessibilityRole={open ? 'link' : undefined}
            accessibilityHint={open ? `Abre ${p.mention.path}` : undefined}
            testID="msg-path"
          >
            {p.text}
          </Text>
        ) : (
          p.text
        )
      )}
    </>
  )
}

function UserMessage({ msg }: { msg: StoredMessage }) {
  const st = useStyles()
  const { colors } = useTheme()
  const c = useRow()
  const shown = useMetaShown(msg.id)
  const m = msg.message
  const text = m.role === 'user' ? contentText(m.content) : ''
  const atts = m.role === 'user' && Array.isArray(m.content) ? m.content : null
  const hasAtts = messageAttachments(m).length > 0
  const kind = msg.meta.kind
  /** Arquivo selecionado ao enviar (1.13.0): linha acima do balão. */
  const openFile = openFileLineOf(msg.meta, m.role)
  let origin: ReactNode = null
  let body = text
  let accent = false
  if (kind === 'inter-chat') {
    const t = msg.meta.fromChatId ? c.chatTitle(msg.meta.fromChatId) : null
    origin = (
      <OriginLabel icon="chatbubbles-outline">
        De: {t ?? msg.meta.fromChatTitle ?? 'outro chat'}
        {!t && msg.meta.fromChatId ? ' (chat apagado)' : ''}
        {msg.meta.interChatHops && msg.meta.interChatHops > 1
          ? ` · ${msg.meta.interChatHops}º salto`
          : ''}
      </OriginLabel>
    )
    body = splitInterChatText(text).body
    accent = true
  } else if (kind === 'parent-message') {
    origin = <OriginLabel icon="git-network-outline">Agente pai</OriginLabel>
    body = text.replace(/^\[Mensagem do agente pai\]\n/, '')
    accent = true
  } else if (isSiblingKind(kind)) {
    const sp = splitSiblingText(text)
    origin = (
      <OriginLabel icon={kind === 'sibling-broadcast' ? 'radio-outline' : 'people-outline'}>
        {kind === 'sibling-broadcast' ? 'Broadcast do irmão' : 'Mensagem do irmão'}{' '}
        {sp.title || 'Subagente'}
      </OriginLabel>
    )
    body = sp.body
    accent = true
  } else if (c.depth > 0) {
    origin = <OriginLabel icon="person-outline">Você</OriginLabel>
  }
  return (
    <View style={st.userWrap} testID="msg-user">
      {kind === 'queued' || kind === 'forced' ? (
        <View style={st.origin}>
          {kind === 'forced' ? <Ionicons name="flash" size={12} color={colors.warning} /> : null}
          <Text style={st.queued}>
            {kind === 'forced' ? 'enviada agora (interrompeu o agente)' : 'da fila'}
          </Text>
        </View>
      ) : null}
      {origin}
      {openFile ? <OpenFileLineView line={openFile} /> : null}
      {atts ? <MessageAttachments parts={atts} /> : null}
      {body || !hasAtts ? (
        // mensagem que não foi digitada aqui (outro chat, agente pai, irmão): mesmo formato, em tom
        // suave da cor do tema (= `.origin-bubble` do desktop)
        <View style={[st.bubble, accent && st.bubbleOrigin]}>
          <Text
            style={[
              st.bubbleText,
              accent && st.bubbleOriginText,
              msg.meta.voice?.source === 'call' && st.italic
            ]}
            selectable={!c.live?.onLongPress}
          >
            <MentionText text={body} onBubble={!accent} />
          </Text>
        </View>
      ) : null}
      {/* a hora fica sempre (pedido do usuário 2026-12-06); o toque mostra as informações */}
      <View style={st.bubbleFoot}>
        <Switcher msg={msg} />
        <VoiceBadge msg={msg} role="user" />
        {shown && body ? <CopyButton text={body} label="" compact /> : null}
        <MsgTime ts={msg.createdAt} />
      </View>
    </View>
  )
}

// ---------------- assistente ----------------

/** Detalhes do raciocínio ("12 s · 1,2 mil tokens") à direita do rótulo, esmaecidos. */
function reasonDetails(ui: { details: string[] }): string | undefined {
  return ui.details.length ? ui.details.join(' · ') : undefined
}

/**
 * Raciocínio sem texto (o provedor o omite — `display: "omitted"` dos Claude ≥ 4.7): só o
 * cabeçalho com o tempo, sem expandir (= `reasoning-omitted` do desktop).
 */
function ReasoningOmitted({
  ui,
  live
}: {
  ui: { label: string; details: string[] }
  live?: boolean
}) {
  const st = useStyles()
  const { colors } = useTheme()
  return (
    <View style={st.reasoning}>
      <StepHead
        testID="reasoning-omitted"
        icon={
          live ? (
            <ActivityIndicator size={14} color={colors.subtle} />
          ) : (
            <Ionicons name="bulb-outline" size={16} color={colors.subtle} />
          )
        }
        title={ui.label}
        summary={reasonDetails(ui)}
      />
    </View>
  )
}

/** Raciocínio da resposta gravada: passo sem caixa; o texto (14 `subtle`) abre no corpo. */
function Reasoning({ ui, text }: { ui: ReasoningHeaderUi; text: string }) {
  const st = useStyles()
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  if (ui.empty) return <ReasoningOmitted ui={ui} />
  return (
    <View style={st.reasoning}>
      <StepHead
        open={open}
        onPress={() => setOpen((o) => !o)}
        hitSlop={6}
        testID="reasoning-header"
        icon={<Ionicons name="bulb-outline" size={16} color={colors.subtle} />}
        title={ui.label}
        summary={reasonDetails(ui)}
      />
      {open ? (
        <StepBody testID="reasoning-box">
          <Text style={st.reasonText} selectable>
            {text}
          </Text>
        </StepBody>
      ) : null}
    </View>
  )
}

/**
 * Buscas de tools feitas pelo provedor nesta resposta (busca nativa, 1.12.0 — blocos de `native`):
 * um chip por busca, ex.: "buscou tools: read_file, shell"; tocar mostra o padrão da busca.
 */
function ToolSearchChips({ native }: { native?: NativeTurn }) {
  const st = useStyles()
  const { colors } = useTheme()
  const [open, setOpen] = useState<number | null>(null)
  const list = nativeSearches(native)
  if (!list.length) return null
  const who = native?.kind === 'openrouter' ? 'pelo OpenRouter' : 'pelo provedor'
  return (
    <View style={st.searchChips}>
      {list.map((x, i) => (
        <View key={i} style={{ gap: 4 }}>
          <Pressable
            onPress={() => setOpen((v) => (v === i ? null : i))}
            style={({ pressed }) => [st.searchChip, pressed && { backgroundColor: colors.active }]}
            accessibilityRole="button"
            accessibilityLabel={`${nativeSearchChip(x)} — busca feita ${who}`}
            testID="tool-search-chip"
          >
            <Ionicons name="search-outline" size={12} color={colors.subtle} />
            <Text style={st.searchChipText}>{nativeSearchChip(x)}</Text>
          </Pressable>
          {open === i ? (
            <Text style={st.searchDetail} testID="tool-search-chip-detail">
              Busca de tools feita {who}
              {x.query ? (
                <>
                  {' com '}
                  <Text style={st.searchQuery}>{x.query}</Text>
                </>
              ) : null}
              . As encontradas passam a valer nesta conversa.
            </Text>
          ) : null}
        </View>
      ))}
    </View>
  )
}

/** Modelo · tokens · cache · custo · tempo (12 `subtle`), só com os metadados à vista. */
function UsageFooter({ msg }: { msg: StoredMessage }) {
  const st = useStyles()
  const u = msg.meta.usage
  const parts: string[] = []
  if (msg.meta.model) parts.push(msg.meta.model)
  if (u) {
    let t = `${formatTokens(u.promptTokens)} in · ${formatTokens(u.completionTokens)} out`
    if (u.cachedTokens) t += ` · ${formatTokens(u.cachedTokens)} cache`
    if (u.reasoningTokens) t += ` · ${formatTokens(u.reasoningTokens)} raciocínio`
    parts.push(t)
    const cost = formatCost(u.cost)
    if (cost) parts.push(cost)
  }
  const d = formatDuration(msg.meta.durationMs)
  if (d) parts.push(d)
  // busca nativa de tools (1.12.0): o modo em que a resposta foi gerada (só exibição)
  const ts = msg.meta.toolSearch
  const tsLabel = ts ? toolSearchMetaLabel(ts) : null
  if (tsLabel) parts.push(tsLabel)
  if (!parts.length) return <View style={{ flex: 1 }} />
  return (
    <View
      style={st.usage}
      testID="usage-footer"
      accessibilityLabel={
        ts?.reason ? `${parts.join(', ')}. Envio das tools: ${ts.reason}` : undefined
      }
    >
      <Text style={st.usageText} numberOfLines={2}>
        {parts.join(' · ')}
      </Text>
    </View>
  )
}

/** Erro: alerta `dangerSoft` (raio 12, sem borda), ícone 18 `danger`, texto 14 `fg`. */
function ErrorRow({ text }: { text: string }) {
  const st = useStyles()
  const { colors } = useTheme()
  return (
    <View style={st.error} testID="msg-error">
      <Ionicons name="alert-circle-outline" size={18} color={colors.danger} />
      <Text style={st.errorText} selectable>
        {text}
      </Text>
    </View>
  )
}

// ---------------- trilho do agente ----------------
// (= desktop, DESIGN.md §6 "Trilho"): raciocínio e tools são nós — bolinha · passo — ligados por
// uma linha de 1 px; respostas seguidas do turno continuam a mesma linha (`RailLink` vindo da lista).
// Texto, notas e erros ficam fora do trilho, normais; a hora do texto fica sempre à direita.

/** Centro da bolinha no nó: o meio do cabeçalho de 36 px (no passo com moldura, 5 px abaixo). */
const DOT_Y = 18

type Item = { key: string; kind: BlockKind; el: ReactNode; tone?: DotTone; dotY?: number }

function RailNode({
  tone,
  dotY = DOT_Y,
  lineTop,
  lineBottom,
  gap,
  children
}: {
  tone: DotTone
  dotY?: number
  /** A linha começa no topo do nó (vem de cima) ou na bolinha. */
  lineTop: boolean
  /** A linha vai até o fim do nó (segue para baixo) ou para na bolinha. */
  lineBottom: boolean
  /** Espaço depois do nó (4 entre nós da mesma resposta, 16 entre respostas). */
  gap: number
  children: ReactNode
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const color =
    tone === 'success'
      ? colors.success
      : tone === 'danger'
        ? colors.danger
        : tone === 'warning'
          ? colors.warning
          : tone === 'live'
            ? colors.accentStrong
            : colors.faint
  const top = lineTop ? 0 : dotY
  return (
    // o espaço depois do nó fica no corpo: a coluna da linha estica até o fim do nó (sem buraco)
    <View style={st.railNode}>
      <View style={st.railCol}>
        {lineTop || lineBottom ? (
          <View
            style={[
              st.railLine,
              lineBottom ? { top, bottom: 0 } : { top, height: Math.max(0, dotY - top) }
            ]}
          />
        ) : null}
        <View style={[st.railDot, { top: dotY - 3.5, backgroundColor: color }]} />
      </View>
      <View style={[st.railBody, { paddingBottom: gap }]}>{children}</View>
    </View>
  )
}

/** Agrupa os nós seguidos num trilho; o resto fica solto. `link`: ligação com as linhas vizinhas. */
function renderBlocks(items: Item[], link: RailLink | undefined, st: { railSeg: object }) {
  const out: ReactNode[] = []
  let run: Item[] = []
  const flush = (isLast: boolean) => {
    if (!run.length) return
    const isFirst = out.length === 0
    const up = isFirst && !!link?.up
    const down = isLast && !!link?.down
    const nodes = run
    out.push(
      <View key={`rail-${nodes[0].key}`} style={up ? undefined : st.railSeg}>
        <InRail.Provider value>
          {nodes.map((it, i) => {
            const first = i === 0
            const last = i === nodes.length - 1
            return (
              <RailNode
                key={it.key}
                tone={it.tone ?? 'faint'}
                dotY={it.dotY}
                lineTop={!first || up}
                lineBottom={!last || down}
                gap={last && down ? 16 : 4}
              >
                {it.el}
              </RailNode>
            )
          })}
        </InRail.Provider>
      </View>
    )
    run = []
  }
  for (const it of items) {
    if (RAIL_KINDS.has(it.kind)) run.push(it)
    else {
      flush(false)
      out.push(<View key={it.key}>{it.el}</View>)
    }
  }
  flush(true)
  return out
}

/**
 * Informações e opções de um passo de tool, no fim do passo aberto (no trilho não há hora à
 * esquerda): modelo · tokens · custo · tempo da resposta que fez a chamada, a hora e só Copiar
 * (o passo: nome, argumentos, resultado) e Apagar.
 */
function StepFooter({
  msg,
  call,
  result
}: {
  msg: StoredMessage
  call: { name: string; arguments: string }
  result?: StoredMessage
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const c = useRow()
  const out =
    result && result.message.role === 'tool' ? toolContentText(result.message.content) : ''
  const copy = `${call.name}\n\nArgumentos:\n${prettyJson(call.arguments)}${out ? `\n\nResultado:\n${out}` : ''}`
  const onDelete = c.live?.onDelete
  return (
    <View style={st.stepFoot} testID="step-footer">
      <UsageFooter msg={msg} />
      <MsgTime ts={msg.createdAt} />
      <CopyButton text={copy} label="" compact testID="step-copy" />
      {onDelete ? (
        <Pressable
          onPress={() => onDelete(msg)}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Apagar mensagem"
          testID="step-delete"
          style={({ pressed }) => [st.stepAction, pressed && { backgroundColor: colors.hover }]}
        >
          <Ionicons name="trash-outline" size={14} color={colors.danger} />
        </Pressable>
      ) : null}
    </View>
  )
}

function AssistantMessage({ msg, link }: { msg: StoredMessage; link?: RailLink }) {
  const st = useStyles()
  const { colors } = useTheme()
  const c = useRow()
  const shown = useMetaShown(msg.id)
  if (msg.message.role !== 'assistant') return null
  const m = msg.message
  const content = m.content ?? ''
  const reasoning = savedReasoningUi(msg)
  const items: Item[] = []
  if (reasoning)
    items.push({
      key: 'reasoning',
      kind: 'reasoning',
      el: <Reasoning ui={reasoning} text={m.reasoning ?? ''} />
    })
  const unheard = msg.meta.voice?.unheard
  if (content || unheard || msg.meta.interrupted)
    items.push({
      key: 'text',
      kind: 'text',
      el: (
        <View style={st.text}>
          {content ? (
            msg.meta.voice?.source === 'call' ? (
              // resposta falada na chamada: itálico (o texto é o que foi dito), tags de voz
              // esmaecidas e, enquanto é falada, o que ainda não tocou esmaecido (leitura ao vivo)
              <VoiceMarkdown
                text={content}
                sessionId={msg.sessionId}
                selectable={!c.live?.onLongPress}
              />
            ) : (
              <Markdown text={content} selectable={!c.live?.onLongPress} />
            )
          ) : null}
          {unheard ? (
            // barge-in no meio: o resto que você não ouviu fica legível, esmaecido, depois do marcador
            <View testID="voice-unheard">
              <View style={[st.interrupted, { marginTop: 4, marginBottom: 2 }]}>
                <Ionicons name="close" size={12} color={colors.subtle} />
                <Text style={st.interruptedText}>interrompido</Text>
              </View>
              <Markdown
                text={unheard}
                italic
                voiceTags
                dimFrom={0}
                selectable={!c.live?.onLongPress}
              />
            </View>
          ) : msg.meta.interrupted ? (
            <View style={st.interrupted}>
              <Ionicons name="close" size={12} color={colors.subtle} />
              <Text style={st.interruptedText}>Interrompida pelo usuário</Text>
            </View>
          ) : null}
        </View>
      )
    })
  if (nativeSearches(m.native).length)
    items.push({ key: 'search', kind: 'note', el: <ToolSearchChips native={m.native} /> })
  for (const tc of m.tool_calls ?? []) {
    const result = c.results.get(tc.id)
    if (tc.function.name === 'end_call') {
      items.push({
        key: tc.id,
        kind: 'note',
        el: <EndCallLine args={tc.function.arguments} result={result} />
      })
      continue
    }
    const live = toolLive(c, tc.id)
    const call = { id: tc.id, name: tc.function.name, arguments: tc.function.arguments }
    const tone = toolDotTone(result, live)
    items.push({
      key: tc.id,
      kind: 'tool',
      tone,
      // passo que pede algo: a moldura (4 de respiro + 1 de anel) desce o cabeçalho
      dotY: tone === 'warning' ? DOT_Y + 5 : DOT_Y,
      el: (
        <ToolCard
          call={call}
          result={result}
          subSession={c.childByToolCall.get(tc.id)}
          chatTitle={c.chatTitle}
          onOpenSession={c.onOpenSession}
          live={live}
          onSmartOverride={c.live?.onSmartOverride}
          meta={shown}
          footer={<StepFooter msg={msg} call={call} result={result} />}
        />
      )
    })
  }
  if (msg.meta.error)
    items.push({ key: 'error', kind: 'error', el: <ErrorRow text={msg.meta.error} /> })

  // rodapé (hora sempre à direita; informações e Copiar ao tocar na mensagem): logo depois do
  // texto — numa resposta só de passos ele não existe (as informações vão no passo aberto)
  const footer = (
    <View style={st.assistantFoot}>
      <Switcher msg={msg} />
      {shown ? <UsageFooter msg={msg} /> : <View style={{ flex: 1 }} />}
      {shown && content ? <CopyButton text={content} label="" compact /> : null}
      <VoiceBadge msg={msg} role="assistant" />
      <MsgTime ts={msg.createdAt} />
    </View>
  )
  let at = -1
  items.forEach((it, i) => {
    if (it.kind === 'text') at = i
  })
  const hasRail = items.some((it) => RAIL_KINDS.has(it.kind))
  if (at >= 0)
    items[at] = {
      ...items[at],
      el: (
        <>
          {items[at].el}
          {footer}
        </>
      )
    }
  else if (!hasRail) items.push({ key: 'foot', kind: 'note', el: footer })
  else if (c.siblings.get(msg.id)) {
    // só passos: o ‹ i/n › no último nó
    const last = items[items.length - 1]
    items[items.length - 1] = {
      ...last,
      el: (
        <>
          {last.el}
          <View style={st.railSwitch}>
            <Switcher msg={msg} />
          </View>
        </>
      )
    }
  }
  return (
    <View style={hasRail ? undefined : st.assistant} testID="msg-assistant">
      {renderBlocks(items, link, st)}
    </View>
  )
}

// ---------------- passos e marcadores ----------------

function summaryOf(text: string): string {
  const m = /<conversation_summary>\n?([\s\S]*?)\n?<\/conversation_summary>/.exec(text)
  return (m ? m[1] : text).trim()
}

function CompactionCard({ msg, stale }: { msg: StoredMessage; stale: boolean }) {
  const st = useStyles()
  const { colors } = useTheme()
  const shown = useMetaShown(msg.id)
  const [open, setOpen] = useState(false)
  const text = msg.message.role === 'user' ? contentText(msg.message.content) : ''
  const summary = summaryOf(text)
  const meta = msg.meta
  const cost = formatCost(meta.compactUsage?.cost)
  return (
    <View style={st.step} testID="compaction-card">
      <StepHead
        icon={<Ionicons name="layers-outline" size={16} color={colors.subtle} />}
        title="Resumo da conversa"
        summary={`· ${stale ? 'substituído por um mais recente' : 'início do histórico enviado'}`}
        right={shown ? <CopyButton text={summary} label="" compact /> : null}
      />
      <StepBody>
        <View style={!open && st.compClamp}>
          <Markdown text={summary} size={14} inStep />
        </View>
        <View style={st.compFoot}>
          <Pressable onPress={() => setOpen((o) => !o)} hitSlop={6}>
            <Text style={st.link}>{open ? 'Recolher' : 'Ver resumo completo'}</Text>
          </Pressable>
          {shown ? (
            <Text style={st.compMeta} numberOfLines={1}>
              {[
                meta.usageBefore != null &&
                  `${formatTokens(meta.usageBefore)} → ~${formatTokens(meta.contextEstimate)} tokens`,
                meta.model,
                cost,
                formatDuration(meta.durationMs)
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          ) : null}
        </View>
      </StepBody>
    </View>
  )
}

function ErrorMessage({ msg }: { msg: StoredMessage }) {
  const shown = useMetaShown(msg.id)
  const text = msg.meta.error ?? contentText(msg.message.content as never) ?? ''
  return (
    <View style={{ paddingVertical: 4 }}>
      <ErrorRow text={text || 'Erro'} />
      {shown ? <MsgTime ts={msg.createdAt} style={{ alignSelf: 'flex-end' }} /> : null}
    </View>
  )
}

/** Marcador de chamada: centralizado, 13 `subtle`, sem linhas laterais. */
function CallMarker({ msg }: { msg: StoredMessage }) {
  const st = useStyles()
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const mark = readVoiceCallMark(msg.meta.voiceCall)
  const label = callMarkLabel(mark, contentText(msg.message.content as never))
  const end = mark?.phase === 'end'
  const lines = end && mark ? callUsageLines(msg.meta.voiceCall!) : []
  return (
    <View style={st.marker} testID="call-marker">
      <Pressable style={st.markerRow} onPress={() => lines.length && setOpen((o) => !o)}>
        <Ionicons
          name={end ? 'call-outline' : 'call'}
          size={14}
          color={
            mark?.endedBy === 'error' ? colors.danger : end ? colors.subtle : colors.accentStrong
          }
        />
        <Text style={st.markerText} numberOfLines={2}>
          {label}
        </Text>
      </Pressable>
      {open ? (
        <View style={st.markerDetails}>
          {lines.map(([k, v]) => (
            <View key={k} style={{ flexDirection: 'row', gap: 10 }}>
              <Text style={[st.markerDetail, { width: 92 }]}>{k}</Text>
              <Text style={[st.markerDetail, { color: colors.muted, flex: 1 }]}>{v}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}

function CallbackCard({ msg }: { msg: StoredMessage }) {
  const st = useStyles()
  const { colors } = useTheme()
  const c = useRow()
  const shown = useMetaShown(msg.id)
  const [open, setOpen] = useState(false)
  const text = msg.message.role === 'user' ? contentText(msg.message.content) : ''
  const nl = text.indexOf('\n')
  const header = (nl === -1 ? text : text.slice(0, nl))
    .replace(/^\[|\]$/g, '')
    .replace(/ \(id [^)]+\)/, '')
  const body = nl === -1 ? '' : text.slice(nl + 1)
  const failed = / (falhou|foi cancelado|não concluiu)$/.test(header)
  const sub = msg.meta.subSessionId
  return (
    <View style={st.step} testID="subagent-callback">
      <StepHead
        open={open}
        onPress={() => setOpen((o) => !o)}
        icon={
          <Ionicons
            name="git-network-outline"
            size={16}
            color={failed ? colors.danger : colors.subtle}
          />
        }
        title={header}
        right={open || shown ? <MsgTime ts={msg.createdAt} /> : null}
      />
      {body || sub ? (
        <StepBody>
          {body ? (
            open ? (
              <Markdown text={body} size={14} inStep />
            ) : (
              <Text style={st.preview} numberOfLines={2}>
                {body}
              </Text>
            )
          ) : null}
          {sub ? (
            <Pressable onPress={() => c.onOpenSession(sub)} style={st.linkRow} hitSlop={6}>
              <Ionicons name="arrow-forward" size={14} color={colors.accentStrong} />
              <Text style={st.link}>Abrir subsessão</Text>
            </Pressable>
          ) : null}
        </StepBody>
      ) : null}
    </View>
  )
}

/**
 * Agendamento (1.15.0, roda no computador que executa o chat): disparo — título, execução e o texto
 * (lembrete + saída da tool) recolhido em 2 linhas — ou aviso de cancelamento com os ids.
 */
function ScheduleCard({ msg }: { msg: StoredMessage }) {
  const st = useStyles()
  const { colors } = useTheme()
  const shown = useMetaShown(msg.id)
  const [open, setOpen] = useState(false)
  const sm = msg.meta.schedule
  const text = msg.message.role === 'user' ? contentText(msg.message.content) : ''
  const nl = text.indexOf('\n')
  const body = nl === -1 ? '' : text.slice(nl + 1)
  const canceled = sm?.event === 'canceled'
  const failed = sm?.event === 'fire' && !!sm.tool && sm.tool.status !== 'ok'
  const title = canceled
    ? `${sm.items.length === 1 ? 'Agendamento cancelado' : 'Agendamentos cancelados'} — ${sm.items.map((i) => i.id).join(', ')}`
    : sm?.event === 'fire'
      ? `Agendamento · ${sm.title}${sm.everyMs || sm.run > 1 ? ` · execução ${sm.run}${sm.times ? ` de ${sm.times}` : ''}` : ''}`
      : (nl === -1 ? text : text.slice(0, nl)).replace(/^\[|\]$/g, '')
  const shownText = canceled ? (nl === -1 ? text : text).replace(/^\[|\]$/g, '') : body
  return (
    <View style={st.step} testID={canceled ? 'schedule-notice' : 'schedule-fire'}>
      <StepHead
        open={open}
        onPress={() => setOpen((o) => !o)}
        icon={
          <Ionicons
            name={canceled ? 'alarm-outline' : 'alarm'}
            size={16}
            color={canceled ? colors.warning : failed ? colors.danger : colors.subtle}
          />
        }
        title={title}
        right={open || shown ? <MsgTime ts={msg.createdAt} /> : null}
      />
      {shownText ? (
        <StepBody>
          <Text style={st.preview} numberOfLines={open ? undefined : 2}>
            {shownText}
          </Text>
        </StepBody>
      ) : null}
    </View>
  )
}

function ExtractionCard({ msg }: { msg: StoredMessage }) {
  const st = useStyles()
  const { colors } = useTheme()
  const shown = useMetaShown(msg.id)
  const [open, setOpen] = useState(false)
  const r = extractionOf(msg.meta)
  const counts = r
    ? [r.created && `+${r.created}`, r.updated && `~${r.updated}`, r.deleted && `−${r.deleted}`]
        .filter(Boolean)
        .join(' ')
    : ''
  return (
    <View style={st.step} testID="extraction-card">
      <StepHead
        open={open}
        onPress={() => setOpen((o) => !o)}
        icon={
          <Ionicons
            name="bookmarks-outline"
            size={16}
            color={r?.error ? colors.danger : colors.subtle}
          />
        }
        title={r?.error ? 'Extração de memórias falhou' : 'Memórias extraídas'}
        summary={counts ? `· ${counts}` : undefined}
        right={open || shown ? <MsgTime ts={msg.createdAt} /> : null}
      />
      {open && r ? (
        <StepBody>
          {r.error ? <Text style={st.errorInline}>{r.error}</Text> : null}
          {r.changes.length ? (
            r.changes.map((ch, i) => (
              <Text key={i} style={st.preview}>
                <Text style={{ color: colors.subtle }}>{CHANGE_LABEL[ch.op]}: </Text>
                {ch.title}
              </Text>
            ))
          ) : (
            <Text style={st.preview}>Nada novo para guardar.</Text>
          )}
          {r.model ? (
            <Text style={st.metaText}>
              {[r.model, formatCost(r.usage?.cost)].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
        </StepBody>
      ) : null}
    </View>
  )
}

function SyntheticMessage({ msg }: { msg: StoredMessage }) {
  const st = useStyles()
  const shown = useMetaShown(msg.id)
  const m = msg.message
  const text = m.role === 'assistant' ? (m.content ?? '') : contentText(m.content)
  const isToolResult = /^<tool_result/.test(text)
  return (
    <View style={st.synthetic} testID="msg-synthetic">
      <Text style={st.synthLabel}>
        {isToolResult ? 'Resultado de tool (texto)' : 'Mensagem do app'} ·{' '}
        <Text style={{ fontFamily: font.mono }}>{m.role}</Text>
      </Text>
      <Text style={st.synthText} numberOfLines={1}>
        {text}
      </Text>
      {shown ? <MsgTime ts={msg.createdAt} /> : null}
    </View>
  )
}

function OrphanTool({ msg }: { msg: StoredMessage }) {
  const st = useStyles()
  const text = msg.message.role === 'tool' ? toolContentText(msg.message.content) : ''
  return (
    <View style={st.step}>
      <MonoBlock label="Resultado de tool" text={text} />
    </View>
  )
}

function SystemMessage({ msg }: { msg: StoredMessage }) {
  const st = useStyles()
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const text = msg.message.role === 'system' ? contentText(msg.message.content) : ''
  return (
    <View style={st.step}>
      <StepHead
        open={open}
        onPress={() => setOpen((o) => !o)}
        icon={<Ionicons name="terminal-outline" size={16} color={colors.subtle} />}
        title="Prompt de sistema"
      />
      {open ? (
        <StepBody>
          <MonoBlock text={text} />
        </StepBody>
      ) : null}
    </View>
  )
}

// ---------------- ao vivo (controle remoto) ----------------

/** Agora (ms), atualizado a cada segundo enquanto `active` (o "Pensando… · N s"). */
function useSecondTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const tick = (): void => setNow(Date.now())
    const first = setTimeout(tick, 0)
    const t = setInterval(tick, 1000)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  }, [active])
  return now
}

function DraftReasoning({ text, ui }: { text: string; ui: DraftReasoningUi }) {
  const st = useStyles()
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  if (ui.empty) return <ReasoningOmitted ui={ui} live={ui.live} />
  const thinking = ui.live
  const tail = text.split('\n').filter(Boolean).slice(-3).join('\n')
  return (
    <View style={st.reasoning}>
      <StepHead
        open={open}
        onPress={() => setOpen((o) => !o)}
        hitSlop={6}
        testID="draft-reasoning-header"
        icon={
          thinking ? (
            <ActivityIndicator size={14} color={colors.subtle} />
          ) : (
            <Ionicons name="bulb-outline" size={16} color={colors.subtle} />
          )
        }
        title={ui.label}
        summary={reasonDetails(ui)}
      />
      {open || thinking ? (
        <StepBody testID="draft-reasoning">
          <Text style={st.reasonText} numberOfLines={open ? undefined : 3}>
            {open ? text : tail}
          </Text>
        </StepBody>
      ) : null}
    </View>
  )
}

/** A sessão está numa chamada de voz executada neste aparelho? (a resposta chegando é falada) */
function useInCall(sessionId: string): boolean {
  const f = useRow().voiceFollow
  return useSyncExternalStore(f ? f.subscribe : noSubscribe, () =>
    f ? f.get().sessionId === sessionId : false
  )
}

/** Resposta ao vivo do host: raciocínio, texto e tool calls atualizando no lugar (§11). */
export const DraftMessage = memo(function DraftMessage({
  draft,
  sessionId,
  clock,
  link
}: {
  draft: StreamDraft
  sessionId: string
  /** Relógio do raciocínio (espelho): "Pensando… · N s", também com o bloco sem texto. */
  clock?: ReasoningClock
  /** Ligação com o trilho das respostas gravadas logo acima. */
  link?: RailLink
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const c = useRow()
  const inCall = useInCall(sessionId)
  const content = draft.content
  // o relógio anda só enquanto pensa (o segundo a segundo do "Pensando… · N s")
  const now = useSecondTick(clock != null && draftThinking(draft, clock))
  const rsn = draftReasoningUi(draft, clock, now)
  // mesma ordem e mesmo trilho da resposta gravada (raciocínio · texto · tools)
  const items: Item[] = []
  if (rsn.show)
    items.push({
      key: 'reasoning',
      kind: 'reasoning',
      tone: rsn.live ? 'live' : 'faint',
      el: <DraftReasoning text={draft.reasoning} ui={rsn} />
    })
  if (content)
    items.push({
      key: 'text',
      kind: 'text',
      el: (
        <View style={st.text}>
          {inCall ? (
            // resposta da chamada ainda chegando: itálico + tags + leitura ao vivo
            <VoiceMarkdown text={content} sessionId={sessionId} selectable={false} />
          ) : (
            <Markdown text={content} selectable={false} />
          )}
        </View>
      )
    })
  draft.toolCalls.forEach((tc, i) => {
    const live = toolLive(c, tc.id) ?? { streaming: true }
    const tone = toolDotTone(undefined, live)
    items.push({
      key: tc.id || `i${i}`,
      kind: 'tool',
      tone,
      dotY: tone === 'warning' ? DOT_Y + 5 : DOT_Y,
      el: (
        <ToolCard call={{ id: tc.id, name: tc.name || '…', arguments: tc.arguments }} live={live} />
      )
    })
  })
  if (rsn.typing)
    items.push({
      key: 'typing',
      kind: 'note',
      el: (
        <View style={st.typing} testID="draft-typing">
          <ActivityIndicator size={14} color={colors.accentStrong} />
          <Text style={st.typingText}>Gerando resposta…</Text>
        </View>
      )
    })
  const hasRail = items.some((it) => RAIL_KINDS.has(it.kind))
  return (
    <View style={hasRail ? undefined : st.assistant} testID="msg-draft">
      {renderBlocks(items, link, st)}
    </View>
  )
})

function SendingRow({ text, files }: { text: string; files: number }) {
  const st = useStyles()
  const { colors } = useTheme()
  return (
    <View style={[st.userWrap, { opacity: 0.6 }]} testID="msg-sending">
      {text ? (
        <View style={st.bubble}>
          <Text style={st.bubbleText}>{text}</Text>
        </View>
      ) : null}
      <View style={st.bubbleFoot}>
        <ActivityIndicator size={12} color={colors.subtle} />
        <Text style={st.queued}>
          enviando…{files ? ` · ${files} ${files === 1 ? 'anexo' : 'anexos'}` : ''}
        </Text>
      </View>
    </View>
  )
}

function MessageBody({ msg, old, link }: { msg: StoredMessage; old: boolean; link?: RailLink }) {
  const c = useRow()
  const role = msg.message.role
  const kind = msg.meta.kind
  if (kind === 'memory-extraction') return <ExtractionCard msg={msg} />
  if (kind === 'compaction') return <CompactionCard msg={msg} stale={old} />
  if (kind === 'error') return <ErrorMessage msg={msg} />
  if (kind === 'voice-call') return <CallMarker msg={msg} />
  if (role === 'user' && kind === 'subagent-callback') return <CallbackCard msg={msg} />
  if (role === 'user' && kind === 'schedule') return <ScheduleCard msg={msg} />
  if (
    role === 'user' &&
    (kind === 'inter-chat' || kind === 'parent-message' || isSiblingKind(kind))
  )
    return <UserMessage msg={msg} />
  if (msg.meta.synthetic && role !== 'assistant') {
    if (role === 'tool' && c.results.get(msg.message.tool_call_id) === msg) return null
    return <SyntheticMessage msg={msg} />
  }
  if (role === 'user') return <UserMessage msg={msg} />
  if (role === 'assistant') return <AssistantMessage msg={msg} link={link} />
  if (role === 'tool') {
    if (c.results.get(msg.message.tool_call_id) === msg) return null
    return <OrphanTool msg={msg} />
  }
  return <SystemMessage msg={msg} />
}

/** Uma linha da lista (memo: só re-renderiza quando a mensagem/estado dela muda). */
export const MessageRow = memo(function MessageRow({
  row,
  onToggleOld,
  rail
}: {
  row: Row
  onToggleOld: () => void
  /** Ligação do trilho do agente com as linhas vizinhas (`railLinks` da lista). */
  rail?: RailLink
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const c = useRow()
  if (row.kind === 'draft')
    return (
      <View style={st.row}>
        <DraftMessage draft={row.draft} sessionId={row.sessionId} clock={row.clock} link={rail} />
      </View>
    )
  if (row.kind === 'sending')
    return (
      <View style={st.row}>
        <SendingRow text={row.text} files={row.files} />
      </View>
    )
  if (row.kind === 'divider')
    return (
      <View style={st.divider} testID="compaction-divider">
        <Ionicons name="layers-outline" size={14} color={colors.subtle} />
        <Text style={st.dividerText}>
          Conversa compactada · {row.count}{' '}
          {row.count === 1 ? 'mensagem resumida' : 'mensagens resumidas'}
        </Text>
        <Pressable onPress={onToggleOld} hitSlop={8}>
          <Text style={st.link}>{row.showOld ? 'Ocultar' : 'Mostrar'}</Text>
        </Pressable>
      </View>
    )
  const { msg } = row
  const info = row.switcherAbove ? c.siblings.get(msg.id) : undefined
  const onLong = c.live?.onLongPress
  const content = (
    <>
      {row.dayStart ? <DayPill label={dayLabel(msg.createdAt, c.now)} /> : null}
      {info ? (
        <View style={{ flexDirection: 'row', paddingTop: 4 }}>
          <BranchSwitcher info={info} onSelect={c.onSelectBranch} local={c.localOverride} />
        </View>
      ) : null}
      <MessageBody msg={msg} old={row.old} link={rail} />
    </>
  )
  // tocar mostra/esconde os metadados desta mensagem; o toque longo abre as ações
  if (onLong)
    return (
      <Pressable
        onPress={() => toggleMeta(msg.id)}
        onLongPress={() => onLong(msg)}
        delayLongPress={320}
        style={({ pressed }) => [st.row, row.old && st.old, pressed && st.rowPressed]}
        testID={`row-${msg.id}`}
      >
        {content}
      </Pressable>
    )
  return (
    <Pressable
      onPress={() => toggleMeta(msg.id)}
      // só o toque: os filhos continuam com a própria acessibilidade
      accessible={false}
      style={[st.row, row.old && st.old]}
    >
      {content}
    </Pressable>
  )
})

const useStyles = makeStyles((c) => ({
  row: { paddingHorizontal: 16 },
  rowPressed: { backgroundColor: c.hover },
  old: { opacity: 0.55 },
  italic: { fontStyle: 'italic' },
  // ---- usuário
  userWrap: { alignItems: 'flex-end', gap: 4, paddingVertical: 6 },
  bubble: {
    maxWidth: '85%',
    borderRadius: radius.xl,
    backgroundColor: c.bubble,
    paddingHorizontal: 14,
    paddingVertical: 10
  },
  bubbleOrigin: { backgroundColor: c.accentSoft },
  bubbleText: { color: c.onBubble, fontSize: 16, lineHeight: 24 },
  bubbleOriginText: { color: c.fg },
  bubbleFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 24,
    paddingRight: 4
  },
  origin: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '85%' },
  originText: { color: c.accentStrong, fontSize: 12, fontWeight: '500' },
  openFile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    maxWidth: '85%',
    paddingRight: 4
  },
  openFileLabel: { color: c.subtle, fontSize: 12, flexShrink: 0 },
  openFilePath: { flexShrink: 1, color: c.muted, fontSize: 12, fontFamily: font.mono },
  openFileLink: { textDecorationLine: 'underline' },
  sheetBlock: { paddingHorizontal: 8, paddingBottom: 8 },
  mention: {
    color: c.accentStrong,
    backgroundColor: c.accentSoft,
    fontFamily: font.mono,
    fontSize: 15
  },
  // dentro do balão: a cor do texto do balão (= `.user-bubble` do desktop)
  mentionOnBubble: { color: c.onBubble, backgroundColor: alpha(c.onBubble, 14) },
  queued: { color: c.subtle, fontSize: 12 },
  // ---- assistente
  assistant: { paddingBottom: 4 },
  text: { paddingTop: 6 },
  // ---- trilho (raciocínio e tools): coluna de 16 com a linha e a bolinha; corpo com 8 de recuo
  railSeg: { paddingTop: 6 },
  railNode: { flexDirection: 'row' },
  railCol: { width: 16 },
  railLine: { position: 'absolute', left: 7.5, width: 1, backgroundColor: c.borderStrong },
  railDot: { position: 'absolute', left: 4.5, width: 7, height: 7, borderRadius: 4 },
  railBody: { flex: 1, minWidth: 0, paddingLeft: 8 },
  railSwitch: { flexDirection: 'row', paddingTop: 2 },
  stepFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 28,
    marginTop: 2
  },
  stepAction: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center'
  },
  assistantFoot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 28,
    marginTop: 2
  },
  usage: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  usageText: {
    flex: 1,
    color: c.subtle,
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ['tabular-nums']
  },
  searchChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 },
  // Chip: pílula de 24, `hover`, 12, sem borda
  searchChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    height: 24,
    borderRadius: radius.pill,
    backgroundColor: c.hover,
    paddingHorizontal: 10
  },
  searchChipText: { color: c.subtle, fontSize: 12 },
  searchDetail: { color: c.subtle, fontSize: 13, lineHeight: 18, maxWidth: 320 },
  searchQuery: { fontFamily: font.mono, color: c.muted },
  reasoning: { marginBottom: 4 },
  reasonText: { color: c.subtle, fontSize: 14, lineHeight: 21 },
  interrupted: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    marginTop: 6,
    height: 24,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    backgroundColor: c.hover
  },
  interruptedText: { color: c.subtle, fontSize: 12 },
  error: {
    flexDirection: 'row',
    gap: 10,
    marginVertical: 6,
    borderRadius: radius.md,
    backgroundColor: c.dangerSoft,
    paddingHorizontal: 14,
    paddingVertical: 12
  },
  errorText: { flex: 1, color: c.fg, fontSize: 14, lineHeight: 20 },
  errorInline: { color: c.danger, fontSize: 14, lineHeight: 20 },
  // ---- passos (sem caixa)
  step: { marginVertical: 2 },
  preview: { color: c.muted, fontSize: 14, lineHeight: 20 },
  metaText: { color: c.subtle, fontSize: 12 },
  compClamp: { maxHeight: 132, overflow: 'hidden' },
  compFoot: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 24 },
  compMeta: { flex: 1, color: c.subtle, fontSize: 12, textAlign: 'right' },
  link: { color: c.accentStrong, fontSize: 13, fontWeight: '500' },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  // ---- marcadores de sistema: centralizados, 13 `subtle`, sem linhas laterais
  marker: { paddingTop: 8, paddingBottom: 12 },
  markerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 24,
    paddingHorizontal: 24
  },
  markerText: { flexShrink: 1, color: c.subtle, fontSize: 13, lineHeight: 18, textAlign: 'center' },
  markerDetails: { marginTop: 8, marginHorizontal: 24, gap: 4 },
  markerDetail: { color: c.subtle, fontSize: 12 },
  synthetic: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 28,
    paddingVertical: 4
  },
  synthLabel: { color: c.subtle, fontSize: 13, flexShrink: 0 },
  synthText: { flex: 1, color: c.faint, fontFamily: font.mono, fontSize: 12 },
  divider: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 16
  },
  dividerText: { color: c.subtle, fontSize: 13, flexShrink: 1, textAlign: 'center' },
  typing: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  typingText: { color: c.muted, fontSize: 14 }
}))
