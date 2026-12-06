// Tela base (DESIGN.md §4): a barra de status e o cabeçalho ficam na moldura (`frame`); o conteúdo vive
// numa folha (`bg`) com os cantos de cima arredondados, que vai até a borda de baixo (o recuo inferior
// fica dentro dela). Rolagem que acompanha o teclado (react-native-keyboard-controller — o teclado
// nunca cobre o campo em foco, também com edge-to-edge) e cabeçalho opcional com voltar.
import Ionicons from '@expo/vector-icons/Ionicons'
import type { ReactNode } from 'react'
import { Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { KeyboardAwareScrollView, KeyboardStickyView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { makeStyles, radius, spacing, useTheme } from './theme'

export function Screen({
  children,
  header,
  footer,
  scroll = true,
  center,
  contentStyle,
  testID
}: {
  children: ReactNode
  header?: ReactNode
  /**
   * Fica fora da rolagem, colado embaixo (acima do teclado quando aberto) e de ponta a ponta: é o
   * próprio elemento (ex.: `BottomBarButton`) que cobre o recuo inferior (ver ui/BottomBar.tsx).
   */
  footer?: ReactNode
  scroll?: boolean
  /** Centraliza o conteúdo na vertical quando sobra espaço. */
  center?: boolean
  contentStyle?: StyleProp<ViewStyle>
  testID?: string
}) {
  const styles = useStyles()
  const insets = useSafeAreaInsets()
  const pad = {
    paddingLeft: Math.max(insets.left, 0) + spacing.xl,
    paddingRight: Math.max(insets.right, 0) + spacing.xl
  }
  const body = (
    <View style={[styles.content, center && styles.center, contentStyle]}>{children}</View>
  )
  return (
    <View testID={testID} style={[styles.root, { paddingTop: insets.top }]} collapsable={false}>
      {header}
      <View style={styles.sheet}>
        {scroll ? (
          <KeyboardAwareScrollView
            bottomOffset={96}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={[
              styles.scroll,
              pad,
              { paddingBottom: (footer ? spacing.lg : insets.bottom + spacing.xl) as number }
            ]}
            showsVerticalScrollIndicator={false}
          >
            {body}
          </KeyboardAwareScrollView>
        ) : (
          <View style={[styles.flex, pad, { paddingBottom: footer ? 0 : insets.bottom }]}>
            {body}
          </View>
        )}
        {footer ? (
          // sobe com o teclado (sem faixa vazia: o recuo inferior do botão some junto, BottomBar.tsx)
          <KeyboardStickyView style={styles.footer}>{footer}</KeyboardStickyView>
        ) : null}
      </View>
    </View>
  )
}

export function ScreenHeader({
  title,
  onBack,
  right,
  backLabel = 'Voltar'
}: {
  title?: string
  onBack?: () => void
  right?: ReactNode
  backLabel?: string
}) {
  const styles = useStyles()
  const { colors } = useTheme()
  return (
    <View style={styles.header}>
      <View style={styles.headerSide}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={backLabel}
            testID="header-back"
            style={({ pressed }) => [styles.back, pressed && { backgroundColor: colors.hover }]}
          >
            <Ionicons name="chevron-back" size={24} color={colors.fg} />
          </Pressable>
        ) : null}
      </View>
      <Text style={styles.headerTitle} numberOfLines={1}>
        {title ?? ''}
      </Text>
      <View style={[styles.headerSide, styles.headerRight]}>{right}</View>
    </View>
  )
}

/** Título + subtítulo do topo das telas de autenticação. */
export function Hero({
  title,
  subtitle,
  icon
}: {
  title: string
  subtitle?: ReactNode
  icon?: ReactNode
}) {
  const styles = useStyles()
  return (
    <View style={styles.hero}>
      {icon}
      <Text style={styles.heroTitle} accessibilityRole="header">
        {title}
      </Text>
      {subtitle ? (
        typeof subtitle === 'string' ? (
          <Text style={styles.heroSub}>{subtitle}</Text>
        ) : (
          subtitle
        )
      ) : null}
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.frame },
  sheet: {
    flex: 1,
    backgroundColor: c.bg,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    overflow: 'hidden'
  },
  flex: { flex: 1 },
  scroll: { flexGrow: 1, paddingTop: spacing.xl },
  content: { flexGrow: 1, gap: spacing.lg, width: '100%', maxWidth: 520, alignSelf: 'center' },
  center: { justifyContent: 'center' },
  footer: { alignSelf: 'stretch' },
  header: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm
  },
  headerSide: { width: 56, flexDirection: 'row' },
  headerRight: { justifyContent: 'flex-end', paddingRight: spacing.xs },
  back: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center'
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    color: c.fg,
    fontSize: 17,
    fontWeight: '600'
  },
  hero: { gap: spacing.sm, marginBottom: spacing.xs },
  heroTitle: { color: c.fg, fontSize: 28, lineHeight: 34, fontWeight: '700' },
  heroSub: { color: c.muted, fontSize: 16, lineHeight: 23 }
}))
