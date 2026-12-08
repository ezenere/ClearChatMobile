// Mensagens mais novas primeiro (protocolo 1.22.0 — §23.5 passo 2): o histórico ao vivo pede
// `order: 'desc'` com uma 1ª página pequena (o fim aparece já) e o resto em segundo plano; `rec`
// durante a carga, buraco → history.changes, host antigo (sem `order`: segue em ordem crescente e só
// mostra no fim), erro no meio (tenta de novo; aviso + "Tentar de novo"), subsessões; o histórico
// parcial na tela (`partialTree`: mãe que não chegou = raiz; sem seletor) e a janela de mensagens
// presa à chave da linha do topo (linhas que entram acima ficam fora dela). O host falso do dev
// (`DevLiveHost`) com `order: 'desc'` (cursor próprio, eco de `order`) e o modo host antigo.
import { describe, expect, it } from 'vitest'
import { activePath, buildTree, type TreeMessage } from '@shared/branches'
import type { StoredMessage } from '@shared/types'
import { initialWindow, resolveWindow, type MsgWindow } from '@vendor/renderer/messageWindow'
import { deriveSubkeys, randomBytes } from '../src/crypto'
import { FIRST_PAGE, LiveHistory, type HistoryKind } from '../src/live/history'
import { LIVE } from '../src/live/types'
import { partialTree } from '../src/chat/partialTree'
import { anchorWindow, growUp, windowTop } from '../src/chat/windowSteps'
import { buildSessionView } from '../src/chat/viewModel'
import type { LoadedChat } from '../src/data/store'
import { RemoteController } from '../src/remote/controller'
import { LiveService } from '../src/live/service'
import { LocalStore } from '../src/data/store'
import { FakeLiveRelay } from './fakeServer'
import { until } from './hostHarness'
import { openNodeSql } from './nodeSql'

// ---------------- host roteirizado (history.* sobre N mensagens) ----------------

type Cmd = { kind: HistoryKind; payload: Record<string, unknown> }

const msgData = (seq: number, content = `m${seq}`, parentId: string | null = null) => ({
  sv: 1,
  sessionId: 's1',
  seq,
  message: { role: seq % 2 ? 'user' : 'assistant', content },
  meta: {},
  createdAt: seq,
  parentId
})
const chat = {
  type: 'chat' as const,
  id: 'c1',
  lseq: 0,
  data: { sv: 1, title: 'Longa', config: {}, mainSessionId: 's1', createdAt: 1, updatedAt: 1 }
}
const sess = {
  type: 'session' as const,
  id: 's1',
  lseq: 0,
  data: { sv: 1, chatId: 'c1', depth: 0, status: 'idle', createdAt: 1, branchSel: {} }
}

/**
 * Host de mentira com `n` mensagens lineares (m1 → m2 → …): responde `history.list` em ordem
 * crescente (cursor `a:<i>`) ou, com `order: 'desc'` e `modern`, decrescente (cursor `d:<i>`, eco de
 * `order`). `fail(page)` → lança (falha de rede) na página em segundo plano pedida.
 */
