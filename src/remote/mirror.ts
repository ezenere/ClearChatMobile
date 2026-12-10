// Espelho ao vivo de um chat executado em outro dispositivo (SYNC_PROTOCOL.md §11): aplica o
// `snapshot` e os eventos do stream na ordem de `n`, pede resync em buraco, mantém o draft encerrado
// na tela até a mensagem persistida chegar (como o HostController do desktop). Puro: sem rede nem
// React — a tela lê `view` (imutável, troca a cada mudança).
// Relógio do raciocínio por sessão (= `reasoningClocks` do store do desktop): o "Pensando… · N s"
// do rascunho. O draft do stream não traz marcas (§11) — o relógio começa quando o raciocínio (ou o
// `thinking: 'open'` do stream, desde 1.28.0 — o bloco sem texto do `display: "omitted"`) aparece
// aqui e para no `'closed'`/na resposta; o host DESTE aparelho passa as marcas do runner
// (`setDraftMarks`).
// Mensagem gravada que chega antes do fim do stream (ou um `snapshot` atrasado com o draft dela): o
// resto daquela resposta não volta à tela (= Mirror.hidden/shown do HostController do desktop).
import { toBranchSel, type BranchSel } from '@shared/branches'
import type {
  ApprovalRequest,
  ProcessInfo,
  QuestionRequest,
  QueuedMessage,
  RetryRequest,
  Session,
  SessionStatus,
  StoredMessage,
  StreamDraft
} from '@shared/types'
import {
  applyDraftDelta,
  continuesDraft,
  draftAlreadyShown,
  draftMatchesMessage,
  snapshotDraft,
  toStreamDraft,
  type DraftDelta,
  type DraftState,
  type ShownMessage
} from '@vendor/desktop/sync/stream'
import { nextReasoningClock, type ReasoningClock } from '@vendor/renderer/reasoning'

export type { ReasoningClock }

/** Marcas do relógio do raciocínio do runner local (epoch ms deste aparelho). */
export type DraftMarks = Pick<StreamDraft, 'reasoningStartedAt' | 'reasoningEndedAt'>

export interface ToolRun {
  running: boolean
  output?: string
  judging?: boolean
}

export interface CompactionState {
  state: 'scheduled' | 'running'
  text?: string
}

export interface HostSkill {
  name: string
  description: string
}

/** O que a tela mostra (imutável). */
export interface MirrorView {
  epoch: number
  /** Já recebeu um snapshot (o estado é completo). */
  complete: boolean
  /** Status ao vivo de cada sessão (o do registro pode estar atrasado). */
  status: Record<string, SessionStatus>
  /** Versão ativa ao vivo do host (o registro `session` chega logo depois). */
  branchSel: Record<string, BranchSel>
  /** Draft mostrado por sessão (o 1º encerrado ainda sem mensagem, senão o ao vivo). */
  drafts: Record<string, StreamDraft>
  /** Relógio do raciocínio do draft mostrado (só quando há raciocínio). */
  reasoningClocks: Record<string, ReasoningClock>
  tools: Record<string, Record<string, ToolRun>>
  compaction: Record<string, CompactionState>
  queues: Record<string, QueuedMessage[]>
  approvals: ApprovalRequest[]
  questions: QuestionRequest[]
  retries: RetryRequest[]
  processes: ProcessInfo[]
  skills: HostSkill[]
  /** Último erro (evento `error`) por sessão — some quando a sessão volta a rodar. */
  errors: Record<string, string>
}

export interface MirrorTimers {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (t: unknown) => void
}

export interface MirrorDeps {
  /** Pede um snapshot ao host (`stream.resync`) — buraco, delta fora de ordem. */
  resync: () => void
  /** O estado mudou (a tela relê `view`). */
  changed: () => void
  timers?: MirrorTimers
  /** Relógio (epoch ms) do "Pensando…" sem marcas do host — padrão `Date.now`. */
  now?: () => number
}

/** Teto para um draft encerrado esperar a mensagem persistida (o push leva ~1 s). */
export const ENDED_DRAFT_HOLD_MS = 8_000
/** Quantas mensagens gravadas o espelho lembra por sessão (`shown`). */
const SHOWN_PER_SESSION = 4

export const BUSY_STATUS: ReadonlySet<string> = new Set([
  'running',
  'waiting',
  'awaiting_approval',
  'awaiting_input',
  'awaiting_retry'
])

const defaultTimers: MirrorTimers = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (t) => clearTimeout(t as ReturnType<typeof setTimeout>)
}

type SnapshotSession = {
  status: string
  draft: unknown
  tools?: Record<string, ToolRun>
  compaction?: CompactionState | null
}

