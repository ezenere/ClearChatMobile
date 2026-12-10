// Árvore das configurações de um chat e do editor de persona (2026-12-04 — "cada seção recolhível do
// desktop vira uma subpágina"): as abas do painel do desktop (Modelo · Chat · Tools · Memória · Voz)
// viram as linhas da raiz e cada seção delas uma página — Tools → Ferramentas → Também no celular,
// Tools → Aprovações → Terminal e web… A ESTRUTURA (ids, títulos, palavras da busca) é uma só; o chat
// e a persona dão o conteúdo de cada página (`ConfigSpec`, pelo caminho). Página sem conteúdo
// num dos dois (Persona e os campos só de leitura no chat; Voz na persona) não aparece nele.
import { APPROVAL_ITEM_GROUPS, ITEM_LABEL } from '@shared/approvalPolicy'
import { COMPUTER_TOOL_NAMES } from '@shared/deviceTools'
import { TOOL_LABELS } from '@shared/tools'
import type { ApprovalItem } from '@shared/types'
import type { ReactNode } from 'react'
import type { IconName } from '@/ui/Button'
import { approvalGroupId } from '../tree/core'
import type { SettingsNode } from '../tree/TreePage'

interface Shape {
  id: string
  title: string
  icon?: IconName
  keywords?: readonly string[]
  inline?: boolean
  children?: readonly Shape[]
}

/** O conteúdo de uma página (ou de um controle `inline`) para o chat ou a persona. */
export interface ConfigPageSpec<C> {
  render?: (c: C) => ReactNode
  summary?: (c: C) => string | null | undefined
  visible?: (c: C) => boolean
  help?: string
  title?: string
  testID?: string
}

/** Conteúdo por caminho (`model/params`, `tools/approvals/terminal`…). */
export type ConfigSpec<C> = Record<string, ConfigPageSpec<C>>

/**
 * Páginas que NÃO existem num chat que roda em outro dispositivo (protocolo 1.28.0, §8.6 "Ambiente do
 * host"): a voz do chat (a chamada só roda no host e o ditado é um recurso deste aparelho) e as
 * prévias da request montadas com as tools/modelos deste aparelho ("Memória e skills — como vão").
 */
export const isRemoteHiddenPage = (path: string): boolean =>
  path === 'voice' || path.startsWith('voice/') || path === 'tools/list/other'

/**
 * O conteúdo das páginas de um chat remoto: o do chat sem as páginas escondidas, com `overrides` por
 * cima (título/visibilidade por tipo de aparelho do host). Não altera `spec`.
 */
export function remoteSpecOf<C>(spec: ConfigSpec<C>, overrides: ConfigSpec<C> = {}): ConfigSpec<C> {
  const out: ConfigSpec<C> = {}
  for (const [path, page] of Object.entries(spec)) if (!isRemoteHiddenPage(path)) out[path] = page
  for (const [path, page] of Object.entries(overrides))
    if (!isRemoteHiddenPage(path)) out[path] = { ...out[path], ...page }
  return out
}

/** Grupos de aprovação da aba Tools (id da página → itens). */
export const CONFIG_APPROVAL_GROUPS: { id: string; title: string; items: ApprovalItem[] }[] =
  APPROVAL_ITEM_GROUPS.map((g) => ({
    id: approvalGroupId(g.title),
    title: g.title,
    items: g.items
  }))

