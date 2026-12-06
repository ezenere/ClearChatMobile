// Página de uma árvore de configurações (core.ts): com filhos, a lista de linhas (título + resumo +
// ›, agrupadas por `group`; os `inline` aparecem como o próprio controle) e, na raiz, a busca; sem
// filhos, o conteúdo. Cada linha abre a subpágina pela rota `${base}/${caminho}` (ou o `href`).
// Visual (DESIGN.md §7): cada `group` é um grupo (`Card` sem borda) com o rótulo em caixa normal em
// cima e separadores recuados entre as linhas.
import { useRouter, type Href } from 'expo-router'
import { Fragment, useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import type { IconName } from '@/ui/Button'
import { Banner, Card, ListItem, SectionLabel } from '@/ui/Card'
import { SearchField } from '@/ui/SearchField'
import { makeStyles, spacing } from '@/ui/theme'
import { GroupDivider, GroupRow } from '../config/common'
import { SettingsScreen } from '../ui'
import { findPath, flattenTree, searchTree, targetPath, type TreeNodeBase } from './core'

export interface SettingsNode<C> extends TreeNodeBase {
  icon?: IconName
  /** Grupo (rótulo) na lista do pai; filhos seguidos com o mesmo grupo ficam no mesmo cartão. */
  group?: string
  /** Resumo na linha do pai (= o resumo da seção recolhida do desktop). */
  summary?: (c: C) => string | null | undefined
  /** false: a linha some (e a busca não acha). */
  visible?: (c: C) => boolean
  /** Sem filhos: a página. Com filhos: o topo da página. `inline`: o controle na lista do pai. */
  render?: (c: C) => ReactNode
  /** (?) no cabeçalho da página. */
  help?: string
  testID?: string
  children?: readonly SettingsNode<C>[]
}

/** O caminho de uma página como rota (`query`: parâmetros que seguem junto, ex.: `live=1`). */
export const treeHref = (base: string, path: readonly string[], query?: string): Href =>
  `${path.length ? `${base}/${path.join('/')}` : base}${query ? `?${query}` : ''}` as Href

export function TreePage<C>({
  root,
  ctx,
  path,
  base,
  top,
  notice,
  footer,
  searchPlaceholder,
  title,
  routeQuery,
  testID
}: {
  root: SettingsNode<C>
  ctx: C
  path: readonly string[]
  /** Rota da raiz (`/settings`, `/chat-config/<id>`…). */
  base: string
  /** Na raiz: o que vem antes da busca (conta, cabeçalho da persona). */
  top?: ReactNode
  /** Em todas as páginas, antes do conteúdo (ex.: o erro ao salvar). */
  notice?: ReactNode
  footer?: ReactNode
  /** Na raiz: placeholder da busca (sem ele, sem busca). */
  searchPlaceholder?: string
  /** Título da raiz (padrão: o do nó). */
  title?: string
  /** Parâmetros que seguem nas subpáginas (`live=1`). */
  routeQuery?: string
  testID?: string
}) {
  const router = useRouter()
  const st = useStyles()
  const [query, setQuery] = useState('')
  const found = findPath(root, path)
  const visible = (n: SettingsNode<C>) => n.visible?.(ctx) ?? true
  const shown = found && found.trail.every(visible) ? found.node : null
  const isRoot = path.length === 0
  const pageTitle = isRoot ? (title ?? root.title) : (shown?.title ?? root.title)
  const screenID = testID ?? `screen-${isRoot ? root.id : path.join('-')}`

  if (!shown)
    return (
      <SettingsScreen title={pageTitle} testID={screenID} footer={footer}>
        <Banner tone="warning" testID="tree-missing">
          Esta página não existe mais aqui.
        </Banner>
      </SettingsScreen>
    )

  const open = (child: SettingsNode<C>, childPath: readonly string[]) =>
    router.push(child.href ? (child.href as Href) : treeHref(base, childPath, routeQuery))

  const children = (shown.children ?? []).filter((c) => visible(c) && !c.hidden)
  const searching = isRoot && !!searchPlaceholder && !!query.trim()
  const results = searching
    ? searchTree(
        flattenTree<SettingsNode<C>>(root, (n) => visible(n)),
        query
      )
    : []

  return (
    <SettingsScreen title={pageTitle} testID={screenID} help={shown.help} footer={footer}>
      {isRoot ? top : null}
      {notice}
      {isRoot && searchPlaceholder ? (
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={searchPlaceholder}
          onSubmit={() => {
            const best = results[0]
            if (best) open(best.node, targetPath(best))
          }}
          testID="tree-search"
        />
      ) : null}
      {searching ? (
        results.length ? (
          <Card padded={false} testID="tree-search-results">
            {results.slice(0, 40).map((m, i) => {
              const to = targetPath(m)
              const sub = [m.trail.join(' › '), m.keyword && m.score < 4 ? m.keyword : null]
                .filter(Boolean)
                .join(' · ')
              return (
                <View key={m.path.join('/')}>
                  {i ? <GroupDivider icon /> : null}
                  <ListItem
                    icon={m.node.icon ?? 'return-down-forward-outline'}
                    title={m.node.title}
                    subtitle={sub || null}
                    chevron
                    onPress={() => open(m.node, to)}
                    testID={`tree-result-${m.path.join('-')}`}
                  />
                </View>
              )
            })}
          </Card>
        ) : (
          <Text style={st.none} testID="tree-search-none">
            Nada encontrado.
          </Text>
        )
      ) : (
        <>
          {shown.render?.(ctx) ?? null}
          {groupsOf(children).map((g, gi) => (
            <View
              key={`${g.label ?? ''}-${gi}`}
              style={[st.group, g.label ? st.groupLabeled : null]}
            >
              {g.label ? <SectionLabel>{g.label}</SectionLabel> : null}
              <Card padded={false}>
                {g.items.map((child, i) => {
                  const childPath = [...path, child.id]
                  const sep = i ? (
                    <GroupDivider icon={!!child.icon && !!g.items[i - 1].icon} />
                  ) : null
                  if (child.inline)
                    return (
                      <Fragment key={child.id}>
                        {sep}
                        <GroupRow>{child.render?.(ctx)}</GroupRow>
                      </Fragment>
                    )
                  return (
                    <Fragment key={child.id}>
                      {sep}
                      <ListItem
                        icon={child.icon}
                        title={child.title}
                        subtitle={child.summary?.(ctx) ?? null}
                        chevron
                        onPress={() => open(child, childPath)}
                        testID={child.testID ?? `tree-${childPath.join('-')}`}
                      />
                    </Fragment>
                  )
                })}
              </Card>
            </View>
          ))}
        </>
      )}
    </SettingsScreen>
  )
}

/** Filhos seguidos com o mesmo `group` num cartão só (a ordem é a da árvore). */
function groupsOf<N extends { group?: string }>(
  items: N[]
): { label: string | undefined; items: N[] }[] {
  const out: { label: string | undefined; items: N[] }[] = []
  for (const it of items) {
    const last = out[out.length - 1]
    if (last && last.label === it.group) last.items.push(it)
    else out.push({ label: it.group, items: [it] })
  }
  return out
}

const useStyles = makeStyles((c) => ({
  // rótulo → grupo: 8 (o SectionLabel recua 8); entre seções: 24
  group: { gap: spacing.lg },
  groupLabeled: { marginTop: spacing.md },
  none: { color: c.subtle, fontSize: 14, textAlign: 'center', paddingVertical: spacing.lg }
}))
