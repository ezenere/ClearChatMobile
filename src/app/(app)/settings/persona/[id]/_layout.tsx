// Editor de persona ('new' = nova): o rascunho fica aqui (`PersonaDraftProvider`), compartilhado pela
// raiz e pelas subpáginas da árvore (`@/settings/config/persona`) — andar entre elas não perde nada;
// voltar da raiz descarta o que não foi salvo (como antes).
import { Stack, useLocalSearchParams } from 'expo-router'
import { PersonaDraftProvider } from '@/settings/config/persona'
import { useTheme } from '@/ui/theme'

export default function PersonaEditorLayout() {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { colors } = useTheme()
  return (
    <PersonaDraftProvider key={id} id={id}>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.frame },
          animation: 'slide_from_right'
        }}
      />
    </PersonaDraftProvider>
  )
}
