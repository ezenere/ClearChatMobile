// Peças das telas de Configurações: tela com cabeçalho e voltar, rótulos de seção, seletor
// segmentado, área de texto longa, campo numérico e o seletor de ícone (personas e coleções).
import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { useState, type ReactNode } from 'react'
import { Pressable, Text, TextInput, View, type StyleProp, type ViewStyle } from 'react-native'
import { ChatAvatar, PRESET_ICONS } from '@/chat/ChatBits'
import { HelpButton } from '@/ui/Help'
import { Screen, ScreenHeader } from '@/ui/Screen'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

export function SettingsScreen({
  title,
  children,
  footer,
  right,
  help,
  testID,
  onBack
}: {
  title: string
  children: ReactNode
  footer?: ReactNode
  right?: ReactNode
  /** Introdução da página: (?) no cabeçalho (nunca um parágrafo solto no topo). */
  help?: ReactNode
  testID?: string
  /** Padrão: voltar na pilha. */
  onBack?: () => void
}) {
  const router = useRouter()
  const st = useStyles()
  const head =
    help && right ? (
      <View style={st.headRight}>
        <HelpButton title={title} size={20} testID={testID ? `${testID}-help` : undefined}>
          {help}
        </HelpButton>
        {right}
      </View>
    ) : help ? (
      <HelpButton title={title} size={20} testID={testID ? `${testID}-help` : undefined}>
        {help}
      </HelpButton>
    ) : (
      right
    )
  return (
    <Screen
      testID={testID}
      header={<ScreenHeader title={title} onBack={onBack ?? (() => router.back())} right={head} />}
      footer={footer}
      contentStyle={{ gap: spacing.md }}
    >
      {children}
    </Screen>
  )
}

/**
 * Texto curto sem ação (só aviso que não tem botão a que se prender). Explicação estática vai no
 * (?) — `HelpButton` —, fato da seleção vira `Chip` e aviso com ação mora no botão (variant warning).
 */
export function Note({
  children,
  style,
  testID
}: {
  children: ReactNode
  style?: StyleProp<ViewStyle>
  testID?: string
}) {
  const st = useStyles()
  return (
    <View style={style} testID={testID}>
      <Text style={st.note}>{children}</Text>
    </View>
  )
}

export function FieldLabel({
  children,
  right,
  help,
  chips,
  testID
}: {
  children: string
  right?: ReactNode
  /** Explicação da seção: (?) ao lado do rótulo. */
  help?: ReactNode
  /** Fatos curtos da seleção ao lado do rótulo. */
  chips?: ReactNode
  testID?: string
}) {
  const st = useStyles()
  return (
    <View style={st.labelRow}>
      <View style={st.labelLeft}>
        <Text style={st.label}>{children}</Text>
        {help ? (
          <HelpButton title={children} testID={testID ? `${testID}-help` : undefined}>
            {help}
          </HelpButton>
        ) : null}
        {chips}
      </View>
      {right}
    </View>
  )
}

/** Rótulo de subseção (menor que o FieldLabel), com (?) e chips opcionais. */
export function SubLabel({
  children,
  help,
  chips,
  testID
}: {
  children: string
  help?: ReactNode
  chips?: ReactNode
  testID?: string
}) {
  const st = useStyles()
  return (
    <View style={st.subRow} testID={testID}>
      <Text style={st.sub}>{children}</Text>
      {help ? (
        <HelpButton title={children} testID={testID ? `${testID}-help` : undefined}>
          {help}
        </HelpButton>
      ) : null}
      {chips}
    </View>
  )
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  testID
}: {
  options: { value: T; label: string; disabled?: boolean }[]
  value: T | null
  onChange: (v: T) => void
  testID?: string
}) {
  const st = useStyles()
  return (
    <View style={st.seg} testID={testID} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.value === value
        return (
          <Pressable
            key={o.value}
            onPress={() => !o.disabled && onChange(o.value)}
            style={[st.segItem, on && st.segOn, o.disabled && { opacity: 0.4 }]}
            accessibilityRole="radio"
            accessibilityState={{ checked: on, disabled: !!o.disabled }}
            accessibilityLabel={o.label}
            testID={testID ? `${testID}-${o.value}` : undefined}
          >
            <Text style={[st.segText, on && st.segTextOn]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        )
      })}
    </View>
  )
}

