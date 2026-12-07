// Bolinha de estado dos chats (pedido 2026-12-07) e nome do modelo (protocolo 1.21.0): a junção dos
// status das sessões (pedindo algo > em execução > parado), o estado de um chat da lista (runner
// daqui, host remoto com a janela aberta, chat só ao vivo), o cache de nomes por provedor, o rótulo
// (gravado > lista > id sem o prefixo) e o host do celular gravando `meta.modelName` nas respostas.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MODEL_NAME_MAX_CHARS, modelLabel, modelNameFor } from '@shared/models'
import {
  activityLabel,
  activityOf,
  listActivity,
  liveActivity,
  runnerActivity,
  runnerActivityKey,
  type RunnerActivity
} from '../src/chat/activity'
import {
  modelDisplay,
  modelNameOf,
  modelNames,
  recordModelNames,
  resetModelNames
} from '../src/agent/modelNames'
import { invalidateModels, listModels } from '../src/agent/providers'
import type { ChatState } from '../src/data/types'
import { until } from './hostHarness'
import { makeLocalPhone, type LocalPhone } from './localHarness'

const NONE: RunnerActivity = { busy: new Set(), waiting: new Set() }

const st = (over: Partial<ChatState> = {}): ChatState => ({
  chat_id: 'c1',
  ssq: 1,
  epoch: 1,
  head: 0,
  pinned: false,
  host: { device_id: 'pc', name: 'PC de casa', platform: 'linux', status: 'online' },
  window: { purpose: 'run', since: '2026-12-07T00:00:00Z' },
  handover: null,
  diverged: null,
  ...over
})

describe('estado do chat (bolinha)', () => {
  it('activityOf: pedindo algo > em execução > parado', () => {
    expect(activityOf([])).toBeNull()
    expect(activityOf(['idle', 'done', 'interrupted', 'error'])).toBeNull()
    expect(activityOf(['done', 'running'])).toBe('running')
    // subagente dormindo até os callbacks = o chat segue em execução
    expect(activityOf(['waiting'])).toBe('running')
    for (const s of ['awaiting_approval', 'awaiting_input', 'awaiting_retry'])
      expect(activityOf(['running', s])).toBe('waiting')
    expect(activityOf(['idle'], 1)).toBe('waiting')
    expect(activityLabel('running')).toBe('em execução')
    expect(activityLabel('waiting')).toBe('esperando você')
    expect(activityLabel(null)).toBeNull()
  })

  it('runnerActivity: pendências e execuções do runner daqui, com chave estável', () => {
    const r = {
      busyChats: () => new Set(['b', 'a']),
      approvals: { list: () => [{ chatId: 'a' }] },
      questions: { list: () => [] },
      retries: { list: () => [{ chatId: 'c' }] }
    }
    const a = runnerActivity(r)
    expect([...a.waiting].sort()).toEqual(['a', 'c'])
    expect(runnerActivityKey(a)).toBe('a,b|a,c')
    expect(runnerActivityKey(runnerActivity({ ...r, busyChats: () => new Set(['a', 'b']) }))).toBe(
      'a,b|a,c'
    )
  })

  it('listActivity: runner daqui primeiro; host remoto pela janela + status das sessões', () => {
    const none = () => [] as string[]
    // executado aqui
    expect(
      listActivity('c1', null, 'me', { busy: new Set(['c1']), waiting: new Set() }, none)
    ).toBe('running')
    expect(
      listActivity('c1', null, 'me', { busy: new Set(['c1']), waiting: new Set(['c1']) }, none)
    ).toBe('waiting')
    // outro dispositivo com a janela aberta: o status gravado nas sessões (§4.3.7)
    expect(listActivity('c1', st(), 'me', NONE, () => ['running'])).toBe('running')
    expect(listActivity('c1', st(), 'me', NONE, () => ['running', 'awaiting_approval'])).toBe(
      'waiting'
    )
    // a sessão ainda não chegou: a janela de execução basta
    expect(listActivity('c1', st(), 'me', NONE, () => ['done'])).toBe('running')
    // janela de edição sem sessão rodando: parado
    expect(
      listActivity('c1', st({ window: { purpose: 'edit', since: 'x' } }), 'me', NONE, none)
    ).toBeNull()
    // sem janela: transitórios velhos valem como interrompidos (§4.3.7)
    expect(listActivity('c1', st({ window: null }), 'me', NONE, () => ['running'])).toBeNull()
    // o host sou eu e o runner não roda: parado (nada de confiar no registro)
    const mine = st({
      host: { device_id: 'me', name: 'Pixel', platform: 'android', status: 'online' }
    })
    expect(listActivity('c1', mine, 'me', NONE, () => ['running'])).toBeNull()
  })

  it('liveActivity: o status do anúncio; reconectando, sem bolinha', () => {
    expect(liveActivity('running', false)).toBe('running')
    expect(liveActivity('waiting', false)).toBe('waiting')
    expect(liveActivity('idle', false)).toBeNull()
    expect(liveActivity('running', true)).toBeNull()
  })
})

