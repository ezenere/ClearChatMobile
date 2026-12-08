// Avisos da conversa (= desktop): erro com falha classificada (1.23.0 — a frase curta, o cru em "Erro
// original"), o card do comando em segundo plano terminado (1.24.0, `kind: 'shell-done'`) e os passos
// do shell em segundo plano / nomes antigos `process_*` (1.24.0).
import { describe, expect, it } from 'vitest'
import { shellDoneText, type ShellJobMeta } from '@shared/shellJobs'
import type { StoredMessage } from '@shared/types'
import { errorView, shellDoneView } from '@/chat/notices'
import {
  shellBackgroundLabel,
  shellBackgroundOf,
  shellJobIdOf,
  toolDisplayName,
  toolIcon,
  toolSummary
} from '@/chat/toolSummary'
import { toolLabel } from '@/agent/toolLabels'
import { buildSessionView, rowType } from '@/chat/viewModel'
import { sessionActivity, sessionTabs } from '@/chat/sessionTabs'
import { chatFromPlain, messageFromPlain, sessionFromPlain } from '@/data/decode'
import type { LoadedChat } from '@/data/store'
import { addCardsChat } from '@/live/devCards'
import { DevLiveHost } from '@/live/devHost'

const RAW =
  'HTTP 429: {"type":"error","error":{"type":"rate_limit_error","message":"5-hour limit reached"}}'

const errorMsg = (meta: StoredMessage['meta']): StoredMessage => ({
  id: 'e1',
  sessionId: 's',
  seq: 3,
  message: { role: 'assistant', content: '' },
  meta: { kind: 'error', error: RAW, ...meta },
  createdAt: 1
})

describe('erro com falha classificada (1.23.0)', () => {
  it('limite com volta: a frase curta na tela e o texto cru à parte', () => {
    const v = errorView(
      errorMsg({
        failure: { kind: 'limit', resetsAt: Date.UTC(2026, 11, 9, 0, 50), window: '5 h' },
        model: 'haiku',
        modelName: 'Haiku',
        providerName: 'Claude Code'
      }),
      'America/Sao_Paulo'
    )
    expect(v.text).toBe(
      'Limite de uso atingido no provedor "Claude Code" (janela de 5 h): a chamada a Haiku (haiku) falhou; o limite volta às 21:50 de 08/12/2026 (America/Sao_Paulo).'
    )
    expect(v.detail).toBe(RAW)
  })

  it('sem crédito', () => {
    const v = errorView(
      errorMsg({
        failure: { kind: 'credit' },
        model: 'anthropic/claude-sonnet-4.5',
        providerName: 'OpenRouter'
      })
    )
    expect(v.text).toBe(
      'Sem crédito no provedor "OpenRouter": a chamada a anthropic/claude-sonnet-4.5 falhou.'
    )
    expect(v.detail).toBe(RAW)
  })

  it('sem `failure` (ou com um tipo desconhecido): o erro como antes', () => {
    expect(errorView(errorMsg({}))).toEqual({ text: RAW, detail: null })
    expect(
      errorView(
        errorMsg({ failure: { kind: 'outro' } as unknown as StoredMessage['meta']['failure'] })
      )
    ).toEqual({ text: RAW, detail: null })
    // sem `meta.error`: o conteúdo; vazio → "Erro"
    const bare: StoredMessage = { ...errorMsg({}), meta: { kind: 'error' } }
    expect(errorView(bare)).toEqual({ text: 'Erro', detail: null })
    expect(
      errorView({ ...bare, message: { role: 'assistant', content: 'falhou feio' } }).text
    ).toBe('falhou feio')
  })
})

const job = (over: Partial<ShellJobMeta> = {}): ShellJobMeta => ({
  id: 'p2',
  command: 'npm test',
  exitCode: 1,
  durationMs: 1_032_000,
  endedBy: 'exit',
  logPath: '/home/dev/.config/ClearChat/processes/c-p2.log',
  ...over
})

const shellDone = (j: ShellJobMeta | undefined, content: string): StoredMessage => ({
  id: 'sd',
  sessionId: 's',
  seq: 9,
  message: { role: 'user', content },
  meta: { kind: 'shell-done', synthetic: true, ...(j ? { shellJob: j } : {}) },
  createdAt: 1
})

