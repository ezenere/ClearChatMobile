// Passo de uma tool call (como o do desktop, DESIGN.md §6 — sem caixa): chevron, ícone, nome, resumo
// dos argumentos e estado; toque abre argumentos + resultado (com copiar). Sempre à vista no corpo:
// negada (motivo), delegate_task (tarefa + abrir subsessão), send_to_chat, questionário (perguntas e
// respostas) e mídia devolvida (read_file de imagem/PDF). Só o passo que pede algo (aprovação,
// pergunta pendente) ganha a moldura de aviso. Somente leitura nesta fase.
// Protocolo 1.24.0: os nomes antigos `process_*` com o rótulo/ícone dos atuais e o `shell` em segundo
// plano com o selo "em segundo plano · pN" (+ o `wait_for`). 1.25.0: o delegate_task cujo subagente foi
// apagado mostra "Subagente apagado", sem o botão de abrir.
import Ionicons from '@expo/vector-icons/Ionicons'
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons'
import { memo, useContext, useEffect, useState, type ReactNode } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { toolContentText } from '@shared/attachments'
import { toolLabel } from '@/agent/toolLabels'
import type { AskUserRecord, ContentPart, Session, StoredMessage } from '@shared/types'
import { approvalOutcome, type ApprovalOutcome } from '@vendor/renderer/approvalOutcome'
import type { ToolRun } from '@/remote/mirror'
import type { IconName } from '@/ui/Button'
import { font, makeStyles, radius, useTheme, type Colors } from '@/ui/theme'
import { FileChip, ImageThumb } from './Attachments'
import {
  parseArgs,
  prettyJson,
  shellBackgroundLabel,
  shellBackgroundOf,
  toolDisplayName,
  toolIcon,
  toolSummary
} from './toolSummary'
import { Collapsible, MonoBlock, RailDot } from './ui'
import { useModelLabel } from './useModelLabel'

type Status = 'ok' | 'error' | 'denied' | 'cancelled' | 'pending'

// selo à direita: ok/erro não têm (a bolinha do trilho diz — = desktop, 2026-12-06)
function statusOf(
  c: Colors
): Record<Status, { label: string; color: string; icon: IconName | null } | null> {
  return {
    ok: null,
    error: null,
    denied: { label: 'negada', color: c.danger, icon: 'ban-outline' },
    cancelled: { label: 'interrompida', color: c.subtle, icon: 'ban-outline' },
    pending: { label: 'sem resultado', color: c.faint, icon: null }
  }
}

/**
 * Resumo do cabeçalho em mono só quando é o que se copia (comando, caminho, padrão, URL). Pelo nome
 * exibido: os antigos `process_*` entram como `shell`/`shell_*`.
 */
const MONO_SUMMARY = new Set([
  'shell',
  'bash',
  'shell_logs',
  'shell_stop',
  'read_file',
  'write_file',
  'edit_file',
  'list_dir',
  'search_files',
  'find_files',
  'present_file',
  'browse_url',
  'cancel_subagent'
])

const BY_TEXT: Record<string, string> = {
  lists: 'whitelist',
  smart: 'Smart-Approve',
  user: 'você',
  readonly: 'leitura (sempre liberada)',
  edits: 'aceitar edições na raiz',
  denied: 'você negou',
  blocked: 'blacklist'
}

function OutcomeDetails({ outcome }: { outcome: ApprovalOutcome }) {
  const st = useStyles()
  const { colors } = useTheme()
  const approved = outcome.kind === 'approved'
  const tone = approved ? colors.success : colors.danger
  return (
    <View style={st.outcome} testID="approval-details">
      <View style={st.row}>
        <Ionicons
          name={approved ? 'shield-checkmark-outline' : 'shield-outline'}
          size={14}
          color={tone}
        />
        <Text style={[st.outcomeTitle, { color: tone }]}>{outcome.title}</Text>
      </View>
      {outcome.reason ? <Text style={st.reason}>{outcome.reason}</Text> : null}
      {outcome.items.map((it, i) => (
        <View key={i} style={[st.row, { alignItems: 'flex-start' }]}>
          <Ionicons
            name={it.by === 'denied' || it.by === 'blocked' ? 'ban-outline' : 'checkmark'}
            size={12}
            color={it.by === 'denied' || it.by === 'blocked' ? colors.danger : colors.success}
            style={{ marginTop: 3 }}
          />
          <Text style={st.itemCode}>{it.text}</Text>
          <Text style={st.itemBy}>
            {BY_TEXT[it.by] ?? it.by}
            {it.detail ? (it.by === 'user' ? ` · ${it.detail}` : ` “${it.detail}”`) : ''}
          </Text>
        </View>
      ))}
      {outcome.protectedPath ? (
        <Text style={[st.reason, { color: colors.warning }]}>
          Perguntou porque toca um caminho protegido: {outcome.protectedPath}
        </Text>
      ) : null}
    </View>
  )
}

