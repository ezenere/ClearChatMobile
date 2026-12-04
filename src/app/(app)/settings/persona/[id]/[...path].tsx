// Editor de persona — uma subpágina da árvore (Tools → Ferramentas → Também no celular, Voz → …).
import { useLocalSearchParams } from 'expo-router'
import { PersonaEditorScreen } from '@/settings/config/persona'
import { routePath } from '@/settings/tree/core'

export default function PersonaEditorPage() {
  const { path } = useLocalSearchParams<{ path: string | string[] }>()
  return <PersonaEditorScreen path={routePath(path)} />
}
