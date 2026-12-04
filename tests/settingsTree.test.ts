// Árvore das telas de configuração (src/settings/tree/core.ts): achar o nó de um caminho, achatar
// respeitando o que está visível e a busca — termos em qualquer ordem, sem acento, até as seções.
import { describe, expect, it } from 'vitest'
import { CONFIG_APPROVAL_GROUPS, configTree, type ConfigSpec } from '@/settings/config/tree'
import {
  approvalGroupId,
  findPath,
  flattenTree,
  normalizeSearch,
  searchTree,
  targetPath,
  type TreeNodeBase
} from '@/settings/tree/core'

const tree: TreeNodeBase = {
  id: 'root',
  title: 'Configurações',
  children: [
    {
      id: 'approvals',
      title: 'Aprovações',
      keywords: ['permissões'],
      children: [
        { id: 'terminal', title: 'Terminal e web', keywords: ['comandos', 'processos', 'páginas'] },
        { id: 'files', title: 'Arquivos e agentes', keywords: ['escrever arquivo'] },
        {
          id: 'lists',
          title: 'Listas',
          children: [
            { id: 'commands', title: 'Comandos', keywords: ['whitelist', 'blacklist'] },
            { id: 'urls', title: 'Páginas', keywords: ['whitelist', 'blacklist'] }
          ]
        }
      ]
    },
    {
      id: 'voice',
      title: 'Voz',
      children: [
        { id: 'tts', title: 'Fala', keywords: ['voz', 'tts'] },
        { id: 'barge', title: 'Falar por cima da resposta', inline: true }
      ]
    },
    { id: 'personas', title: 'Personas', href: '/settings/personas' }
  ]
}

describe('árvore de configurações', () => {
  it('findPath: o nó e o caminho; segmento que não existe → null', () => {
    const f = findPath(tree, ['approvals', 'lists', 'urls'])
    expect(f?.node.title).toBe('Páginas')
    expect(f?.trail.map((n) => n.id)).toEqual(['approvals', 'lists', 'urls'])
    expect(findPath(tree, [])?.node).toBe(tree)
    expect(findPath(tree, ['approvals', 'nada'])).toBeNull()
  })

  it('flattenTree: ordem de exibição, com o caminho; invisível tira o nó e os de baixo', () => {
    const all = flattenTree(tree)
    expect(all.map((e) => e.path.join('/'))).toEqual([
      'approvals',
      'approvals/terminal',
      'approvals/files',
      'approvals/lists',
      'approvals/lists/commands',
      'approvals/lists/urls',
      'voice',
      'voice/tts',
      'voice/barge',
      'personas'
    ])
    expect(all.find((e) => e.node.id === 'urls')?.trail).toEqual(['Aprovações', 'Listas'])
    const some = flattenTree(tree, (n) => n.id !== 'lists')
    expect(some.some((e) => e.path.includes('lists'))).toBe(false)
  })

  it('normalizeSearch: sem acento, minúsculas, espaços colapsados', () => {
    expect(normalizeSearch('  Aprovações   PÁGINAS ')).toBe('aprovacoes paginas')
  })

  it('busca: sem acento, termos em qualquer ordem, no título, nas palavras-chave e no caminho', () => {
    const all = flattenTree(tree)
    const paths = (q: string) => searchTree(all, q).map((m) => m.path.join('/'))
    expect(paths('aprovacoes')[0]).toBe('approvals')
    // "paginas" acha a lista de páginas (título) e o grupo que tem páginas (palavra-chave)
    expect(paths('paginas')).toEqual(['approvals/lists/urls', 'approvals/terminal'])
    // termos em qualquer ordem, um no caminho e outro no título
    expect(paths('paginas listas')).toEqual(['approvals/lists/urls'])
    expect(paths('whitelist comandos')[0]).toBe('approvals/lists/commands')
    expect(paths('nada disso')).toEqual([])
    expect(paths('   ')).toEqual([])
  })

  it('busca: a palavra-chave que casou vem junto; o título vale mais', () => {
    const all = flattenTree(tree)
    const m = searchTree(all, 'escrever')
    expect(m[0].path.join('/')).toBe('approvals/files')
    expect(m[0].keyword).toBe('escrever arquivo')
    const voz = searchTree(all, 'voz')
    expect(voz[0].path.join('/')).toBe('voice')
    expect(voz[0].score).toBe(5)
  })

  it('targetPath: controle da lista (inline) leva à página do pai', () => {
    const all = flattenTree(tree)
    const barge = all.find((e) => e.node.id === 'barge')!
    expect(targetPath(barge)).toEqual(['voice'])
    const tts = all.find((e) => e.node.id === 'tts')!
    expect(targetPath(tts)).toEqual(['voice', 'tts'])
  })
})

describe('árvore das configurações do chat / da persona (config/tree)', () => {
  const page = { render: () => null }
  // o chat: tudo menos Voz; a persona: sem Persona/Request/Aprovações (= as telas de verdade)
  const chatSpec: ConfigSpec<null> = {
    'model/model': page,
    'model/request': page,
    'chat/persona': page,
    'tools/list/phone': page,
    'tools/list/computer': page,
    'tools/approvals/terminal': page,
    'tools/approvals/files': page,
    'memory/enabled': page,
    'memory/collections': page
  }
  const personaSpec: ConfigSpec<null> = {
    'model/model': page,
    'tools/list/phone': page,
    'voice/tts': page,
    'voice/call': page,
    'voice/call/fillers': page
  }

  it('só entra o que tem conteúdo; ramo sem nenhuma página some', () => {
    const chat = configTree(chatSpec, { title: 'Configurações do chat' })
    expect(chat.title).toBe('Configurações do chat')
    expect(chat.children?.map((n) => n.id)).toEqual(['model', 'chat', 'tools', 'memory'])
    const paths = flattenTree(chat).map((e) => e.path.join('/'))
    expect(paths).toContain('tools/approvals/terminal')
    expect(paths).toContain('tools/list/computer')
    expect(paths).not.toContain('tools/list/other')
    expect(paths).not.toContain('voice')
    expect(findPath(chat, ['memory', 'enabled'])?.node.inline).toBe(true)

    const persona = configTree(personaSpec, { title: 'Persona' })
    expect(persona.children?.map((n) => n.id)).toEqual(['model', 'tools', 'voice'])
    const pp = flattenTree(persona).map((e) => e.path.join('/'))
    expect(pp).toEqual([
      'model',
      'model/model',
      'tools',
      'tools/list',
      'tools/list/phone',
      'voice',
      'voice/tts',
      'voice/call',
      'voice/call/fillers'
    ])
  })

  it('a busca chega nas seções de dentro (Tools → Aprovações → Terminal e web…)', () => {
    const all = flattenTree(configTree(chatSpec, { title: 'Chat' }))
    const first = (q: string) => searchTree(all, q)[0]?.path.join('/')
    expect(first('terminal')).toBe('tools/approvals/terminal')
    expect(first('aprovacoes arquivos')).toBe('tools/approvals/files')
    expect(first('tambem no celular')).toBe('tools/list/phone')
    expect(first('ferramentas computador')).toBe('tools/list/computer')
    expect(first('cache')).toBe('model/request')
  })

  it('ids dos grupos de aprovação (segmento da rota)', () => {
    expect(CONFIG_APPROVAL_GROUPS.map((g) => g.id)).toEqual([
      'terminal',
      'files',
      'memory',
      'schedules'
    ])
    expect(approvalGroupId('Outro Grupo Ação')).toBe('outro-grupo-acao')
  })
})
