// Resumo de uma linha dos argumentos de cada tool (cabeçalho do card) e ícone — mesmo texto do
// ToolCard do desktop (ClearChatDesktop/src/renderer/src/components/chat/ToolCard.tsx).
// Shell em segundo plano (protocolo 1.24.0, §4.3.6): os nomes antigos `process_*` com o rótulo e o
// ícone dos atuais (`shell`/`shell_*`) e o "em segundo plano · pN" do `shell` que ficou rodando.
import { isMemoryTool, memoryToolSummary } from '@vendor/renderer/memory'
import { isSkillTool, skillToolSummary } from '@vendor/renderer/skills'
import { TOOL_ALIASES } from '@shared/types'
import type { IconName } from '@/ui/Button'
import { weatherToolSummary } from '@shared/weather'

const shortId = (id: string): string => (id.length > 12 ? `${id.slice(0, 8)}…` : id)

/**
 * Nome com que o passo aparece (rótulo e ícone): os antigos `search_tool` (→ `tool_search`, 1.12.0)
 * e `process_*` (→ `shell`/`shell_*`, 1.24.0) viram o atual (= desktop); os outros, como vieram.
 */
export function toolDisplayName(name: string): string {
  const alias = TOOL_ALIASES[name]
  return alias && (alias === 'tool_search' || name.startsWith('process_')) ? alias : name
}