describe('comando em segundo plano terminado (1.24.0)', () => {
  const tail = 'linha 1\nlinha 2\n384 AssertionError\n411 Test Files 1 failed\n412 Tests: 2 failed'

  it('é um card na lista (fecha o trecho do trilho)', () => {
    expect(rowType(shellDone(job(), shellDoneText(job(), tail)), 0)).toBe('card')
  })

  it('comando, código, duração e as últimas 3 linhas (do texto do aviso)', () => {
    const v = shellDoneView(shellDone(job(), shellDoneText(job(), tail, { logHint: 'shell_logs' })))
    expect(v.job?.id).toBe('p2')
    expect(v.status).toBe('código 1')
    expect(v.tone).toBe('danger')
    expect(v.duration).toBe('17 min 12 s')
    expect(v.output?.trim()).toBe(tail)
    expect(v.tail).toBe('384 AssertionError\n411 Test Files 1 failed\n412 Tests: 2 failed')
  })

  it('tons: código 0 verde, parado pelo usuário neutro, app fechou aviso', () => {
    const ok = job({ exitCode: 0 })
    expect(shellDoneView(shellDone(ok, shellDoneText(ok, 'pronto'))).tone).toBe('success')
    const user = job({ exitCode: null, signal: 'SIGTERM', endedBy: 'user' })
    const vu = shellDoneView(shellDone(user, shellDoneText(user, '')))
    expect(vu.tone).toBe('subtle')
    expect(vu.status).toBe('encerrado pelo usuário (sinal SIGTERM)')
    expect(vu.tail).toBe('(sem saída)')
    const closed = job({ exitCode: null, endedBy: 'app-closed' })
    expect(shellDoneView(shellDone(closed, shellDoneText(closed, 'x'))).tone).toBe('warning')
  })

  it('sem `meta.shellJob` (ou torto): só o texto', () => {
    const text = '[Comando em segundo plano terminou: p9 — código 0 · durou 2 s]\n$ ls'
    const v = shellDoneView(shellDone(undefined, text))
    expect(v.job).toBeNull()
    expect(v.text).toBe(text)
    const torto = shellDone(undefined, text)
    torto.meta.shellJob = { id: 3 } as unknown as ShellJobMeta
    expect(shellDoneView(torto).job).toBeNull()
  })
})

describe('tools do shell em segundo plano (1.24.0)', () => {
  it('nomes novos com os rótulos vendorados; antigos process_* com o rótulo dos novos', () => {
    expect(toolLabel(toolDisplayName('shell_logs'))).toBe('Saída do comando')
    expect(toolLabel(toolDisplayName('shell_list'))).toBe('Comandos em segundo plano')
    expect(toolLabel(toolDisplayName('shell_stop'))).toBe('Encerrar comando')
    expect(toolLabel(toolDisplayName('subagent_changes'))).toBe('Mudanças do subagente')
    expect(toolDisplayName('process_start')).toBe('shell')
    expect(toolLabel(toolDisplayName('process_start'))).toBe('Terminal (shell)')
    expect(toolLabel(toolDisplayName('process_logs'))).toBe('Saída do comando')
    expect(toolLabel(toolDisplayName('process_list'))).toBe('Comandos em segundo plano')
    expect(toolLabel(toolDisplayName('process_stop'))).toBe('Encerrar comando')
    expect(toolDisplayName('search_tool')).toBe('tool_search')
    // os outros como vieram (nada de alias de leitura de outras renomeações)
    expect(toolDisplayName('read_file')).toBe('read_file')
    // ícone do nome novo, não o genérico
    expect(toolIcon('shell_logs')).toBe(toolIcon('process_logs'))
    expect(toolIcon('subagent_changes')).not.toBe('construct-outline')
  })

  it('resumos como no desktop', () => {
    expect(toolSummary('shell', { command: 'npm run dev', name: 'vite', background: true })).toBe(
      '[vite] npm run dev'
    )
    expect(toolSummary('shell_logs', { id: 'p1', pattern: 'error', case_insensitive: true })).toBe(
      'p1 · /error/i'
    )
    expect(toolSummary('shell_stop', { id: 'p1', signal: 'SIGKILL' })).toBe('p1 · SIGKILL')
    // nomes antigos: o resumo do atual
    expect(toolSummary('process_start', { command: 'npm run dev', name: 'vite' })).toBe(
      '[vite] npm run dev'
    )
    expect(toolSummary('process_logs', { id: 'p1', tail: 20 })).toBe('p1 · últimas 20')
    expect(toolSummary('process_stop', { id: 'p1' })).toBe('p1')
    expect(toolSummary('search_tool', { names: ['a', 'b'] })).toBe('a, b')
    expect(toolSummary('shell_list', {})).toBe('')
    expect(
      toolSummary('subagent_changes', { id: 'abcdef1234567890', action: 'apply', repos: ['.'] })
    ).toBe('apply · abcdef12… · .')
    expect(toolSummary('delegate_task', { title: 'Testes', worktree: ['.', 'site'] })).toBe(
      'Testes · worktree ., site'
    )
  })

  it('id do comando no resultado (background, wait_for, passou do tempo, process_start)', () => {
    expect(shellJobIdOf('[iniciado em segundo plano como p3]\n[processo p3 · rodando]')).toBe('p3')
    expect(
      shellJobIdOf('[wait_for casou em 2 s: ready — o comando segue em segundo plano como p4]')
    ).toBe('p4')
    expect(
      shellJobIdOf('[passou de 10 min: continua em segundo plano como p5 — shell_logs id=p5]')
    ).toBe('p5')
    expect(shellJobIdOf('[processo p6 "vite" · rodando]')).toBe('p6')
    expect(shellJobIdOf('exit code 0\nok')).toBeNull()
  })

  it('"em segundo plano · pN" só no shell que ficou rodando', () => {
    const r = '[iniciado em segundo plano como p1]\n[processo p1 "vite" · rodando]'
    expect(shellBackgroundOf('shell', { command: 'x', background: true }, r)).toEqual({
      id: 'p1',
      waitFor: ''
    })
    expect(shellBackgroundLabel('p1')).toBe('em segundo plano · p1')
    // ainda sem resultado: o selo sem id
    expect(shellBackgroundOf('shell', { command: 'x', wait_for: 'ready in' }, '')).toEqual({
      id: null,
      waitFor: 'ready in'
    })
    expect(shellBackgroundLabel(null)).toBe('em segundo plano')
    // primeiro plano que passou do timeout_ms: o id vem do resultado
    expect(
      shellBackgroundOf(
        'shell',
        { command: 'x' },
        '[passou de 10 min: continua em segundo plano como p2 — …]'
      )?.id
    ).toBe('p2')
    // process_start antigo = shell com background
    expect(
      shellBackgroundOf('process_start', { command: 'x' }, '[processo p7 · rodando]')?.id
    ).toBe('p7')
    // primeiro plano comum e outras tools: nada
    expect(shellBackgroundOf('shell', { command: 'ls' }, 'exit code 0')).toBeNull()
    expect(shellBackgroundOf('shell_logs', { id: 'p1' }, '[processo p1 · rodando]')).toBeNull()
  })
})

