// Provedor LLM FALSO (OpenAI-compatible SSE + Anthropic /messages) e páginas falsas para os testes
// do host no celular — nunca gasta cota de API paga. Também roda sozinho para o E2E no emulador:
//   node tests/fakes/fakeLlm.ts [porta]          (Node ≥ 23: tira os tipos sozinho)
// O comportamento segue o texto da última mensagem do usuário:
//   "/search <q>"  → web_search;  "/browse <url>" → browse_url;  "/ask" → ask_user;
//   "/models" → list_models;  "/slow" → resposta longa e lenta (para Parar/⚡/segundo plano);
//   "/fail" → HTTP 400 do provedor;  "/cut" → corta a conexão na 1ª tentativa (card de retry);
//   fase 4b: "/remember <título>: <fato>" → memory_write (perfil);  "/recall <q>" → memory_search;
//   "/whoami" → responde com os títulos do índice <memory> do system prompt;
//   "/delegate <tarefa>" → delegate_task;  "/delegate-bg <tarefa>" → em segundo plano;
//   "/delegate-low <tarefa>" → delegate_task com reasoning_effort "low";
//   "/wait" → wait_subagents;  "/subs" → check_subagents;  "/sleep <ms> <texto>" → espera e responde;
//   "/tool <nome> <json>" → essa tool com esses argumentos;
//   1.23.0: provedor com a base em "/pobre/…" → toda chamada de modelo dá o 402 do OpenRouter (sem
//   crédito); os avisos derivados ("[Sem crédito…]", "[Troca de modelo: …]") no começo do texto do
//   usuário não contam para o comando, e uma mensagem `user` só com eles no fim (troca no meio do
//   turno) não esconde o resultado de tool anterior;
//   "/tell <chat_id> <msg>" → send_to_chat;  "/ask-chat <chat_id> <msg>" → com wait_for_reply;
//   "/chats" → list_chats;  "/info" → get_chat_info;  "/history <q>" → read_history (todos os chats);
//   "/big" → resposta longa (enche o contexto para a compactação automática);
//   1.11.0: "/now [formato]" → datetime;  "/lookup <nomes…>" → tool_search (tools compactadas;
//   "/lookup-old <nomes…>" com o nome antigo search_tool);
//   "/badargs" → web_search com argumentos inválidos ({ q } em vez de { query });
//   "/omitted [ms]" (Messages API) → bloco thinking SEM texto (`display: "omitted"` dos Claude ≥ 4.7)
//   aberto por ms (padrão 600) e depois a resposta — o "Pensando… · N s" sem texto do raciocínio;
//   1.12.0: na Messages API com tools adiadas (`defer_loading`), "/now" faz antes a busca do servidor
//   (server_tool_use + tool_search_tool_result com a referência ao datetime) — o chip na conversa;
//   requests laterais: compactação (prompt de resumo) → <conversation_summary>…; título (prompt do
//   título) → "Título: <palavras>"; extração de memórias → memory_write com "meu nome é X" (ou "meu nome e X", sem acento: o adb não digita "é");
//   resto → "ok: <texto>" (com raciocínio e usage com custo).
//   "/chain" → três chamadas de datetime seguidas, sem texto entre elas (raciocínio na 1ª e na 3ª), e a
//   resposta final com raciocínio (o trilho do agente ligando respostas seguidas);
// Depois de um resultado de tool → "Resultado recebido (<tool>): <início do resultado>".
// Rotas extras: GET /models, GET /ddg (HTML no formato do DuckDuckGo), GET /page/<nome> (HTML).
// Fase 6 (voz): `/audio/transcriptions`, `/audio/speech` e o formato da ElevenLabs (`fakeVoice.ts`);
// na chamada de voz, "tchau"/"desligar" com a tool `end_call` disponível → despedida + end_call.
//   FAKE_STT_FIXTURES=<pasta com .wav + .txt> → transcrições determinísticas por fixture.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { handleVoice, loadFixtures, type FakeVoiceState, type VoiceFixture } from './fakeVoice.ts'
import { CALL_END_NOTE, CALL_START_NOTE } from '@shared/voiceCallMarks'
import { INTERRUPT_NOTICE } from '@shared/interrupted'

