// Protocolo 1.23.0 no RUNNER do celular (= desktop e2e/modelNoticesRunner.test.ts): servidor de sync
// falso + provedor LLM FALSO com duas contas OpenAI-compatible — "LLM falso" responde, "Conta Pobre"
// (base em /pobre/) devolve o 402 do OpenRouter. Cobre: a mensagem de erro do turno grava
// `meta.failure` + model/modelName/providerName da chamada que falhou; a request que SAI leva o aviso
// de troca da chamada em curso e, depois, o de falha no começo da mensagem seguinte; troca no meio do
// turno (modelo trocado durante uma aprovação) → mensagem do usuário depois do resultado de tool, no
// mesmo lugar depois de gravada a resposta; a compactação sem o aviso da chamada em curso e com a falha
// classificada; o subagente que falha assim devolve ao pai só "Erro: <frase>" — delegate_task em
// primeiro plano, callback do segundo plano e message_subagent com wait_for_reply.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CHAT_CONFIG } from '../src/vendor/shared/defaults'
import type { ChatConfig, StoredMessage } from '../src/vendor/shared/types'
import { resetModelNames } from '../src/agent/modelNames'
import { makeHarness, until, type Harness } from './hostHarness'

const POOR = 'prov-pobre'
const CREDIT = '[Sem crédito no provedor "Conta Pobre": a chamada a pobre/m falhou.]'
/** O subagente na Conta Pobre com o modelo que o /models dela lista (o nome vem da lista). */
const PHRASE =
  'Erro: Sem crédito no provedor "Conta Pobre": a chamada a Agente falso (fake/agent) falhou.'

let h: Harness
beforeEach(async () => {
  resetModelNames()
  h = await makeHarness()
  await h.desk.put('provider', POOR, null, {
    sv: 1,
    name: 'Conta Pobre',
    kind: 'openai',
    baseUrl: `${h.llm.url}/pobre/v1`,
    apiKey: 'sk-pobre-123456789',
    headers: {},
    createdAt: 2
  })
  await h.engine.sync()
})
afterEach(async () => {
  await h.close()
})

const newChat = (cfg: Partial<ChatConfig> = {}) => {
  const { chat, session } = h.stack.repo.createChat({
    config: {
      ...DEFAULT_CHAT_CONFIG(''),
      providerId: h.providerId,
      model: 'rico/m',
      enabledTools: [],
      ...cfg
    }
  })
  return { chatId: chat.id, sid: session.id }
}
const idle = (sid: string, ms = 10_000) =>
  until(() => !h.stack.runner.isRunning(sid), ms, 'turno terminar')
const send = async (chatId: string, sid: string, text: string): Promise<void> => {
  await h.stack.host.local(chatId, 'send', { sessionId: sid, text })
  await idle(sid)
}
const path = (sid: string): StoredMessage[] => h.stack.repo.path(sid)
const textOf = (c: any): string =>
  typeof c === 'string' ? c : Array.isArray(c) ? c.map((p: any) => p.text ?? '').join('') : ''
/** O que o usuário escreveu (sem os avisos derivados, que vêm em parágrafos "[…]"). */
const said = (c: any): string =>
  textOf(c)
    .split('\n\n')
    .filter((p) => !p.startsWith('['))
    .join(' ')
    .trim()
/** A última request ao provedor cuja última mensagem do usuário é `text`. */
const hitFor = (text: string): { path: string; body: any } =>
  [...h.llm.requests].reverse().find((r) => {
    const u = [...((r.body.messages as any[]) ?? [])].reverse().find((m) => m.role === 'user')
    return said(u?.content) === text
  })! as any
const subOf = (chatId: string) => h.stack.repo.sessions(chatId).find((s) => s.depth === 1)!

