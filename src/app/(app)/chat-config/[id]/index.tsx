// Configurações de um chat — a raiz (abas do desktop como linhas + busca). `?live=1`: chat só ao vivo
// de outro host (§23.7).
import { ChatConfigScreen } from '@/settings/config/chat'

export default function ChatConfigRoot() {
  return <ChatConfigScreen path={[]} />
}
