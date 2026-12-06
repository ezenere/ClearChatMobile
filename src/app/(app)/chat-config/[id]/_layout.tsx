// Configurações de um chat: a raiz e as subpáginas da árvore (`@/settings/config/chat`) numa pilha
// própria — voltar da raiz fecha tudo.
import { Stack } from 'expo-router'
import { useTheme } from '@/ui/theme'

export default function ChatConfigLayout() {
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
