// Avisos push que não somem (protocolo 1.29.0, SYNC_PROTOCOL.md §22.7): tags apagadas lembradas por
// PUSH_DISMISS_MEMORY_S (o `dismiss` pode chegar antes do aviso), `requestId` guardado nos dados do
// aviso e a limpeza da bandeja pela presença do host (§24.3). Os vetores de push.json ficam em
// push.test.ts e vectors.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PUSH_DISMISS_MEMORY_S } from '../src/vendor/shared/presence'
import { MemoryKeyValueStore } from '../src/account/storage'
import { fromHex } from '../src/crypto'
import pushJson from '../src/vendor/protocol/test-vectors/push.json'
import { PresenceCleaner } from '../src/presence/cleaner'
import { PresenceService } from '../src/presence/service'
import { sealPush } from '../src/push/crypto'
import { DISMISSED_KEY, DISMISSED_MAX, DismissedTags } from '../src/push/dismissed'
import {
  buildNotification,
  DEFAULT_PREFS,
  decidePush,
  type FcmData,
  genericNotification,
  pendingToClearByPresence,
  PRESENCE_CLEAN_GRACE_MS,
  type PushContext,
  type ShownNotification
} from '../src/push/model'
import { receivePush, type ReceiveDeps } from '../src/push/receive'

const V = pushJson as unknown as {
  user_id: string
  push_key_hex: string
  cases: { name: string; kind: string; tag: string; json: string; envelope: unknown }[]
}
const KEY = fromHex(V.push_key_hex)
const approval = V.cases.find((c) => c.kind === 'approval')!
const TS = 1760000300000
const NOW = TS + 60_000
const iso = (ms: number): string => new Date(ms).toISOString()

const fcm = (
  c: { kind: string; tag: string; envelope: unknown },
  extra: FcmData = {}
): FcmData => ({
  v: '1',
  kind: c.kind,
  tag: c.tag,
  env: JSON.stringify(c.envelope),
  sent_at: iso(TS),
  ...extra
})
const dismissMsg = (tag: string, sentAt: number): FcmData => ({
  v: '1',
  kind: 'dismiss',
  tag,
  env: '',
  sent_at: iso(sentAt)
})

function ctx(over: Partial<PushContext> = {}): PushContext {
  return {
    userId: V.user_id,
    key: async () => KEY,
    prefs: { ...DEFAULT_PREFS },
    now: NOW,
    chatOpen: () => false,
    ...over
  }
}

/** Aviso cifrado de verdade (com hostDeviceId/requestId), como o host manda. */
async function sealed(
  kind: 'approval' | 'question' | 'retry' | 'reply',
  tag: string,
  extra: Record<string, unknown> = {},
  sentAt = TS
): Promise<FcmData> {
  const env = await sealPush(KEY, V.user_id, kind, tag, {
    sv: 1,
    kind,
    chatId: 'chat-1',
    chatTitle: 'Refatorar login',
    text: 'Executar: npm test',
    hostName: 'PC de casa',
    ts: TS,
    ...extra
  })
  return { v: '1', kind, tag, env: JSON.stringify(env), sent_at: iso(sentAt) }
}

const hexTag = (n: number): string => n.toString(16).padStart(32, '0')

// ---------------- memória das tags apagadas ----------------