/** Id do comando em segundo plano no resultado do `shell` (ou do `process_start` antigo). */
export function shellJobIdOf(result: string): string | null {
  const m = /\[processo (p\d+)|segundo plano como (p\d+)/.exec(result)
  return m ? (m[1] ?? m[2] ?? null) : null
}

/**
 * `shell` em segundo plano (`background`, `wait_for`, ou que passou do `timeout_ms`): o id do comando
 * (do resultado; null = ainda sem ele) e o `wait_for`. null = não é um comando em segundo plano.
 */
export function shellBackgroundOf(
  name: string,
  args: Record<string, unknown> | null,
  result: string
): { id: string | null; waitFor: string } | null {
  if (toolDisplayName(name) !== 'shell') return null
  const id = shellJobIdOf(result)
  const waitFor = typeof args?.wait_for === 'string' ? args.wait_for : ''
  if (!id && args?.background !== true && !waitFor) return null
  return { id, waitFor }
}

/** Texto do selo: "em segundo plano · p3". */
export const shellBackgroundLabel = (id: string | null): string =>
  id ? `em segundo plano · ${id}` : 'em segundo plano'

export function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const v = JSON.parse(raw) as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

export function toolSummary(name: string, args: Record<string, unknown> | null): string {
  if (!args) return ''
  if (isMemoryTool(name)) return memoryToolSummary(name, args)
  if (isSkillTool(name)) return skillToolSummary(name, args)
  const pick = (k: string): string => (typeof args[k] === 'string' ? (args[k] as string) : '')
  const join = (xs: unknown[]) => xs.filter(Boolean).join(' · ')
  // nomes antigos (process_* → shell/shell_*): o resumo do atual
  switch (toolDisplayName(name)) {
    case 'shell':
    case 'bash':
      // com rótulo (`name`, comando em segundo plano): "[vite] npm run dev"
      return [pick('name') && `[${pick('name')}]`, pick('command')].filter(Boolean).join(' ')
    case 'shell_logs':
      return join([
        pick('id'),
        pick('pattern') && `/${pick('pattern')}/${args.case_insensitive === true ? 'i' : ''}`,
        args.since_line != null && `desde a linha ${String(args.since_line)}`,
        args.offset != null && `a partir da linha ${String(args.offset)}`,
        args.tail != null && `últimas ${String(args.tail)}`
      ])
    case 'shell_list':
      return ''
    case 'shell_stop':
      return join([pick('id'), pick('signal')])
    case 'subagent_changes': {
      // 1.25.0: ver / aplicar / descartar as mudanças de um subagente isolado num worktree
      const repos = Array.isArray(args.repos) ? args.repos.filter((r) => typeof r === 'string') : []
      return join([pick('action'), shortId(pick('id')), repos.length && repos.join(', ')])
    }
    case 'web_search':
      return pick('query')
    case 'browse_url':
      return join([
        pick('url'),
        pick('mode') === 'full' && 'página inteira',
        args.links === true && 'links'
      ])
    case 'delegate_task': {
      // esforço próprio do subagente (protocolo 1.18.0) e a cópia isolada (1.25.0) junto do título
      const what = pick('title') || pick('task')
      const wt = Array.isArray(args.worktree)
        ? args.worktree.filter((r) => typeof r === 'string')
        : []
      return join([
        what,
        pick('reasoning_effort') && `esforço ${pick('reasoning_effort')}`,
        wt.length && `worktree ${wt.join(', ')}`
      ])
    }
    case 'search_files': {
      const where = [pick('glob'), pick('path')].filter(Boolean).join(' · ')
      return `/${pick('pattern')}/${where ? `  ${where}` : ''}`
    }
    case 'list_models':
      return join([
        pick('provider') && `@${pick('provider')}`,
        pick('query') && `"${pick('query')}"`,
        args.tools_only === true && 'tools',
        args.free_only === true && 'grátis',
        pick('sort') && `por ${pick('sort')}`,
        args.limit != null && `limite ${String(args.limit)}`
      ])
    case 'find_files':
      return pick('glob') + (pick('path') ? `  ${pick('path')}` : '')
    case 'list_chats':
      return join([
        pick('query') && `"${pick('query')}"`,
        args.limit != null && `limite ${String(args.limit)}`
      ])
    case 'send_to_chat':
      return join([
        `→ ${shortId(pick('chat_id'))}`,
        args.wait_for_reply === true && 'aguarda resposta',
        pick('message')
      ])
    case 'read_history': {
      const range =
        args.from_seq != null || args.to_seq != null
          ? `#${args.from_seq != null ? String(args.from_seq) : '…'}–#${args.to_seq != null ? String(args.to_seq) : '…'}`
          : ''
      return join([
        pick('scope') === 'all' && 'todos os outros chats',
        pick('chat_id') && `chat ${shortId(pick('chat_id'))}`,
        pick('query') && `"${pick('query')}"`,
        range,
        args.include_tool_results === true && 'com resultados de tools'
      ])
    }
    case 'wait_subagents': {
      const ids = Array.isArray(args.ids) ? args.ids.length : 0
      return join([
        ids ? `${ids} subagente${ids > 1 ? 's' : ''}` : 'todos os pendentes',
        pick('mode') === 'any' ? 'o primeiro' : '',
        args.timeout_s != null && `até ${String(args.timeout_s)}s`
      ])
    }
    case 'cancel_subagent':
      return shortId(pick('id'))
    case 'ask_user': {
      const qs = Array.isArray(args.questions) ? args.questions : []
      const first = qs[0] as { title?: unknown } | undefined
      const t = typeof first?.title === 'string' ? first.title : ''
      return qs.length > 1 ? `${qs.length} perguntas · ${t}` : t
    }
    case 'message_subagent':
      return join([
        `→ ${shortId(pick('id'))}`,
        args.wait_for_reply === true && 'aguarda resposta',
        pick('message')
      ])
    case 'read_file': {
      const o = Number(args.offset ?? 1) || 1
      const l = args.limit != null ? Number(args.limit) : null
      const range =
        args.offset == null && l == null
          ? ''
          : l
            ? `  · linhas ${o}–${o + l - 1}`
            : `  · a partir da linha ${o}`
      return pick('path') + range
    }
    case 'get_location':
      return ''
    // tools compactadas e datetime (protocolo 1.11.0)
    case 'datetime':
      return pick('format')
    // previsão do tempo (protocolo 1.16.0)
    case 'weather':
      return weatherToolSummary(args)
    case 'tool_search':
    case 'search_tool': // nome até 1.11.0 (chamadas antigas no histórico)
      return Array.isArray(args.names)
        ? args.names.filter((n) => typeof n === 'string').join(', ')
        : pick('names')
    case 'nearby_places':
      return join([
        pick('what'),
        pick('cuisine'),
        pick('near') ? `perto de ${pick('near')}` : args.latitude != null ? 'coordenadas' : '',
        args.radius_m != null && `${String(args.radius_m)} m`
      ])
    case 'present_file':
      return Array.isArray(args.files)
        ? (args.files as unknown[])
            .map((f) => (typeof f === 'string' ? f : ((f as { path?: string })?.path ?? '')))
            .join(', ')
        : pick('path')
    default:
      return pick('path') || (name === 'list_dir' ? '.' : '')
  }
}

const ICONS: Record<string, IconName> = {
  list_dir: 'folder-open-outline',
  read_file: 'document-text-outline',
  search_files: 'search-outline',
  find_files: 'folder-outline',
  present_file: 'easel-outline',
  write_file: 'document-attach-outline',
  edit_file: 'create-outline',
  shell: 'terminal-outline',
  bash: 'terminal-outline',
  shell_logs: 'reader-outline',
  shell_list: 'pulse-outline',
  shell_stop: 'stop-circle-outline',
  web_search: 'search',
  browse_url: 'globe-outline',
  list_models: 'hardware-chip-outline',
  delegate_task: 'git-network-outline',
  get_chat_info: 'information-circle-outline',
  list_chats: 'chatbubbles-outline',
  send_to_chat: 'send-outline',
  read_history: 'time-outline',
  check_subagents: 'list-outline',
  wait_subagents: 'hourglass-outline',
  cancel_subagent: 'stop-circle-outline',
  message_subagent: 'chatbox-ellipses-outline',
  subagent_changes: 'git-compare-outline',
  ask_user: 'help-circle-outline',
  memory_search: 'bookmark-outline',
  memory_read: 'bookmark-outline',
  memory_write: 'bookmarks-outline',
  memory_rewrite: 'bookmarks-outline',
  memory_delete: 'trash-outline',
  list_skills: 'bulb-outline',
  skill_load: 'bulb-outline',
  skill_read: 'bulb-outline',
  get_location: 'location-outline',
  nearby_places: 'map-outline',
  datetime: 'calendar-outline',
  weather: 'partly-sunny-outline',
  tool_search: 'book-outline',
  search_tool: 'book-outline'
}

/** Ícone do passo (nomes antigos → o do atual). */
export const toolIcon = (name: string): IconName =>
  ICONS[toolDisplayName(name)] ?? ICONS[name] ?? 'construct-outline'