describe('chat de teste dos avisos (clearchat://dev/live?do=cards)', () => {
  it('vira a conversa esperada: cards, erro com falha, subagente apagado e abas', () => {
    const h = new DevLiveHost({
      userId: 'u',
      deviceId: 'd',
      sk: { stream: new Uint8Array(32) },
      emit: () => undefined
    })
    const id = addCardsChat(h)
    const items = [...h.chats.get(id)!.items.values()].filter((r) => r.data)
    const chatRec = items.find((r) => r.type === 'chat')!
    const sessions = items
      .filter((r) => r.type === 'session')
      .map((r) => sessionFromPlain(r.id, r.data!))
    const messages = new Map<string, StoredMessage[]>()
    for (const r of items.filter((x) => x.type === 'message')) {
      const m = messageFromPlain(r.id, r.data!)
      messages.set(m.sessionId, [...(messages.get(m.sessionId) ?? []), m])
    }
    for (const l of messages.values()) l.sort((a, b) => a.seq - b.seq)
    const loaded: LoadedChat = {
      chat: { ...chatFromPlain(id, chatRec.data!), id },
      sessions,
      messages,
      broken: 0
    }
    const main = sessions.find((s) => s.depth === 0)!
    const view = buildSessionView(loaded, main, null, true)
    const kinds = view.rows.flatMap((r) => (r.kind === 'message' ? [r.type] : []))
    expect(kinds.filter((k) => k === 'card')).toHaveLength(2)
    const err = view.rows.find((r) => r.kind === 'message' && r.type === 'error')
    expect(err && err.kind === 'message' && errorView(err.msg).detail).toBeTruthy()
    // o delegate_task "Revisão antiga" aponta para uma sessão que não existe mais
    const gone = [...view.results.values()].find((m) => m.meta.subSessionId?.endsWith('-apagado'))
    expect(gone && sessions.some((s) => s.id === gone.meta.subSessionId)).toBe(false)
    // abas: principal, 2 recentes, "Mais antigos (2)" fechado
    const tabs = sessionTabs(
      sessions,
      sessionActivity(messages),
      Date.now(),
      () => false,
      main.id,
      null
    )
    expect(tabs.map((t) => (t.kind === 'old' ? `old(${t.count})` : t.session.title))).toEqual([
      'Principal',
      'Revisar o parser',
      'Capturas do seletor',
      'old(2)'
    ])
  })
})