type Msg = { role: string; content?: unknown; tool_calls?: unknown[]; tool_call_id?: string }

export interface FakeLlm {
  url: string
  port: number
  requests: { path: string; body: Record<string, unknown> }[]
  voice: FakeVoiceState
  close(): Promise<void>
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/**
 * Avisos derivados no começo do texto do usuário (só na cópia enviada): falha do provedor e troca de
 * modelo (protocolo 1.23.0, @shared/modelNotices) — não são o comando.
 */
const DERIVED_NOTICE = /^\[(?:Sem crédito|Limite de uso atingido|Troca de modelo:)[^\]]*\]\s*/
const withoutNotices = (t: string): string => {
  let s = t
  for (let m = DERIVED_NOTICE.exec(s); m; m = DERIVED_NOTICE.exec(s)) s = s.slice(m[0].length)
  return s
}
const withoutCallNote = (t: string): string => {
  // ordem (§4.3.8): falhas, interrupção (1.21.0, @shared/interrupted), troca, notas da chamada
  t = withoutNotices(t)
  if (t.startsWith(INTERRUPT_NOTICE)) t = withoutNotices(t.slice(INTERRUPT_NOTICE.length).trim())
  for (const n of [CALL_START_NOTE, CALL_END_NOTE])
    if (t.startsWith(n)) return t.slice(n.length).trim()
  return t
}
/** Corpo cru do 402 do OpenRouter sem crédito (o provedor "/pobre/" — 1.23.0, falha `credit`). */
export const OR_402 =
  '{"error":{"message":"Insufficient credits. Add more using https://openrouter.ai/settings/credits","code":402}}'

const textOf = (c: unknown): string =>
  typeof c === 'string'
    ? c
    : Array.isArray(c)
      ? c
          .map((p) =>
            p && typeof p === 'object' && 'text' in p
              ? String((p as { text: unknown }).text ?? '')
              : ''
          )
          .join('')
      : ''

export const DDG_HTML = (q: string): string => `<html><body>
<div class="result results_links web-result"><a class="result__a" href="https://exemplo.com/um">Resultado um para ${q}</a>
<a class="result__snippet">Primeiro trecho sobre ${q}.</a></div>
<div class="result results_links web-result"><a class="result__a" href="https://exemplo.com/dois">Resultado dois</a>
<a class="result__snippet">Segundo trecho.</a></div>
</body></html>`

export const PAGE_HTML = (
  name: string
): string => `<!doctype html><html><head><title>Página ${name}</title></head>
<body><nav>menu menu menu</nav><main><article><h1>Título da página ${name}</h1>
<p>Este é o conteúdo principal da página falsa <b>${name}</b>, com texto suficiente para a extração.</p>
<p>Segundo parágrafo com <a href="/outra">um link</a>.</p></article></main><footer>rodapé</footer></body></html>`

