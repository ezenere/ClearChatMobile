// Protocolos 1.23.0–1.25.0 no MOTOR do host do celular (request; = desktop e2e/modelNotices.test.ts,
// partes que o celular toca): avisos derivados SÓ na cópia enviada (@shared/modelNotices — troca de
// modelo nos pontos gravados e na chamada em curso, no mesmo lugar e com o mesmo texto antes e depois
// de gravar; troca no meio do turno como texto do usuário DEPOIS dos resultados de tool; falha do
// provedor na 1ª mensagem do usuário depois do erro; ordem com interrupção, notas da chamada e o
// arquivo selecionado; compactação sem o aviso da chamada em curso); a request de cada formato que o
// celular manda (Chat Completions genérico e do OpenRouter, Messages da Anthropic, Messages do
// OpenRouter na busca nativa) com o aviso no lugar certo; 1.24.0: `process_*` antigos convertidos só
// na cópia e `shell-done` indo ao modelo; 1.25.0: `delegate_task` sem `worktree` e sem
// `subagent_changes`. Nada chama modelo de verdade.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  availableTools,
  buildRequest,
  callPair,
  phoneToolDefinition,
  sanitizeHistory,
  sentMessages,
  setLocationSource,
  setMemorySources,
  setModelInfoSource,
  setNativeTestHosts,
  setRequestedIdSource,
  setToolSearchCapsSource,
  setVoiceCallSource,
  toolDefinitions
} from '../src/agent/request'
import { buildCompactionRequest } from '../src/vendor/desktop/agent/compaction'
import { DEFAULT_CHAT_CONFIG } from '../src/vendor/shared/defaults'
import { isDisplayOnly } from '../src/vendor/shared/context'
import { INTERRUPT_NOTICE } from '../src/vendor/shared/interrupted'
import { CALL_START_NOTE } from '../src/vendor/shared/voiceCallMarks'
import { SWITCH_MESSAGE_SUFFIX, switchMessage } from '../src/vendor/shared/modelNotices'
import { shellDoneText } from '../src/vendor/shared/shellJobs'
import { TOOL_SHORT_DESCRIPTIONS } from '../src/vendor/shared/compactTools'
import { toolDefinitionFor } from '../src/vendor/shared/tools'
import { recordModelNames, resetModelNames } from '../src/agent/modelNames'
import type {
  ApiMessage,
  Chat,
  ChatConfig,
  MessageMeta,
  Provider,
  StoredMessage,
  ToolName
} from '../src/vendor/shared/types'

const ENV = { os: 'Android 16' }

function resetSources(): void {
  setMemorySources({ prompt: () => null, tools: () => [] })
  setLocationSource(null)
  setVoiceCallSource(() => null)
  setToolSearchCapsSource(() => ({}))
  setModelInfoSource(() => undefined)
  setNativeTestHosts([])
  setRequestedIdSource(() => undefined)
  resetModelNames()
}
beforeEach(resetSources)
afterEach(resetSources)

let seq = 0
const sm = (message: ApiMessage, meta: MessageMeta = {}): StoredMessage => ({
  id: `m${++seq}`,
  sessionId: 's1',
  seq,
  message,
  meta,
  createdAt: seq
})
const user = (t: string, meta: MessageMeta = {}): StoredMessage =>
  sm({ role: 'user', content: t }, meta)
const reply = (t: string, meta: MessageMeta = {}): StoredMessage =>
  sm({ role: 'assistant', content: t }, meta)
const calls = (ids: string[], meta: MessageMeta = {}, name = 'web_search'): StoredMessage =>
  sm(
    {
      role: 'assistant',
      content: null,
      tool_calls: ids.map((id) => ({
        id,
        type: 'function' as const,
        function: { name, arguments: '{"query":"clima"}' }
      }))
    },
    meta
  )
const result = (id: string, content: any, meta: MessageMeta = { toolStatus: 'ok' }) =>
  sm({ role: 'tool', tool_call_id: id, content }, meta)
const errorMsg = (meta: MessageMeta): StoredMessage =>
  sm(
    { role: 'assistant', content: 'Erro HTTP 402: Insufficient credits' },
    { synthetic: true, kind: 'error', error: 'Erro HTTP 402: Insufficient credits', ...meta }
  )
const textOf = (c: any): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: any) => p.text ?? '').join('') : ''

