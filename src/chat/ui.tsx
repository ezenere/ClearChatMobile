// Peças pequenas da conversa (DESIGN.md §6): copiar, hora, separador de dia, seletor de versão
// ‹ i/n ›, o PASSO recolhível (sem caixa: cabeçalho de 36 px + corpo recuado com uma linha de 1 px à
// esquerda; só o passo que pede algo tem moldura de aviso) e o bloco monoespaçado com "mostrar tudo".
import Ionicons from '@expo/vector-icons/Ionicons'
import * as Clipboard from 'expo-clipboard'
import { createContext, memo, useContext, useState, type ReactNode } from 'react'
import {
  Pressable,
  ScrollView,
  Text,
  View,
  type AccessibilityRole,
  type AccessibilityState,
  type StyleProp,
  type ViewStyle
} from 'react-native'
import type { SiblingInfo } from '@shared/branches'
import { formatTime } from '@vendor/renderer/dates'
import type { IconName } from '@/ui/Button'
import { alpha, font, makeStyles, radius, useTheme } from '@/ui/theme'

export function CopyButton({
  text,
  label = 'Copiar',
  compact,
  testID
}: {
  text: string
  label?: string
  compact?: boolean
  testID?: string
}) {
  const s = useStyles()
  const { colors } = useTheme()
  const [done, setDone] = useState(false)
  return (
    <Pressable
      testID={testID}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={done ? 'Copiado' : label || 'Copiar'}
      onPress={() => {
        void Clipboard.setStringAsync(text).then(() => {
          setDone(true)
          setTimeout(() => setDone(false), 1400)
        })
      }}
      style={({ pressed }) => [
        s.copy,
        compact && s.copyCompact,
        pressed && { backgroundColor: colors.hover }
      ]}
    >
      <Ionicons
        name={done ? 'checkmark' : 'copy-outline'}
        size={14}
        color={done ? colors.success : colors.subtle}
      />
      {!compact ? <Text style={s.copyText}>{done ? 'Copiado' : label}</Text> : null}
    </Pressable>
  )
}

export function MsgTime({ ts, style }: { ts: number; style?: StyleProp<ViewStyle> }) {
  const s = useStyles()
  return (
    <View style={style}>
      <Text style={s.time}>{formatTime(ts)}</Text>
    </View>
  )
}

/** Separador de dia: centralizado, 13 `subtle`, sem linhas laterais. */
export function DayPill({ label }: { label: string }) {
  const s = useStyles()
  return (
    <View style={s.dayRow} testID="day-separator">
      <Text style={s.dayText}>{label}</Text>
    </View>
  )
}

/** ‹ i/n › — troca a versão mostrada (só na tela nesta fase). */
export const BranchSwitcher = memo(function BranchSwitcher({
  info,
  onSelect,
  local
}: {
  info: SiblingInfo
  onSelect: (id: string) => void
  /** A tela está numa versão escolhida aqui (não sincronizada). */
  local?: boolean
}) {
  const s = useStyles()
  const { colors } = useTheme()
  const btn = (id: string | null, icon: IconName, label: string, testID: string) => (
    <Pressable
      testID={testID}
      disabled={!id}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => id && onSelect(id)}
      style={({ pressed }) => [
        s.branchBtn,
        pressed && { backgroundColor: colors.hover },
        !id && { opacity: 0.35 }
      ]}
    >
      <Ionicons name={icon} size={16} color={colors.subtle} />
    </Pressable>
  )
  return (
    <View
      style={s.branch}
      testID="branch-switcher"
      accessibilityLabel={`Versão ${info.index + 1} de ${info.count}`}
    >
      {btn(info.prevId, 'chevron-back', 'Versão anterior', 'branch-prev')}
      <Text style={[s.branchText, local && { color: colors.accentStrong }]} testID="branch-label">
        {info.index + 1}/{info.count}
      </Text>
      {btn(info.nextId, 'chevron-forward', 'Próxima versão', 'branch-next')}
    </View>
  )
})

// ---------------- passos ----------------

/**
 * O passo está num nó do trilho do agente (MessageRow → `RailNode`): sem margem própria, sem chevron
 * (a bolinha e o ícone bastam; tocar abre — o pressionado indica) e o corpo aberto sem a linha
 * lateral — a linha do trilho segue ao lado dele (DESIGN.md §6 "Trilho").
 */
export const InRail = createContext(false)

/** Toque na bolinha do nó (ex.: abrir os detalhes da aprovação de uma tool aprovada). */
export type RailDotAction = { label: string; onPress: () => void }

/**
 * O passo dentro de um nó registra aqui o que tocar na bolinha faz (`null` = bolinha só de estado).
 * A bolinha fica no `RailNode` (dentro dos limites dele — no Android um toque fora do pai não chega).
 */