describe('nome do modelo (1.21.0)', () => {
  beforeEach(() => resetModelNames())

  it('modelNameFor / modelLabel: limpo, cortado, nada igual ao id; id sem o prefixo', () => {
    expect(modelNameFor('a/b', '  Claude   Sonnet 5.5 ')).toBe('Claude Sonnet 5.5')
    expect(modelNameFor('a/b', 'a/b')).toBeUndefined()
    expect(modelNameFor('a/b', '   ')).toBeUndefined()
    expect(Array.from(modelNameFor('a/b', 'x'.repeat(200))!).length).toBe(MODEL_NAME_MAX_CHARS)
    expect(modelLabel('anthropic/claude-sonnet-5.5')).toBe('claude-sonnet-5.5')
    expect(modelLabel('gpt-6', null, 'GPT-6')).toBe('GPT-6')
    expect(modelLabel('gpt-6', 'gpt-6', undefined)).toBe('gpt-6')
  })

  it('cache por provedor, com o de qualquer provedor quando falta o id; avisa quem observa', () => {
    let calls = 0
    const off = modelNames.subscribe(() => calls++)
    const v0 = modelNames.getVersion()
    recordModelNames('p1', [
      { id: 'x/a', name: 'Modelo A' },
      { id: 'x/b', name: 'x/b' },
      { id: 'x/c' }
    ])
    expect(calls).toBe(1)
    expect(modelNames.getVersion()).toBeGreaterThan(v0)
    expect(modelNameOf('p1', 'x/a')).toBe('Modelo A')
    expect(modelNameOf('p1', 'x/b')).toBeUndefined()
    expect(modelNameOf(null, 'x/a')).toBe('Modelo A')
    expect(modelNameOf('p2', 'x/a')).toBe('Modelo A')
    // a mesma lista de novo: ninguém redesenha
    recordModelNames('p1', [{ id: 'x/a', name: 'Modelo A' }, { id: 'x/b' }, { id: 'x/c' }])
    expect(calls).toBe(1)
    // gravado > lista > id sem o prefixo
    expect(modelDisplay('x/a', 'Gravado', 'p1')).toBe('Gravado')
    expect(modelDisplay('x/a', null, 'p1')).toBe('Modelo A')
    expect(modelDisplay('x/z', null, 'p1')).toBe('z')
    off()
  })
})

describe('host do celular grava meta.modelName', () => {
  let p: LocalPhone
  let dir: string
  beforeEach(async () => {
    resetModelNames()
    dir = mkdtempSync(join(tmpdir(), 'cc-modelname-'))
    p = await makeLocalPhone({ dbPath: join(dir, 'cache.db') })
    // fora de /v1: o `/v1/models` do falso é o da ElevenLabs (voz)
    p.settings.saveProvider({
      name: 'LLM falso',
      kind: 'openai',
      baseUrl: `${p.llm.url}/oai`,
      apiKey: 'sk-local-123',
      headers: {}
    })
  })
  afterEach(async () => {
    await p.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const answers = (chatId: string, sid: string) =>
    p.store
      .loadChat(chatId)!
      .messages.get(sid)!
      .filter((m) => m.message.role === 'assistant')

  it('com a lista em cache: o nome vai junto com o model; sem ela, nada', async () => {
    const provider = p.stack.providers()[0]
    // cache frio: a resposta sai sem nome (o leitor mostra o id)
    invalidateModels()
    const a = p.newChat()
    await p.stack.host.local(a.chatId, 'send', { sessionId: a.sid, text: 'sem lista' })
    await p.idle(a.sid)
    const cold = answers(a.chatId, a.sid)
    expect(cold.length).toBeGreaterThan(0)
    expect(cold[0].meta.model).toBe('fake/agent')
    expect(cold[0].meta.modelName).toBeUndefined()
    // a lista do /models chega: as próximas respostas levam o nome
    await listModels(provider)
    expect(modelNameOf(provider.id, 'fake/agent')).toBe('Agente falso')
    const b = p.newChat()
    await p.stack.host.local(b.chatId, 'send', { sessionId: b.sid, text: 'com lista' })
    await p.idle(b.sid)
    const warm = answers(b.chatId, b.sid)
    expect(warm.every((m) => m.meta.model === 'fake/agent')).toBe(true)
    expect(warm.every((m) => m.meta.modelName === 'Agente falso')).toBe(true)
  })

  it('o runner daqui aparece como em execução enquanto o turno roda', async () => {
    const { chatId, sid } = p.newChat()
    await p.stack.host.local(chatId, 'send', { sessionId: sid, text: '/slow' })
    await until(() => runnerActivity(p.stack.runner).busy.has(chatId), 5000, 'rodando')
    expect(listActivity(chatId, null, 'me', runnerActivity(p.stack.runner), () => [])).toBe(
      'running'
    )
    await p.stack.host.local(chatId, 'stop', { sessionId: sid })
    await p.idle(sid)
    await until(() => !runnerActivity(p.stack.runner).busy.has(chatId), 5000, 'parado')
    expect(listActivity(chatId, null, 'me', runnerActivity(p.stack.runner), () => [])).toBeNull()
  })
})
