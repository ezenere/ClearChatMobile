// Configurações de um chat — uma subpágina da árvore (Tools → Ferramentas → Também no celular…).
import { useLocalSearchParams } from 'expo-router'
import { ChatConfigScreen } from '@/settings/config/chat'
import { routePath } from '@/settings/tree/core'

export default function ChatConfigPage() {
  const { path } = useLocalSearchParams<{ path: string | string[] }>()
  return <ChatConfigScreen path={routePath(path)} />
}