function host(
  n: number,
  o: {
    modern?: boolean
    fail?: (call: number) => boolean
    /** Resposta no lugar da do host (null = a normal). */
    intercept?: (c: Cmd) => Record<string, unknown> | null
  } = {}
) {
  const modern = o.modern ?? true
  const calls: Cmd[] = []
  const items = new Map<string, Record<string, unknown>>()
  for (let i = 1; i <= n; i++)
    items.set(`m${i}`, {
      type: 'message',
      id: `m${i}`,
      lseq: 0,
      data: msgData(i, `m${i}`, i > 1 ? `m${i - 1}` : null)
    })
  let lseq = 0
  let listCalls = 0
  let gate: Promise<void> | null = null
  /** A fase do histórico a cada pedido de mensagens. */
  const phases: string[] = []
  const ordered = () =>
    [...items.values()].sort(
      (a, b) => Number((a.data as { seq: number }).seq) - Number((b.data as { seq: number }).seq)
    )
  const handler = async (c: Cmd): Promise<Record<string, unknown>> => {
    const p = c.payload
    if (c.kind === 'history.list' && p.type === 'chat') return { items: [chat], next: null }
    if (c.kind === 'history.list' && p.type === 'session') return { items: [sess], next: null }
    const x = o.intercept?.(c)
    if (x) return x
    if (c.kind === 'history.list') {
      listCalls++
      phases.push(h.phase)
      if (gate && p.after !== null) await gate
      if (o.fail?.(listCalls)) throw new Error('sem conexão')
      const limit = Math.min(Number(p.limit) || 200, LIVE.historyPageMaxItems)
      const all = ordered()
      if (modern && p.order === 'desc') {
        // cursor = índice (na ordem crescente) da última devolvida
        const from = typeof p.after === 'string' ? Number(p.after.slice(2)) : all.length
        const page = all.slice(Math.max(0, from - limit), from).reverse()
        const at = from - page.length
        return { items: page, next: at > 0 ? `d:${at}` : null, order: 'desc' }
      }
      const from = typeof p.after === 'string' ? Number(p.after.slice(2)) : 0
      const page = all.slice(from, from + limit)
      return {
        items: page,
        next: from + page.length < all.length ? `a:${from + page.length}` : null
      }
    }
    if (c.kind === 'history.changes') {
      const since = Number(p.since)
      return {
        changes: [...items.values()]
          .filter((x) => Number(x.lseq) > since)
          .map((x) => ({ type: x.type, id: x.id, lseq: x.lseq }))
      }
    }
    if (c.kind === 'history.item')
      return {
        items: (p.items as { id: string }[]).map((x) => items.get(x.id) ?? { ...x, deleted: true })
      }
    return {}
  }
  const h = new LiveHistory({
    chatId: 'c1',
    epoch: 7,
    command: async (kind, payload) => {
      const c = { kind, payload }
      calls.push(c)
      return { status: 'accepted', epoch: 7, lseq, ...(await handler(c)) }
    },
    changed: () => undefined,
    retryDelays: [0, 0],
    sleep: async () => undefined
  })
  return {
    h,
    calls,
    items,
    phases,
    /** Muda uma mensagem no host (lseq novo) e devolve o item do `rec`. */
    edit(id: string, content: string) {
      lseq++
      const cur = items.get(id)!
      const data = { ...(cur.data as object), message: { role: 'user', content } }
      const it = { type: 'message', id, lseq, data }
      items.set(id, it)
      return it
    },
    add(seq: number) {
      lseq++
      const it = {
        type: 'message',
        id: `m${seq}`,
        lseq,
        data: msgData(seq, `m${seq}`, `m${seq - 1}`)
      }
      items.set(it.id, it)
      return it
    },
    /** As páginas em segundo plano esperam até `release()`. */
    hold() {
      let release!: () => void
      gate = new Promise<void>((r) => (release = r))
      return () => {
        gate = null
        release()
      }
    },
    messages: () => (h.loaded?.messages.get('s1') ?? []).map((m) => m.id),
    lists: () => calls.filter((c) => c.kind === 'history.list' && c.payload.type === 'message')
  }
}

