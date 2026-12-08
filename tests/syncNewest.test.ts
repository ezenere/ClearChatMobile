// Mais novas primeiro nos chats online (protocolo 1.22.0 — §7.3, §6.7): no 1º sync, antes do feed,
// os registros `chat` e o fim dos 5 chats mais recentes (`GET /records … order=desc`, sem `after`);
// o chat aberto durante o 1º sync busca o fim à parte e ele entra ENTRE duas páginas do pull (a fila
// do banco não fica presa no pull inteiro); o cursor não muda por causa disso; a marca "incompleto"
// (head anotado) é criada, sobrevive a um reinício e some quando o feed alcança o head; a mesma
// revisão vinda depois pelo feed não é decifrada de novo; servidor < 1.22.0 (sem `order`): a busca é
// abandonada e fica só o feed; §9.2 (conteúdo segurado) e "só neste aparelho" valem na busca; e o
// celular não hospeda um chat incompleto (turno, versões, compactação, "Executar neste dispositivo").
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SyncApiError } from '../src/vendor/desktop/sync/http'
import { RECENT_TAILS, SyncEngine, TAIL_LIMIT, type DataEvent } from '../src/data/engine'
import { LocalStore } from '../src/data/store'
import { INCOMPLETE_HOST_TEXT } from '../src/host/host'
import { DEFAULT_CHAT_CONFIG } from '../src/vendor/shared/defaults'
import { DesktopWriter, FakeSync, chatPlain, messagePlain, sessionPlain } from './fakeSync'
import { makeHarness, type Harness } from './hostHarness'
import { openNodeSql } from './nodeSql'

let server: FakeSync
let desk: DesktopWriter
let store: LocalStore
let engine: SyncEngine
let events: DataEvent[]

const mkEngine = (o: { holdContent?: (chatId: string) => boolean } = {}) => {
  const e = new SyncEngine({
    store,
    http: server,
    keys: () => ({ userId: server.userId, sk: desk.sk }),
    yieldToUi: async () => undefined,
    ...o
  })
  e.subscribe((ev) => events.push(ev))
  return e
}

/** Chat com `n` mensagens lineares; `updatedAt` define a ordem da lista (maior = mais recente). */
async function seedChat(chatId: string, n: number, updatedAt: number) {
  const sid = `${chatId}-s`
  const items = [
    desk.item('chat', chatId, chatId, chatPlain(chatId, sid, { updatedAt })),
    desk.item('session', sid, chatId, sessionPlain(chatId))
  ]
  for (let i = 1; i <= n; i++)
    items.push(
      desk.item(
        'message',
        `${chatId}-m${i}`,
        chatId,
        messagePlain({
          id: `${chatId}-m${i}`,
          sessionId: sid,
          seq: i,
          role: i % 2 ? 'user' : 'assistant',
          content: `mensagem ${i} de ${chatId}`,
          parentId: i > 1 ? `${chatId}-m${i - 1}` : null
        })
      )
    )
  await desk.putMany(items)
}

const msgCount = (chatId: string) =>
  [...(store.loadChat(chatId)?.messages.values() ?? [])].reduce((a, l) => a + l.length, 0)
const descCalls = () => server.calls.filter((c) => c.includes('order=desc'))
const feedCalls = () => server.calls.filter((c) => c.startsWith('GET /api/v1/sync/changes'))

beforeEach(async () => {
  server = new FakeSync()
  desk = await new DesktopWriter(server).init()
  store = new LocalStore(openNodeSql())
  events = []
})

describe('servidor falso: GET /records order=desc (as recusas do de verdade)', () => {
  it('desc com after (mesmo 0), before sem desc, before negativo e order fora de asc/desc → 400', async () => {
    await seedChat('c1', 5, 1)
    const bad = async (q: string, field: string) => {
      const e = await server.get(`/api/v1/records?${q}`).catch((x: unknown) => x)
      expect(e).toBeInstanceOf(SyncApiError)
      expect((e as SyncApiError).details.field).toBe(field)
    }
    await bad('type=message&order=desc&after=0', 'after')
    await bad('type=message&before=3', 'before')
    await bad('type=message&order=desc&before=-1', 'before')
    await bad('type=message&order=DESC', 'order')
    const r = await server.get<{ records: { seq: number }[]; next: number; order?: string }>(
      '/api/v1/records?type=message&scope=c1&order=desc&before=6&limit=2&payload=1'
    )
    expect(r.order).toBe('desc')
    expect(r.records.map((x) => x.seq)).toEqual([5, 4])
    expect(r.next).toBe(4)
    // asc explícito = a forma antiga, sem `order`
    const a = await server.get<{ order?: string }>('/api/v1/records?type=chat&order=asc')
    expect(a.order).toBeUndefined()
  })
})

