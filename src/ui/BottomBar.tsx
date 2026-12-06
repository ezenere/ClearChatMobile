// Barra fixa no pé da tela (DESIGN.md §4 "Barra fixa embaixo"): o botão primário de 48 (raio 12) fica
// na própria folha — fundo `bg`, sem borda nem faixa de outra cor —, com 16 px nas laterais e 12 em
// cima; o recuo inferior (barra de gestos / home indicator, useSafeAreaInsets, Android e iOS) fica
// abaixo dele, na cor da folha. Com o teclado aberto esse recuo não existe mais: ele encolhe junto com
// a animação do teclado (react-native-keyboard-controller), então a barra encosta no teclado sem
// faixa vazia e sem pulo.
import { StyleSheet, View } from 'react-native'
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, type IconName } from './Button'
import { keyboardAwareInset } from './insets'
import { makeStyles, spacing } from './theme'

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

/** Recuo abaixo do botão: o da barra de gestos, nunca menos que 12 (com o teclado aberto, 12). */
function BarInset() {
  const insets = useSafeAreaInsets()
  const { progress } = useReanimatedKeyboardAnimation()
  const bottom = insets.bottom
  const style = useAnimatedStyle(() => ({
    height: Math.max(BAR_GAP, keyboardAwareInset(bottom, progress.value))
  }))
  return <Animated.View style={style} pointerEvents="none" />
}

/**
 * Botão principal no pé da tela (primary, 48, raio 12) sobre a folha. Com `secondary`, uma ação ao
 * lado, à esquerda (secondary — ex.: "Descartar alterações"); aí o principal vai sem ícone (os dois
 * cabem lado a lado).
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
  return (
    <View style={st.bar}>
      <View style={fixed.row}>
        {secondary ? (
          <Button
            title={secondary.title}
            variant="secondary"
            full={false}
            disabled={!!loading}
            onPress={secondary.onPress}
            testID={secondary.testID}
            style={fixed.secondary}
          />
        ) : null}
        <Button
          title={title}
          icon={secondary ? undefined : icon}
          loading={loading}
          disabled={disabled}
          onPress={onPress}
          testID={testID}
          style={fixed.primary}
        />
      </View>
      <BarInset />
    </View>
  )
}

const BAR_GAP = spacing.md

/** Altura da barra acima do recuo inferior (12 em cima + o botão de 48). */
export const BOTTOM_BAR_HEIGHT = BAR_GAP + 48

const fixed = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  secondary: { flexShrink: 0, maxWidth: '50%' },
  primary: { flex: 1 }
})

const useStyles = makeStyles((c) => ({
  bar: {
    alignSelf: 'stretch',
    backgroundColor: c.bg,
    paddingHorizontal: spacing.lg,
    paddingTop: BAR_GAP
  }
}))