describe('DismissedTags — memória por PUSH_DISMISS_MEMORY_S (§22.7)', () => {
  const T0 = 1_800_000_000_000
  const tag = hexTag(0xabc)

  it('lembra a tag até PUSH_DISMISS_MEMORY_S depois do dismiss (3600 s) e esquece depois', () => {
    expect(PUSH_DISMISS_MEMORY_S).toBe(3600)
    const m = new DismissedTags(new MemoryKeyValueStore())
    expect(m.has(tag, T0)).toBe(false)
    m.remember(tag, T0)
    expect(m.has(tag, T0)).toBe(true)
    expect(m.has(tag, T0 + 3_600_000)).toBe(true)
    expect(m.has(tag, T0 + 3_600_001)).toBe(false)
    // outra tag não é afetada
    expect(m.has(hexTag(1), T0)).toBe(false)
  })

  it('fica no kv (a tarefa de push roda em JS novo, com o app fechado): outra instância enxerga', () => {
    const kv = new MemoryKeyValueStore()
    new DismissedTags(kv).remember(tag, T0, TS)
    expect(kv.get(DISMISSED_KEY)).toBeTruthy()
    expect(new DismissedTags(kv).has(tag, T0 + 1000)).toBe(true)
  })

  it('guarda no máximo 200 tags — as mais recentes', () => {
    expect(DISMISSED_MAX).toBe(200)
    const kv = new MemoryKeyValueStore()
    const m = new DismissedTags(kv)
    for (let i = 1; i <= 205; i++) m.remember(hexTag(i), T0 + i)
    const now = T0 + 300
    expect(JSON.parse(kv.get(DISMISSED_KEY)!)).toHaveLength(200)
    for (let i = 1; i <= 5; i++) expect(m.has(hexTag(i), now)).toBe(false)
    for (let i = 6; i <= 205; i++) expect(m.has(hexTag(i), now)).toBe(true)
  })

  it('as vencidas saem na gravação e repetir a tag não duplica', () => {
    const kv = new MemoryKeyValueStore()
    const m = new DismissedTags(kv)
    m.remember(hexTag(1), T0)
    m.remember(hexTag(2), T0 + 3_000_000)
    m.remember(hexTag(2), T0 + 3_500_000)
    // a 1 venceu (T0 + 3,6 Mms); a 2 aparece uma vez só
    m.remember(hexTag(3), T0 + 3_700_000)
    const stored = JSON.parse(kv.get(DISMISSED_KEY)!) as [string, number, number | null][]
    expect(stored.map((e) => e[0]).sort()).toEqual([hexTag(2), hexTag(3)].sort())
  })

  it('kv corrompido ou tag fora do formato: não lança, não lembra', () => {
    const kv = new MemoryKeyValueStore()
    kv.set(DISMISSED_KEY, '{não é json')
    const m = new DismissedTags(kv)
    expect(m.has(tag, T0)).toBe(false)
    m.remember('não-é-tag', T0)
    expect(m.has('não-é-tag', T0)).toBe(false)
    m.remember(tag, T0)
    expect(m.has(tag, T0)).toBe(true)
  })

  it('tag reutilizada (host_offline tem tag fixa por host, §22.6): aviso mais novo que o dismiss passa', () => {
    const m = new DismissedTags(new MemoryKeyValueStore())
    m.remember(tag, T0, 1000)
    // enviado antes do dismiss (ou junto): é o aviso que o dismiss veio apagar
    expect(m.has(tag, T0, 900)).toBe(true)
    expect(m.has(tag, T0, 1000)).toBe(true)
    // enviado depois: aviso novo com a mesma tag
    expect(m.has(tag, T0, 1001)).toBe(false)
    // sem sent_at de um dos lados: vale a tag sozinha (o contrato)
    expect(m.has(tag, T0, null)).toBe(true)
    m.remember(hexTag(9), T0, null)
    expect(m.has(hexTag(9), T0, 5000)).toBe(true)
  })
})

// ---------------- decidePush com tag apagada ----------------