export class LiveMirror {
  readonly epoch: number
  private lastN = 0
  private complete = false
  private status = new Map<string, SessionStatus>()
  private branchSel = new Map<string, BranchSel>()
  private drafts = new Map<string, DraftState>()
  /** Relógio do raciocínio do draft ao vivo (do stream `streamId`). */
  private clocks = new Map<string, { streamId: string; clock: ReasoningClock }>()
  /** Marcas do runner local (setDraftMarks) para o draft ao vivo. */
  private marks = new Map<string, DraftMarks>()
  private ended = new Map<string, StreamDraft[]>()
  /** O relógio (parado) de cada draft encerrado ainda na tela. */
  private endedClocks = new WeakMap<StreamDraft, ReasoningClock>()
  private endedTimers = new Map<string, unknown>()
  /**
   * `streamId` das respostas ao vivo cuja mensagem gravada chegou ANTES do fim do stream: a mensagem
   * já está na tela, então o resto dessa resposta (deltas, `snapshot`, `draft.end`) não aparece.
   */
  private hidden = new Set<string>()
  /** Mensagens assistant gravadas que chegaram (as últimas por sessão) — ver `draftAlreadyShown`. */
  private shown = new Map<string, ShownMessage[]>()
  /** Relógio do espelho (ordem de chegada) e quando o draft ao vivo de cada sessão começou. */
  private tick = 0
  private since = new Map<string, number>()
  private tools = new Map<string, Map<string, ToolRun>>()
  private compaction = new Map<string, CompactionState>()
  private queues = new Map<string, QueuedMessage[]>()
  private approvals = new Map<string, ApprovalRequest>()
  private questions = new Map<string, QuestionRequest>()
  private retries = new Map<string, RetryRequest>()
  private processes: ProcessInfo[] = []
  private skills: HostSkill[] = []
  private errors = new Map<string, string>()
  private disposed = false
  private cached: MirrorView | null = null
  private readonly d: MirrorDeps
  private readonly t: MirrorTimers
  private readonly now: () => number

  constructor(epoch: number, deps: MirrorDeps) {
    this.epoch = epoch
    this.d = deps
    this.t = deps.timers ?? defaultTimers
    this.now = deps.now ?? Date.now
  }

  get lastSeq(): number {
    return this.lastN
  }

  // ---------------- entrada ----------------

  /**
   * Um `stream.event` já decifrado. `n` contíguo por (chat, epoch); buraco → resync (o snapshot
   * que vem em resposta zera a sequência). Eventos repetidos/antigos são ignorados.
   */
  onEvent(n: number, payload: Record<string, unknown>): void {
    if (this.disposed) return
    const kind = String(payload.kind ?? '')
    if (kind !== 'snapshot' && n !== this.lastN + 1) {
      if (n <= this.lastN) return
      // buraco (ou ainda sem snapshot): aplica o que for idempotente e pede o estado completo
      this.d.resync()
    }
    this.lastN = n
    this.apply(kind, payload)
    this.touch()
  }

  private touch(): void {
    this.cached = null
    if (!this.disposed) this.d.changed()
  }

  /**
   * Marcas do relógio do raciocínio do runner DESTE aparelho para o draft ao vivo da sessão (o
   * stream §11 não as leva): o "Pensando… · N s" começa na abertura do bloco de raciocínio — mesmo
   * sem texto (`display: "omitted"` da Messages API) — e para no fechamento. Só o host local chama.
   */
  setDraftMarks(sid: string, marks: DraftMarks): void {
    if (this.disposed || !this.drafts.has(sid)) return
    const next: DraftMarks = {
      ...(marks.reasoningStartedAt != null ? { reasoningStartedAt: marks.reasoningStartedAt } : {}),
      ...(marks.reasoningEndedAt != null ? { reasoningEndedAt: marks.reasoningEndedAt } : {})
    }
    const cur = this.marks.get(sid)
    if (
      cur?.reasoningStartedAt === next.reasoningStartedAt &&
      cur?.reasoningEndedAt === next.reasoningEndedAt
    )
      return
    this.marks.set(sid, next)
    const before = this.clocks.get(sid)?.clock
    this.updateClock(sid)
    if (this.clocks.get(sid)?.clock !== before) this.touch()
  }

