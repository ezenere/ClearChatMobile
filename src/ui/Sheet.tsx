// Folha inferior (bottom sheet) no tema do app: sobe de baixo, véu que esmaece e fecha ao tocar,
// puxador, título opcional e área segura embaixo. Conteúdo longo rola dentro da folha.
// Visual: DESIGN.md §5 — `elevated`, cantos de cima 24, puxador 36×5 `borderStrong`, título 17/600,
// véu `overlay`, sombra; §2.4 — 240 ms, sobe e esmaece (com "Reduzir movimento", só o fade).
import Ionicons from '@expo/vector-icons/Ionicons'
import type { ReactNode } from 'react'
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle
} from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import Animated, { SlideInDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { IconName } from './Button'
import { SurfaceContext } from './surface'
import { makeStyles, radius, spacing, useTheme } from './theme'

export function Sheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  scroll = true,
  maxHeight = '86%',
  testID,
  footer
}: {
  visible: boolean
  onClose: () => void
  title?: string
  subtitle?: string
  children: ReactNode
  /** Conteúdo dentro de um ScrollView (padrão). */
  scroll?: boolean
  maxHeight?: `${number}%` | number
  testID?: string
  /** Fixo embaixo (botões). */
  footer?: ReactNode
}) {
  const insets = useSafeAreaInsets()
  const st = useStyles()
  return (
    <Modal
      visible={visible}
      transparent
      // o véu esmaece; a folha sobe por cima dele (entering abaixo)
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={fixed.root}>
        <Pressable style={st.backdrop} onPress={onClose} accessibilityLabel="Fechar" />
        <KeyboardAvoidingView behavior="padding" style={{ maxHeight }}>
          <Animated.View
            entering={SlideInDown.duration(240)}
            style={[st.sheet, { paddingBottom: insets.bottom + 10 }]}
            testID={testID}
          >
            <View style={st.handle} />
            {title ? (
              <View style={fixed.head}>
                <Text style={st.title} numberOfLines={2} accessibilityRole="header">
                  {title}
                </Text>
                {subtitle ? (
                  <Text style={st.subtitle} numberOfLines={3}>
                    {subtitle}
                  </Text>
                ) : null}
              </View>
            ) : null}
            <SurfaceContext.Provider value="sheet">
              {scroll ? (
                <ScrollView
                  style={{ flexGrow: 0 }}
                  contentContainerStyle={fixed.body}
                  keyboardShouldPersistTaps="handled"
                >
                  {children}
                </ScrollView>
              ) : (
                <View style={fixed.body}>{children}</View>
              )}
              {footer ? <View style={fixed.footer}>{footer}</View> : null}
            </SurfaceContext.Provider>
          </Animated.View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

/** Linha de ação de uma folha (ícone + rótulo + detalhe opcional). */
export function SheetItem({
  icon,
  label,
  detail,
  onPress,
  danger,
  disabled,
  testID,
  right,
  style
}: {
  icon: IconName
  label: string
  detail?: string
  onPress: () => void
  danger?: boolean
  disabled?: boolean
  testID?: string
  right?: ReactNode
  style?: StyleProp<ViewStyle>
}) {
  const st = useStyles()
  const { colors } = useTheme()
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [
        fixed.item,
        pressed && { backgroundColor: colors.hover },
        disabled && { opacity: 0.42 },
        style
      ]}
    >
      <Ionicons name={icon} size={20} color={danger ? colors.danger : colors.subtle} />
      <View style={fixed.itemBody}>
        <Text style={[st.itemText, danger && { color: colors.danger }]}>{label}</Text>
        {detail ? (
          <Text style={st.itemDetail} numberOfLines={2}>
            {detail}
          </Text>
        ) : null}
      </View>
      {right}
    </Pressable>
  )
}

const fixed = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  head: { paddingHorizontal: 20, paddingTop: 6, paddingBottom: spacing.md, gap: 4 },
  body: { paddingHorizontal: spacing.md, paddingBottom: 6 },
  footer: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingTop: 8 },
  item: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 10,
    paddingVertical: 13,
    minHeight: 52,
    borderRadius: radius.md
  },
  itemBody: { flex: 1, gap: 2 }
})

const useStyles = makeStyles((c, t) => ({
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: c.overlay
  },
  sheet: {
    backgroundColor: c.elevated,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    shadowColor: '#000',
    shadowOpacity: t.scheme === 'dark' ? 0.5 : 0.14,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -6 },
    elevation: 16
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 5,
    borderRadius: 3,
    backgroundColor: c.borderStrong,
    marginTop: spacing.sm,
    marginBottom: spacing.sm
  },
  title: { color: c.fg, fontSize: 17, lineHeight: 22, fontWeight: '600' },
  subtitle: { color: c.subtle, fontSize: 13, lineHeight: 18 },
  itemText: { color: c.fg, fontSize: 16 },
  itemDetail: { color: c.subtle, fontSize: 13, lineHeight: 18 }
}))