describe('1º sync: lista e fim dos recentes antes do feed (§7.3)', () => {
  it('registros chat (todas as páginas) → fim dos 5 mais recentes → feed; cursor intacto; marcas somem no fim', async () => {
    // c6 é o mais recente; c0 e c1 ficam de fora dos 5
    for (let c = 0; c < 7; c++) await seedChat(`c${c}`, 150, 1_700_000_000_000 + c)
    const head = server.seq
    let atFeed: {
      cursor: number
      chats: number
      c6: number
      c0: number
      marks: { chatId: string; head: number }[]
    } | null = null
    server.onGet = (path) => {
      if (!atFeed && path.startsWith('/api/v1/sync/changes'))
        atFeed = {
          cursor: store.cursor,
          chats: store.listChats().length,
          c6: msgCount('c6'),
          c0: msgCount('c0'),
          marks: store.partialChats()
        }
    }
    engine = mkEngine()
    engine.start()
    await engine.sync()
    const before = server.calls.slice(
      0,
      server.calls.findIndex((c) => c.includes('sync/changes'))
    )
    expect(before[0]).toBe('GET /api/v1/records?type=chat&after=0&limit=1000&payload=1')
    // o fim de cada um: mensagens desc (sem `after`), depois as sessões
    const tails = before.filter((c) => c.includes('type=message'))
    expect(tails).toHaveLength(RECENT_TAILS)
    expect(tails[0]).toBe(
      `GET /api/v1/records?type=message&scope=c6&order=desc&limit=${TAIL_LIMIT}&payload=1`
    )
    expect(new Set(tails.map((c) => /scope=(c\d)/.exec(c)![1]))).toEqual(
      new Set(['c6', 'c5', 'c4', 'c3', 'c2'])
    )
    expect(tails.every((c) => !c.includes('after='))).toBe(true)
    expect(before.filter((c) => c.includes('type=session'))).toHaveLength(RECENT_TAILS)
    // no começo do feed: a lista inteira, o fim dos recentes, o cursor ainda em 0
    expect(atFeed).not.toBeNull()
    const f = atFeed!
    expect(f.cursor).toBe(0)
    expect(f.chats).toBe(7)
    expect(f.c6).toBe(TAIL_LIMIT)
    expect(f.c0).toBe(0)
    expect(f.marks.map((m) => m.chatId).sort()).toEqual(['c2', 'c3', 'c4', 'c5', 'c6'])
    expect(f.marks.every((m) => m.head === head)).toBe(true)
    // fim: tudo, sem marcas, cursor = head; o chat avisado quando deixou de ser incompleto
    expect(store.cursor).toBe(head)
    expect(store.partialChats()).toEqual([])
    expect(engine.isIncomplete('c6')).toBe(false)
    for (let c = 0; c < 7; c++) expect(msgCount(`c${c}`)).toBe(150)
    expect(store.loadChat('c6')!.partial).toBe(false)
    expect(events.some((e) => e.kind === 'data' && e.chats.includes('c6') && !e.list)).toBe(true)
    // o 2º sync não repete nada disso
    const n = server.calls.length
    await engine.sync()
    expect(server.calls.slice(n).some((c) => c.includes('/records'))).toBe(false)
  })

  it('a mesma revisão que o feed traz depois não é decifrada de novo (só o seq)', async () => {
    for (let c = 0; c < 2; c++) await seedChat(`c${c}`, 150, 1_700_000_000_000 + c)
    // no começo do feed, estraga o ciphertext no servidor: um registro decifrado de novo quebraria
    let spoiled = false
    server.onGet = (path) => {
      if (spoiled || !path.startsWith('/api/v1/sync/changes')) return
      spoiled = true
      for (const id of ['c1-m150', 'c1-m60', 'c1-m10']) {
        const r = server.records.get(`message|${id}`)!
        r.env = { ...r.env!, c: r.env!.c.split('').reverse().join('') }
      }
    }
    engine = mkEngine()
    engine.start()
    await engine.sync()
    const msgs = store.loadChat('c1')!
    const ids = new Set(msgs.messages.get('c1-s')!.map((m) => m.id))
    // do fim (m51..m150): já decifradas, a mesma revisão no feed só atualiza o seq
    expect(ids.has('c1-m150')).toBe(true)
    expect(ids.has('c1-m60')).toBe(true)
    // fora do fim: decifrada pelo feed (o ciphertext estragado não abre — prova de que estragou)
    expect(ids.has('c1-m10')).toBe(false)
    expect(msgs.broken).toBe(1)
    expect(store.recordMeta('message', 'c1-m150')!.rev).toBe(1)
  })

  it('servidor < 1.22.0 (sem order): um pedido só, nada aplicado dele, nenhuma marca; segue com o feed', async () => {
    server.legacyRecords = true
    for (let c = 0; c < 7; c++) await seedChat(`c${c}`, 150, 1_700_000_000_000 + c)
    let atFeed: { c6: number; marks: number; chats: number } | null = null
    server.onGet = (path) => {
      if (!atFeed && path.startsWith('/api/v1/sync/changes'))
        atFeed = {
          c6: msgCount('c6'),
          marks: store.partialChats().length,
          chats: store.listChats().length
        }
    }
    engine = mkEngine()
    engine.start()
    await engine.sync()
    expect(descCalls()).toHaveLength(1)
    expect(server.calls.filter((c) => c.includes('type=session'))).toHaveLength(0)
    // a lista veio antes do feed (o filtro `type` existe desde antes); o fim não
    expect(atFeed).toEqual({ c6: 0, marks: 0, chats: 7 })
    for (let c = 0; c < 7; c++) expect(msgCount(`c${c}`)).toBe(150)
    expect(store.partialChats()).toEqual([])
  })

  it('conteúdo segurado (§9.2) e "só neste aparelho" valem na busca do fim', async () => {
    for (let c = 0; c < 7; c++) await seedChat(`c${c}`, 150, 1_700_000_000_000 + c)
    let atFeed: { c6: number; c5: number; refetch: string | null } | null = null
    server.onGet = (path) => {
      if (atFeed || !path.startsWith('/api/v1/sync/changes')) return
      atFeed = { c6: msgCount('c6'), c5: msgCount('c5'), refetch: store.getMeta('refetch:c6') }
      // c0 virou "só neste aparelho": abrir não busca nada
      store.setStorage('c0', 'live')
      const n = descCalls().length
      engine.openChat('c0')
      expect(descCalls().length).toBe(n)
      expect(engine.isIncomplete('c0')).toBe(false)
    }
    engine = mkEngine({ holdContent: (id) => id === 'c6' })
    engine.start()
    await engine.sync()
    expect(atFeed).toEqual({ c6: 0, c5: TAIL_LIMIT, refetch: '1' })
  })
})