/** Área de texto longa (prompts). */
export function Multiline({
  value,
  onChangeText,
  placeholder,
  minHeight = 110,
  testID,
  onBlur,
  mono,
  editable = true
}: {
  value: string
  onChangeText: (v: string) => void
  placeholder?: string
  minHeight?: number
  testID?: string
  onBlur?: () => void
  mono?: boolean
  /** false = só leitura (esmaecido). */
  editable?: boolean
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const [focused, setFocused] = useState(false)
  return (
    <TextInput
      testID={testID}
      value={value}
      editable={editable}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={colors.faint}
      multiline
      textAlignVertical="top"
      autoCapitalize="sentences"
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false)
        onBlur?.()
      }}
      style={[
        st.multi,
        { minHeight },
        focused && { borderColor: colors.subtle },
        mono && { fontFamily: 'monospace', fontSize: 13 },
        !editable && { opacity: 0.55 }
      ]}
    />
  )
}

/** Número com faixa; vazio = `undefined` (padrão). Valida ao sair do campo. */
export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  int = true,
  placeholder = 'padrão',
  testID,
  suffix,
  help,
  disabled,
  trailing
}: {
  label: string
  value: number | null | undefined
  onChange: (v: number | undefined) => void
  min: number
  max: number
  int?: boolean
  placeholder?: string
  testID?: string
  suffix?: string
  /** O que o número faz / padrão: (?) ao lado do rótulo. */
  help?: ReactNode
  /** Campo esmaecido e sem edição (ex.: a chave da linha desligada). */
  disabled?: boolean
  /** Controle depois do campo (ex.: a chave que liga o que o número ajusta). */
  trailing?: ReactNode
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const [text, setText] = useState(value == null ? '' : String(value))
  const [seen, setSeen] = useState(value)
  if (value !== seen) {
    setSeen(value)
    setText(value == null ? '' : String(value))
  }
  const commit = () => {
    const t = text.trim().replace(',', '.')
    if (!t) return onChange(undefined)
    const n = Number(t)
    if (!Number.isFinite(n)) return setText(value == null ? '' : String(value))
    const v = Math.min(max, Math.max(min, int ? Math.round(n) : n))
    setText(String(v))
    onChange(v)
  }
  return (
    <View style={st.numRow}>
      <View style={st.numLabelBox}>
        <Text style={st.numLabelText}>{label}</Text>
        {help ? (
          <HelpButton title={label} testID={testID ? `${testID}-help` : undefined}>
            {help}
          </HelpButton>
        ) : null}
      </View>
      <TextInput
        testID={testID}
        value={text}
        onChangeText={setText}
        onBlur={commit}
        onSubmitEditing={commit}
        placeholder={placeholder}
        placeholderTextColor={colors.faint}
        keyboardType="decimal-pad"
        editable={!disabled}
        accessibilityState={{ disabled: !!disabled }}
        style={[st.numInput, disabled && st.numDisabled]}
      />
      {suffix ? <Text style={[st.numSuffix, disabled && st.numDisabled]}>{suffix}</Text> : null}
      {trailing}
    </View>
  )
}

const EMOJIS = ['🤖', '🧠', '🧐', '✍️', '💻', '🔬', '📚', '🌐', '⚖️', '🎨', '🛡️', '⚡']