/** Par A (com nome) e par B (sem nome). */
const A = { model: 'anthropic/claude-x', modelName: 'Claude X', providerName: 'OpenRouter' }
const B = { model: 'gpt-y', providerName: 'OpenAI' }
const A_TO_B =
  '[Troca de modelo: agora responde gpt-y pelo provedor "OpenAI"; antes era Claude X (anthropic/claude-x) pelo provedor "OpenRouter".]'
const credit = {
  failure: { kind: 'credit' as const },
  model: 'pobre/m',
  providerName: 'Conta Pobre'
}
const CREDIT = '[Sem crédito no provedor "Conta Pobre": a chamada a pobre/m falhou.]'

// ---------------- sentMessages (a cópia) ----------------

describe('avisos de troca de modelo na cópia (1.23.0)', () => {
  it('ponto de troca gravado: o aviso abre a mensagem do usuário antes da resposta do modelo novo; o histórico não muda', () => {
    const h = [user('u1'), reply('a', A), user('u2'), reply('b', B), user('u3')]
    const out = sentMessages(h)
    expect(out[2].message.content).toBe(`${A_TO_B}\n\nu2`)
    expect(out[4].message.content).toBe('u3')
    expect(h[2].message.content).toBe('u2')
  })

  it('troca no meio do turno: mensagem do usuário NOVA logo depois dos resultados de tool, nunca dentro deles', () => {
    const h = [
      user('u1'),
      calls(['t1', 't2'], A),
      result('t1', 'saída 1'),
      result('t2', 'saída 2'),
      reply('b', B)
    ]
    const out = sentMessages(h)
    expect(out.map((m) => m.id)).toEqual([
      h[0].id,
      h[1].id,
      h[2].id,
      h[3].id,
      `${h[3].id}${SWITCH_MESSAGE_SUFFIX}`,
      h[4].id
    ])
    expect(out[2]).toBe(h[2])
    expect(out[3]).toBe(h[3])
    expect(out[4]).toEqual(switchMessage(h[3], A_TO_B))
    expect(out[4].message).toEqual({ role: 'user', content: A_TO_B })
  })

  it('chamada em curso: o aviso vai onde ficará depois de gravar a resposta — mesmo lugar e mesmo texto (id pedido lembrado)', () => {
    const h = [user('u1'), reply('a', A), user('u2')]
    const before = sentMessages(h, false, { current: B })
    expect(before[2].message.content).toBe(`${A_TO_B}\n\nu2`)
    // gravada com o id datado que o provedor devolveu; o host lembra o pedido → mesmo texto
    setRequestedIdSource((p) => (p.model === 'gpt-y-2026-12-01' ? 'gpt-y' : undefined))
    const h2 = [...h, reply('b', { ...B, model: 'gpt-y-2026-12-01' })]
    const after = sentMessages(h2, false, { current: B })
    expect(after.slice(0, 3)).toEqual(before)
    expect(after).toHaveLength(4)
    // no meio do turno: a mensagem nova no fim; gravada a resposta, a mesma mensagem no mesmo lugar
    const t = [user('u1'), calls(['t1'], A), result('t1', 'ok')]
    const mid = sentMessages(t, false, { current: B })
    expect(mid[3]).toEqual(switchMessage(t[2], A_TO_B))
    const rec = sentMessages([...t, reply('b', B)], false, { current: B })
    expect(rec.slice(0, 4)).toEqual(mid)
    // sessão sem resposta anterior (subagente novo / 1ª chamada): sem aviso
    const first = [user('tarefa')]
    expect(sentMessages(first, false, { current: B })[0].message.content).toBe('tarefa')
  })

  it('callPair: o par que o runner grava (nome pelas listas /models daqui, provedor limpo)', () => {
    expect(callPair({ id: 'p', name: '  Conta  Rica ' }, 'rico/m')).toEqual({
      model: 'rico/m',
      providerName: 'Conta Rica'
    })
    recordModelNames('p', [{ id: 'rico/m', name: 'Rico M' }])
    expect(callPair({ id: 'p', name: 'Conta Rica' }, 'rico/m')).toEqual({
      model: 'rico/m',
      modelName: 'Rico M',
      providerName: 'Conta Rica'
    })
  })
})