const SHAPE: Shape = {
  id: 'config',
  title: 'Configurações',
  children: [
    {
      id: 'model',
      title: 'Modelo',
      icon: 'cube-outline',
      keywords: ['provedor'],
      children: [
        { id: 'model', title: 'Modelo', keywords: ['provedor', 'trocar de modelo'] },
        {
          id: 'params',
          title: 'Parâmetros',
          keywords: ['temperatura', 'raciocínio', 'reasoning effort', 'max tokens', 'top p']
        },
        { id: 'prompt', title: 'System prompt', keywords: ['instruções', 'prompt do sistema'] },
        {
          id: 'request',
          title: 'Request',
          keywords: ['cache', 'prompt caching', 'extra body', 'corpo extra']
        }
      ]
    },
    {
      id: 'chat',
      title: 'Chat',
      icon: 'chatbubbles-outline',
      children: [
        {
          id: 'persona',
          title: 'Persona',
          keywords: ['herdar', 'voltar a herdar tudo', 'segue ao vivo', 'campos deste chat']
        },
        {
          id: 'context',
          title: 'Contexto',
          keywords: ['ambiente no system prompt', 'bloco de ambiente', 'android']
        },
        {
          id: 'compaction',
          title: 'Janela e compactação',
          keywords: [
            'janela de contexto',
            'sugerir compactação',
            'compactar automaticamente',
            'prompt de compactação'
          ]
        },
        {
          id: 'root',
          title: 'Diretório raiz',
          keywords: ['no computador', 'confinar ferramentas à raiz', 'shell em sandbox']
        },
        {
          id: 'signature',
          title: 'Assinatura do app',
          keywords: ['http-referer', 'x-title', 'headers', 'openrouter']
        }
      ]
    },
    {
      id: 'tools',
      title: 'Tools',
      icon: 'construct-outline',
      keywords: ['ferramentas'],
      children: [
        {
          id: 'list',
          title: 'Ferramentas',
          keywords: ['tools', 'ligar', 'desligar'],
          children: [
            {
              id: 'phone',
              title: 'Também no celular',
              keywords: ['pesquisa na web', 'abrir páginas', 'localização', 'clima', 'subagentes']
            },
            {
              id: 'other',
              title: 'Memória e skills',
              keywords: ['como vão', 'memory_search', 'skills']
            },
            {
              id: 'computer',
              title: 'Só no computador',
              keywords: COMPUTER_TOOL_NAMES.map((t) => TOOL_LABELS[t])
            }
          ]
        },
        {
          id: 'approvals',
          title: 'Aprovações',
          keywords: ['permissões'],
          children: CONFIG_APPROVAL_GROUPS.map((g) => ({
            id: g.id,
            title: g.title,
            keywords: g.items.map((i) => ITEM_LABEL[i])
          }))
        },
        { id: 'skills', title: 'Skills' },
        {
          id: 'smart',
          title: 'Smart-Approve',
          keywords: ['juiz', 'aceitar edições dentro da raiz']
        },
        { id: 'subagents', title: 'Subagentes', keywords: ['prompt dos subagentes'] },
        {
          id: 'sending',
          title: 'Envio das tools',
          keywords: [
            'enviar tools compactadas',
            'tool_search',
            'busca nativa',
            'tools no prompt',
            'tools nativas'
          ]
        },
        {
          id: 'limits',
          title: 'Limites',
          keywords: ['teto da saída das tools', 'caracteres']
        }
      ]
    },
    {
      id: 'memory',
      title: 'Memória',
      icon: 'library-outline',
      children: [
        { id: 'enabled', title: 'Memória ligada', inline: true },
        {
          id: 'collections',
          title: 'Coleções',
          keywords: ['grava aqui', 'só leitura', 'categorias', 'perfil', 'tópicos']
        },
        {
          id: 'extraction',
          title: 'Extrair memórias depois de compactar',
          inline: true,
          keywords: ['extração']
        },
        { id: 'subagents', title: 'Subagentes consultam a memória', inline: true }
      ]
    },
    {
      id: 'voice',
      title: 'Voz',
      icon: 'mic-outline',
      children: [
        { id: 'tts', title: 'Fala', keywords: ['voz', 'tts', 'texto → voz', 'testar voz'] },
        { id: 'stt', title: 'Transcrição', keywords: ['stt', 'voz → texto'] },
        {
          id: 'call',
          title: 'Chamada de voz',
          keywords: ['disponível', 'telefone', 'o agente pode encerrar a chamada'],
          children: [
            { id: 'model', title: 'Modelo da chamada' },
            {
              id: 'prompt',
              title: 'Prompt na chamada',
              keywords: ['prompt do modo voz', 'complementar', 'substituto']
            },
            { id: 'tags', title: 'Tags de voz', keywords: ['risos', 'sussurra'] },
            { id: 'fillers', title: 'Preâmbulos', keywords: ['deixa eu ver'] },
            { id: 'tool-phrases', title: 'Frases de ferramenta', keywords: ['vou pesquisar isso'] },
            {
              id: 'tools',
              title: 'Tools na chamada',
              keywords: ['tools próprias na chamada', 'teto da saída das tools']
            }
          ]
        }
      ]
    }
  ]
}

function build<C>(shape: Shape, path: string[], spec: ConfigSpec<C>): SettingsNode<C> | null {
  const own = spec[path.join('/')]
  const children = (shape.children ?? [])
    .map((c) => build(c, [...path, c.id], spec))
    .filter((n): n is SettingsNode<C> => !!n)
  // página com subpáginas: aparece se tem alguma (ou conteúdo próprio); folha: só com conteúdo
  if (shape.children ? !children.length && !own?.render : !own) return null
  return {
    id: shape.id,
    title: own?.title ?? shape.title,
    icon: shape.icon,
    keywords: shape.keywords,
    inline: shape.inline,
    help: own?.help,
    testID: own?.testID,
    render: own?.render,
    summary: own?.summary,
    visible: own?.visible,
    children: shape.children ? children : undefined
  }
}

/** A árvore com o conteúdo de `spec` (a raiz com o título/ajuda dados). */
export function configTree<C>(
  spec: ConfigSpec<C>,
  root: { title: string; help?: string; testID?: string }
): SettingsNode<C> {
  const tree = build(SHAPE, [], spec)
  return { ...(tree ?? { id: 'config', children: [] }), ...root, id: 'config' }
}
