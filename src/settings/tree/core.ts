// Árvore das telas de configuração do celular (2026-12-04 — "cada seção recolhível do desktop vira
// uma subpágina"): cada nó é uma página (com filhos = lista de linhas que abrem subpáginas; sem
// filhos = o conteúdo), um controle direto na lista do pai (`inline` — um interruptor) ou um atalho
// para uma rota que já existe (`href`). Aqui só a parte pura: achar o nó de um caminho, achatar a
// árvore e a busca ("Procurar") — termos em qualquer ordem, sem acento, no título, nas palavras-chave
// e no caminho (= `settingsNav` do desktop, que só busca páginas; aqui vai até as seções).

export interface TreeNodeBase {
  /** Segmento do caminho (URL) — único entre os irmãos. */
  id: string
  title: string
  /** Termos da busca: rótulos dos campos de dentro, sinônimos. */
  keywords?: readonly string[]
  /** Rota própria (página que já existe): a linha abre ela. */
  href?: string
  /** Controle direto na lista do pai — não abre página (a busca leva ao pai). */
  inline?: boolean
  /** Sem linha na lista do pai (o conteúdo do pai leva até ela); a busca acha. */
  hidden?: boolean
  children?: readonly TreeNodeBase[]
}

/** O nó do caminho e os nós do caminho até ele (sem a raiz); null se algum segmento não existe. */
export function findPath<N extends TreeNodeBase>(
  root: N,
  path: readonly string[]
): { node: N; trail: N[] } | null {
  let node: N = root
  const trail: N[] = []
  for (const seg of path) {
    const next = (node.children ?? []).find((c) => c.id === seg) as N | undefined
    if (!next) return null
    node = next
    trail.push(next)
  }
  return { node, trail }
}

export interface TreeEntry<N extends TreeNodeBase = TreeNodeBase> {
  node: N
  /** Caminho de ids desde a raiz (sem ela). */
  path: string[]
  /** Títulos dos ancestrais (sem a raiz e sem o próprio nó). */
  trail: string[]
}

/**
 * Todos os nós abaixo da raiz, em ordem de exibição. `visible(node, path)` false tira o nó e tudo
 * abaixo dele (página que não aparece agora não aparece na busca).
 */
export function flattenTree<N extends TreeNodeBase>(
  root: N,
  visible: (node: N, path: string[]) => boolean = () => true
): TreeEntry<N>[] {
  const out: TreeEntry<N>[] = []
  const walk = (node: N, path: string[], trail: string[]): void => {
    for (const child of (node.children ?? []) as N[]) {
      const p = [...path, child.id]
      if (!visible(child, p)) continue
      out.push({ node: child, path: p, trail })
      walk(child, p, [...trail, child.title])
    }
  }
  walk(root, [], [])
  return out
}

/** Minúsculas, sem acento, espaços colapsados (= `normalizeSearch` do desktop). */
export function normalizeSearch(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

export interface TreeMatch<N extends TreeNodeBase = TreeNodeBase> extends TreeEntry<N> {
  score: number
  /** A palavra-chave que casou (mostrada no resultado quando o título não diz). */
  keyword?: string
}

/**
 * Busca: cada termo tem de aparecer no título, numa palavra-chave ou no caminho. Pontos: título
 * começa com a busca 5, título tem todos os termos 4, palavra-chave igual 3, começa com 2, resto 1.
 * Ordem: pontos, depois o mais raso, depois a ordem de exibição.
 */
export function searchTree<N extends TreeNodeBase>(
  entries: readonly TreeEntry<N>[],
  query: string
): TreeMatch<N>[] {
  const q = normalizeSearch(query)
  if (!q) return []
  const terms = q.split(' ')
  const out: (TreeMatch<N> & { order: number })[] = []
  entries.forEach((e, order) => {
    const title = normalizeSearch(e.node.title)
    const keywords = (e.node.keywords ?? []).map((k) => ({ raw: k, n: normalizeSearch(k) }))
    const trail = normalizeSearch(e.trail.join(' '))
    const hay = [title, trail, ...keywords.map((k) => k.n)]
    if (!terms.every((t) => hay.some((h) => h.includes(t)))) return
    let score = 1
    let keyword: string | undefined
    if (title.startsWith(q)) score = 5
    else if (terms.every((t) => title.includes(t))) score = 4
    else {
      const eq = keywords.find((k) => k.n === q)
      const starts = keywords.find((k) => k.n.startsWith(q))
      const has = keywords.find((k) => terms.some((t) => k.n.includes(t)))
      if (eq) {
        score = 3
        keyword = eq.raw
      } else if (starts) {
        score = 2
        keyword = starts.raw
      } else keyword = has?.raw
    }
    out.push({ ...e, score, keyword, order })
  })
  out.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.order - b.order)
  return out.map(({ order: _order, ...m }) => m)
}

/** Para onde a busca leva: o próprio nó ou, se é um controle da lista (`inline`), a página do pai. */
export function targetPath(e: TreeEntry): string[] {
  return e.node.inline ? e.path.slice(0, -1) : e.path
}

/** O parâmetro `[...path]` da rota como lista de segmentos (o expo-router dá string ou lista). */
export function routePath(p: string | string[] | undefined): string[] {
  if (!p) return []
  return (Array.isArray(p) ? p : p.split('/')).filter(Boolean)
}

/** Id (segmento da rota) de cada grupo de itens de aprovação (`APPROVAL_ITEM_GROUPS`). */
const APPROVAL_GROUP_IDS: Record<string, string> = {
  'Terminal e web': 'terminal',
  'Arquivos e agentes': 'files',
  Memória: 'memory',
  Agendamentos: 'schedules'
}
export const approvalGroupId = (title: string): string =>
  APPROVAL_GROUP_IDS[title] ?? normalizeSearch(title).replace(/[^a-z0-9]+/g, '-')