describe('falha do provedor e troca de modelo no runner (1.23.0)', () => {
  it('erro de crédito no turno: meta.failure + par da chamada; a request leva o aviso de troca e, depois, o de falha', async () => {
    const { chatId, sid } = newChat()
    await send(chatId, sid, 'oi')
    const first = path(sid).find((m) => m.message.role === 'assistant')!
    expect(first.meta).toMatchObject({ model: 'rico/m', providerName: 'LLM falso' })

    // troca para a conta sem crédito (vale na próxima chamada)
    h.stack.repo.updateChat(chatId, { config: { providerId: POOR, model: 'pobre/m' } })
    await send(chatId, sid, 'de novo')
    const toPoor = hitFor('de novo')
    expect(toPoor.path.startsWith('/pobre/')).toBe(true)
    const u = toPoor.body.messages.find(
      (m: any) => m.role === 'user' && said(m.content) === 'de novo'
    )
    expect(textOf(u.content)).toBe(
      '[Troca de modelo: agora responde pobre/m pelo provedor "Conta Pobre"; antes era rico/m pelo provedor "LLM falso".]\n\nde novo'
    )
    const err = path(sid).find((m) => m.meta.kind === 'error')!
    expect(err).toBeTruthy()
    expect(err.meta.failure).toEqual({ kind: 'credit' })
    expect(err.meta.model).toBe('pobre/m')
    expect(err.meta.modelName).toBeUndefined()
    expect(err.meta.providerName).toBe('Conta Pobre')
    expect(err.meta.error).toMatch(/402[\s\S]*Insufficient credits/)
    // a mensagem gravada (o que sincroniza) é só a do usuário: os avisos ficam na cópia
    expect(
      path(sid)
        .filter((m) => m.message.role === 'user')
        .map((m) => m.message.content)
    ).toEqual(['oi', 'de novo'])

    // de volta à conta que responde: o aviso de falha abre a mensagem; sem troca (a última resposta
    // é do mesmo par) e sem o aviso de troca na mensagem da chamada que falhou
    h.stack.repo.updateChat(chatId, { config: { providerId: h.providerId, model: 'rico/m' } })
    await send(chatId, sid, 'voltei')
    const back = hitFor('voltei')
    expect(back.path.startsWith('/pobre/')).toBe(false)
    const users = back.body.messages
      .filter((m: any) => m.role === 'user')
      .map((m: any) => textOf(m.content))
    expect(users).toEqual(['oi', 'de novo', `${CREDIT}\n\nvoltei`])
    expect(JSON.stringify(back.body)).not.toContain('Troca de modelo')
    expect(path(sid).at(-1)!.message.content).toBe('ok: voltei')
  })

  it('troca no meio do turno (modelo trocado durante a aprovação): o aviso vai DEPOIS do resultado de tool, no mesmo lugar depois de gravada a resposta', async () => {
    const { chatId, sid } = newChat({
      enabledTools: ['web_search'],
      approvalModes: { search: 'lists' },
      cacheEnabled: false
    })
    await h.stack.host.local(chatId, 'send', { sessionId: sid, text: '/search gatos' })
    await until(() => h.stack.runner.approvals.list().length === 1, 8000, 'aprovação')
    h.stack.repo.updateChat(chatId, { config: { model: 'rico/outro' } })
    const n0 = h.llm.requests.length
    h.stack.runner.approve(h.stack.runner.approvals.list()[0].id, 'allow')
    await idle(sid)
    const NOTICE =
      '[Troca de modelo: agora responde rico/outro pelo provedor "LLM falso"; antes era rico/m pelo provedor "LLM falso".]'
    const mid = h.llm.requests
      .slice(n0)
      .find((r) => (r.body.messages as any[]).some((m) => m.role === 'tool'))!.body as any
    const msgs = mid.messages.filter((m: any) => m.role !== 'system')
    expect(msgs.map((m: any) => m.role)).toEqual(['user', 'assistant', 'tool', 'user'])
    expect(msgs[3].content).toBe(NOTICE)
    expect(textOf(msgs[2].content)).toContain('Resultado um para gatos')
    expect(textOf(msgs[2].content)).not.toContain('Troca de modelo')
    // a resposta do modelo novo foi gravada com ele e continuou do resultado da tool
    const answer = path(sid).at(-1)!
    expect(answer.meta.model).toBe('rico/outro')
    expect(String(answer.message.content)).toContain('Resultado recebido (web_search)')
    // o histórico salvo não tem o aviso
    expect(JSON.stringify(path(sid))).not.toContain('Troca de modelo')

    // próximo turno: o mesmo prefixo (a mensagem do aviso no mesmo lugar — cache estável)
    await send(chatId, sid, 'mais')
    const next = hitFor('mais').body
    const nmsgs = next.messages.filter((m: any) => m.role !== 'system')
    expect(nmsgs.slice(0, msgs.length)).toEqual(msgs)
    expect(nmsgs.map((m: any) => m.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'user',
      'assistant',
      'user'
    ])
    expect(JSON.stringify(next).split('Troca de modelo').length - 1).toBe(1)
  })

  it('compactação: sem o aviso da chamada em curso; a falha dela grava meta.failure', async () => {
    const { chatId, sid } = newChat()
    await send(chatId, sid, 'um')
    await send(chatId, sid, 'dois')
    h.stack.repo.updateChat(chatId, { config: { providerId: POOR, model: 'pobre/m' } })
    const n0 = h.llm.requests.length
    await h.stack.host.local(chatId, 'compact', { sessionId: sid })
    await until(() => path(sid).some((m) => m.meta.kind === 'error'), 10_000, 'erro da compactação')
    await idle(sid)
    const reqs = h.llm.requests.slice(n0)
    expect(reqs.length).toBeGreaterThan(0)
    expect(reqs.every((r) => r.path.startsWith('/pobre/'))).toBe(true)
    // o pedido de resumo não é resposta da conversa: nada de "Troca de modelo"
    for (const r of reqs) expect(JSON.stringify(r.body)).not.toContain('Troca de modelo')
    const err = path(sid).find((m) => m.meta.kind === 'error')!
    expect(String(err.meta.error)).toMatch(/^Falha ao compactar: /)
    expect(err.meta).toMatchObject({
      failure: { kind: 'credit' },
      model: 'pobre/m',
      providerName: 'Conta Pobre'
    })
    expect(path(sid).some((m) => m.meta.kind === 'compaction')).toBe(false)
  })
})