describe('LiveHistory: mais novas primeiro (§23.5 passo 2)', () => {
  it('1ª página pequena com order desc: a conversa aparece já; o resto em segundo plano, de 200 em 200', async () => {
    const t = host(560)
    const release = t.hold()
    await t.h.start()
    // pronto com só o fim da conversa
    expect(t.h.phase).toBe('ready')
    expect(t.messages()).toEqual(Array.from({ length: FIRST_PAGE }, (_, i) => `m${511 + i}`))
    expect(t.h.sessionLoaded('s1')).toBe(true)
    expect(t.h.sessionComplete('s1')).toBe(false)
    expect(t.lists()[0].payload).toMatchObject({
      type: 'message',
      sessionId: 's1',
      after: null,
      limit: FIRST_PAGE,
      order: 'desc'
    })
    release()
    await until(() => t.h.sessionComplete('s1'), 2000, 'completa')
    expect(t.messages()).toEqual(Array.from({ length: 560 }, (_, i) => `m${i + 1}`))
    const rest = t.lists().slice(1)
    expect(rest.length).toBe(3) // 200 + 200 + 110
    for (const c of rest)
      expect(c.payload).toMatchObject({ limit: LIVE.historyPageMaxItems, order: 'desc' })
    expect(rest.map((c) => c.payload.after)).toEqual(['d:510', 'd:310', 'd:110'])
    expect(t.h.sessionLoads().get('s1')).toEqual({ complete: true, error: null })
  })

  it('rec durante a carga: guardados até a 1ª página; no segundo plano a mais nova (lseq) vence', async () => {
    const t = host(300)
    const release = t.hold()
    const started = t.h.start()
    // antes da 1ª página: edição de uma mensagem que só chega no segundo plano e uma nova
    const ed = t.edit('m10', 'editada')
    t.h.onRec(ed.lseq as number, [ed])
    const nw = t.add(301)
    t.h.onRec(nw.lseq as number, [nw])
    await started
    expect(t.h.phase).toBe('ready')
    // a nova já está no fim; a editada (antiga) também entrou, pela regra do lseq
    expect(t.messages().slice(-2)).toEqual(['m300', 'm301'])
    expect(t.h.item('message', 'm10')?.lseq).toBe(1)
    // apagada no host durante o segundo plano: a exclusão guardada vence a página antiga
    const del = { type: 'message', id: 'm5', lseq: 3, deleted: true }
    t.h.onRec(3, [del])
    release()
    await until(() => t.h.sessionComplete('s1'), 2000, 'completa')
    const list = t.h.loaded!.messages.get('s1')!
    expect(list.find((m) => m.id === 'm10')!.message.content).toBe('editada')
    expect(list.some((m) => m.id === 'm5')).toBe(false)
    expect(t.h.item('message', 'm5')?.deleted).toBe(true)
    expect(list.length).toBe(300) // 301 - m5
    expect(t.h.knownLseq).toBe(3)
  })

  it('buraco no lseq durante o segundo plano → history.changes; continua até o fim', async () => {
    const t = host(450)
    const release = t.hold()
    await t.h.start()
    const a = t.add(451)
    const b = t.add(452)
    // só o 2º chega: buraco → history.changes { since: 0 } + history.item
    t.h.onRec(b.lseq as number, [b])
    await until(() => t.calls.some((c) => c.kind === 'history.changes'), 1000, 'changes')
    await until(() => !!t.h.item('message', a.id)?.data, 1000, 'perdida')
    release()
    await until(() => t.h.sessionComplete('s1'), 2000, 'completa')
    expect(t.messages().length).toBe(452)
  })

  it('host < 1.22.0 (sem order no resultado): segue em ordem crescente do next recebido e só fica pronto no fim', async () => {
    const t = host(450, { modern: false })
    await t.h.start()
    // todas as páginas com a conversa ainda "carregando" (a tela mostra o progresso, sem pular)
    expect(t.phases).toEqual(['loading', 'loading', 'loading'])
    expect(t.h.phase).toBe('ready')
    expect(t.h.sessionComplete('s1')).toBe(true)
    expect(t.messages().length).toBe(450)
    const lists = t.lists()
    // 1º pedido desc com 50 (o host ignora), depois o cursor dele em ordem crescente, de 200
    expect(lists[0].payload).toMatchObject({ order: 'desc', limit: FIRST_PAGE, after: null })
    expect(lists.slice(1).map((c) => [c.payload.after, c.payload.limit, c.payload.order])).toEqual([
      ['a:50', 200, undefined],
      ['a:250', 200, undefined]
    ])
  })

  it('erro numa página do segundo plano: tenta de novo; esgotado, aviso + "Tentar de novo" continua do cursor', async () => {
    // a 2ª chamada falha uma vez (recupera sozinha); depois a 4ª, 5ª e 6ª falham (esgota as tentativas)
    const fails = new Set([2, 4, 5, 6])
    const t = host(700, { fail: (n) => fails.has(n) })
    await t.h.start()
    await until(() => !!t.h.sessionLoads().get('s1')?.error, 2000, 'aviso')
    // a tela continua com o que já chegou
    expect(t.h.phase).toBe('ready')
    expect(t.h.sessionComplete('s1')).toBe(false)
    expect(t.h.sessionLoads().get('s1')!.error).toMatch(/sem conexão/)
    const shown = t.messages().length
    expect(shown).toBe(FIRST_PAGE + LIVE.historyPageMaxItems)
    const lastAfter = t.lists().at(-1)!.payload.after
    t.h.retryOlder('s1')
    await until(() => t.h.sessionComplete('s1'), 2000, 'completa')
    expect(t.lists()[6].payload.after).toBe(lastAfter)
    expect(t.messages().length).toBe(700)
    expect(t.h.sessionLoads().get('s1')).toEqual({ complete: true, error: null })
  })

  it('recusa do host no segundo plano (cursor inválido): sem repetir; "Tentar de novo" recomeça do fim', async () => {
    let bad = true
    const t = host(400, {
      intercept: (c) =>
        bad && c.kind === 'history.list' && c.payload.type === 'message' && c.payload.after
          ? { status: 'rejected', error: 'Cursor inválido.', code: 'invalid' }
          : null
    })
    await t.h.start()
    await until(() => !!t.h.sessionLoads().get('s1')?.error, 1000, 'aviso')
    expect(t.h.sessionLoads().get('s1')!.error).toBe('Cursor inválido.')
    // recusa não é repetida sozinha
    expect(t.lists().length).toBe(2)
    bad = false
    t.h.retryOlder('s1')
    await until(() => t.h.sessionComplete('s1'), 2000, 'completa')
    // recomeçou do fim (cursor nulo): repete a 1ª página, a junção por lseq não duplica
    expect(t.lists()[2].payload.after).toBeNull()
    expect(t.messages().length).toBe(400)
  })

  it('a busca das anteriores roda com a tela pronta (fase ready em cada página do segundo plano)', async () => {
    const t = host(300)
    await t.h.start()
    await until(() => t.h.sessionComplete('s1'), 2000, 'completa')
    expect(t.phases).toEqual(['loading', 'ready', 'ready'])
  })
})

