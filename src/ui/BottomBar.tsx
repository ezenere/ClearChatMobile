// Barras do pé da tela de ponta a ponta (DESIGN.md §4 "Barra fixa embaixo"): o próprio elemento (o
// botão principal, o composer, a barra da chamada) é a área de baixo — sem caixa com borda nem margem
// por cima da folha — e a cor dele desce até a borda da tela, cobrindo o recuo da barra de gestos /
// home indicator (useSafeAreaInsets, Android e iOS). Com o teclado aberto esse recuo não existe mais:
// ele encolhe junto com a animação do teclado (react-native-keyboard-controller), então a barra encosta
// no teclado sem faixa vazia e sem pulo.
import Ionicons from '@expo/vector-icons/Ionicons'
import { mixHex } from '@shared/appearance'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { IconName } from './Button'
import { keyboardAwareInset } from './insets'
import { makeStyles, spacing, useTheme } from './theme'

/**
 * Espaço do recuo inferior (barra de gestos / home indicator) no fim de uma barra do pé da tela,
 * com a cor de quem o contém. Some, animado com o teclado, quando o teclado abre.
 */
export function BottomInset({ extra = 0 }: { extra?: number }) {
  const insets = useSafeAreaInsets()
  const { progress } = useReanimatedKeyboardAnimation()
  const bottom = insets.bottom
  const style = useAnimatedStyle(() => ({
    height: extra + keyboardAwareInset(bottom, progress.value)
  }))
  return <Animated.View style={style} pointerEvents="none" />
}

/**
 * Botão principal no pé da tela: a barra inteira é o botão (`accent`, sem borda nem cantos, de ponta
 * a ponta). Com `secondary`, uma ação ao lado, à esquerda (`surface` — ex.: "Descartar alterações");
 * aí o principal vai sem ícone (as duas cabem lado a lado).
 */
export function BottomBarButton({
  title,
  onPress,
  icon,
  loading,
  disabled,
  testID,
  secondary
}: {
  title: string
  onPress?: () => void
  icon?: IconName
  loading?: boolean
  disabled?: boolean
  testID?: string
  secondary?: { title: string; onPress: () => void; testID?: string }
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const inactive = !!disabled || !!loading
  const off = disabled && !loading
  if (secondary)
    return (
      <View style={st.split}>
        <Pressable
          testID={secondary.testID}
          accessibilityRole="button"
          accessibilityLabel={secondary.title}
          disabled={!!loading}
          onPress={secondary.onPress}
          style={({ pressed }) => [
            st.secondary,
            { backgroundColor: pressed ? mixHex(colors.surface, colors.fg, 8) : colors.surface }
          ]}
        >
          <View style={[st.row, st.secondaryRow]}>
            <Text numberOfLines={1} style={st.secondaryText}>
              {secondary.title}
            </Text>
          </View>
          <BottomInset />
        </Pressable>
        <View style={st.primary}>
          <BottomBarButton
            title={title}
            onPress={onPress}
            loading={loading}
            disabled={disabled}
            testID={testID}
          />
        </View>
      </View>
    )
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        st.bar,
        {
          // cores sólidas (nada de transparência: a barra sobe com o teclado por cima da conversa)
          backgroundColor: off
            ? mixHex(colors.bg, colors.accent, 42)
            : pressed
              ? colors.accentHover
              : colors.accent
        }
      ]}
    >
      <View style={[st.row, off && st.dim]}>
        {loading ? (
          <ActivityIndicator size="small" color={colors.onAccent} />
        ) : icon ? (
          <Ionicons name={icon} size={20} color={colors.onAccent} />
        ) : null}
        <Text numberOfLines={1} style={[st.text, { color: colors.onAccent }]}>
          {title}
        </Text>
      </View>
      <BottomInset />
    </Pressable>
  )
}

/** Altura da área tocável da barra (acima do recuo inferior). */
export const BOTTOM_BAR_HEIGHT = 56

const useStyles = makeStyles((c) => ({
  bar: { alignSelf: 'stretch' },
  split: { flexDirection: 'row', alignSelf: 'stretch' },
  secondary: { flexShrink: 0, maxWidth: '50%' },
  secondaryRow: { paddingHorizontal: spacing.lg },
  secondaryText: { color: c.fg, fontSize: 16, fontWeight: '500' },
  primary: { flex: 1 },
  row: {
    height: BOTTOM_BAR_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg
  },
  dim: { opacity: 0.6 },
  text: { fontSize: 16, fontWeight: '600' }
}))