describe('avisos de falha do provedor na cópia (1.23.0)', () => {
  it('abre a 1ª mensagem do usuário depois do erro; outra resposta no meio não anula; erro no fim fica para a próxima', () => {
    const h = [user('u1'), errorMsg(credit), reply('ok', B), user('u2')]
    expect(sentMessages(h).at(-1)!.message.content).toBe(`${CREDIT}\n\nu2`)
    // o erro (só exibição) nunca vai
    expect(sentMessages(h).some((m) => m.meta.kind === 'error')).toBe(false)
    const tail = [user('u1'), errorMsg(credit)]
    expect(sentMessages(tail).map((m) => m.message.content)).toEqual(['u1'])
  })

  it('a fronteira de compactação não leva o aviso — vai na mensagem seguinte', () => {
    const boundary = user('<conversation_summary>…</conversation_summary>', {
      synthetic: true,
      kind: 'compaction'
    })
    const h = [user('u1'), reply('a', A), errorMsg(credit), boundary, user('u2')]
    const sent = sentMessages(h)
    expect(sent[0].message.content).toBe(boundary.message.content)
    expect(sent[1].message.content).toBe(`${CREDIT}\n\nu2`)
  })

  it('ordem na mesma mensagem: falha, interrupção, troca, notas da chamada, conteúdo; o arquivo selecionado no fim', () => {
    const mark = sm(
      { role: 'assistant', content: 'Chamada de voz iniciada' },
      { synthetic: true, kind: 'voice-call', voiceCall: { phase: 'start' } as any }
    )
    const h = [
      user('u1'),
      reply('a', A),
      user('u2'),
      reply('parcial', { ...A, interrupted: true }),
      errorMsg(credit),
      mark,
      user('u3', { openFile: { path: 'notas.md' } } as any)
    ]
    const content = textOf(sentMessages(h, false, { current: B }).at(-1)!.message.content)
    const expected = [CREDIT, INTERRUPT_NOTICE, A_TO_B, CALL_START_NOTE, 'u3'].join('\n\n')
    expect(content.startsWith(expected)).toBe(true)
    expect(content).toMatch(/O usuário está com o arquivo notas\.md selecionado/)
    expect(content.indexOf('notas.md')).toBeGreaterThan(content.indexOf('u3'))
  })

  it('troca no meio do turno: a falha de um erro entre os resultados e a resposta nova e a interrupção caem na mensagem do aviso, na ordem', () => {
    const h = [
      user('u1'),
      calls(['t1', 't2'], A),
      result('t1', 'ok'),
      result('t2', '[Interrompido pelo usuário antes de concluir]', {
        synthetic: true,
        kind: 'tool-cancelled',
        toolStatus: 'cancelled'
      }),
      errorMsg(credit)
    ]
    const before = sentMessages(h, false, { current: B })
    const notice = before.at(-1)!
    expect(notice.id).toBe(`${h[3].id}${SWITCH_MESSAGE_SUFFIX}`)
    expect(notice.message.content).toBe([CREDIT, INTERRUPT_NOTICE, A_TO_B].join('\n\n'))
    for (const m of before)
      if (m.message.role === 'tool') expect(textOf(m.message.content)).not.toContain('[Troca')
    const after = sentMessages([...h, reply('b', B)], false, { current: B })
    expect(after.slice(0, before.length)).toEqual(before)
  })
})

// ---------------- request de cada formato ----------------

const prov = (kind: Provider['kind'], name: string, baseUrl: string): Provider => ({
  id: `p-${kind}`,
  name,
  kind,
  baseUrl,
  apiKey: 'sk-teste-123',
  headers: {},
  createdAt: 0
})
const OPENAI = prov('openai', 'Genérico', 'https://llm.example.com/v1')
const ANTH = prov('anthropic', 'Anthropic', 'https://api.anthropic.com/v1')
const OR = prov('openrouter', 'OpenRouter Pessoal', 'https://openrouter.ai/api/v1')
const chatFor = (p: Provider, cfg: Partial<ChatConfig> = {}): Chat => ({
  id: 'c1',
  title: '',
  mainSessionId: 's1',
  createdAt: 0,
  updatedAt: 0,
  config: {
    ...DEFAULT_CHAT_CONFIG('', { providerId: p.id, model: 'novo', systemPrompt: 'SYS' }),
    enabledTools: [],
    envInPrompt: false,
    ...cfg
  }
})
const s0 = { id: 's1', depth: 0 as const, model: 'novo' }
const OLD = { model: 'velho/m', modelName: 'Velho', providerName: 'Outro' }
const noticeFor = (p: Provider): string =>
  `[Troca de modelo: agora responde novo pelo provedor "${p.name}"; antes era Velho (velho/m) pelo provedor "Outro".]`

