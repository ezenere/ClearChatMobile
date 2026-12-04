// Peças comuns das configurações do chat e do editor de persona em árvore (`./tree`).
import type { ReactNode } from 'react'
import { StyleSheet, View } from 'react-native'
import type { ToolName } from '@shared/types'
import { colors, radius, spacing } from '@/ui/theme'

export const TOOL_HELP: Partial<Record<ToolName, string>> = {
  web_search: 'Pesquisa na web pelos buscadores configurados.',
  browse_url: 'Abre e lê páginas.',
  list_models: 'Lista os modelos dos seus provedores.',
  ask_user: 'Faz perguntas de múltipla escolha a você.',
  delegate_task: 'Cria subagentes para tarefas paralelas.',
  send_to_chat: 'Manda mensagens a outros chats.',
  read_history: 'Lê o histórico completo (inclusive o compactado).',
  datetime: 'Data e hora do celular, no fuso dele.',
  weather: 'Previsão do tempo (Open-Meteo), num lugar ou onde você está.'
}

export const onOff = (on: boolean | null | undefined, yes = 'ligado', no = 'desligado'): string =>
  on ? yes : no

/** "N de M ligadas". */
export const countOn = (list: readonly string[], on: readonly string[]): string =>
  `${list.filter((t) => on.includes(t)).length} de ${list.length} ligadas`

/** A caixa das coleções de memória (= o cartão do editor antigo). */
export function MemoryBox({ children }: { children: ReactNode }) {
  return <View style={st.memory}>{children}</View>
}

export const configStyles = StyleSheet.create({
  toolRow: { paddingHorizontal: spacing.lg, paddingVertical: 2 }
})

const st = StyleSheet.create({
  memory: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md
  }
})