describe('decidePush — tag já apagada (§22.7)', () => {
  it('descarta o aviso cuja tag já foi apagada, decifrado ou genérico', async () => {
    const gone = (tag: string): boolean => tag === approval.tag
    const a = await decidePush(fcm(approval), ctx({ dismissed: gone }))
    expect(a).toEqual({ action: 'drop', reason: 'dismissed' })
    const g = await decidePush(fcm(approval), ctx({ dismissed: gone, key: async () => null }))
    expect(g).toEqual({ action: 'drop', reason: 'dismissed' })
    // sem a memória (ou com outra tag), mostra como antes
    expect((await decidePush(fcm(approval), ctx())).action).toBe('show')
    expect((await decidePush(fcm(approval), ctx({ dismissed: () => false }))).action).toBe('show')
  })

  it('o host_offline de uma tag apagada também é descartado', async () => {
    const tag = hexTag(77)
    const d = await decidePush(
      { v: '1', kind: 'host_offline', tag, env: '', device_name: 'PC', sent_at: iso(TS) },
      ctx({ dismissed: (t) => t === tag })
    )
    expect(d).toEqual({ action: 'drop', reason: 'dismissed' })
  })

  it('o próprio dismiss continua valendo mesmo com a tag na memória', async () => {
    const d = await decidePush(dismissMsg(approval.tag, TS + 1), ctx({ dismissed: () => true }))
    expect(d).toEqual({ action: 'dismiss', id: approval.tag })
  })

  it('o dismiss chega enquanto o aviso é decifrado → descartado (consulta de novo no fim)', async () => {
    let gone = false
    const d = await decidePush(
      fcm(approval),
      ctx({
        dismissed: () => gone,
        key: async () => {
          await Promise.resolve()
          gone = true // o dismiss caiu na memória durante a leitura da chave
          return KEY
        }
      })
    )
    expect(d).toEqual({ action: 'drop', reason: 'dismissed' })
  })

  it('passa o sent_at do aviso para a memória', async () => {
    const seen: (number | null)[] = []
    await decidePush(
      fcm(approval),
      ctx({
        dismissed: (_t, sent) => {
          seen.push(sent)
          return false
        }
      })
    )
    expect(seen[0]).toBe(TS)
    expect(new Set(seen)).toEqual(new Set([TS]))
  })
})

// ---------------- requestId nos dados do aviso ----------------

describe('requestId nos dados do aviso (§22.7, desde 1.29.0)', () => {
  it('approval/question/retry decifrados guardam o requestId; reply/error e genéricos não', async () => {
    for (const kind of ['approval', 'question', 'retry'] as const) {
      const d = await decidePush(
        await sealed(kind, hexTag(5), { requestId: 'req-9', hostDeviceId: 'host-1' }),
        ctx()
      )
      expect(d.action === 'show' && d.notification.data).toMatchObject({
        kind,
        requestId: 'req-9',
        host: 'host-1'
      })
    }
    const reply = await decidePush(await sealed('reply', hexTag(6), { requestId: 'x' }), ctx())
    expect(reply.action === 'show' && 'requestId' in reply.notification.data).toBe(false)
    // sem requestId no payload: o campo não existe
    const bare = await decidePush(await sealed('approval', hexTag(7)), ctx())
    expect(bare.action === 'show' && 'requestId' in bare.notification.data).toBe(false)
    // sem a DEK: genérico, sem requestId (e por isso nunca apagado pela presença)
    expect('requestId' in genericNotification(hexTag(8), 'approval', 'host-1').data).toBe(false)
  })

  it('buildNotification só põe o requestId nas pendências', () => {
    const base = { chatId: 'c', chatTitle: 't', text: 'x', hostName: 'h', requestId: 'r1' }
    const prefs = { excerpt: true }
    expect(buildNotification(hexTag(1), { ...base, kind: 'question' }, prefs).data.requestId).toBe(
      'r1'
    )
    expect(
      buildNotification(hexTag(1), { ...base, kind: 'error' }, prefs).data.requestId
    ).toBeUndefined()
  })
})

// ---------------- recebimento: dismiss antes / durante / depois do aviso ----------------

