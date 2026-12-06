// Configurações (pilha própria dentro da conta): início, provedores, personas, memórias, pesquisa
// na web, novos chats, aprovações, dispositivos, aparência, conta e troca de senha.
import { Stack } from 'expo-router'
import { useTheme } from '@/ui/theme'

export default function SettingsLayout() {
  const { colors } = useTheme()
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.frame },
        animation: 'slide_from_right'
      }}
    />
  )
}
