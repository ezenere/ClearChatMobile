// Subagentes no runner do celular (= desktop): check_subagents mostra por padrão só os ATIVOS, com as
// últimas ações (tool + argumento principal), e `all: true` lista todos (@shared/subagentList,
// pedido de 2026-12-07); um `meta.subSessionId` de sessão apagada (limpeza do host, protocolo 1.25.0
// §4.3.6) não quebra nada — check_subagents não lista, message_subagent / cancel_subagent /
// wait_subagents dão "subagente não encontrado"; `delegate_task.worktree` (1.25.0, só no computador)
// vindo do modelo é ignorado e o subagente roda como sempre.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_CHAT_CONFIG } from '../src/vendor/shared/defaults'
import type { ChatConfig, StoredMessage, ToolName } from '../src/vendor/shared/types'
import { makeHarness, until, type Harness } from './hostHarness'

let h: Harness
beforeEach(async () => {
  h = await makeHarness()
})
afterEach(async () => {
  await h.close()
})

const SUB_TOOLS: ToolName[] = [
  'delegate_task',
  'check_subagents',
  'wait_subagents',
  'cancel_subagent',
  'message_subagent'
]
const newChat = (cfg: Partial<ChatConfig> = {}) => {
  const { chat, session } = h.stack.repo.createChat({
    config: {
      ...DEFAULT_CHAT_CONFIG(''),
      providerId: h.providerId,
      model: 'fake/agent',
      enabledTools: SUB_TOOLS,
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
const lastTool = (sid: string): StoredMessage =>
  [...path(sid)].reverse().find((m) => m.message.role === 'tool')!
const tool = (name: string, args: Record<string, unknown>): string =>
  `/tool ${name} ${JSON.stringify(args)}`
const subs = (chatId: string) => h.stack.repo.sessions(chatId).filter((s) => s.depth === 1)

describe('check_subagents: só os ativos por padrão, com as últimas ações; all=true lista todos', () => {
  it('um concluído e um esperando aprovação: o padrão mostra só o ativo; all=true os dois', async () => {
    const { chatId, sid } = newChat({
      enabledTools: [...SUB_TOOLS, 'web_search'],
      approvalModes: { search: 'lists' }
    })
    await send(chatId, sid, '/delegate pronto')
    const done = subs(chatId)[0]
    expect(done.status).toBe('done')
    // em segundo plano: o subagente chama web_search e fica esperando a aprovação
    await send(chatId, sid, '/delegate-bg /search clima')
    const active = subs(chatId).find((s) => s.id !== done.id)!
    await until(
      () => h.stack.runner.approvals.list().some((a) => a.sessionId === active.id),
      8000,
      'aprovação do subagente'
    )

    await send(chatId, sid, tool('check_subagents', {}))
    const def = String(lastTool(sid).message.content)
    expect(def.split('\n')[0]).toBe('[1 subagente ativo de 2 — all=true lista todos]')
    expect(def).toContain(active.id)
    expect(def).not.toContain(done.id)
    expect(def).toContain('aguardando aprovação')
    expect(def).toContain('em segundo plano')
    // as últimas ações (o texto da resposta e a tool com o argumento principal), não o tamanho
    expect(def).toContain('últimas ações: texto "Vou pesquisar." → web_search "clima"')
    expect(def).not.toContain('resultado de tool (')

    await send(chatId, sid, tool('check_subagents', { all: true }))
    const all = String(lastTool(sid).message.content)
    expect(all.split('\n')[0]).toBe('[2 subagentes; 1 em execução]')
    expect(all).toContain(active.id)
    expect(all).toContain(done.id)
    const doneLine = all.split('\n').find((l) => l.startsWith(done.id))!
    expect(doneLine).toContain('bloqueante')
    expect(doneLine).toContain('últimas ações: texto "ok: pronto"')

    // libera o subagente (negado) e deixa tudo ocioso
    const a = h.stack.runner.approvals.list().find((x) => x.sessionId === active.id)!
    h.stack.runner.approve(a.id, 'deny')
    await idle(active.id)
    await until(
      () => path(sid).some((m) => m.meta.kind === 'subagent-callback'),
      8000,
      'callback do subagente'
    )
    await idle(sid)
    // nenhum ativo: a lista padrão diz quantos há no total
    await send(chatId, sid, tool('check_subagents', {}))
    expect(String(lastTool(sid).message.content)).toBe(
      '[nenhum subagente ativo — 2 no total; all=true lista todos]'
    )
  })
})

describe('sessão de subagente apagada (1.25.0: limpeza do host)', () => {
  it('meta.subSessionId órfão: check_subagents não lista; message/cancel/wait dão "não encontrado"; a conversa segue', async () => {
    const { chatId, sid } = newChat()
    await send(chatId, sid, '/delegate pronto')
    const sub = subs(chatId)[0]
    const created = path(sid).find((m) => m.message.role === 'tool')!
    expect(created.meta.subSessionId).toBe(sub.id)

    h.stack.repo.deleteSessions(chatId, [sub.id])
    expect(h.stack.repo.session(sub.id)).toBeNull()
    expect(path(sub.id)).toEqual([])
    // o resultado entregue continua na sessão do pai, apontando para a sessão que não existe mais
    expect(path(sid).find((m) => m.id === created.id)!.meta.subSessionId).toBe(sub.id)

    for (const all of [false, true]) {
      await send(chatId, sid, tool('check_subagents', all ? { all } : {}))
      expect(String(lastTool(sid).message.content)).toBe('[nenhum subagente nesta sessão]')
    }
    const notFound = `Erro: subagente não encontrado: "${sub.id}". Use check_subagents para ver os ids.`
    await send(chatId, sid, tool('message_subagent', { id: sub.id, message: 'oi' }))
    expect(lastTool(sid).message.content).toBe(notFound)
    expect(lastTool(sid).meta.toolStatus).toBe('error')
    await send(
      chatId,
      sid,
      tool('message_subagent', { id: sub.id, message: 'oi', wait_for_reply: true })
    )
    expect(lastTool(sid).message.content).toBe(notFound)
    await send(chatId, sid, tool('cancel_subagent', { id: sub.id }))
    expect(lastTool(sid).message.content).toBe(notFound)
    await send(chatId, sid, tool('wait_subagents', { ids: [sub.id] }))
    expect(lastTool(sid).message.content).toBe(notFound)
    // pelo prefixo do id também
    await send(chatId, sid, tool('cancel_subagent', { id: sub.id.slice(0, 8) }))
    expect(String(lastTool(sid).message.content)).toMatch(/^Erro: subagente não encontrado/)
    // nada foi recriado e a conversa continua normal
    expect(h.stack.repo.session(sub.id)).toBeNull()
    await send(chatId, sid, 'tudo certo?')
    expect(path(sid).at(-1)!.message.content).toBe('ok: tudo certo?')
  })
})

describe('delegate_task.worktree (1.25.0, só no computador)', () => {
  it('vindo do modelo mesmo assim: ignorado — o subagente roda como sempre, sem cópia isolada', async () => {
    const { chatId, sid } = newChat()
    await send(
      chatId,
      sid,
      tool('delegate_task', { task: 'resuma o dia', title: 'Isolado', worktree: ['.'] })
    )
    const res = lastTool(sid)
    expect(res.meta.toolStatus).toBe('ok')
    expect(String(res.message.content)).toBe('ok: resuma o dia')
    const sub = subs(chatId)[0]
    expect(sub).toMatchObject({ task: 'resuma o dia', status: 'done' })
    // a tarefa vai como veio (sem o cabeçalho da cópia isolada do computador)
    expect(path(sub.id)[0].message.content).toBe('resuma o dia')
    // nenhuma request levou o parâmetro nem a tool das mudanças
    for (const r of h.llm.requests)
      expect(JSON.stringify(r.body.tools ?? [])).not.toMatch(/worktree|subagent_changes/)
  })
})
