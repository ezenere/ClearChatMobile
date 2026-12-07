// Bolinha de estado de um chat (pedido do usuário 2026-12-07, no lugar dos textos "rodando",
// "ocioso"…): em execução = verde pulsando (um halo que se expande e some); pedindo algo (aprovação,
// pergunta, falha de conexão) = amarela fixa; parado = sem bolinha. Com "reduzir movimento", o halo
// não anima.
import { useEffect } from 'react'
import { View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming
} from 'react-native-reanimated'
import type { ChatActivity } from '@/chat/activity'
import { useTheme } from './theme'

export type { ChatActivity }

export function StatusDot({
  activity,
  size = 8,
  testID
}: {
  activity: ChatActivity
  size?: number
  testID?: string
}) {
  const { colors } = useTheme()
  const reduced = useReducedMotion()
  const t = useSharedValue(0)
  const pulsing = activity === 'running' && !reduced
  useEffect(() => {
    if (!pulsing) {
      cancelAnimation(t)
      t.value = 0
      return
    }
    t.value = 0
    t.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.out(Easing.quad) }), -1)
    return () => cancelAnimation(t)
  }, [pulsing, t])
  const halo = useAnimatedStyle(() => ({
    opacity: 0.55 * (1 - t.value),
    transform: [{ scale: 1 + t.value * 1.6 }]
  }))
  if (!activity) return null
  const color = activity === 'running' ? colors.success : colors.warning
  // a caixa tem a altura da bolinha (a linha não cresce quando ela aparece); o halo vaza por cima
  return (
    <View
      testID={testID}
      accessibilityRole="image"
      accessibilityLabel={activity === 'running' ? 'Em execução' : 'Esperando você'}
      accessible
      style={{
        width: size + 6,
        height: size,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'visible'
      }}
    >
      {pulsing ? (
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              width: size,
              height: size,
              borderRadius: size,
              backgroundColor: color
            },
            halo
          ]}
        />
      ) : null}
      <View style={{ width: size, height: size, borderRadius: size, backgroundColor: color }} />
    </View>
  )
}