export const RailDot = createContext<((action: RailDotAction | null) => void) | null>(null)

/**
 * Cabeçalho de um passo (DESIGN §6): 36 px, chevron 14 que gira (`open` indefinido = sem chevron),
 * ícone 16, nome 14/500 `fg`, resumo 14 `subtle` (mono só no comando), estado à direita;
 * pressionado `hover` raio 8. Sem `onPress` = cabeçalho fixo (sem toque).
 */
export function StepHead({
  open,
  onPress,
  icon,
  title,
  summary,
  mono,
  right,
  testID,
  hitSlop,
  accessibilityRole,
  accessibilityState,
  accessibilityLabel
}: {
  open?: boolean
  onPress?: () => void
  icon: ReactNode
  title: ReactNode
  summary?: ReactNode
  /** Resumo monoespaçado (comando, caminho, padrão). */
  mono?: boolean
  right?: ReactNode
  testID?: string
  hitSlop?: number
  accessibilityRole?: AccessibilityRole
  accessibilityState?: AccessibilityState
  accessibilityLabel?: string
}) {
  const s = useStyles()
  const { colors } = useTheme()
  const rail = useContext(InRail)
  const inner = (
    <>
      {open !== undefined && !rail ? (
        <Ionicons
          name="chevron-forward"
          size={14}
          color={colors.faint}
          style={{ transform: [{ rotate: open ? '90deg' : '0deg' }] }}
        />
      ) : null}
      {icon}
      <Text style={[s.stepName, !summary && s.stepNameFill]} numberOfLines={1}>
        {title}
      </Text>
      {summary ? (
        <Text style={[s.stepSum, mono && s.stepSumMono]} numberOfLines={1}>
          {summary}
        </Text>
      ) : null}
      {right}
    </>
  )
  if (!onPress)
    return (
      <View style={s.stepHead} testID={testID}>
        {inner}
      </View>
    )
  return (
    <Pressable
      onPress={onPress}
      hitSlop={hitSlop}
      testID={testID}
      accessibilityRole={accessibilityRole}
      accessibilityState={accessibilityState}
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [s.stepHead, pressed && { backgroundColor: colors.hover }]}
    >
      {inner}
    </Pressable>
  )
}

/** Corpo de um passo: recuado sob o chevron, com a linha de 1 px `border` à esquerda. */
export function StepBody({
  children,
  framed,
  testID
}: {
  children: ReactNode
  /** Dentro da moldura de aviso: sem a linha lateral (nada repete borda). */
  framed?: boolean
  testID?: string
}) {
  const s = useStyles()
  const rail = useContext(InRail)
  return (
    <View style={[s.stepBody, rail && s.stepBodyRail, framed && s.stepBodyFramed]} testID={testID}>
      {children}
    </View>
  )
}

/**
 * Passo recolhível (tool, subagente, memória, pergunta…): sem caixa. `tone="warning"` = o passo
 * PEDE algo (aprovação, pergunta pendente): a única moldura — fundo de aviso 8% + anel 30%, raio 16.
 * `tone="danger"`/`"accent"` só tingem o ícone.
 */
export function Collapsible({
  icon,
  iconColor,
  title,
  summary,
  mono,
  right,
  children,
  open,
  onToggle,
  tone,
  below,
  testID
}: {
  icon: IconName
  iconColor?: string
  title: string
  summary?: string
  /** Resumo monoespaçado (comando, caminho). */
  mono?: boolean
  right?: ReactNode
  children?: ReactNode
  open: boolean
  onToggle: () => void
  tone?: 'warning' | 'danger' | 'accent'
  /** Sempre visível sob o cabeçalho (ex.: linha de negada, tarefa do delegate). */
  below?: ReactNode
  testID?: string
}) {
  const s = useStyles()
  const { colors } = useTheme()
  const asking = tone === 'warning'
  const ic =
    iconColor ??
    (tone === 'danger' ? colors.danger : tone === 'accent' ? colors.accentStrong : colors.subtle)
  const hasBody = !!below || (open && children != null)
  const rail = useContext(InRail)
  return (
    <View style={[s.step, asking && s.stepAsk, rail && s.stepRail]} testID={testID}>
      <StepHead
        open={open}
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={title}
        icon={<Ionicons name={icon} size={16} color={ic} />}
        title={title}
        summary={summary}
        mono={mono}
        right={right}
      />
      {hasBody ? (
        <StepBody framed={asking}>
          {below}
          {open ? children : null}
        </StepBody>
      ) : null}
    </View>
  )
}

const MAX_CHARS = 6000