describe('subagente que falha sem crédito: o pai recebe só a frase (1.23.0)', () => {
  const delegate = (extra: Record<string, unknown> = {}) =>
    `/tool delegate_task ${JSON.stringify({
      task: 'pesquise o tempo',
      title: 'Pesquisa',
      provider: 'Conta Pobre',
      model: 'fake/agent',
      ...extra
    })}`

  it('delegate_task em primeiro plano: o resultado é "Erro: <frase>" (sem o HTTP cru) e volta assim ao modelo', async () => {
    const { chatId, sid } = newChat({ enabledTools: ['delegate_task'] })
    await send(chatId, sid, delegate())
    const tool = path(sid).find((m) => m.message.role === 'tool')!
    expect(tool.message.content).toBe(PHRASE)
    expect(tool.meta.toolStatus).toBe('error')
    // o que voltou ao modelo do pai na request seguinte
    const fim = h.llm.requests.filter((r) => !r.path.startsWith('/pobre/')).at(-1)!.body as any
    const sent = fim.messages.find((m: any) => m.role === 'tool')
    expect(textOf(sent.content)).toBe(PHRASE)
    expect(JSON.stringify(fim)).not.toContain('402')
    // o erro do subagente fica gravado com a falha classificada e o par
    const sub = subOf(chatId)
    expect(tool.meta.subSessionId).toBe(sub.id)
    const err = path(sub.id).find((m) => m.meta.kind === 'error')!
    expect(err.meta).toMatchObject({
      failure: { kind: 'credit' },
      model: 'fake/agent',
      modelName: 'Agente falso',
      providerName: 'Conta Pobre'
    })
  })

  it('delegate_task em segundo plano: o callback que chega ao pai também é só a frase', async () => {
    const { chatId, sid } = newChat({ enabledTools: ['delegate_task'] })
    await h.stack.host.local(chatId, 'send', {
      sessionId: sid,
      text: delegate({ background: true })
    })
    await until(
      () => path(sid).some((m) => m.meta.kind === 'subagent-callback'),
      10_000,
      'callback'
    )
    await idle(sid)
    const cb = path(sid).find((m) => m.meta.kind === 'subagent-callback')!
    const text = textOf(cb.message.content)
    expect(text).toMatch(/^\[Subagente "Pesquisa" \(id [^)]+\) falhou\]\n/)
    expect(text.endsWith(`\n${PHRASE}`)).toBe(true)
    expect(text).not.toContain('HTTP')
  })

  it('message_subagent com wait_for_reply a um subagente que falha de novo: só a frase', async () => {
    const { chatId, sid } = newChat({ enabledTools: ['delegate_task', 'message_subagent'] })
    await send(chatId, sid, delegate())
    const sub = subOf(chatId)
    await send(
      chatId,
      sid,
      `/tool message_subagent ${JSON.stringify({ id: sub.id, message: 'tente de novo', wait_for_reply: true })}`
    )
    const tools = path(sid).filter((m) => m.message.role === 'tool')
    expect(tools).toHaveLength(2)
    expect(tools[1].message.content).toBe(PHRASE)
    expect(tools[1].meta.toolStatus).toBe('error')
    // o subagente retomou e falhou de novo (dois erros gravados nele)
    expect(path(sub.id).filter((m) => m.meta.kind === 'error')).toHaveLength(2)
  })
})