describe('receivePush — ordem entre aviso e dismiss (§22.7)', () => {
  let kv: MemoryKeyValueStore
  let tray: Map<string, ShownNotification>
  let trayDismissed: string[]
  let clock: number
  let key: () => Promise<Uint8Array | null>
  let onPresent: (() => Promise<void>) | null

  /** Uma "execução" da tarefa: memória nova sobre o MESMO kv (JS novo a cada mensagem). */
  function deps(): ReceiveDeps {
    return {
      context: () => ({
        userId: V.user_id,
        key: () => key(),
        prefs: { ...DEFAULT_PREFS },
        chatOpen: () => false
      }),
      now: () => clock,
      dismissed: new DismissedTags(kv),
      present: async (n) => {
        tray.set(n.id, n)
        await onPresent?.()
      },
      dismiss: async (id) => {
        trayDismissed.push(id)
        tray.delete(id)
      },
      clearHostPending: async () => undefined
    }
  }
  const receive = (data: FcmData) => receivePush(data, deps())

  beforeEach(() => {
    kv = new MemoryKeyValueStore()
    tray = new Map()
    trayDismissed = []
    clock = NOW
    key = async () => KEY
    onPresent = null
  })

  it('aviso e depois dismiss: aparece e some', async () => {
    expect((await receive(fcm(approval))).action).toBe('show')
    expect(tray.has(approval.tag)).toBe(true)
    await receive(dismissMsg(approval.tag, TS + 5000))
    expect(tray.has(approval.tag)).toBe(false)
  })

  it('dismiss ANTES do aviso: o aviso não aparece (mesmo com o app fechado entre os dois)', async () => {
    expect(await receive(dismissMsg(approval.tag, TS + 5000))).toEqual({
      action: 'dismiss',
      id: approval.tag
    })
    clock += 2000
    const late = await receive(fcm(approval))
    expect(late).toEqual({ action: 'drop', reason: 'dismissed' })
    expect(tray.size).toBe(0)
  })

  it('dismiss enquanto o aviso é decifrado: o aviso não aparece', async () => {
    key = async () => {
      await receive(dismissMsg(approval.tag, TS + 5000))
      return KEY
    }
    const r = await receive(fcm(approval))
    expect(r).toEqual({ action: 'drop', reason: 'dismissed' })
    expect(tray.size).toBe(0)
  })

  it('dismiss enquanto o aviso vai para a bandeja: o que acabou de aparecer é apagado', async () => {
    onPresent = async () => {
      await receive(dismissMsg(approval.tag, TS + 5000))
    }
    const r = await receive(fcm(approval))
    expect(r).toEqual({ action: 'drop', reason: 'dismissed' })
    expect(tray.size).toBe(0)
    expect(trayDismissed.filter((t) => t === approval.tag).length).toBeGreaterThanOrEqual(1)
  })

  it('passada a memória (3600 s), a mesma tag volta a aparecer', async () => {
    await receive(dismissMsg(approval.tag, TS + 5000))
    clock += 3_600_001
    // o aviso velho também passa do PUSH_MAX_AGE? não: 1 h < 24 h
    expect((await receive(fcm(approval))).action).toBe('show')
  })

  it('host_offline com tag fixa por host: o dismiss da volta não engole o aviso da queda seguinte', async () => {
    const tag = hexTag(0x51)
    const hostOffline = (sentAt: number): FcmData => ({
      v: '1',
      kind: 'host_offline',
      tag,
      env: '',
      device_name: 'PC de casa',
      device_id: 'host-1',
      sent_at: iso(sentAt)
    })
    expect((await receive(hostOffline(TS))).action).toBe('show')
    await receive(dismissMsg(tag, TS + 60_000)) // o host voltou
    // aviso da 1ª queda chegando atrasado (FCM fora de ordem): descartado
    expect(await receive(hostOffline(TS))).toEqual({ action: 'drop', reason: 'dismissed' })
    // 2ª queda 31 min depois, dentro da memória de 1 h, mesma tag: aparece
    clock = TS + 31 * 60_000 + 5000
    expect((await receive(hostOffline(TS + 31 * 60_000))).action).toBe('show')
    expect(tray.has(tag)).toBe(true)
  })

  it('a memória só registra o dismiss de tag válida e é a mesma entre execuções', async () => {
    await receive(dismissMsg(approval.tag, TS + 5000))
    expect(new DismissedTags(kv).has(approval.tag, clock)).toBe(true)
    // dismiss com tag malformada é descartado antes
    expect(await receive(dismissMsg('xyz', TS))).toEqual({ action: 'drop', reason: 'malformed' })
  })
})

// ---------------- limpeza da bandeja pela presença do host ----------------

const shownOf = (
  id: string,
  over: Record<string, unknown>,
  date: number | undefined
): { id: string; data: unknown; date?: number } => ({
  id,
  data: { cc: 'push', kind: 'approval', tag: id, host: 'host-1', requestId: 'r1', ...over },
  ...(date !== undefined ? { date } : {})
})

