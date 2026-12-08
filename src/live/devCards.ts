// Chat de TESTE com os avisos dos protocolos 1.23.0–1.25.0 (só __DEV__ — ação `cards` de
// clearchat://dev/live e testes): shell em segundo plano (background + wait_for, passou do tempo, nome
// antigo `process_logs` e o novo `shell_list`), dois `shell-done` (código 1 e parado pelo usuário),
// delegate_task com o subagente apagado e com o subagente vivo, erros com falha classificada (limite
// na principal, crédito num subagente) e subagentes de várias idades (recentes; "Mais antigos" com um
// filho). Só dados — nada roda.
import { shellDoneText, type ShellJobMeta } from '@shared/shellJobs'
import type { DevLiveHost } from './devHost'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export interface CardsRecord {
  type: 'chat' | 'session' | 'message'
  id: string
  data: Record<string, unknown>
}

/** Os registros (plaintext) do chat `chatId` — sessão principal `<chatId>-main`. */
export function cardsChatRecords(chatId: string, now: number, title: string): CardsRecord[] {
  const out: CardsRecord[] = []
  const main = `${chatId}-main`
  let n = 0
  const mid = (): string => `${chatId}-m${String(++n).padStart(3, '0')}`
  const seqs = new Map<string, number>()
  const parents = new Map<string, string | null>()
  /** Mensagem na sessão `sid`, encadeada na anterior dela. */
  const add = (
    sid: string,
    at: number,
    message: Record<string, unknown>,
    meta: Record<string, unknown> = {}
  ): string => {
    const seq = (seqs.get(sid) ?? 0) + 1
    seqs.set(sid, seq)
    const id = mid()
    out.push({
      type: 'message',
      id,
      data: {
        sv: 1,
        sessionId: sid,
        seq,
        message,
        meta,
        createdAt: at,
        parentId: parents.get(sid) ?? null
      }
    })
    parents.set(sid, id)
    return id
  }
  const session = (
    sid: string,
    title: string,
    createdAt: number,
    parent: string | null,
    depth: 0 | 1 | 2,
    toolCallId: string | null,
    status = 'done'
  ) =>
    out.push({
      type: 'session',
      id: sid,
      data: {
        sv: 1,
        chatId,
        parentSessionId: parent,
        parentToolCallId: toolCallId,
        depth,
        model: 'fake/model',
        providerId: 'prov-1',
        title,
        task: depth ? title : null,
        status,
        createdAt,
        branchSel: {}
      }
    })
  const call = (cid: string, name: string, args: Record<string, unknown>) => ({
    id: cid,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) }
  })
  const tool = (cid: string, at: number, content: string, meta: Record<string, unknown> = {}) =>
    add(main, at, { role: 'tool', tool_call_id: cid, content }, { toolStatus: 'ok', ...meta })

  const t0 = now - 40 * MIN
  out.push({
    type: 'chat',
    id: chatId,
    data: {
      sv: 1,
      title,
      config: { providerId: 'prov-1', model: 'fake/model', presetId: null },
      mainSessionId: main,
      createdAt: now - 5 * DAY,
      updatedAt: now,
      hostCwd: '/home/ana/projeto'
    }
  })
  session(main, 'Principal', now - 5 * DAY, null, 0, null, 'idle')

  // ---- subagentes: 2 recentes, 2 parados há dias (um com filho); o "apagado" só existe pelo id
  const parser = `${chatId}-sub-parser`
  const capturas = `${chatId}-sub-capturas`
  const auditoria = `${chatId}-sub-auditoria`
  const referencias = `${chatId}-sub-referencias`
  const precos = `${chatId}-sub-precos`
  session(capturas, 'Capturas do seletor', now - 2 * HOUR, main, 1, null)
  session(auditoria, 'Auditoria visual', now - 3 * DAY, main, 1, null)
  session(referencias, 'Capturar referências', now - 3 * DAY + HOUR, auditoria, 2, null)
  session(precos, 'Pesquisa de preços', now - 5 * DAY, main, 1, null, 'error')
  add(capturas, now - 2 * HOUR, { role: 'user', content: 'Capture o seletor nos dois temas.' })
  add(capturas, now - 90 * MIN, { role: 'assistant', content: 'Capturas feitas.' })
  add(auditoria, now - 3 * DAY, { role: 'user', content: 'Audite o visual das telas.' })
  add(auditoria, now - 3 * DAY + 2 * HOUR, { role: 'assistant', content: 'Auditoria concluída.' })
  add(referencias, now - 3 * DAY + HOUR, { role: 'user', content: 'Capture as referências.' })
  add(referencias, now - 3 * DAY + 90 * MIN, {
    role: 'assistant',
    content: 'Referências salvas.'
  })
  add(precos, now - 5 * DAY, { role: 'user', content: 'Pesquise os preços.' })
  const credit =
    'HTTP 402: {"error":{"message":"Insufficient credits. Add more using https://openrouter.ai/settings/credits","code":402}}'
  add(
    precos,
    now - 5 * DAY + MIN,
    { role: 'assistant', content: credit },
    {
      kind: 'error',
      error: credit,
      failure: { kind: 'credit' },
      model: 'anthropic/claude-sonnet-4.5',
      modelName: 'Claude Sonnet 4.5',
      providerName: 'OpenRouter'
    }
  )

  // ---- sessão principal
  add(main, t0, { role: 'user', content: 'Sobe o servidor e roda os testes.' })
  add(main, t0 + 5_000, {
    role: 'assistant',
    content: null,
    tool_calls: [
      call('c1', 'shell', {
        command: 'npm run dev',
        name: 'vite',
        background: true,
        wait_for: 'ready in'
      }),
      call('c2', 'shell', { command: 'npm test' })
    ]
  })
  tool(
    'c1',
    t0 + 8_000,
    '[wait_for casou em 2 s: VITE v6 ready in 312 ms — o comando segue em segundo plano como p1]\n[processo p1 "vite" · rodando]\ncomando: npm run dev\ncwd: /home/ana/projeto\n--- saída (2 linhas até agora) ---\nVITE v6 ready in 312 ms\n➜ Local: http://localhost:5173/'
  )
  tool(
    'c2',
    t0 + 10 * MIN,
    '[passou de 10 min: continua em segundo plano como p2 — shell_logs id=p2 para acompanhar, shell_stop id=p2 para encerrar; você será avisado quando terminar]\n[processo p2 · rodando]'
  )
  add(main, t0 + 10 * MIN + 2_000, {
    role: 'assistant',
    content: null,
    tool_calls: [
      // nome antigo (histórico de antes da 1.24.0): o rótulo do novo
      call('c3', 'process_logs', { id: 'p1', tail: 20 }),
      call('c4', 'shell_list', {})
    ]
  })
  tool(
    'c3',
    t0 + 10 * MIN + 3_000,
    '[processo p1 "vite" · rodando · 2 linhas]\nVITE v6 ready in 312 ms'
  )
  tool('c4', t0 + 10 * MIN + 4_000, 'p1 "vite" · rodando · npm run dev\np2 · rodando · npm test')
  add(main, t0 + 10 * MIN + 6_000, {
    role: 'assistant',
    content:
      'O servidor está no ar (p1). Os testes passaram de 10 min e seguem em segundo plano (p2): te aviso quando terminarem.'
  })
  const fail: ShellJobMeta = {
    id: 'p2',
    command: 'npm test',
    exitCode: 1,
    durationMs: 17 * MIN + 12_000,
    endedBy: 'exit',
    logPath: '/home/ana/.config/ClearChat/processes/c-p2.log'
  }
  add(
    main,
    t0 + 27 * MIN,
    {
      role: 'user',
      content: shellDoneText(
        fail,
        '[… 382 linhas anteriores — use shell_logs]\n383  FAIL  src/main/tools/processes.test.ts\n384 AssertionError: expected 1 to equal 0\n411  Test Files  1 failed | 12 passed (13)\n412 Tests: 2 failed, 41 passed, 43 total',
        { logHint: 'shell_logs id=p2, read_file ou search_files' }
      )
    },
    { kind: 'shell-done', synthetic: true, shellJob: fail }
  )
  add(main, t0 + 27 * MIN + 5_000, {
    role: 'assistant',
    content: 'Os testes terminaram com **2 falhas** (código 1). Vou delegar a revisão.',
    tool_calls: [
      call('c5', 'delegate_task', { title: 'Revisão antiga', task: 'Revise o protocolo 1.21.' }),
      call('c6', 'delegate_task', {
        title: 'Revisar o parser',
        task: 'Revise o parser de SSE e liste os casos sem teste.',
        background: true
      })
    ]
  })
  // o subagente desta chamada foi apagado (limpeza dos parados há 30 dias): a sessão não existe
  tool('c5', t0 + 27 * MIN + 6_000, 'Relatório: o protocolo está ok.', {
    subSessionId: `${chatId}-sub-apagado`
  })
  session(parser, 'Revisar o parser', t0 + 27 * MIN + 6_000, main, 1, 'c6')
  add(parser, t0 + 27 * MIN + 6_000, {
    role: 'user',
    content: 'Revise o parser de SSE e liste os casos sem teste.'
  })
  add(parser, now - 5 * MIN, { role: 'assistant', content: 'Três casos sem teste.' })
  tool('c6', t0 + 27 * MIN + 7_000, 'Subagente iniciado em segundo plano.', {
    subSessionId: parser,
    background: true
  })
  const watch: ShellJobMeta = {
    id: 'p3',
    name: 'watch',
    command: 'npx tsc --noEmit --watch',
    exitCode: null,
    signal: 'SIGTERM',
    durationMs: 6 * MIN,
    endedBy: 'user',
    logPath: '/home/ana/.config/ClearChat/processes/c-p3.log'
  }
  add(
    main,
    t0 + 33 * MIN,
    {
      role: 'user',
      content: shellDoneText(watch, '57  [14:02:11] Found 0 errors. Watching for file changes.')
    },
    { kind: 'shell-done', synthetic: true, shellJob: watch }
  )
  add(main, t0 + 34 * MIN, { role: 'user', content: 'e agora?' })
  const limit =
    'HTTP 429: {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your account\'s rate limit (5-hour window)."}}'
  add(
    main,
    t0 + 34 * MIN + 2_000,
    { role: 'assistant', content: limit },
    {
      kind: 'error',
      error: limit,
      failure: { kind: 'limit', resetsAt: now + 3 * HOUR, window: '5 h' },
      model: 'haiku',
      modelName: 'Haiku',
      providerName: 'Claude Code'
    }
  )
  return out
}

/** O chat de teste no host falso (histórico inicial: nada conta como mudança do epoch). */
export function addCardsChat(h: DevLiveHost): string {
  const id = h.createChat({ title: 'Servidor e testes (avisos)', hostCwd: '/home/ana/projeto' })
  const c = h.chats.get(id)!
  for (const r of cardsChatRecords(id, Date.now(), 'Servidor e testes (avisos)')) {
    const key = `${r.type}\u0000${r.id}`
    c.items.set(key, r)
    c.changes.set(key, 0)
  }
  return id
}