/** Os formatos que o celular manda: [rótulo, provedor, config do chat, api esperada]. */
const FORMATS: [string, Provider, Partial<ChatConfig>, 'chat' | 'messages'][] = [
  ['Chat Completions genérico', OPENAI, {}, 'chat'],
  ['Chat Completions do OpenRouter', OR, { toolsCompact: false }, 'chat'],
  ['Messages da Anthropic', ANTH, {}, 'messages'],
  // busca nativa de tools do OpenRouter (1.12.0): Messages API em {base}/messages
  [
    'Messages do OpenRouter (busca nativa)',
    OR,
    { enabledTools: ['web_search', 'datetime'] as ToolName[] },
    'messages'
  ]
]

describe('request de cada formato do celular (1.23.0)', () => {
  it('leva o aviso da chamada em curso e o de falha no começo da mensagem do usuário — uma vez', () => {
    for (const [label, p, cfg, api] of FORMATS) {
      const h = [user('u1'), reply('a', OLD), errorMsg(credit), user('u2')]
      const r = buildRequest(chatFor(p, cfg), s0, h, p, ENV)
      expect(r.api, label).toBe(api)
      if (label.includes('busca nativa')) expect(r.toolSearch?.mode).toBe('native-openrouter')
      const flat = JSON.stringify(r.body)
      const asText = flat.includes(
        JSON.stringify(`${CREDIT}\n\n${noticeFor(p)}\n\nu2`).slice(1, -1)
      )
      expect(asText, `${label}: ${flat.slice(0, 600)}`).toBe(true)
      expect(flat.split('Troca de modelo').length - 1, label).toBe(1)
      expect(flat.split('Sem crédito').length - 1, label).toBe(1)
      // nada pendente para a próxima mensagem
      expect(r.notes?.some((n) => n.includes('A última chamada falhou')) ?? false, label).toBe(
        false
      )
    }
    // erro no fim (antes de mandar): a nota da prévia avisa
    const r = buildRequest(chatFor(OPENAI), s0, [user('u1'), errorMsg(credit)], OPENAI, ENV)
    expect(r.notes?.some((n) => n.includes(CREDIT) && n.includes('próxima mensagem'))).toBe(true)
  })

  it('troca no meio do turno → texto do usuário DEPOIS dos resultados de tool, nunca dentro deles', () => {
    const h = [
      user('u1'),
      calls(['t1', 't2'], OLD),
      result('t1', 'saída 1'),
      result('t2', 'saída da tool')
    ]
    const noTool = (x: unknown): void => expect(JSON.stringify(x)).not.toContain('Troca de modelo')
    for (const [label, p, cfg, api] of FORMATS) {
      const r = buildRequest(chatFor(p, cfg), s0, h, p, ENV)
      const b = r.body as any
      expect(r.api, label).toBe(api)
      if (api === 'chat') {
        // Chat Completions: uma mensagem `user` depois das `tool`
        const msgs = b.messages.filter((m: any) => m.role !== 'system')
        expect(
          msgs.map((m: any) => m.role),
          label
        ).toEqual(['user', 'assistant', 'tool', 'tool', 'user'])
        expect(textOf(msgs[4].content), label).toBe(noticeFor(p))
        msgs.filter((m: any) => m.role === 'tool').forEach(noTool)
      } else {
        // Messages API: bloco de texto depois dos tool_result, na mesma mensagem do usuário
        const last = b.messages.at(-1)
        expect(last.role, label).toBe('user')
        expect(
          last.content.map((x: any) => x.type),
          label
        ).toEqual(['tool_result', 'tool_result', 'text'])
        expect(last.content[2].text, label).toBe(noticeFor(p))
        last.content.slice(0, 2).forEach(noTool)
      }
      // os avisos pendentes já vão na mensagem do aviso: nenhuma nota de "próxima mensagem"
      expect(r.notes?.some((n) => n.includes('próxima mensagem')) ?? false, label).toBe(false)
    }
    // mesmo prefixo antes e depois de gravar a resposta (sem os breakpoints de cache, que andam)
    const plain = chatFor(OPENAI, { cacheEnabled: false })
    const before = buildRequest(plain, s0, h, OPENAI, ENV).body as any
    const after = buildRequest(
      plain,
      s0,
      [...h, reply('feito', { model: 'novo', providerName: OPENAI.name })],
      OPENAI,
      ENV
    ).body as any
    expect(after.messages.slice(0, before.messages.length)).toEqual(before.messages)
  })

  it('compactação (noCurrentSwitch): o pedido de resumo não leva o aviso da chamada em curso', () => {
    const h = [user('u1'), reply('a', OLD), user('u2'), reply('b', OLD)]
    // a request normal do mesmo histórico levaria (contraprova)
    const normal = buildRequest(chatFor(OPENAI), s0, [...h, user('u3')], OPENAI, ENV)
    expect(JSON.stringify(normal.body)).toContain('Troca de modelo')
    for (const mode of ['full', 'trimmed'] as const) {
      const comp = buildCompactionRequest(
        chatFor(OPENAI),
        s0,
        h,
        OPENAI,
        'Resuma.',
        { mode, window: null },
        ENV
      )
      expect(JSON.stringify(comp.body), mode).not.toContain('Troca de modelo')
    }
    // os pontos de troca gravados continuam (não são da chamada em curso)
    const rec = [user('u1'), reply('a', A), user('u2'), reply('b', B)]
    const comp = buildCompactionRequest(
      chatFor(OPENAI),
      s0,
      rec,
      OPENAI,
      'Resuma.',
      { mode: 'full', window: null },
      ENV
    )
    expect(JSON.stringify(comp.body).split('Troca de modelo').length - 1).toBe(1)
  })
})

