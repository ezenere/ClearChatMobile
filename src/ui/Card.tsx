// Cartões (grupos), linhas de lista, banner de aviso, interruptor, carregando, selo e a marca.
// Visual: DESIGN.md §5 — grupos `surface` raio 16 sem borda, linhas de 52+, tiles de ícone neutros,
// alertas sem borda.
import Ionicons from '@expo/vector-icons/Ionicons'
import { Image } from 'expo-image'
import type { ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle
} from 'react-native'
import LOGO from '../../assets/images/logo.png'
import type { IconName } from './Button'
import { HelpButton } from './Help'
import { useSurface } from './surface'
import { Switch } from './Switch'
import { makeStyles, radius, spacing, toneColors, useTheme, type Tone } from './theme'

export function Card({
  children,
  style,
  padded = true,
  testID
}: {
  children: ReactNode
  style?: StyleProp<ViewStyle>
  padded?: boolean
  testID?: string
}) {
  const styles = useStyles()
  const onSheet = useSurface() === 'sheet'
  return (
    <View
      testID={testID}
      style={[styles.card, onSheet && styles.cardOnSheet, padded && styles.cardPad, style]}
    >
      {children}
    </View>
  )
}

/** Rótulo de seção acima de um grupo: 13/500 `subtle`, caixa normal. */
export function SectionLabel({ children }: { children: string }) {
  const styles = useStyles()
  return <Text style={styles.section}>{children}</Text>
}

/** Separador recuado entre linhas de um grupo (alinhado ao texto da linha com tile de ícone). */
export function Divider() {
  const styles = useStyles()
  return <View style={styles.divider} />
}

export function ListItem({
  icon,
  iconColor,
  title,
  subtitle,
  right,
  onPress,
  chevron,
  testID,
  danger
}: {
  icon?: IconName
  /** Cor do ícone (padrão: `subtle`, o tile é neutro). */
  iconColor?: string
  title: string
  subtitle?: string | null
  right?: ReactNode
  onPress?: () => void
  chevron?: boolean
  testID?: string
  danger?: boolean
}) {
  const styles = useStyles()
  const { colors } = useTheme()
  const content = (
    <>
      {icon ? (
        <View style={[styles.itemIcon, danger && { backgroundColor: colors.dangerSoft }]}>
          <Ionicons
            name={icon}
            size={18}
            color={danger ? colors.danger : (iconColor ?? colors.subtle)}
          />
        </View>
      ) : null}
      <View style={styles.itemText}>
        <Text style={[styles.itemTitle, danger && { color: colors.danger }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.itemSub} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
      {chevron ? <Ionicons name="chevron-forward" size={18} color={colors.faint} /> : null}
    </>
  )
  if (!onPress)
    return (
      <View testID={testID} style={styles.item}>
        {content}
      </View>
    )
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={({ pressed }) => [styles.item, pressed && { backgroundColor: colors.hover }]}
    >
      {content}
    </Pressable>
  )
}

/** Texto puro (também "a {x} b", que vira array de strings/números): vai dentro de um <Text>. */
const isTextLike = (n: ReactNode): boolean =>
  typeof n === 'string' ||
  typeof n === 'number' ||
  (Array.isArray(n) && n.every((x) => typeof x === 'string' || typeof x === 'number'))

const TONE_ICON: Record<Tone, IconName> = {
  info: 'information-circle',
  success: 'checkmark-circle',
  warning: 'warning',
  danger: 'alert-circle'
}

export function Banner({
  tone = 'info',
  title,
  children,
  onClose,
  action,
  testID
}: {
  tone?: Tone
  title?: string
  children?: ReactNode
  onClose?: () => void
  action?: ReactNode
  testID?: string
}) {
  const styles = useStyles()
  const { colors } = useTheme()
  const c = toneColors(colors)[tone]
  return (
    <View
      testID={testID}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.banner, { backgroundColor: c.bg }]}
    >
      <Ionicons name={TONE_ICON[tone]} size={18} color={c.fg} style={styles.bannerIcon} />
      <View style={styles.bannerBody}>
        {title ? <Text style={[styles.bannerTitle, { color: c.fg }]}>{title}</Text> : null}
        {children ? (
          isTextLike(children) ? (
            <Text style={styles.bannerText}>{children}</Text>
          ) : (
            children
          )
        ) : null}
        {action}
      </View>
      {onClose ? (
        <Pressable
          onPress={onClose}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="Fechar aviso"
        >
          <Ionicons name="close" size={18} color={colors.subtle} />
        </Pressable>
      ) : null}
    </View>
  )
}