export function startFakeLlm(
  port = 0,
  opts: { delay?: number; voiceFixtures?: VoiceFixture[] } = {}
): Promise<FakeLlm> {
  const requests: FakeLlm['requests'] = []
  const voice: FakeVoiceState = { fixtures: opts.voiceFixtures ?? [], log: [] }
  const cutOnce = new Set<string>()
  const delay = opts.delay ?? 25

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const bufs: Buffer[] = []
    for await (const c of req) bufs.push(c as Buffer)
    const buf = Buffer.concat(bufs)
    const raw = buf.toString()
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname
    if (handleVoice(req, res, buf, url, voice)) return
    if (req.method === 'GET' && path.endsWith('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          data: [
            {
              id: 'fake/agent',
              name: 'Agente falso',
              context_length: 64000,
              pricing: { prompt: '0.000001', completion: '0.000002' },
              supported_parameters: ['tools', 'temperature', 'max_tokens']
            },
            {
              id: 'fake/no-temp',
              name: 'Sem temperature',
              supported_parameters: ['tools', 'max_tokens']
            }
          ]
        })
      )
      return
    }
    if (req.method === 'GET' && path.startsWith('/ddg')) {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(DDG_HTML(url.searchParams.get('q') ?? 'busca'))
      return
    }
    if (req.method === 'POST' && path.startsWith('/ddg')) {
      const q = new URLSearchParams(raw).get('q') ?? 'busca'
      res.writeHead(200, { 'Content-Type': 'text/html' })
      res.end(DDG_HTML(q))
      return
    }
    if (path.startsWith('/page/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(PAGE_HTML(path.slice(6)))
      return
    }
    let body: Record<string, unknown> = {}
    try {
      body = JSON.parse(raw || '{}')
    } catch {
      /* corpo inválido */
    }
    requests.push({ path, body })
    // provedor sem crédito (1.23.0): toda chamada de modelo dele devolve o 402 do OpenRouter
    if (path.startsWith('/pobre/')) {
      res.writeHead(402, { 'Content-Type': 'application/json' })
      res.end(OR_402)
      return
    }
    const anthropic = path.endsWith('/messages')
    const msgs = (body.messages ?? []) as Msg[]
    // troca de modelo no meio do turno (1.23.0, Chat Completions): o aviso vem numa mensagem `user`
    // só com ele DEPOIS dos resultados de tool — o turno continua a partir dos resultados
    const tailMsg = msgs[msgs.length - 1]
    const tailText = tailMsg?.role === 'user' ? textOf(tailMsg.content).trim() : ''
    const noticeOnly = msgs.length > 1 && !!tailText && !withoutNotices(tailText).trim()
    const last = noticeOnly ? msgs[msgs.length - 2] : tailMsg
    const lastUser = [...msgs]
      .reverse()
      .find((m) => m.role === 'user' && !(noticeOnly && m === tailMsg))
    // a nota dos marcadores da chamada (no começo da 1ª fala da chamada / da 1ª mensagem depois
    // dela) não é o comando: o texto do usuário vem depois dela
    const text = withoutCallNote(textOf(lastUser?.content).trim())
    const model = String(body.model ?? 'fake/agent')
    const system =
      textOf(msgs.find((m) => m.role === 'system')?.content) +
      (typeof body.system === 'string'
        ? body.system
        : Array.isArray(body.system)
          ? textOf(body.system)
          : '')

    if (text.startsWith('/fail') && last?.role === 'user') {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'modelo falso recusou o pedido' } }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })

    // ---------------- OpenAI-compatible ----------------
    const chunk = (delta: Record<string, unknown>, finish?: string): string =>
      `data: ${JSON.stringify({
        id: 'x',
        model,
        choices: [{ index: 0, delta, ...(finish ? { finish_reason: finish } : {}) }],
        ...(finish
          ? {
              usage: {
                prompt_tokens: 120,
                completion_tokens: 40,
                prompt_tokens_details: { cached_tokens: 20 },
                cost: 0.00042
              }
            }
          : {})
      })}\n\n`
    // ---------------- Anthropic ----------------
    const ev = (type: string, data: Record<string, unknown>): string =>
      `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`

    const write = (s: string): boolean => (res.destroyed ? false : res.write(s))

    const streamText = async (content: string, reasoning = '', words?: string[]): Promise<void> => {
      const parts = words ?? content.split(/(?<= )/)
      if (anthropic) {
        write(
          ev('message_start', {
            message: { id: 'm', model, usage: { input_tokens: 100, output_tokens: 1 } }
          })
        )
        let i = 0
        if (reasoning) {
          write(
            ev('content_block_start', {
              index: i,
              content_block: { type: 'thinking', thinking: '' }
            })
          )
          write(
            ev('content_block_delta', {
              index: i,
              delta: { type: 'thinking_delta', thinking: reasoning }
            })
          )
          write(ev('content_block_stop', { index: i }))
          i++
        }
        write(ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } }))
        for (const w of parts) {
          if (
            !write(ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: w } }))
          )
            return
          await sleep(delay)
        }
        write(ev('content_block_stop', { index: i }))
        write(
          ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 40 } })
        )
        write(ev('message_stop', {}))
        res.end()
        return
      }
      write(chunk({ role: 'assistant' }))
      for (const r of reasoning ? reasoning.split(/(?<= )/) : []) {
        write(chunk({ reasoning: r }))
        await sleep(delay)
      }
      for (const w of parts) {
        if (res.destroyed) return
        write(chunk({ content: w }))
        await sleep(delay)
      }
      write(chunk({}, 'stop'))
      res.end('data: [DONE]\n\n')
    }

    const toolCall = async (
      name: string,
      args: Record<string, unknown>,
      lead = '',
      /** Raciocínio antes da chamada (só no formato OpenAI). */
      reasoning = ''
    ): Promise<void> => {
      const a = JSON.stringify(args)
      const id = `call_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      if (anthropic) {
        write(
          ev('message_start', {
            message: { id: 'm', model, usage: { input_tokens: 100, output_tokens: 1 } }
          })
        )
        let i = 0
        if (lead) {
          write(ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }))
          write(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: lead } }))
          write(ev('content_block_stop', { index: 0 }))
          i = 1
        }
        write(
          ev('content_block_start', {
            index: i,
            content_block: { type: 'tool_use', id, name, input: {} }
          })
        )
        write(
          ev('content_block_delta', {
            index: i,
            delta: { type: 'input_json_delta', partial_json: a.slice(0, 5) }
          })
        )
        await sleep(delay)
        write(
          ev('content_block_delta', {
            index: i,
            delta: { type: 'input_json_delta', partial_json: a.slice(5) }
          })
        )
        write(ev('content_block_stop', { index: i }))
        write(
          ev('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 20 } })
        )
        write(ev('message_stop', {}))
        res.end()
        return
      }
      write(chunk({ role: 'assistant', ...(lead ? { content: lead } : {}) }))
      if (reasoning) write(chunk({ reasoning }))
      await sleep(delay)
      write(
        chunk({
          tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: '' } }]
        })
      )
      write(chunk({ tool_calls: [{ index: 0, function: { arguments: a.slice(0, 5) } }] }))
      await sleep(delay)
      write(chunk({ tool_calls: [{ index: 0, function: { arguments: a.slice(5) } }] }))
      write(chunk({}, 'tool_calls'))
      res.end('data: [DONE]\n\n')
    }

    /** Busca nativa de tools (1.12.0): texto + busca do servidor + a tool achada, num turno só. */
    const nativeSearchCall = async (
      name: string,
      args: Record<string, unknown>,
      lead: string
    ): Promise<void> => {
      const id = `toolu_${Date.now().toString(36)}`
      const srv = `srvtoolu_${Date.now().toString(36)}`
      write(
        ev('message_start', {
          message: { id: 'm', model, usage: { input_tokens: 100, output_tokens: 1 } }
        })
      )
      write(ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } }))
      write(ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: lead } }))
      write(ev('content_block_stop', { index: 0 }))
      write(
        ev('content_block_start', {
          index: 1,
          content_block: { type: 'server_tool_use', id: srv, name: 'tool_search_tool_regex' }
        })
      )
      write(
        ev('content_block_delta', {
          index: 1,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify({ pattern: name }) }
        })
      )
      write(ev('content_block_stop', { index: 1 }))
      await sleep(delay)
      write(
        ev('content_block_start', {
          index: 2,
          content_block: {
            type: 'tool_search_tool_result',
            tool_use_id: srv,
            content: {
              type: 'tool_search_tool_search_result',
              tool_references: [{ type: 'tool_reference', tool_name: name }]
            }
          }
        })
      )
      write(ev('content_block_stop', { index: 2 }))
      write(
        ev('content_block_start', {
          index: 3,
          content_block: { type: 'tool_use', id, name, input: {} }
        })
      )
      write(
        ev('content_block_delta', {
          index: 3,
          delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) }
        })
      )
      write(ev('content_block_stop', { index: 3 }))
      write(
        ev('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 30 } })
      )
      write(ev('message_stop', {}))
      res.end()
    }

    // depois de um resultado de tool: responde citando o resultado
    const toolResult = anthropic
      ? (() => {
          const c = last?.content
          if (last?.role !== 'user' || !Array.isArray(c)) return null
          const r = c.find(
            (p) => p && typeof p === 'object' && (p as { type?: string }).type === 'tool_result'
          ) as { content?: unknown } | undefined
          return r ? textOf(r.content) || String(r.content ?? '') : null
        })()
      : last?.role === 'tool'
        ? textOf(last.content)
        : null
    // ---------------- requests laterais (compactação, título, extração) ----------------
    if (text.startsWith('A conversa acima está ficando longa demais')) {
      const users = msgs
        .filter((m) => m.role === 'user')
        .map((m) => textOf(m.content).replace(/\s+/g, ' ').slice(0, 60))
        .filter((t) => t && !t.startsWith('A conversa acima'))
      await streamText(
        `<conversation_summary>Resumo falso: ${users.length} mensagens do usuário (${users.slice(-3).join(' | ')}).</conversation_summary>`
      )
      return
    }
    // Smart-Approve → coleta automática de contexto: APPEND com a fala nova do usuário
    if (system.startsWith('You maintain a short "captured context"')) {
      const user =
        /New message\(s\) typed by the user[^\n]*\n"""\n([\s\S]*?)\n"""/.exec(text)?.[1] ?? ''
      const line =
        user
          .split('\n')
          .filter((l) => l.trim())
          .pop() ?? ''
      await streamText(line ? `APPEND\n- Usuário disse: ${line.trim()}` : 'KEEP')
      return
    }
    if (system.startsWith('Você dá nome a conversas')) {
      const msg = /<message>\n([\s\S]*?)\n<\/message>/.exec(text)?.[1] ?? text
      const words = msg
        .replace(/[^\p{L}\p{N} ]+/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length > 2 && !w.startsWith('/'))
        .slice(0, 3)
      await streamText(
        `Título: ${words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') || 'Conversa'} (auto)`
      )
      return
    }
    if (system.startsWith('Você mantém a memória de longo prazo')) {
      if (last?.role === 'tool' || (anthropic && Array.isArray(last?.content))) {
        await streamText('nada mais a registrar')
        return
      }
      const m = /meu nome\s+(?:[ée]\s+)?([\p{L}]+)/iu.exec(text)
      if (!m) {
        await streamText('nada a registrar')
        return
      }
      return toolCall('memory_write', {
        category: 'profile',
        title: 'Nome do usuário',
        summary: `Chama-se ${m[1]}`,
        ops: [{ op: 'add', fact: `O usuário se chama ${m[1]}` }]
      })
    }

    // "/chain" (trilho do agente): três chamadas seguidas sem texto entre elas — com raciocínio na
    // 1ª e na 3ª — e a resposta final com raciocínio (respostas só de passos, uma depois da outra)
    if (text.startsWith('/chain')) {
      const userAt = msgs.map((m) => m.role).lastIndexOf('user')
      const steps = msgs.slice(userAt + 1).filter((m) => m.role === 'tool').length
      if (steps < 3)
        return toolCall(
          'datetime',
          {},
          '',
          steps === 1 ? '' : `Passo ${steps + 1}: conferir a hora de novo.`
        )
      await streamText('Pronto: três passos seguidos no mesmo trilho.', 'Fechando a resposta.')
      return
    }

    if (toolResult !== null) {
      const name = (() => {
        for (let i = msgs.length - 1; i >= 0; i--) {
          const tc = msgs[i].tool_calls as { function?: { name?: string } }[] | undefined
          if (tc?.length) return tc[0].function?.name ?? 'tool'
          const c = msgs[i].content
          if (Array.isArray(c)) {
            const tu = c.find((p) => (p as { type?: string }).type === 'tool_use') as
              { name?: string } | undefined
            if (tu) return tu.name ?? 'tool'
          }
        }
        return 'tool'
      })()
      // localização: devolve o resultado em Markdown (links de mapa tocáveis no E2E)
      if (name === 'nearby_places' || name === 'get_location') {
        const body = toolResult
          .split('\n')
          .filter((l) => !/^(Busca|Fonte|Ao responder):?/.test(l))
          .join('\n')
          .slice(0, 4000)
        await streamText(`Resultado recebido (${name}):\n\n${body}`)
        return
      }
      await streamText(
        `Resultado recebido (${name}): ${toolResult.replace(/\s+/g, ' ').slice(0, 120)}`
      )
      return
    }
    if (text.startsWith('/remember')) {
      const [title, fact] = text
        .slice(9)
        .split(':')
        .map((x) => x.trim())
      return toolCall(
        'memory_write',
        {
          category: 'profile',
          title: title || 'Fato',
          summary: fact ?? '',
          ops: [{ op: 'add', fact: fact || title || 'fato' }]
        },
        'Vou guardar. '
      )
    }
    if (text.startsWith('/recall'))
      return toolCall('memory_search', { query: text.slice(7).trim() || 'usuário' })
    if (text.startsWith('/whoami')) {
      const titles = [...system.matchAll(/^- (m[0-9a-z]+) · ([^\n—]+)/gm)].map((x) => x[2].trim())
      await streamText(
        titles.length ? `Pelo índice da memória: ${titles.join('; ')}` : 'Não vejo nada na memória.'
      )
      return
    }
    if (text.startsWith('/delegate-bg'))
      return toolCall('delegate_task', {
        task: text.slice(12).trim() || 'tarefa',
        title: 'Ajudante em segundo plano',
        background: true
      })
    // esforço próprio do subagente (protocolo 1.18.0)
    if (text.startsWith('/delegate-low'))
      return toolCall('delegate_task', {
        task: text.slice(13).trim() || 'tarefa',
        title: 'Ajudante leve',
        reasoning_effort: 'low'
      })
    if (text.startsWith('/delegate'))
      return toolCall('delegate_task', {
        task: text.slice(9).trim() || 'tarefa',
        title: 'Ajudante'
      })
    // qualquer tool com argumentos JSON: "/tool <nome> <json>" (ex.: check_subagents com all=true)
    if (text.startsWith('/tool ')) {
      const m = /^\/tool\s+(\S+)\s*([\s\S]*)$/.exec(text)
      return toolCall(m?.[1] ?? 'datetime', JSON.parse(m?.[2]?.trim() || '{}'))
    }
    if (text.startsWith('/wait')) return toolCall('wait_subagents', { timeout_s: 30 })
    if (text.startsWith('/subs')) return toolCall('check_subagents', {})
    if (text.startsWith('/sleep')) {
      const [, ms, ...rest] = text.split(/\s+/)
      await sleep(Number(ms) || 500)
      await streamText(`ok: ${rest.join(' ') || 'acordei'}`)
      return
    }
    if (text.startsWith('/tell') || text.startsWith('/ask-chat')) {
      const wait = text.startsWith('/ask-chat')
      const [, id, ...rest] = text.split(/\s+/)
      return toolCall('send_to_chat', {
        chat_id: id,
        message: rest.join(' ') || 'olá',
        ...(wait ? { wait_for_reply: true, timeout_s: 60 } : {})
      })
    }
    // chamada de voz: despedida + end_call (só com a tool oferecida — turnos da chamada)
    const tools = (body.tools ?? []) as { function?: { name?: string }; name?: string }[]
    const hasEndCall = tools.some((t) => (t.function?.name ?? t.name) === 'end_call')
    if (hasEndCall && /tchau|desligar/i.test(text) && !toolResult)
      return toolCall('end_call', { reason: 'o usuário se despediu' }, 'Até mais, tchau! ')
    // previsão do tempo (1.16.0, portátil): /weather <args JSON>
    if (text.startsWith('/weather'))
      return toolCall('weather', JSON.parse(text.slice(8).trim() || '{}'), 'Vou ver a previsão. ')
    // localização (tools só do celular): /where · /near <o quê> [raio] · /near-at <lugar> | <o quê>
    if (text.startsWith('/where')) return toolCall('get_location', {}, 'Vou ver onde você está. ')
    if (text.startsWith('/near-at')) {
      const [place, what] = text
        .slice(8)
        .split('|')
        .map((x) => x.trim())
      return toolCall('nearby_places', { what: what || 'café', near: place, limit: 5 })
    }
    if (text.startsWith('/near')) {
      const m = /^\/near\s+(.*?)(?:\s+(\d+))?$/.exec(text)
      return toolCall(
        'nearby_places',
        {
          what: m?.[1]?.trim() || 'café',
          limit: 5,
          ...(m?.[2] ? { radius_m: Number(m[2]) } : {})
        },
        'Vou procurar por perto. '
      )
    }
    // tools compactadas e datetime (1.11.0)
    if (text.startsWith('/now')) {
      const format = text.slice(4).trim()
      if (anthropic && raw.includes('"defer_loading":true'))
        return nativeSearchCall('datetime', format ? { format } : {}, 'Vou ver a hora. ')
      return toolCall('datetime', format ? { format } : {}, 'Vou ver a hora. ')
    }
    // 1.12.0: a tool se chama tool_search; "/lookup-old" usa o nome antigo (histórico ≤ 1.11.0)
    if (text.startsWith('/lookup')) {
      const old = text.startsWith('/lookup-old')
      return toolCall(old ? 'search_tool' : 'tool_search', {
        names: text
          .slice(old ? 11 : 7)
          .split(/[\s,]+/)
          .filter(Boolean)
      })
    }
    if (text.startsWith('/badargs')) return toolCall('web_search', { q: 'clima' })
    if (text.startsWith('/chats')) return toolCall('list_chats', {})
    if (text.startsWith('/info')) return toolCall('get_chat_info', {})
    if (text.startsWith('/history'))
      return toolCall('read_history', { query: text.slice(8).trim() || 'ok', scope: 'all' })
    if (text.startsWith('/big'))
      return streamText(`ok: ${'texto longo para encher o contexto '.repeat(400)}`)
    if (text.startsWith('/search'))
      return toolCall('web_search', { query: text.slice(7).trim() || 'clima' }, 'Vou pesquisar. ')
    if (text.startsWith('/browse')) return toolCall('browse_url', { url: text.slice(7).trim() })
    if (text.startsWith('/models')) return toolCall('list_models', {})
    if (text.startsWith('/ask'))
      return toolCall('ask_user', {
        questions: [
          {
            title: 'Qual sabor?',
            options: [
              { title: 'Chocolate', icon: '🍫', description: 'clássico' },
              { title: 'Morango', icon: 'heart' }
            ]
          }
        ]
      })
    if (text.startsWith('/cut') && !cutOnce.has(text)) {
      cutOnce.add(text)
      write(chunk({ role: 'assistant' }))
      write(chunk({ content: 'parcial que vai ' }))
      await sleep(80)
      res.destroy()
      return
    }
    if (text.startsWith('/omitted') && anthropic) {
      const ms = Number(text.split(/\s+/)[1]) || 600
      write(
        ev('message_start', {
          message: { id: 'm', model, usage: { input_tokens: 100, output_tokens: 1 } }
        })
      )
      write(
        ev('content_block_start', { index: 0, content_block: { type: 'thinking', thinking: '' } })
      )
      await sleep(ms)
      write(
        ev('content_block_delta', {
          index: 0,
          delta: { type: 'signature_delta', signature: 'sig' }
        })
      )
      write(ev('content_block_stop', { index: 0 }))
      await sleep(Math.min(ms, 300))
      write(ev('content_block_start', { index: 1, content_block: { type: 'text', text: '' } }))
      write(
        ev('content_block_delta', {
          index: 1,
          delta: { type: 'text_delta', text: 'ok: pensei sem mostrar' }
        })
      )
      write(ev('content_block_stop', { index: 1 }))
      write(
        ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 40 } })
      )
      write(ev('message_stop', {}))
      res.end()
      return
    }
    if (text.startsWith('/slow'))
      return streamText(
        '',
        'pensando devagar',
        Array.from({ length: 400 }, (_, i) => `palavra${i} `)
      )
    await streamText(`ok: ${text || 'de novo'}`, 'pensando no pedido')
  }

  const server: Server = createServer((req, res) => {
    handler(req, res).catch(() => res.destroy())
  })
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const p = (server.address() as { port: number }).port
      resolve({
        url: `http://127.0.0.1:${p}`,
        port: p,
        requests,
        voice,
        close: () =>
          new Promise((r) => {
            server.closeAllConnections?.()
            server.close(() => r())
          })
      })
    })
  })
}

// execução direta (E2E): node tests/fakes/fakeLlm.ts 8790
if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? 8790)
  const dir = process.env.FAKE_STT_FIXTURES
  void startFakeLlm(port, {
    delay: Number(process.env.FAKE_LLM_DELAY ?? 60),
    ...(dir ? { voiceFixtures: loadFixtures(dir) } : {})
  }).then((s) => {
    if (dir) s.voice.micDir = dir
    console.log(`LLM falso em ${s.url}`)
    if (dir) console.log(`fixtures de voz: ${JSON.stringify(s.voice.fixtures)}`)
  })
}