// ---------------- 1.24.0: process_* antigos e shell-done ----------------

describe('shell em segundo plano (1.24.0) num chat que o computador hospedou', () => {
  const legacy = (): StoredMessage[] => {
    const a = sm({
      role: 'assistant',
      content: 'Vou subir o servidor.',
      tool_calls: [
        {
          id: 'c1',
          type: 'function',
          function: {
            name: 'process_start',
            arguments: JSON.stringify({
              command: 'npm run dev',
              name: 'dev',
              wait_for: 'ready',
              cwd: '/proj',
              timeout_s: 30
            })
          }
        },
        {
          id: 'c2',
          type: 'function',
          function: { name: 'process_logs', arguments: '{"id":"p1"}' }
        },
        { id: 'c3', type: 'function', function: { name: 'process_list', arguments: '{}' } },
        { id: 'c4', type: 'function', function: { name: 'process_stop', arguments: 'xx' } }
      ],
      native: { providerId: 'x', kind: 'anthropic', model: 'm', content: [] } as any
    })
    return [
      user('suba o servidor'),
      a,
      result('c1', 'p1 rodando em /proj'),
      result('c2', 'ready'),
      result('c3', 'p1'),
      result('c4', 'parado'),
      reply('Pronto.'),
      user('e agora?')
    ]
  }

  it('chamadas antigas vão com os nomes novos (process_start → shell com background), só na cópia', () => {
    const h = legacy()
    const stored = JSON.stringify(h)
    const r = buildRequest(chatFor(OPENAI), s0, h, OPENAI, ENV)
    const a = (r.body as any).messages.find((m: any) => m.role === 'assistant' && m.tool_calls)
    expect(a.tool_calls.map((t: any) => t.function.name)).toEqual([
      'shell',
      'shell_logs',
      'shell_list',
      'shell_stop'
    ])
    expect(JSON.parse(a.tool_calls[0].function.arguments)).toEqual({
      command: 'npm run dev',
      background: true,
      name: 'dev',
      wait_for: 'ready'
    })
    expect(a.tool_calls[1].function.arguments).toBe('{"id":"p1"}')
    // argumentos que não são JSON vão como estavam
    expect(a.tool_calls[3].function.arguments).toBe('xx')
    // os resultados continuam pareados (nada vira placeholder)
    expect(JSON.stringify(r.body)).not.toContain('[Resultado indisponível]')
    expect(JSON.stringify(r.body)).not.toContain('process_')
    // o histórico salvo não muda
    expect(JSON.stringify(h)).toBe(stored)
    // Messages API: tool_use com o nome novo
    const an = buildRequest(chatFor(ANTH), s0, h, ANTH, ENV).body as any
    const uses = an.messages
      .flatMap((m: any) => (Array.isArray(m.content) ? m.content : []))
      .filter((b: any) => b.type === 'tool_use')
    expect(uses.map((u: any) => u.name)).toEqual([
      'shell',
      'shell_logs',
      'shell_list',
      'shell_stop'
    ])
    expect(uses[0].input).toEqual({
      command: 'npm run dev',
      background: true,
      name: 'dev',
      wait_for: 'ready'
    })
  })

  it('a resposta convertida perde o native (os blocos do provedor têm os nomes antigos)', () => {
    const h = legacy()
    const out = sanitizeHistory(
      h.map((m) => m.message),
      false,
      true
    )
    const a = out.find((m) => m.role === 'assistant' && m.tool_calls) as any
    expect(a.native).toBeUndefined()
    expect(a.tool_calls[0].function.name).toBe('shell')
    // sem chamada antiga, o native fica (keepNative)
    const keep = sanitizeHistory(
      [{ role: 'assistant', content: 'x', native: { content: [] } as any }],
      false,
      true
    )
    expect((keep[0] as any).native).toBeTruthy()
  })

  it('mensagem shell-done (do computador) vai ao modelo como mensagem do usuário', () => {
    const job = {
      id: 'p1',
      name: 'dev',
      command: 'npm run dev',
      exitCode: 1,
      durationMs: 65_000,
      endedBy: 'exit' as const,
      logPath: '/tmp/p1.log'
    }
    const text = shellDoneText(job, 'erro: porta ocupada')
    const done = user(text, { synthetic: true, kind: 'shell-done', shellJob: job } as any)
    expect(isDisplayOnly(done.meta)).toBe(false)
    const h = [...legacy().slice(0, 7), done]
    for (const p of [OPENAI, ANTH]) {
      const b = buildRequest(chatFor(p), s0, h, p, ENV).body as any
      const last = b.messages.at(-1)
      expect(last.role, p.name).toBe('user')
      expect(textOf(last.content), p.name).toContain(
        '[Comando em segundo plano terminou: p1 "dev" — código 1'
      )
      expect(textOf(last.content), p.name).toContain('erro: porta ocupada')
    }
    // a 1ª mensagem do usuário depois de um erro com falha: o aviso abre a shell-done também
    const withErr = [...legacy().slice(0, 7), errorMsg(credit), done]
    const last = sentMessages(withErr).at(-1)!
    expect(textOf(last.message.content).startsWith(`${CREDIT}\n\n[Comando em segundo plano`)).toBe(
      true
    )
  })
})