export function ToggleRow({
  title,
  subtitle,
  value,
  onChange,
  disabled,
  dim,
  help,
  chips,
  testID
}: {
  title: string
  /** Só um fato curto que muda com o estado — explicação estática vai no `help` (?). */
  subtitle?: string
  value: boolean
  onChange: (v: boolean) => void
  disabled?: boolean
  /** Esmaecida mas alternável (ex.: tool que só roda no computador — não vale neste celular). */
  dim?: boolean
  /** Explicação da opção: (?) ao lado do título, abre numa folha. */
  help?: ReactNode
  /** Fatos curtos da seleção (Chip) ao lado do título. */
  chips?: ReactNode
  testID?: string
}) {
  const styles = useStyles()
  return (
    <Pressable
      testID={testID}
      onPress={() => !disabled && onChange(!value)}
      accessibilityRole="switch"
      accessibilityLabel={title}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      style={[styles.toggle, (disabled || dim) && { opacity: disabled ? 0.5 : 0.55 }]}
    >
      <View style={styles.itemText}>
        {help || chips ? (
          <View style={styles.titleLine}>
            <Text style={styles.toggleTitle}>{title}</Text>
            {help ? (
              <HelpButton title={title} testID={testID ? `${testID}-help` : undefined}>
                {help}
              </HelpButton>
            ) : null}
            {chips}
          </View>
        ) : (
          <Text style={styles.toggleTitle}>{title}</Text>
        )}
        {subtitle ? <Text style={styles.itemSub}>{subtitle}</Text> : null}
      </View>
      <View importantForAccessibility="no-hide-descendants">
        <Switch value={value} disabled={disabled} />
      </View>
    </Pressable>
  )
}

export function Spinner({ label, testID }: { label?: string; testID?: string }) {
  const styles = useStyles()
  const { colors } = useTheme()
  return (
    <View testID={testID} style={styles.spinner} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.subtle} />
      {label ? <Text style={styles.spinnerText}>{label}</Text> : null}
    </View>
  )
}

export function StatusPill({
  tone,
  label,
  testID
}: {
  tone: 'success' | 'warning' | 'danger' | 'muted'
  label: string
  testID?: string
}) {
  const styles = useStyles()
  const { colors } = useTheme()
  const fg =
    tone === 'success'
      ? colors.success
      : tone === 'warning'
        ? colors.warning
        : tone === 'danger'
          ? colors.danger
          : colors.subtle
  return (
    <View testID={testID} style={styles.pill} accessibilityLabel={`Conexão: ${label}`}>
      <View style={[styles.dot, { backgroundColor: fg }]} />
      <Text style={[styles.pillText, { color: tone === 'muted' ? colors.muted : fg }]}>
        {label}
      </Text>
    </View>
  )
}

/** Marca do app: o ícone (balão sobre o vidro com o feixe de prisma), o mesmo do desktop. */
export function Logo({ size = 56 }: { size?: number }) {
  return (
    <Image
      source={LOGO}
      style={{ width: size, height: size, borderRadius: size * 0.28 }}
      accessibilityLabel="ClearChat"
      contentFit="cover"
    />
  )
}

const useStyles = makeStyles((c) => ({
  card: {
    backgroundColor: c.surface,
    borderRadius: radius.lg,
    overflow: 'hidden'
  },
  // dentro de folha de baixo/diálogo (`elevated`): o grupo é um tom acima da folha
  cardOnSheet: { backgroundColor: c.hover },
  cardPad: { padding: spacing.lg, gap: spacing.md },
  section: {
    color: c.subtle,
    fontSize: 13,
    fontWeight: '500',
    marginLeft: 4,
    marginBottom: -spacing.sm
  },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: c.borderStrong, marginLeft: 60 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 56
  },
  itemIcon: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center'
  },
  itemText: { flex: 1, gap: 2 },
  titleLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  itemTitle: { color: c.fg, fontSize: 16 },
  itemSub: { color: c.subtle, fontSize: 14, lineHeight: 19 },
  banner: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingVertical: spacing.md,
    paddingHorizontal: 14,
    borderRadius: radius.md
  },
  bannerIcon: { marginTop: 1 },
  bannerBody: { flex: 1, gap: 4 },
  bannerTitle: { fontSize: 15, fontWeight: '600' },
  bannerText: { color: c.fg, fontSize: 14, lineHeight: 20 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: 6 },
  toggleTitle: { color: c.fg, fontSize: 16 },
  spinner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  spinnerText: { color: c.muted, fontSize: 14 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: c.hover
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  pillText: { fontSize: 13, fontWeight: '500' }
}))