function AskUserBody({
  args,
  result
}: {
  args: Record<string, unknown> | null
  result?: StoredMessage
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const rec = result?.meta.askUser as AskUserRecord | undefined
  const raw = (Array.isArray(args?.questions) ? args.questions : []) as { title?: unknown }[]
  const titles = rec
    ? rec.questions
    : raw.map((q, i) => ({
        title: typeof q?.title === 'string' ? q.title : `Pergunta ${i + 1}`,
        options: []
      }))
  if (rec?.outcome === 'answered' && rec.answers)
    return (
      <View style={st.band} testID="ask-answers">
        {rec.questions.map((q, i) => {
          const a = rec.answers?.[i] ?? { selected: [] }
          return (
            <View key={i} style={{ gap: 6 }}>
              <Text style={st.q}>
                <Text style={st.qn}>{i + 1}. </Text>
                {q.title}
              </Text>
              <View style={st.answers}>
                {a.selected.map((n) => (
                  <View key={n} style={st.answer}>
                    <Text style={st.answerText}>{q.options[n]?.title ?? `opção ${n + 1}`}</Text>
                  </View>
                ))}
                {a.other ? (
                  <View style={st.answer}>
                    <Text style={st.answerText}>
                      <Text style={{ color: colors.subtle }}>Outro: </Text>
                      {a.other}
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>
          )
        })}
        {rec.notes?.length ? <Text style={st.reason}>{rec.notes.join(' ')}</Text> : null}
      </View>
    )
  if (!result)
    return (
      <View style={st.band}>
        {titles.map((q, i) => (
          <Text key={i} style={st.q}>
            <Text style={st.qn}>{i + 1}. </Text>
            {q.title}
          </Text>
        ))}
      </View>
    )
  return (
    <View style={st.band}>
      <Text style={st.reason}>
        Não respondido
        {rec?.outcome === 'app-closed' ? ' — o app foi fechado com o questionário aberto.' : '.'}
      </Text>
      {titles.map((q, i) => (
        <Text key={i} style={st.q}>
          <Text style={st.qn}>{i + 1}. </Text>
          {q.title}
        </Text>
      ))}
    </View>
  )
}

/** Estado ao vivo de uma tool call (controle remoto, §11). */
export interface ToolLive {
  run?: ToolRun
  awaiting?: 'approval' | 'question' | null
  /** Chamada ainda sendo gerada (rascunho do stream, sem execução). */
  streaming?: boolean
}

export const ToolCard = memo(function ToolCard({
  call,
  result,
  subSession,
  subGone = false,
  chatTitle,
  onOpenSession,
  live,
  onSmartOverride
}: {
  call: { id: string; name: string; arguments: string }
  result?: StoredMessage
  /** Subsessão criada por este delegate_task. */
  subSession?: Session
  /** O subagente deste delegate_task foi apagado (a sessão não existe mais, 1.25.0). */
  subGone?: boolean
  /** Título de outro chat (send_to_chat). */
  chatTitle?: (id: string) => string | null
  onOpenSession?: (sessionId: string) => void
  live?: ToolLive
  /** "Executar mesmo assim" depois de uma rejeição do Smart-Approve (comando smart_override). */
  onSmartOverride?: (messageId: string) => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const [overriding, setOverriding] = useState(false)
  const [details, setDetails] = useState(false)
  // o modelo do subagente pelo nome (1.21.0)
  const subModel = useModelLabel(subSession?.model, null, subSession?.providerId)
  const args = parseArgs(call.arguments)
  // nomes antigos (`search_tool` → `tool_search`, 1.12.0; process_* → shell/shell_*, 1.24.0) com o
  // rótulo/ícone do atual (= desktop); o resumo segue o nome gravado
  const name = toolDisplayName(call.name)
  const label = toolLabel(name)
  const isDelegate = name === 'delegate_task'
  const resultText =
    result && result.message.role === 'tool' ? toolContentText(result.message.content) : ''
  // shell que ficou em segundo plano (background, wait_for ou passou do timeout_ms): id e wait_for
  const job = live?.streaming ? null : shellBackgroundOf(call.name, args, resultText)
  const media: ContentPart[] =
    result && result.message.role === 'tool' && Array.isArray(result.message.content)
      ? result.message.content.filter((p) => p._attachment)
      : []
  const status: Status = result ? (result.meta.toolStatus ?? 'ok') : 'pending'
  const outcome = result ? approvalOutcome(result.meta) : null
  let sum = toolSummary(call.name, args)
  const targetId =
    name === 'send_to_chat'
      ? (result?.meta.targetChatId ?? (typeof args?.chat_id === 'string' ? args.chat_id : ''))
      : ''
  const target = targetId ? chatTitle?.(targetId) : null
  if (target)
    sum = [`→ ${target}`, args?.wait_for_reply === true && 'aguarda resposta']
      .filter(Boolean)
      .join(' · ')
  const subId = result?.meta.subSessionId ?? subSession?.id
  const S = statusOf(colors)[status]
  // tool aprovada: tocar na bolinha do trilho abre/fecha os detalhes da aprovação (= desktop)
  const setDot = useContext(RailDot)
  const approvedTitle = outcome?.kind === 'approved' ? outcome.title : null
  useEffect(() => {
    if (!setDot) return
    setDot(
      approvedTitle
        ? {
            label: `${approvedTitle} — detalhes da aprovação`,
            onPress: () => setDetails((d) => !d)
          }
        : null
    )
    return () => setDot(null)
  }, [setDot, approvedTitle])

  const smart = result?.meta.smartApprove
  const liveChip =
    !result && live?.awaiting === 'approval'
      ? {
          text: 'aguardando aprovação',
          color: colors.warning,
          spin: false,
          icon: 'hand-left-outline' as IconName
        }
      : !result && live?.awaiting === 'question'
        ? {
            text: 'aguardando resposta',
            color: colors.accentStrong,
            spin: false,
            icon: 'help-circle-outline' as IconName
          }
        : null
  // estados de rotina só com ícone + spinner (= desktop): gerando (cérebro, cinza), Smart-Approve
  // (escudo com check, roxo), executando (engrenagem, cinza)
  const busy: { text: string; color: string; icon: 'brain' | 'shield-check' | 'cog' } | null =
    result || liveChip
      ? null
      : live?.run?.judging
        ? { text: 'Smart-Approve avaliando', color: colors.accentStrong, icon: 'shield-check' }
        : live?.run?.running
          ? { text: 'executando', color: colors.subtle, icon: 'cog' }
          : live?.streaming
            ? { text: 'gerando', color: colors.subtle, icon: 'brain' }
            : null
  const chip = busy ? (
    <View
      style={st.chip}
      testID="tool-live-status"
      accessible
      accessibilityRole="image"
      accessibilityLabel={busy.text}
    >
      <MaterialCommunityIcons name={busy.icon} size={14} color={busy.color} />
      <ActivityIndicator size={12} color={busy.color} />
    </View>
  ) : liveChip ? (
    <View style={st.chip} testID="tool-live-status">
      {liveChip.spin ? (
        <ActivityIndicator size={12} color={liveChip.color} />
      ) : liveChip.icon ? (
        <Ionicons name={liveChip.icon} size={14} color={liveChip.color} />
      ) : null}
      <Text style={[st.chipText, { color: liveChip.color }]}>{liveChip.text}</Text>
    </View>
  ) : S ? (
    <Pressable
      disabled={!outcome}
      onPress={() => setDetails((d) => !d)}
      hitSlop={6}
      style={st.chip}
      testID="tool-status"
      accessibilityLabel={outcome ? `${outcome.title} — detalhes` : S.label}
    >
      {S.icon ? <Ionicons name={S.icon} size={14} color={S.color} /> : null}
      <Text style={[st.chipText, { color: S.color }]}>{S.label}</Text>
    </Pressable>
  ) : null

  // corpo do passo, sempre à vista (recuado, com a linha à esquerda): negada, tarefa do
  // subagente, mensagem entre chats, questionário, mídia — os argumentos/resultado entram ao abrir
  const body: ReactNode[] = []
  if (smart?.decision === 'reject' && result)
    body.push(
      <View key="smart" style={st.smart} testID="smart-reject">
        <Ionicons name="shield-outline" size={14} color={colors.danger} />
        <Text style={st.smartText} numberOfLines={3}>
          Negado pelo Smart-Approve{smart.reason ? ` — ${smart.reason}` : ''}
        </Text>
        {smart.overridden ? (
          <Text style={st.smartDone}>Liberado · o agente pode repetir uma vez</Text>
        ) : onSmartOverride ? (
          <Pressable
            testID="smart-override"
            disabled={overriding}
            onPress={() => {
              setOverriding(true)
              onSmartOverride(result.id)
              setTimeout(() => setOverriding(false), 4000)
            }}
            style={({ pressed }) => [
              st.smallBtn,
              pressed && { backgroundColor: colors.active, transform: [{ scale: 0.97 }] }
            ]}
          >
            {overriding ? (
              <ActivityIndicator size={14} color={colors.fg} />
            ) : (
              <Text style={st.smallBtnText}>Executar mesmo assim</Text>
            )}
          </Pressable>
        ) : null}
      </View>
    )
  if (outcome?.kind === 'denied')
    body.push(
      <Pressable
        key="denied"
        onPress={() => setDetails((d) => !d)}
        style={st.denied}
        testID="tool-denied"
      >
        <Ionicons name="ban-outline" size={14} color={colors.danger} />
        <Text style={st.deniedText} numberOfLines={details ? undefined : 1}>
          {outcome.title}
          {outcome.reason ? ` — ${outcome.reason}` : ''}
        </Text>
      </Pressable>
    )
  if (details && outcome) body.push(<OutcomeDetails key="details" outcome={outcome} />)
  if (isDelegate)
    body.push(
      <View key="delegate" style={st.band}>
        <Text style={st.task} numberOfLines={3}>
          {typeof args?.task === 'string' ? args.task : ''}
        </Text>
        <View style={st.row}>
          {result?.meta.background === true || args?.background === true ? (
            <View style={st.bg}>
              <Text style={st.bgText}>em segundo plano</Text>
            </View>
          ) : null}
          {subModel ? (
            <Text style={st.model} numberOfLines={1}>
              {subModel}
            </Text>
          ) : (
            <View style={{ flex: 1 }} />
          )}
          {subGone ? (
            <Text style={st.gone} testID="sub-gone">
              Subagente apagado
            </Text>
          ) : subId && onOpenSession ? (
            <Pressable
              onPress={() => onOpenSession(subId)}
              style={({ pressed }) => [
                st.smallBtn,
                pressed && { backgroundColor: colors.active, transform: [{ scale: 0.97 }] }
              ]}
              testID="open-subsession"
            >
              <Ionicons name="arrow-forward" size={16} color={colors.fg} />
              <Text style={st.smallBtnText}>Abrir subsessão</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    )
  if (job)
    body.push(
      <View key="job" style={st.job} testID="shell-job">
        <View style={st.bg}>
          <Text style={st.bgText} testID="shell-job-label">
            {shellBackgroundLabel(job.id)}
          </Text>
        </View>
        {job.waitFor ? (
          <Text style={st.jobWait} numberOfLines={1}>
            aguarda <Text style={st.jobRe}>/{job.waitFor}/</Text>
          </Text>
        ) : null}
      </View>
    )
  if (name === 'send_to_chat')
    body.push(
      <View key="send" style={st.band}>
        <Text style={st.task} numberOfLines={3}>
          {typeof args?.message === 'string' ? args.message : ''}
        </Text>
        {args?.wait_for_reply === true && status === 'ok' ? (
          <Text style={st.reply} numberOfLines={5}>
            {resultText.replace(/^Resposta do chat [^\n]*:\n\n/, '')}
          </Text>
        ) : null}
      </View>
    )
  if (name === 'ask_user') body.push(<AskUserBody key="ask" args={args} result={result} />)
  if (media.length)
    body.push(
      <View key="media" style={st.media}>
        {media.map((p, i) => {
          const m = p._attachment!
          return m.kind === 'image' ? (
            <ImageThumb key={i} file={m.file} name={m.name} mime={m.mime} size={m.size} />
          ) : (
            <FileChip key={i} meta={m} />
          )
        })}
      </View>
    )

  return (
    <Collapsible
      testID={isDelegate ? 'delegate-card' : 'tool-card'}
      icon={toolIcon(name)}
      title={label}
      summary={sum}
      mono={MONO_SUMMARY.has(name)}
      open={open}
      onToggle={() => setOpen((o) => !o)}
      // só o passo que PEDE algo (aprovação, pergunta pendente) tem moldura
      tone={
        !result && live?.awaiting
          ? 'warning'
          : status === 'error' && isDelegate
            ? 'danger'
            : undefined
      }
      right={chip ? <View style={st.right}>{chip}</View> : undefined}
      below={body.length ? body : undefined}
    >
      <MonoBlock label="Argumentos" text={prettyJson(call.arguments)} testID="tool-args" />
      {!result && live?.run?.output ? (
        <MonoBlock label="Saída ao vivo" text={live.run.output} testID="tool-live-output" />
      ) : null}
      {result ? (
        <MonoBlock
          label={`Resultado · ${resultText.length.toLocaleString('pt-BR')} caracteres`}
          text={resultText}
          testID="tool-result"
        />
      ) : live?.run || live?.awaiting ? null : (
        <Text style={st.reason}>Sem resultado registrado.</Text>
      )}
    </Collapsible>
  )
})

/** `end_call` (chamada de voz encerrada pelo agente): linha compacta, sem passo. */
export function EndCallLine({ args, result }: { args: string; result?: StoredMessage }) {
  const st = useStyles()
  const { colors } = useTheme()
  const a = parseArgs(args)
  const reason = typeof a?.reason === 'string' ? a.reason.trim() : ''
  const failed = !!result && result.meta.toolStatus !== 'ok'
  return (
    <View style={[st.row, { marginTop: 6 }]} testID="end-call-line">
      <Ionicons name="call-outline" size={14} color={colors.subtle} />
      <Text style={st.endCall} numberOfLines={1}>
        {failed
          ? 'Encerrar chamada: não executado'
          : result
            ? 'Chamada encerrada pelo agente'
            : 'Encerrando a chamada…'}
        {reason ? <Text style={{ color: colors.faint }}> · {reason}</Text> : null}
      </Text>
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  smart: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  smartText: { flex: 1, minWidth: 160, color: c.muted, fontSize: 14, lineHeight: 20 },
  smartDone: { color: c.subtle, fontSize: 12 },
  // = Button sm secondary (36, raio 10, `hover`, 14/500 `fg`)
  smallBtn: {
    height: 36,
    minWidth: 60,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: c.hover
  },
  smallBtnText: { color: c.fg, fontSize: 14, fontWeight: '500' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 2 },
  chipText: { fontSize: 12 },
  band: { gap: 8 },
  media: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  task: { color: c.muted, fontSize: 14, lineHeight: 20 },
  reply: {
    color: c.fg,
    fontSize: 14,
    lineHeight: 20,
    backgroundColor: c.control,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingVertical: 8
  },
  model: { flex: 1, color: c.faint, fontSize: 12 },
  // Chip (pílula de 24, fundo suave do tom, 12/500)
  bg: {
    height: 24,
    justifyContent: 'center',
    backgroundColor: c.accentSoft,
    borderRadius: radius.pill,
    paddingHorizontal: 10
  },
  bgText: { color: c.accentStrong, fontSize: 12, fontWeight: '500' },
  gone: { flexShrink: 0, color: c.faint, fontSize: 12 },
  // shell em segundo plano: o selo e o `wait_for` (12 `subtle`, o padrão em mono `muted`)
  job: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, minHeight: 28 },
  jobWait: { flexShrink: 1, color: c.subtle, fontSize: 12 },
  jobRe: { color: c.muted, fontFamily: font.mono },
  denied: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 24 },
  deniedText: { flex: 1, color: c.danger, fontSize: 14, lineHeight: 20 },
  outcome: { gap: 6 },
  outcomeTitle: { fontSize: 14, fontWeight: '500' },
  reason: { color: c.subtle, fontSize: 13, lineHeight: 18 },
  itemCode: { flex: 1, color: c.muted, fontFamily: font.mono, fontSize: 12.5, lineHeight: 18 },
  itemBy: { color: c.subtle, fontSize: 12, lineHeight: 18, maxWidth: '40%' },
  q: { color: c.muted, fontSize: 14, lineHeight: 20 },
  qn: { color: c.faint },
  answers: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingLeft: 16 },
  answer: {
    minHeight: 24,
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: c.hover,
    paddingHorizontal: 10,
    paddingVertical: 3
  },
  answerText: { color: c.fg, fontSize: 13, lineHeight: 18 },
  endCall: { flex: 1, color: c.subtle, fontSize: 13, fontStyle: 'italic' }
}))