/** Ícones de persona (os nomes lucide do desktop) + emojis. */
export function IconPicker({
  value,
  onChange,
  allowNone
}: {
  value: string | null
  onChange: (v: string | null) => void
  /** "Ícone da categoria" (coleções). */
  allowNone?: string
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const names = Object.keys(PRESET_ICONS)
  return (
    <View style={st.icons}>
      {allowNone ? (
        <Pressable
          onPress={() => onChange(null)}
          style={[st.iconCell, st.iconNone, !value && st.iconOn]}
          accessibilityLabel={allowNone}
        >
          <Ionicons name="close" size={18} color={colors.subtle} />
        </Pressable>
      ) : null}
      {[...names, ...EMOJIS].map((n) => (
        <Pressable
          key={n}
          onPress={() => onChange(n)}
          style={[st.iconCell, value === n && st.iconOn]}
          accessibilityLabel={`Ícone ${n}`}
          testID={`icon-${n}`}
        >
          <ChatAvatar icon={n} size={34} />
        </Pressable>
      ))}
    </View>
  )
}

/** Linha "título + detalhe + ações" usada nas listas (provedores, personas, dispositivos). */
export function Row({
  left,
  title,
  badge,
  subtitle,
  onPress,
  onLongPress,
  right,
  testID
}: {
  left?: ReactNode
  title: string
  badge?: string | null
  subtitle?: string | null
  onPress?: () => void
  onLongPress?: () => void
  right?: ReactNode
  testID?: string
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const body = (
    <>
      {left}
      <View style={{ flex: 1, gap: 2 }}>
        <View style={st.rowTitleLine}>
          <Text style={st.rowTitle} numberOfLines={1}>
            {title}
          </Text>
          {badge ? (
            <View style={st.badge}>
              <Text style={st.badgeText}>{badge}</Text>
            </View>
          ) : null}
        </View>
        {subtitle ? (
          <Text style={st.rowSub} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </>
  )
  if (!onPress)
    return (
      <View style={st.row} testID={testID}>
        {body}
      </View>
    )
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => [st.row, pressed && { backgroundColor: colors.hover }]}
    >
      {body}
    </Pressable>
  )
}

const useStyles = makeStyles((c, t) => ({
  note: { color: c.subtle, fontSize: 13, lineHeight: 18 },
  // rótulo → grupo: 8 (o gap da página é 12)
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: -4
  },
  labelLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    flexShrink: 1
  },
  headRight: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  subRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: -4,
    marginLeft: 4
  },
  sub: { color: c.muted, fontSize: 14 },
  // rótulo de seção: caixa normal, 13/500 subtle (DESIGN.md §5)
  label: {
    color: c.subtle,
    fontSize: 13,
    fontWeight: '500',
    marginLeft: 4,
    marginTop: spacing.md
  },
  seg: {
    flexDirection: 'row',
    borderRadius: radius.md,
    backgroundColor: c.hover,
    padding: 3,
    gap: 3
  },
  segItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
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
  multi: {
    color: c.fg,
    fontSize: 15,
    lineHeight: 21,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.control
  },
  numRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  numLabelBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  numLabelText: { flexShrink: 1, color: c.fg, fontSize: 16 },
  numInput: {
    width: 104,
    minHeight: 40,
    color: c.fg,
    fontSize: 15,
    textAlign: 'right',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: c.hover
  },
  numSuffix: { color: c.subtle, fontSize: 14 },
  // desabilitado: esmaece como os outros controles desabilitados (.42, = Switch)
  numDisabled: { opacity: 0.42 },
  icons: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  iconCell: { padding: 3, borderRadius: radius.md },
  iconNone: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center' },
  iconOn: { backgroundColor: c.accentSoft },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 56
  },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowTitle: { color: c.fg, fontSize: 16, fontWeight: '500', flexShrink: 1 },
  rowSub: { color: c.subtle, fontSize: 14, lineHeight: 19 },
  badge: {
    height: 22,
    justifyContent: 'center',
    paddingHorizontal: 8,
    borderRadius: radius.pill,
    backgroundColor: c.accentSoft
  },
  badgeText: { color: c.accentStrong, fontSize: 12, fontWeight: '500' }
}))
