// Toast curto (confirmações como "Copiado"): provider no layout raiz + useToast().
import Ionicons from '@expo/vector-icons/Ionicons'
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { makeStyles, radius, spacing, toneColors, useTheme, type Tone } from './theme'

interface ToastMsg {
  id: number
  text: string
  tone: Tone
}

const Ctx = createContext<(text: string, tone?: Tone) => void>(() => undefined)

export const useToast = () => useContext(Ctx)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<ToastMsg | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const seq = useRef(0)
  const insets = useSafeAreaInsets()
  const styles = useStyles()
  const { colors } = useTheme()
  const show = useCallback((text: string, tone: Tone = 'success') => {
    if (timer.current) clearTimeout(timer.current)
    setMsg({ id: ++seq.current, text, tone })
    timer.current = setTimeout(() => setMsg(null), 2600)
  }, [])
  return (
    <Ctx.Provider value={show}>
      {children}
      {msg ? (
        <Animated.View
          key={msg.id}
          entering={FadeInDown.duration(180)}
          exiting={FadeOutDown.duration(160)}
          pointerEvents="none"
          style={[styles.wrap, { bottom: insets.bottom + spacing.xl }]}
        >
          <View
            style={[styles.toast, msg.tone === 'danger' && { borderColor: colors.danger }]}
            accessibilityLiveRegion="polite"
          >
            <Ionicons
              name={
                msg.tone === 'success'
                  ? 'checkmark-circle'
                  : msg.tone === 'info'
                    ? 'information-circle'
                    : 'alert-circle'
              }
              size={18}
              color={toneColors(colors)[msg.tone].fg}
            />
            <Text style={styles.text}>{msg.text}</Text>
          </View>
        </Animated.View>
      ) : null}
    </Ctx.Provider>
  )
}

// DESIGN.md §5: `elevated`, raio 16, sombra; erro com anel `danger`
const useStyles = makeStyles((c, t) => ({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: c.elevated,
    borderWidth: 1,
    borderColor: t.scheme === 'dark' ? c.border : 'transparent',
    maxWidth: '90%',
    shadowColor: '#000',
    shadowOpacity: t.scheme === 'dark' ? 0.45 : 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6
  },
  text: { color: c.fg, fontSize: 14, fontWeight: '500', flexShrink: 1 }
}))