// ---------------- histórico parcial na tela ----------------

const tm = (id: string, seq: number, parentId?: string | null): TreeMessage => ({
  id,
  seq,
  ...(parentId !== undefined ? { parentId } : {})
})

describe('partialTree (mãe que ainda não chegou = raiz)', () => {
  it('nada a trocar: a mesma lista', () => {
    const l = [tm('a', 1, null), tm('b', 2, 'a'), tm('c', 3)]
    expect(partialTree(l)).toBe(l)
  })

  it('fim de uma conversa com ramos: o caminho mostrado é o fim do caminho verdadeiro', () => {
    // verdade: r1 → … → p(100) → { velho(101) → v2(102) …, novo(150) → n2(151) → n3(152) }
    // chegou só de 140 em diante: 140 → 141 (velho ramo, mãe 139 ausente) e o novo ramo (mãe 100)
    const loaded = [
      tm('o140', 140, 'o139'),
      tm('o141', 141, 'o140'),
      tm('n150', 150, 'p100'),
      tm('n151', 151, 'n150'),
      tm('n152', 152, 'n151')
    ]
    // sem a regra, n150 seria filha de o141 (a anterior por seq): caminho errado, tudo junto
    expect(activePath(loaded).map((m) => m.id)).toEqual(['o140', 'o141', 'n150', 'n151', 'n152'])
    const fixed = partialTree(loaded)
    expect(fixed.find((m) => m.id === 'n150')!.parentId).toBeNull()
    expect(fixed.find((m) => m.id === 'o140')!.parentId).toBeNull()
    // o original não muda (só na tela)
    expect(loaded[2].parentId).toBe('p100')
    expect(activePath(fixed).map((m) => m.id)).toEqual(['n150', 'n151', 'n152'])
    // irmãos de mentira na raiz não são versões: a tela não mostra o seletor (buildSessionView)
    expect(
      buildTree(fixed)
        .children.get('root')!
        .map((m) => m.id)
    ).toEqual(['o140', 'n150'])
  })

  it('a mãe chega: volta a valer a árvore normal (com a versão escolhida no ponto que chegou)', () => {
    const all = [
      tm('p1', 1, null),
      tm('a2', 2, 'p1'),
      tm('a3', 3, 'a2'),
      tm('b4', 4, 'p1'),
      tm('b5', 5, 'b4')
    ]
    const tail = all.slice(3)
    expect(activePath(partialTree(tail)).map((m) => m.id)).toEqual(['b4', 'b5'])
    expect(activePath(partialTree(all)).map((m) => m.id)).toEqual(['p1', 'b4', 'b5'])
    expect(activePath(partialTree(all), { p1: 'a2' }).map((m) => m.id)).toEqual(['p1', 'a2', 'a3'])
  })

  it('buildSessionView parcial: sem ‹ i/n ›, linhas só do caminho mostrado', () => {
    const mk = (id: string, seq: number, parentId: string | null, role = 'user'): StoredMessage =>
      ({
        id,
        sessionId: 's1',
        seq,
        parentId,
        message: { role, content: id },
        meta: {},
        createdAt: seq
      }) as unknown as StoredMessage
    const loaded = {
      chat: { id: 'c1', title: 'x', config: {}, mainSessionId: 's1' },
      sessions: [{ id: 's1', chatId: 'c1', depth: 0, branchSel: {}, createdAt: 1 }],
      messages: new Map([
        [
          's1',
          [
            mk('u10', 10, 'x9'),
            mk('a11', 11, 'u10', 'assistant'),
            // versão nova da resposta (mãe = u10): ‹ 2/2 › com a sessão completa
            mk('a12', 12, 'u10', 'assistant')
          ]
        ]
      ]),
      broken: 0
    } as unknown as LoadedChat
    const s = loaded.sessions[0]
    const full = buildSessionView(loaded, s, null, true, false)
    expect(full.siblings.size).toBe(1)
    const part = buildSessionView(loaded, s, null, true, true)
    expect(part.partial).toBe(true)
    expect(part.siblings.size).toBe(0)
    expect(part.rows.map((r) => r.key)).toEqual(['u10', 'a12'])
    expect(part.rows.some((r) => r.kind === 'message' && r.switcherAbove)).toBe(false)
  })
})