describe('chat aberto durante o 1º sync (§7.3)', () => {
  it('o fim vem à parte e entra ENTRE páginas do pull; incompleto na hora; cursor só do feed', async () => {
    // o chat aberto é o mais antigo da lista (fora dos 5) e tem 3 páginas de feed
    await seedChat('alvo', 1200, 1)
    for (let c = 0; c < RECENT_TAILS; c++) await seedChat(`r${c}`, 10, 1_700_000_000_000 + c)
    const head = server.seq
    server.delays = [{ prefix: '/api/v1/sync/changes', ms: 15 }]
    engine = mkEngine()
    let opened: { incomplete: boolean } | null = null
    let applied: { cursor: number; partial: boolean; mark: number | null } | null = null
    let feeds = 0
    server.onGet = (path) => {
      if (!path.startsWith('/api/v1/sync/changes') || ++feeds !== 2) return
      // a tela abriu o chat depois da 1ª página do feed
      engine.openChat('alvo')
      opened = { incomplete: engine.isIncomplete('alvo') }
    }
    engine.subscribe((e) => {
      if (applied || e.kind !== 'data' || !e.chats.includes('alvo')) return
      if (!store.recordMeta('message', 'alvo-m1200')) return
      applied = {
        cursor: store.cursor,
        partial: store.loadChat('alvo')!.partial!,
        mark: store.partialHead('alvo')
      }
    })
    engine.start()
    await engine.sync()
    expect(opened).toEqual({ incomplete: true })
    expect(applied).not.toBeNull()
    const a = applied!
    // aplicado com o pull no meio (cursor < head), sem mexer no cursor
    expect(a.cursor).toBeGreaterThan(0)
    expect(a.cursor).toBeLessThan(head)
    expect(a.partial).toBe(true)
    expect(a.mark).toBe(head)
    const call = descCalls().find((c) => c.includes('scope=alvo'))!
    expect(call).toBe(
      `GET /api/v1/records?type=message&scope=alvo&order=desc&limit=${TAIL_LIMIT}&payload=1`
    )
    // o feed seguiu do cursor dele: nenhuma página repetida nem pulada
    const sinces = feedCalls().map((c) => Number(/since=(\d+)/.exec(c)![1]))
    expect(sinces).toEqual([...sinces].sort((x, y) => x - y))
    expect(new Set(sinces).size).toBe(sinces.length)
    expect(store.cursor).toBe(head)
    expect(msgCount('alvo')).toBe(1200)
    expect(engine.isIncomplete('alvo')).toBe(false)
    // depois do 1º sync, abrir não busca nada
    const n = descCalls().length
    engine.openChat('r0')
    expect(descCalls().length).toBe(n)
  })

  it('a marca sobrevive a um reinício e sai quando o feed alcança o head anotado', async () => {
    for (let c = 0; c < 7; c++) await seedChat(`c${c}`, 150, 1_700_000_000_000 + c)
    // o feed cai logo no começo (sem conexão)
    server.onGet = (path) => {
      if (path.startsWith('/api/v1/sync/changes')) server.offline = true
    }
    engine = mkEngine()
    engine.start()
    await engine.sync()
    expect(engine.getStatus().phase).toBe('offline')
    expect(store.cursor).toBe(0)
    expect(store.partialChats()).toHaveLength(RECENT_TAILS)
    engine.stop()
    // "reinício": outro motor sobre o mesmo cache
    server.onGet = null
    server.offline = false
    const e2 = mkEngine()
    expect(e2.isIncomplete('c6')).toBe(true)
    expect(store.loadChat('c6')!.partial).toBe(true)
    const n = server.calls.length
    e2.start()
    await e2.sync()
    // os 5 recentes já marcados não são buscados de novo
    expect(server.calls.slice(n).filter((c) => c.includes('order=desc'))).toHaveLength(0)
    expect(store.partialChats()).toEqual([])
    expect(e2.isIncomplete('c6')).toBe(false)
    expect(msgCount('c6')).toBe(150)
  })
})