  /** Recalcula o relógio do draft ao vivo (mesmo objeto quando nada muda — nextReasoningClock). */
  private updateClock(sid: string): void {
    const live = this.drafts.get(sid)
    if (!live) {
      this.clocks.delete(sid)
      this.marks.delete(sid)
      return
    }
    const prev = this.clocks.get(sid)
    const clock = nextReasoningClock(
      prev?.streamId === live.streamId ? prev.clock : undefined,
      { ...toStreamDraft(live), ...this.marks.get(sid) },
      this.now()
    )
    if (clock) this.clocks.set(sid, { streamId: live.streamId, clock })
    else this.clocks.delete(sid)
  }

  /** O draft ao vivo saiu (encerrado, sessão apagada): sem relógio/marcas. */
  private dropLive(sid: string): void {
    const live = this.drafts.get(sid)
    if (live) this.hidden.delete(live.streamId)
    this.drafts.delete(sid)
    this.clocks.delete(sid)
    this.marks.delete(sid)
    this.since.delete(sid)
  }

  private apply(kind: string, p: Record<string, unknown>): void {
    switch (kind) {
      case 'snapshot':
        this.applySnapshot(p)
        return
      case 'draft.delta': {
        const d = p as unknown as DraftDelta
        if (!d?.sessionId) return
        const cur = this.drafts.get(d.sessionId) ?? null
        const next = applyDraftDelta(cur, d)
        if (next === 'resync') {
          this.d.resync()
          return
        }
        if (cur?.streamId !== next.streamId) {
          // resposta nova: as marcas da anterior não valem mais
          this.marks.delete(d.sessionId)
          if (cur) this.hidden.delete(cur.streamId)
          this.since.set(d.sessionId, ++this.tick)
        }
        this.drafts.set(d.sessionId, next)
        this.updateClock(d.sessionId)
        return
      }
      case 'draft.end':
        this.endLiveDraft(String(p.sessionId))
        return
      case 'session': {
        const s = p.session as Session | undefined
        if (!s?.id) return
        this.status.set(s.id, s.status)
        if (s.status === 'running') this.errors.delete(s.id)
        if (s.branchSel) this.branchSel.set(s.id, toBranchSel(s.branchSel))
        return
      }
      case 'tool': {
        const sid = String(p.sessionId)
        const tcid = String(p.toolCallId)
        const runs = new Map(this.tools.get(sid) ?? [])
        if (p.running)
          runs.set(tcid, {
            running: !p.judging,
            ...(typeof p.output === 'string' ? { output: p.output } : {}),
            ...(p.judging ? { judging: true } : {})
          })
        else runs.delete(tcid)
        this.tools.set(sid, runs)
        return
      }
      case 'queue':
        this.queues.set(String(p.sessionId), asArray<QueuedMessage>(p.queue))
        return
      case 'approval.requested': {
        const r = p.request as ApprovalRequest | undefined
        if (r?.id) this.approvals.set(r.id, r)
        return
      }
      case 'approval.resolved':
        this.approvals.delete(String(p.id))
        return
      case 'question.requested': {
        const r = p.request as QuestionRequest | undefined
        if (r?.id) this.questions.set(r.id, r)
        return
      }
      case 'question.resolved':
        this.questions.delete(String(p.id))
        return
      case 'retry.requested': {
        const r = p.request as RetryRequest | undefined
        if (!r?.id) return
        this.retries.set(r.id, r)
        // falha de rede: o parcial foi descartado no host (nada será persistido)
        this.dropEnded(r.sessionId)
        return
      }
      case 'retry.resolved':
        this.retries.delete(String(p.id))
        return
      case 'compaction': {
        const sid = String(p.sessionId)
        const state = p.state as CompactionState['state'] | null | undefined
        if (state === 'scheduled' || state === 'running')
          this.compaction.set(sid, {
            state,
            ...(typeof p.text === 'string' && p.text ? { text: p.text } : {})
          })
        else this.compaction.delete(sid)
        return
      }
      case 'processes':
        this.processes = asArray<ProcessInfo>(p.processes)
        return
      case 'error':
        if (p.sessionId) this.errors.set(String(p.sessionId), String(p.error ?? 'Erro'))
        return
    }
  }

