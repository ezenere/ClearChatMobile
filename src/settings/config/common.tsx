// Peças comuns das configurações do chat e do editor de persona em árvore (`./tree`) e os grupos das
// páginas de Configurações (DESIGN.md §5/§7): um grupo é um `Card` sem borda com uma linha por opção,
// separadas por um hairline recuado 16 dos dois lados — lista de N opções = um grupo com N linhas.
import { Children, Fragment, isValidElement, type ReactNode } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import type { ToolName } from '@shared/types'
import { Card } from '@/ui/Card'
import { makeStyles, spacing } from '@/ui/theme'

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

/** As coleções de memória (cada categoria já é um grupo próprio — `MemoryConfigEditor`). */
export function MemoryBox({ children }: { children: ReactNode }) {
  return <View style={st.memory}>{children}</View>
}

/** Recuo de uma linha de grupo (16 nas laterais) — para linhas montadas à mão. */
export const configStyles = StyleSheet.create({
  toolRow: { paddingHorizontal: spacing.lg, paddingVertical: 2 }
})

/**
 * Separador entre as linhas de um grupo: hairline recuado 16 dos dois lados (`icon`: alinhado ao
 * texto de uma linha com tile de ícone).
 */
export function GroupDivider({ icon }: { icon?: boolean }) {
  const styles = useStyles()
  return <View style={[styles.divider, icon && styles.dividerIcon]} />
}

/**
 * Uma linha de grupo com o controle (ToggleRow, NumberField…): 16 nas laterais, 52+ de altura.
 * `stack`: conteúdo empilhado (rótulo + seletor, ou uma linha com o que vem embaixo dela).
 */
export function GroupRow({
  children,
  stack,
  style,
  testID
}: {
  children: ReactNode
  stack?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
}) {
  const styles = useStyles()
  return (
    <View testID={testID} style={[styles.row, stack && styles.stack, style]}>
      {children}
    </View>
  )
}

/**
 * Grupo de opções: `Card` sem padding; cada filho vira uma linha (`GroupRow`) com o separador
 * recuado entre elas (filhos `null`/`false` somem). `bare`: os filhos já são linhas completas
 * (ListItem, PickRow, Row…) e só ganham o separador; `icon`: separadores alinhados ao texto das
 * linhas com tile de ícone; `stack`: todas as linhas empilhadas (rótulo + seletor).
 */
export function Group({
  children,
  bare,
  icon,
  stack,
  style,
  testID
}: {
  children: ReactNode
  bare?: boolean
  icon?: boolean
  stack?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
}) {
  const rows = Children.toArray(children)
  if (!rows.length) return null
  return (
    <Card padded={false} style={style} testID={testID}>
      {rows.map((row, i) => (
        <Fragment key={isValidElement(row) && row.key != null ? row.key : i}>
          {i ? <GroupDivider icon={icon} /> : null}
          {bare ? row : <GroupRow stack={stack}>{row}</GroupRow>}
        </Fragment>
      ))}
    </Card>
  )
}

const st = StyleSheet.create({
  memory: { gap: spacing.md }
})

const useStyles = makeStyles((c) => ({
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.borderStrong,
    marginHorizontal: spacing.lg
  },
  dividerIcon: { marginLeft: 60 },
  row: {
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: 4
  },
  stack: { paddingVertical: spacing.md, gap: spacing.sm }
}))