const host = (
  attention: { chat_id: string; kind: 'approval'; request_id: string }[],
  online = true
) => ({
  device_id: 'host-1',
  online,
  attention
})
const att = (id: string) => ({ chat_id: 'chat-1', kind: 'approval' as const, request_id: id })

describe('pendingToClearByPresence (§22.7, desde 1.29.0)', () => {
  const now = 1_800_000_000_000
  const old = now - 60_000

  it('apaga a pendência do host cujo requestId saiu do attention; mantém as que continuam', () => {
    const shown = [
      shownOf('a', { requestId: 'r1' }, old),
      shownOf('b', { requestId: 'r2', kind: 'question' }, old),
      shownOf('c', { requestId: 'r3', kind: 'retry' }, old)
    ]
    const r = pendingToClearByPresence(shown, host([att('r2')]), now)
    expect(r).toEqual({ ids: ['a', 'c'], retryInMs: null })
  })

  it('ficam: sem requestId (genéricos/antigos), reply/error, outro host, host offline', () => {
    const shown = [
      shownOf('generic', { requestId: undefined }, old),
      shownOf('reply', { kind: 'reply', requestId: 'r1' }, old),
      shownOf('error', { kind: 'error' }, old),
      shownOf('other', { host: 'host-2' }, old),
      shownOf('nohost', { host: undefined }, old),
      { id: 'foreign', data: { kind: 'approval', host: 'host-1', requestId: 'r1' }, date: old },
      { id: 'nodata', data: null, date: old }
    ]
    expect(pendingToClearByPresence(shown, host([]), now).ids).toEqual([])
    // host offline: a presença vazia não é prova de nada
    expect(pendingToClearByPresence([shownOf('a', {}, old)], host([], false), now).ids).toEqual([])
  })

  it('aviso novo demais não é apagado (o attention do host ainda não o inclui) e volta a ser conferido', () => {
    const fresh = shownOf('fresh', {}, now - 3_000)
    const r = pendingToClearByPresence(
      [fresh, shownOf('old', { requestId: 'r9' }, old)],
      host([]),
      now
    )
    expect(r.ids).toEqual(['old'])
    expect(r.retryInMs).toBe(PRESENCE_CLEAN_GRACE_MS - 3_000)
    // sem a hora do aviso: trata como antigo
    expect(pendingToClearByPresence([shownOf('x', {}, undefined)], host([]), now).ids).toEqual([
      'x'
    ])
  })

  it('attention no teto (pode ter sido cortado) ou requestId grande demais: não apaga', () => {
    const full = Array.from({ length: 32 }, (_, i) => att(`q${i}`))
    expect(pendingToClearByPresence([shownOf('a', {}, old)], host(full), now).ids).toEqual([])
    const big = 'x'.repeat(65)
    expect(
      pendingToClearByPresence([shownOf('a', { requestId: big }, old)], host([]), now).ids
    ).toEqual([])
  })
})