/**
 * Bloco monoespaçado (argumentos, resultados): rótulo 12 `subtle` + Copiar e um bloco de um tom só
 * (`control`, raio 12, sem borda; mono 12.5/18, até 220 px, rola). `tone="hover"` = sobre folha de
 * baixo/diálogo (`elevated`), onde `control` some. "Mostrar tudo" para textos longos.
 */
export function MonoBlock({
  label,
  text,
  wrap = true,
  tone = 'control',
  testID
}: {
  label?: string
  text: string
  /** false = linhas longas rolam na horizontal (código). */
  wrap?: boolean
  tone?: 'control' | 'hover'
  testID?: string
}) {
  const s = useStyles()
  const [all, setAll] = useState(false)
  const long = text.length > MAX_CHARS
  const shown = long && !all ? `${text.slice(0, MAX_CHARS)}\n…` : text
  const body = (
    <Text style={s.mono} selectable>
      {shown || <Text style={s.empty}>(vazio)</Text>}
    </Text>
  )
  return (
    <View style={s.section} testID={testID}>
      {label ? (
        <View style={s.sectionHead}>
          <Text style={s.sectionLabel} numberOfLines={1}>
            {label}
          </Text>
          <CopyButton text={text} />
        </View>
      ) : null}
      <ScrollView
        style={[s.pre, tone === 'hover' && s.preHover]}
        contentContainerStyle={s.preContent}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
      >
        {wrap ? (
          body
        ) : (
          <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
            {body}
          </ScrollView>
        )}
      </ScrollView>
      {long ? (
        <Pressable onPress={() => setAll((a) => !a)} hitSlop={6}>
          <Text style={s.more}>
            {all
              ? 'Mostrar menos'
              : `Mostrar tudo (${text.length.toLocaleString('pt-BR')} caracteres)`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  copy: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 8,
    borderRadius: radius.sm
  },
  copyCompact: { width: 28, paddingHorizontal: 0, justifyContent: 'center' },
  copyText: { color: c.subtle, fontSize: 12 },
  time: { color: c.subtle, fontSize: 12, fontVariant: ['tabular-nums'] },
  dayRow: {
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    marginBottom: 12
  },
  dayText: { color: c.subtle, fontSize: 13 },
  branch: { flexDirection: 'row', alignItems: 'center', gap: 1 },
  branchBtn: {
    width: 28,
    height: 28,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center'
  },
  branchText: {
    color: c.subtle,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
    minWidth: 28,
    textAlign: 'center'
  },
  // passo: sem caixa; o cabeçalho avança 8 px na margem para o ícone alinhar com o texto
  step: { marginVertical: 2 },
  stepAsk: {
    marginVertical: 6,
    marginHorizontal: -8,
    padding: 4,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: alpha(c.warning, 30),
    backgroundColor: alpha(c.warning, 8)
  },
  stepHead: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: -8,
    paddingHorizontal: 8,
    borderRadius: radius.sm
  },
  stepName: {
    color: c.fg,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500',
    flexShrink: 0,
    maxWidth: '60%'
  },
  stepNameFill: { flex: 1, flexShrink: 1, maxWidth: undefined },
  stepSum: { flex: 1, color: c.subtle, fontSize: 14, lineHeight: 20 },
  stepSumMono: { fontFamily: font.mono, fontSize: 13 },
  stepBody: {
    gap: 8,
    marginTop: 2,
    marginBottom: 6,
    marginLeft: 7,
    paddingLeft: 12,
    paddingVertical: 4,
    borderLeftWidth: 1,
    borderLeftColor: c.border
  },
  // no trilho: alinhado com o ícone do cabeçalho, sem a linha lateral (a do trilho basta)
  stepBodyRail: { marginLeft: 0, paddingLeft: 0, borderLeftWidth: 0 },
  // no trilho: sem a margem própria (o espaço entre nós é do trilho) e a moldura sem sangrar à esquerda
  stepRail: { marginVertical: 0, marginHorizontal: 0 },
  stepBodyFramed: {
    marginTop: 0,
    marginBottom: 0,
    marginLeft: 0,
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 6,
    borderLeftWidth: 0
  },
  section: { gap: 4 },
  sectionHead: {
    minHeight: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between'
  },
  sectionLabel: { color: c.subtle, fontSize: 12, flex: 1 },
  pre: { maxHeight: 220, backgroundColor: c.control, borderRadius: radius.md },
  preHover: { backgroundColor: c.hover },
  preContent: { paddingHorizontal: 12, paddingVertical: 8 },
  mono: { color: c.muted, fontFamily: font.mono, fontSize: 12.5, lineHeight: 18 },
  empty: { color: c.faint, fontStyle: 'italic' },
  more: { color: c.accentStrong, fontSize: 13, fontWeight: '500', paddingTop: 2 }
}))
