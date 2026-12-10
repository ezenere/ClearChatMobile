// Layout raiz: restaura a sessão (splash até lá) e separa as rotas por fase da conta —
// (auth) = login/chaves/desbloqueio, (app) = dentro da conta ou sem conta ("Usar sem conta", dados
// só neste aparelho). O self-test de dev fica sempre acessível.
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import * as SystemUI from 'expo-system-ui'
import { useEffect, useMemo } from 'react'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { startAccount } from '@/account/native'
import { useSession } from '@/account/react'
import { startData } from '@/data/native'
import { startRemote } from '@/remote/native'
import { startLive } from '@/live/native'
import { startHost } from '@/host/native'
import { startSettings } from '@/settings/native'
import { startVoice } from '@/voice/native'
import { startPush } from '@/push/native'
import { startPresence } from '@/presence/native'
import { ToastProvider } from '@/ui/Toast'
import { useTheme } from '@/ui/theme'

void SplashScreen.preventAutoHideAsync().catch(() => undefined)

export default function RootLayout() {
  const { phase } = useSession()
  const inApp = phase === 'unlocked' || phase === 'local'
  const { colors, scheme } = useTheme()
  // tema da navegação (fundo das transições, cabeçalhos nativos das telas de dev) = o do app
  const theme = useMemo(() => {
    const base = scheme === 'dark' ? DarkTheme : DefaultTheme
    return {
      ...base,
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: colors.frame,
        card: colors.frame,
        text: colors.fg,
        border: colors.border
      }
    }
  }, [colors, scheme])

  // a cor do sistema por trás do app (teclado abrindo, troca de tela) acompanha a moldura
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.frame).catch(() => undefined)
  }, [colors.frame])

  useEffect(() => {
    startData()
    startRemote()
    startLive()
    startHost()
    startSettings()
    startVoice()
    // antes da conta: o aviso de "turno interrompido" precisa ver os turnos antes de pararem
    startPush()
    // antes da conta: a cap `presence` (§24) entra no `hello` da primeira conexão
    startPresence()
    void startAccount()
      .catch(() => undefined)
      .finally(() => void SplashScreen.hideAsync().catch(() => undefined))
  }, [])

  // splash na tela até a sessão salva ser restaurada (decide login × desbloqueio × direto)
  if (phase === 'boot') return null

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.frame }}>
      <KeyboardProvider>
        <ThemeProvider value={theme}>
          <ToastProvider>
            <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.frame },
                animation: 'fade'
              }}
            >
              <Stack.Screen name="index" />
              <Stack.Protected guard={inApp}>
                <Stack.Screen name="(app)" />
              </Stack.Protected>
              <Stack.Protected guard={!inApp}>
                <Stack.Screen name="(auth)" />
              </Stack.Protected>
              <Stack.Screen
                name="dev/selftest"
                options={{
                  headerShown: true,
                  title: 'Self-test da cripto',
                  headerStyle: { backgroundColor: colors.frame },
                  headerTintColor: colors.fg,
                  animation: 'default'
                }}
              />
              <Stack.Screen
                name="dev/streamtest"
                options={{
                  headerShown: true,
                  title: 'Streaming (dev)',
                  headerStyle: { backgroundColor: colors.frame },
                  headerTintColor: colors.fg
                }}
              />
              <Stack.Screen
                name="dev/fakemic"
                options={{ presentation: 'transparentModal', animation: 'none' }}
              />
              <Stack.Screen
                name="dev/push"
                options={{ presentation: 'transparentModal', animation: 'none' }}
              />
              <Stack.Screen
                name="dev/live"
                options={{ presentation: 'transparentModal', animation: 'none' }}
              />
            </Stack>
          </ToastProvider>
        </ThemeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  )
}