// ---------------- janela presa à chave da linha do topo ----------------

const rowsOf = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ key: `m${from + i}` }))

describe('janela de mensagens: linhas que entram acima não mexem nela', () => {
  it('presa ao fim: as anteriores entram fora da janela; as novas continuam entrando no fim', () => {
    // 1ª página: 50 linhas (m951..m1000) → janela nas 40 últimas
    let rows = rowsOf(951, 1000)
    const w = initialWindow(rows.length, 0)
    const top = windowTop(w, rows, 0)
    expect(top).toBe('m961')
    // chegaram 200 anteriores acima
    rows = rowsOf(751, 1000)
    const a = anchorWindow(w, top, rows, 0)
    const r = resolveWindow(a, rows.length, 0)
    expect(rows.slice(r.start, r.end).map((x) => x.key)).toEqual(
      rowsOf(961, 1000).map((x) => x.key)
    )
    expect(r.attached).toBe(true)
    // sem a âncora (por índice) a janela pularia para as antigas
    const byIndex = resolveWindow(w, rows.length, 0)
    expect(rows[byIndex.start].key).toBe('m761')
    // nova mensagem no fim: entra (presa)
    rows = [...rows, { key: 'm1001' }]
    const r2 = resolveWindow(anchorWindow(w, top, rows, 0), rows.length, 0)
    expect(rows[r2.start].key).toBe('m961')
    expect(r2.end).toBe(rows.length)
    // nada mudou acima: a mesma referência (a lista não recalcula)
    expect(anchorWindow(a, windowTop(a, rows, 0), rows, 0)).toBe(a)
  })

  it('rolando até o topo: monta mais acima a partir da âncora (olderWindow/growUp)', () => {
    let rows = rowsOf(961, 1000)
    const w: MsgWindow = { start: 0, end: null, hidden: 0 }
    const top = windowTop(w, rows, 0)
    rows = rowsOf(761, 1000)
    const a = anchorWindow(w, top, rows, 0)
    expect(resolveWindow(a, rows.length, 0).start).toBe(200)
    const up = growUp(a, rows.length, 0)
    expect(rows[resolveWindow(up, rows.length, 0).start].key).toBe('m921')
  })

  it('solta do fim (lendo lá atrás): os dois lados andam juntos', () => {
    let rows = rowsOf(1, 300)
    const w: MsgWindow = { start: 100, end: 220, hidden: 0 }
    const top = windowTop(w, rows, 0)
    rows = [...rowsOf(-99, 0), ...rows]
    const r = resolveWindow(anchorWindow(w, top, rows, 0), rows.length, 0)
    expect([rows[r.start].key, rows[r.end - 1].key, r.attached]).toEqual(['m101', 'm220', false])
  })

  it('linha do topo sumiu (apagada/escondida): volta ao índice de sempre', () => {
    const rows = rowsOf(1, 100)
    const w = initialWindow(100, 0)
    expect(anchorWindow(w, 'zzz', rows, 0)).toBe(w)
    expect(anchorWindow(w, null, rows, 0)).toBe(w)
  })
})