// ---------------- 1.25.0: delegate_task sem worktree, sem subagent_changes ----------------

describe('subagente isolado num worktree (1.25.0): o celular não oferece', () => {
  it('delegate_task do celular: sem o parâmetro worktree nem a frase dele; o resto = o do computador', () => {
    const desk = toolDefinitionFor('delegate_task', [])
    expect(desk.function.parameters.properties).toHaveProperty('worktree')
    const mine = toolDefinitions(['delegate_task'])[0]
    const { worktree: _w, ...rest } = desk.function.parameters.properties ?? {}
    void _w
    expect(mine.function.parameters.properties).toEqual(rest)
    expect(mine.function.parameters.required).toEqual(['task'])
    expect(mine.function.parameters.additionalProperties).toBe(false)
    expect(mine.function.description).not.toMatch(/worktree|subagent_changes|cópia isolada/)
    expect(mine.function.description).toContain(
      'Use para tarefas independentes ou longas e para rodar várias em paralelo. Sem mais nada a fazer'
    )
    expect(phoneToolDefinition('delegate_task')).toEqual(mine)
    expect(phoneToolDefinition('subagent_changes')).toBeNull()
  })

  it('subagent_changes nunca é oferecida (nem ligada na lista); nada de worktree em nenhuma request', () => {
    const c = chatFor(OPENAI, {
      enabledTools: [
        'delegate_task',
        'check_subagents',
        'message_subagent',
        'subagent_changes'
      ] as ToolName[]
    })
    expect(availableTools(c, { depth: 0 })).toEqual([
      'delegate_task',
      'check_subagents',
      'message_subagent'
    ])
    for (const cfg of [
      {},
      { toolsCompact: false },
      { toolsFull: ['delegate_task'] as ToolName[] }
    ] as Partial<ChatConfig>[]) {
      for (const p of [OPENAI, ANTH, OR]) {
        const chat = { ...c, config: { ...c.config, ...cfg } }
        const body = JSON.stringify(buildRequest(chat, s0, [user('oi')], p, ENV).body)
        expect(body, `${p.name} ${JSON.stringify(cfg)}`).toContain('delegate_task')
        expect(body, `${p.name} ${JSON.stringify(cfg)}`).not.toMatch(/subagent_changes|worktree/)
      }
    }
    // compacta: a descrição curta é a do app (o texto curto compartilhado — ver o relatório)
    const compact = buildRequest(c, s0, [user('oi')], OPENAI, ENV).body as any
    const d = compact.tools.find((t: any) => t.function.name === 'delegate_task')
    expect(d.function.description).toBe(TOOL_SHORT_DESCRIPTIONS.delegate_task)
    expect(d.function.parameters).toEqual({ type: 'object', properties: {} })
  })
})