  private applySnapshot(p: Record<string, unknown>): void {
    this.complete = true
    const sessions = (p.sessions && typeof p.sessions === 'object' ? p.sessions : {}) as Record<
      string,
      SnapshotSession
    >
    const seen = new Set<string>()
    for (const [sid, s] of Object.entries(sessions)) {
      if (!s || typeof s !== 'object') continue
      seen.add(sid)
      this.status.set(sid, s.status as SessionStatus)
      // só os campos do protocolo (com `thinking`, sem marcas do relógio do host)
      const sd = snapshotDraft(s.draft)
      if (sd) {
        const cur = this.drafts.get(sid)
        // a mesma resposta continua (os próximos deltas dela valem); senão, outra resposta
        const same = !!cur && continuesDraft(cur, sd)
        const st: DraftState = { ...sd, streamId: same ? cur!.streamId : '' }
        if (!same) {
          if (cur) this.hidden.delete(cur.streamId)
          this.marks.delete(sid)
          this.since.set(sid, ++this.tick)
          // snapshot atrasado com o draft de uma mensagem que já está na tela: não volta
          if (draftAlreadyShown(sd, this.shown.get(sid) ?? [])) {
            st.streamId = `snapshot:${this.tick}`
            this.hidden.add(st.streamId)
          }
        }
        this.drafts.set(sid, st)
        this.updateClock(sid)
      } else if (this.drafts.has(sid)) {
        // o `draft.end` se perdeu: como se tivesse chegado
        this.endLiveDraft(sid)
      }
      this.tools.set(sid, new Map(Object.entries(s.tools ?? {})))
      if (s.compaction) this.compaction.set(sid, s.compaction)
      else this.compaction.delete(sid)
    }
    // sessões que sumiram do snapshot (apagadas no host): nada ao vivo delas
    for (const sid of [...this.drafts.keys()]) if (!seen.has(sid)) this.dropLive(sid)
    for (const sid of [...this.tools.keys()]) if (!seen.has(sid)) this.tools.delete(sid)
    const queues = (p.queues && typeof p.queues === 'object' ? p.queues : {}) as Record<
      string,
      QueuedMessage[]
    >
    this.queues = new Map(Object.entries(queues).map(([k, v]) => [k, asArray<QueuedMessage>(v)]))
    this.approvals = byId(asArray<ApprovalRequest>(p.approvals))
    this.questions = byId(asArray<QuestionRequest>(p.questions))
    this.retries = byId(asArray<RetryRequest>(p.retries))
    this.processes = asArray<ProcessInfo>(p.processes)
    this.skills = asArray<HostSkill>(p.skills).filter(
      (s) => s && typeof s.name === 'string' && s.name
    )
  }

  /**
   * Mensagem assistant persistida chegou — nova ou atualizada (`fresh` = nova), pelos registros
   * (chat online) ou pelo `rec`/history.* (chat só ao vivo): some o draft daquela sessão (§11) — o
   * encerrado que ela substitui (e os mais velhos); o ao vivo só se for a resposta dela (a mensagem
   * chegou antes do fim do stream: o resto dessa resposta fica escondido). A sintética (nova, sem
   * texto para comparar) troca o último draft.
   */
  onPersistedAssistant(msg: StoredMessage, fresh = true): void {
    if (this.disposed || msg.message.role !== 'assistant') return
    const sid = msg.sessionId
    const synthetic = fresh && !!msg.meta.synthetic
    const before = this.shownRef(sid)
    let claimed = false
    const list = this.ended.get(sid)
    if (list?.length) {
      const i = synthetic
        ? list.length - 1
        : list.findIndex((d) => draftMatchesMessage(d, msg.message))
      if (i >= 0) {
        claimed = true
        list.splice(0, i + 1)
        if (list.length) this.armEnded(sid)
        else this.dropEnded(sid)
      }
    }
    const live = this.drafts.get(sid)
    if (live && !this.hidden.has(live.streamId)) {
      const d = toStreamDraft(live)
      const mine = claimed
        ? // já trocou um encerrado: o ao vivo só se for uma cópia dele (snapshot atrasado) — pelo
          // id das tool calls; a resposta seguinte pode repetir o texto
          draftAlreadyShown(d, [{ message: msg.message, at: this.tick, claimed: true }])
        : synthetic ||
          (!!(d.content.trim() || d.toolCalls.length) && draftMatchesMessage(d, msg.message))
      if (mine) {
        claimed = true
        this.hidden.add(live.streamId)
      }
    }
    if (fresh) {
      const shown = this.shown.get(sid) ?? []
      shown.push({ message: msg.message, at: ++this.tick, ...(claimed ? { claimed } : {}) })
      this.shown.set(sid, shown.slice(-SHOWN_PER_SESSION))
    }
    if (this.shownRef(sid) !== before) this.touch()
  }

  /** O objeto do draft que a tela mostra (o 1º encerrado ou o ao vivo visível) — mudou? */
  private shownRef(sid: string): StreamDraft | null {
    const ended = this.ended.get(sid)
    if (ended?.length) return ended[0]
    const live = this.drafts.get(sid)
    return live && !this.hidden.has(live.streamId) ? live : null
  }