// ---------------- host falso do dev (DevLiveHost) ----------------

describe('host falso: history.list com order desc e o modo host antigo', () => {
  async function setup(legacy: boolean) {
    const USER = 'user-1'
    const sk = await deriveSubkeys(randomBytes(32))
    const relay = new FakeLiveRelay(USER)
    const store = new LocalStore(openNodeSql())
    const ws = { request: relay.request }
    const svcRef: { s: LiveService | null } = { s: null }
    const rc = new RemoteController({
      ws,
      keys: () => ({ userId: USER, sk }),
      deviceId: () => 'phone',
      chatState: (id) => store.chatState(id),
      post: async () => ({}),
      assistantIds: (id) => store.assistantIds(id),
      loadMessage: (id) => store.message(id),
      timing: { commandMs: 2000, fsMs: 2000, resyncGapMs: 0 },
      live: () => svcRef.s!.hook
    })
    const svc = new LiveService({
      ws,
      remote: rc,
      keys: () => ({ userId: USER, sk }),
      deviceId: () => 'phone',
      fetchFeature: async () => true
    })
    svcRef.s = svc
    relay.onViewer = (f) => {
      rc.onEvent(f)
      svc.onEvent(f)
    }
    const host = relay.addHost('host-1', 'PC', sk, { replyMs: 5, legacyOrder: legacy })
    const chatId = host.addLongChat('Longa', 300)
    await host.announce(true)
    rc.onConnection(true)
    svc.onConnection(true)
    rc.onWelcome({})
    svc.onWelcome({ caps: ['live_chats'] })
    await until(() => svc.list.has(chatId), 1000, 'na lista')
    return { host, svc, chatId }
  }

  it('mais novas primeiro: a 1ª página são as 50 últimas; cursor próprio; nada repete nem falta', async () => {
    const { host, svc, chatId } = await setup(false)
    const main = `${chatId}-main`
    // o que a tela vê no 1º instante pronto
    let first: number[] | null = null
    const off = svc.subscribe(() => {
      const h = svc.history(chatId)
      if (!first && h?.phase === 'ready') first = h.loaded!.messages.get(main)!.map((m) => m.seq)
    })
    svc.open(chatId)
    await until(() => svc.history(chatId)?.phase === 'ready', 3000, 'pronto')
    off()
    const h = svc.history(chatId)!
    expect(first).toEqual(Array.from({ length: FIRST_PAGE }, (_, i) => 551 + i))
    await until(() => h.sessionComplete(main), 3000, 'completa')
    const all = h.loaded!.messages.get(main)!
    expect(all.length).toBe(600)
    expect(new Set(all.map((m) => m.id)).size).toBe(600)
    const lists = host.received.filter(
      (r) => r.kind === 'history.list' && r.payload.type === 'message'
    )
    expect(lists.map((r) => r.payload.order)).toEqual(['desc', 'desc', 'desc', 'desc'])
    expect(lists.slice(1).every((r) => String(r.payload.after).startsWith('d:'))).toBe(true)
  })

  it('host antigo (legacyOrder): responde em ordem crescente sem order; o celular segue nela até o fim', async () => {
    const { host, svc, chatId } = await setup(true)
    svc.open(chatId)
    await until(() => svc.history(chatId)?.phase === 'ready', 3000, 'pronto')
    const h = svc.history(chatId)!
    expect(h.sessionComplete(`${chatId}-main`)).toBe(true)
    expect(h.loaded!.messages.get(`${chatId}-main`)!.length).toBe(600)
    const lists = host.received.filter(
      (r) => r.kind === 'history.list' && r.payload.type === 'message'
    )
    expect(lists.slice(1).every((r) => r.payload.order === undefined)).toBe(true)
    expect(lists.slice(1).every((r) => String(r.payload.after).startsWith('p:'))).toBe(true)
  })
})