describe('PresenceCleaner + PresenceService — presença do host apaga o aviso resolvido', () => {
  const T = 1_800_000_000_000
  let tray: Map<string, { id: string; data: unknown; date?: number }>
  let dismissed: string[]
  let clock: number
  let cleaner: PresenceCleaner
  let svc: PresenceService

  const hostPresence = (attention: ReturnType<typeof att>[], extra: object = {}) => ({
    device_id: 'host-1',
    name: 'PC de casa',
    online: true,
    active: false,
    chats: [],
    attention,
    at: iso(T),
    ...extra
  })
  const put = (id: string, requestId: string | undefined, ageMs: number, h = 'host-1') =>
    tray.set(id, shownOf(id, { requestId, host: h }, clock - ageMs))
  const welcome = (presence: object[]) =>
    svc.onWelcome({ t: 'welcome', caps: ['presence'], presence })
  const flush = () => vi.advanceTimersByTimeAsync(0)

  beforeEach(() => {
    vi.useFakeTimers()
    clock = T
    tray = new Map()
    dismissed = []
    cleaner = new PresenceCleaner({
      shown: async () => [...tray.values()],
      dismiss: async (id) => {
        dismissed.push(id)
        tray.delete(id)
      },
      now: () => clock
    })
    svc = new PresenceService({
      ws: { request: async () => ({}) },
      deviceId: () => 'me'
    })
    svc.subscribe((e) => void cleaner.onEvent(e))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a cada evento presence do host: some o aviso cujo pedido já não está pendente', async () => {
    svc.onConnection(true)
    welcome([])
    put('a', 'r1', 60_000)
    put('b', 'r2', 60_000)
    svc.onEvent({ t: 'presence', ...hostPresence([att('r1')]) })
    await flush()
    expect(dismissed).toEqual(['b'])
    expect([...tray.keys()]).toEqual(['a'])
    // r1 resolvido: o evento seguinte apaga o aviso dele
    svc.onEvent({ t: 'presence', ...hostPresence([]) })
    await flush()
    expect(dismissed).toEqual(['b', 'a'])
  })

  it('no welcome: a presença que veio nele já limpa a bandeja', async () => {
    put('a', 'r1', 60_000)
    put('b', 'r2', 60_000)
    put('c', undefined, 60_000) // genérico: fica
    put('d', 'r9', 60_000, 'host-2') // host sem presença conhecida: fica
    svc.onConnection(true)
    welcome([hostPresence([att('r2')])])
    await flush()
    expect(dismissed).toEqual(['a'])
    expect([...tray.keys()].sort()).toEqual(['b', 'c', 'd'])
  })

  it('host offline (online: false) não apaga nada pela presença vazia', async () => {
    svc.onConnection(true)
    welcome([])
    put('a', 'r1', 60_000)
    svc.onEvent({
      t: 'presence',
      ...hostPresence([], { online: false, active: false, chats: [] })
    })
    await flush()
    expect(dismissed).toEqual([])
  })

  it('aviso recém-chegado espera o attention do host e é conferido de novo depois', async () => {
    svc.onConnection(true)
    welcome([])
    put('new', 'r5', 2_000)
    svc.onEvent({ t: 'presence', ...hostPresence([]) })
    await flush()
    expect(dismissed).toEqual([]) // ainda dentro da espera
    // passada a espera sem o host listar r5, a conferência automática apaga
    clock += PRESENCE_CLEAN_GRACE_MS
    await vi.advanceTimersByTimeAsync(PRESENCE_CLEAN_GRACE_MS)
    expect(dismissed).toEqual(['new'])
  })

  it('o attention do host que chega dentro da espera salva o aviso', async () => {
    svc.onConnection(true)
    welcome([])
    put('new', 'r5', 2_000)
    svc.onEvent({ t: 'presence', ...hostPresence([]) })
    await flush()
    svc.onEvent({ t: 'presence', ...hostPresence([att('r5')]) })
    clock += PRESENCE_CLEAN_GRACE_MS
    await vi.advanceTimersByTimeAsync(PRESENCE_CLEAN_GRACE_MS * 2)
    expect(dismissed).toEqual([])
    expect(tray.has('new')).toBe(true)
  })

  it('sem conexão a presença zera e a conferência pendente é cancelada', async () => {
    svc.onConnection(true)
    welcome([])
    put('new', 'r5', 2_000)
    svc.onEvent({ t: 'presence', ...hostPresence([]) })
    await flush()
    svc.onConnection(false)
    clock += PRESENCE_CLEAN_GRACE_MS
    await vi.advanceTimersByTimeAsync(PRESENCE_CLEAN_GRACE_MS * 2)
    expect(dismissed).toEqual([])
    expect(svc.others()).toEqual([])
  })

  it('ponta a ponta: aviso decifrado (hostDeviceId + requestId) → bandeja → presença o apaga', async () => {
    const tag = hexTag(0xc0de)
    const d = await decidePush(
      await sealed('approval', tag, { requestId: 'req-7', hostDeviceId: 'host-1' }, TS),
      ctx()
    )
    expect(d.action).toBe('show')
    if (d.action !== 'show') return
    tray.set(tag, { id: tag, data: d.notification.data, date: clock - 60_000 })
    svc.onConnection(true)
    welcome([hostPresence([att('req-8')])])
    await flush()
    expect(dismissed).toEqual([tag])
  })
})
