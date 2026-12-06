// Interruptor próprio (igual no Android e no iOS — DESIGN.md §5): trilho 46×28 em pílula; desligado
// `active` + anel `borderStrong`, bolinha `fg`; ligado `accent`, bolinha `onAccent` (branca). Só o
// desenho: quem lê o toque é a linha (`ToggleRow`) ou o próprio Switch quando solto.
import { useEffect, useState } from 'react'
import { Animated, Pressable, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from './theme'

const W = 46
const H = 28
const THUMB = 22
const TRAVEL = W - THUMB - 6

export function Switch({
  value,
  onValueChange,
  disabled,
  testID,
  accessibilityLabel,
  style
}: {
  value: boolean
  onValueChange?: (v: boolean) => void
  disabled?: boolean
  testID?: string
  accessibilityLabel?: string
  style?: StyleProp<ViewStyle>
}) {
  const { colors } = useTheme()
  const [x] = useState(() => new Animated.Value(value ? 1 : 0))
  useEffect(() => {
    Animated.timing(x, {
      toValue: value ? 1 : 0,
      duration: 160,
      useNativeDriver: true
    }).start()
  }, [value, x])
  const track = (
    <Animated.View
      style={[
        {
          width: W,
          height: H,
          borderRadius: H / 2,
          backgroundColor: value ? colors.accent : colors.active,
          borderWidth: value ? 0 : 1,
          borderColor: colors.borderStrong,
          justifyContent: 'center',
          opacity: disabled ? 0.42 : 1
        },
        !onValueChange && style
      ]}
    >
      <Animated.View
        style={{
          position: 'absolute',
          left: value ? 3 : 2,
          width: THUMB,
          height: THUMB,
          borderRadius: THUMB / 2,
          backgroundColor: value ? colors.onAccent : colors.fg,
          transform: [
            { translateX: x.interpolate({ inputRange: [0, 1], outputRange: [0, TRAVEL] }) }
          ]
        }}
      />
    </Animated.View>
  )
  if (!onValueChange) return track
  return (
    <Pressable
      testID={testID}
      onPress={() => !disabled && onValueChange(!value)}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      style={style}
    >
      {track}
    </Pressable>
  )
}