  /** Fim do turno no host (janela fechou): some o que é só ao vivo e volta o status gravado. */
  endTurn(): void {
    if (this.disposed) return
    for (const t of this.endedTimers.values()) this.t.clearTimeout(t)
    this.endedTimers.clear()
    this.drafts.clear()
    this.clocks.clear()
    this.marks.clear()
    this.ended.clear()
    this.hidden.clear()
    this.shown.clear()
    this.since.clear()
    this.tools.clear()
    this.status.clear()
    this.touch()
  }

  dispose(): void {
    for (const t of this.endedTimers.values()) this.t.clearTimeout(t)
    this.endedTimers.clear()
    this.disposed = true
  }

  // ---------------- drafts encerrados ----------------

  private endLiveDraft(sid: string): void {
    const had = this.drafts.get(sid)
    const clock = this.clocks.get(sid)?.clock
    const since = this.since.get(sid)
    const hidden = !!had && this.hidden.has(had.streamId)
    this.dropLive(sid)
    // a mensagem desta resposta já está na tela (chegou antes do fim do stream): nada fica para trás
    if (!had || hidden || draftAlreadyShown(had, this.shown.get(sid) ?? [], since)) return
    if (had.content.trim() || had.toolCalls.length) {
      const list = this.ended.get(sid) ?? []
      const ended = toStreamDraft(had)
      // o relógio para onde estava (a resposta já começou: tem `end`)
      if (clock) this.endedClocks.set(ended, clock)
      list.push(ended)
      this.ended.set(sid, list)
      this.armEnded(sid)
    }
  }

  private armEnded(sid: string): void {
    const old = this.endedTimers.get(sid)
    if (old !== undefined) this.t.clearTimeout(old)
    const timer = this.t.setTimeout(() => {
      if (this.endedTimers.get(sid) !== timer) return
      this.endedTimers.delete(sid)
      if (this.ended.delete(sid)) this.touch()
    }, ENDED_DRAFT_HOLD_MS)
    this.endedTimers.set(sid, timer)
  }

  private dropEnded(sid: string): boolean {
    const t = this.endedTimers.get(sid)
    if (t !== undefined) this.t.clearTimeout(t)
    this.endedTimers.delete(sid)
    return this.ended.delete(sid)
  }

  // ---------------- leitura ----------------

  get view(): MirrorView {
    if (this.cached) return this.cached
    const drafts: Record<string, StreamDraft> = {}
    const reasoningClocks: Record<string, ReasoningClock> = {}
    for (const sid of new Set([...this.ended.keys(), ...this.drafts.keys()])) {
      const ended = this.ended.get(sid)
      if (ended?.length) {
        drafts[sid] = ended[0]
        const c = this.endedClocks.get(ended[0])
        if (c) reasoningClocks[sid] = c
      } else {
        const live = this.drafts.get(sid)
        if (!live || this.hidden.has(live.streamId)) continue
        drafts[sid] = toStreamDraft(live)
        const c = this.clocks.get(sid)?.clock
        if (c) reasoningClocks[sid] = c
      }
    }
    const tools: Record<string, Record<string, ToolRun>> = {}
    for (const [sid, runs] of this.tools) if (runs.size) tools[sid] = Object.fromEntries(runs)
    const sortByTime = <T extends { createdAt: number }>(xs: T[]): T[] =>
      [...xs].sort((a, b) => a.createdAt - b.createdAt)
    this.cached = {
      epoch: this.epoch,
      complete: this.complete,
      status: Object.fromEntries(this.status),
      branchSel: Object.fromEntries(this.branchSel),
      drafts,
      reasoningClocks,
      tools,
      compaction: Object.fromEntries(this.compaction),
      queues: Object.fromEntries([...this.queues].filter(([, q]) => q.length)),
      approvals: sortByTime([...this.approvals.values()]),
      questions: sortByTime([...this.questions.values()]),
      retries: sortByTime([...this.retries.values()]),
      processes: this.processes,
      skills: this.skills,
      errors: Object.fromEntries(this.errors)
    }
    return this.cached
  }
}

function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : []
}

function byId<T extends { id: string }>(list: T[]): Map<string, T> {
  return new Map(list.filter((x) => x && typeof x.id === 'string').map((x) => [x.id, x]))
}

/** Status a EXIBIR de uma sessão de chat remoto: o ao vivo do espelho → transitório com janela. */
export function liveStatus(
  session: Session,
  view: MirrorView | null,
  windowOpen: boolean
): SessionStatus {
  const live = view?.status[session.id]
  if (live) return live
  if (windowOpen && BUSY_STATUS.has(session.status)) return session.status
  return BUSY_STATUS.has(session.status) ? 'interrupted' : session.status
}