describe('o celular não hospeda um chat incompleto (§7.3)', () => {
  let h: Harness
  afterEach(async () => {
    await h?.close()
  })

  it('enviar, regenerar, compactar, versão e "Executar neste dispositivo" recusam com o texto; sem a marca, abre a janela', async () => {
    h = await makeHarness()
    const { chat, session } = h.stack.repo.createChat({
      config: { ...DEFAULT_CHAT_CONFIG(''), providerId: h.providerId, model: 'fake/agent' }
    })
    h.store.markPartial(chat.id, 10 ** 9)
    expect(h.engine.isIncomplete(chat.id)).toBe(true)
    for (const [kind, p] of [
      ['send', { sessionId: session.id, text: 'oi' }],
      ['branch.regenerate', { sessionId: session.id }],
      ['compact', { sessionId: session.id }],
      ['branch.edit', { messageId: 'x', message: { role: 'user', content: 'y' } }],
      ['message.delete', { messageId: 'x' }]
    ] as const)
      await expect(h.stack.host.local(chat.id, kind, p)).rejects.toThrow(INCOMPLETE_HOST_TEXT)
    await expect(h.stack.host.takeover(chat.id, { mode: 'next_turn' })).rejects.toThrow(
      INCOMPLETE_HOST_TEXT
    )
    expect(h.ws.requests.some((r) => r.t === 'host.begin' || r.t === 'host.takeover')).toBe(false)
    expect(h.stack.runner.isRunning(session.id)).toBe(false)
    // completo: a janela abre normalmente
    h.store.unmarkPartial(chat.id)
    await h.stack.host.ensureWindow(chat.id, 'edit')
    expect(h.ws.requests.some((r) => r.t === 'host.begin')).toBe(true)
  })
})
