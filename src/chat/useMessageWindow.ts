// Janela de mensagens e rolagem da conversa (= desktop, `@vendor/renderer/messageWindow` e o
// acompanhamento do `MessageList`).
//
// Janela: a lista recebe só as últimas linhas ao abrir (40) e, se precisar, mais acima em segundo
// plano até ter uma folga de ~8 telas; rolando, a folga é reposta antes de você chegar à ponta, de 40
// em 40. Subindo, passando de 120 linhas desmonta as de baixo (longe da tela); descendo de volta, monta
// abaixo até o fim e, lá, preso ao fim, desmonta as de cima. Os dados continuam todos no store — isto
// limita o que vira célula, o tamanho da rolagem e o que precisa ser medido.
//
// A janela é presa à CHAVE da linha do topo (`anchorWindow`), não ao índice: linhas que entram acima
// dela (o histórico chegando das mais novas para as mais antigas, protocolo 1.22.0) ficam fora da
// janela e a tela não mexe — montam ao rolar até o topo, como as outras. Ela se fixa já com a 1ª
// página (`ready`).
//
// Cada troca mexe numa ponta só (`windowSteps`): trocar as duas juntas pode desmontar a linha que o
// FlashList usa de âncora e a tela saltaria. Montar ACIMA precisa da correção de posição, que no
// Android se perde no meio de um arremesso: monta na hora com o dedo na tela e, no arremesso, assim
// que ele para (a folga grande é para um arremesso não chegar à ponta). Montar abaixo e desmontar
// abaixo não mexem na posição. Desmontar EM CIMA com você lendo depende de uma correção que no
// Android não vem (a tela fica em branco): só acontece no fim, preso, com a tela no fim de verdade
// (sem espaço reservado e sem texto segurando a tela acima), onde ela volta ao fim sozinha.
//
// Acompanhamento (regras puras em `./follow`, pedido do usuário 2026-12-07): enviar leva a sua
// mensagem ao topo (animação curta) com um espaço reservado no fim — o rodapé da lista
// (`ListFooterComponent`), que encolhe conforme a resposta o ocupa; preso ao fim, o conteúdo crescendo
// leva a tela pela regra do último bloco (tool → fim; texto → até o começo dele chegar ao topo). Quem
// mede é o próprio FlashList (`getLayout`, depois de cada commit de layout: `onCommitLayoutEffect`).
// O espaço é rodapé, não linha: o FlashList guarda as medidas por índice, e uma linha no fim herdaria
// por um quadro a altura da linha que saiu antes dela (o conteúdo encolhe, a rolagem nativa bate no
// fim e a tela pula). Depois de um envio a conversa deixa de ser alinhada embaixo (com poucas
// mensagens o FlashList as empurra para baixo sem contar o rodapé): fica no topo, como no desktop.
//
// Só gesto seu solta ou prende: arrastar solta (e acaba com a âncora do envio); voltar ao fim descendo
// (arrasto ou o arremesso dele terminando no fim) prende. "No fim" = o fim do CONTEÚDO, sem o espaço
// reservado. Antes, qualquer leitura "a menos de 80 px do fim" prendia de novo — inclusive no começo
// de um arrasto para cima — e a medição das linhas de cima puxava a tela de volta para o fim (o "pula
// tudo"). Pelo mesmo motivo o auto-scroll do FlashList fica desligado: quem acompanha é esta regra.
import {
  createElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type RefObject
} from 'react'
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import type { FlashListRef } from '@shopify/flash-list'
import {
  initialWindow,
  resolveWindow,
  WINDOW_MAX,
  WINDOW_PAGE,
  type MsgWindow,
  type ResolvedWindow
} from '@vendor/renderer/messageWindow'
import {
  atRealBottom,
  contentSig,
  followsToEnd,
  followTo,
  holdOf,
  LIST_PAD_END,
  LIST_PAD_TOP,
  reserveHeight,
  resolveSend,
  sendDelta,
  sendRef,
  trimHeight,
  type SendRef
} from './follow'
import { createSpacerStore, FollowSpacer } from './FollowSpacer'
import { anchorWindow, growDown, growUp, shrinkBottom, shrinkTop, windowTop } from './windowSteps'
import type { Row } from './viewModel'

/** Folga montada acima/abaixo da tela (dp): menos que isso, monta mais daquele lado. */
const SLACK_MIN = 6000
/** A folga em telas (a maior das duas vale). */
const SLACK_SCREENS = 8
/** Sem rolagem por isto (ms) = lista parada (o FlashList já atualizou a âncora em 100 ms). */
const IDLE_MS = 120
/** A tela subindo até a mensagem enviada (a rolagem animada do Android leva 250 ms) — com folga. */
const SEND_ANIM_MS = 400
/** Arremesso logo depois de soltar o dedo = continuação do seu gesto. */
const FLING_GAP_MS = 150
/**
 * O espaço reservado cresce na hora e encolhe com este atraso: a lista mede o espaço um quadro depois
 * do conteúdo, e um conteúdo que encolhe por um instante ("enviando…" → a gravada, rascunho → a
 * resposta gravada) com o espaço já encolhido faria a rolagem nativa bater no fim e a tela pular.
 */
const SHRINK_MS = 250
/** Enviando lendo lá atrás: por isto, depois de voltar para a última página, a altura é relida. */
const JUMP_MEASURE_MS = 500
/** O rodapé guarda a altura do rascunho que saiu por até isto, esperando a resposta gravada. */
const DRAFT_HOLD_MS = 600
/** Respiro da lista (o fim do conteúdo conta o de baixo: `LIST_PAD_END`). */
const LIST_PAD = { paddingTop: LIST_PAD_TOP, paddingBottom: LIST_PAD_END }
/** Hora (ms) — só nos callbacks de rolagem/layout, nunca no render. */
const clock = (): number => Date.now()

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>

/** O envio: qual é a sua mensagem na lista e o deslocamento do topo dela na tela. */
interface SendState {
  ref: SendRef
  /** null = a linha ainda não foi medida (a tela ainda não subiu). */
  delta: number | null
  /** Enviou lendo lá atrás: a janela volta para a última página e a tela vai direto (sem animar). */
  jump: boolean
  /**
   * Na volta para a última página, até quando o deslocamento é recalculado pela altura medida da
   * linha: depois de trocar a janela inteira o FlashList ainda guarda, por índice, as alturas das
   * linhas de antes, até medir de novo.
   */
  jumpAt: number
}

export interface MessageWindow {
  /** Janela efetiva sobre as linhas do caminho (`rows` do modelo da tela). */
  r: ResolvedWindow
  /** O que vai para a lista: as linhas montadas e, com a janela no fim, envio e rascunho. */
  data: Row[]
  /** No fim de verdade da conversa (janela no fim e o fim do conteúdo na tela). */
  atBottom: boolean
  /** Props da lista: rolagem, arrasto, tamanho do conteúdo, medida e a posição mantida. */
  listProps: {
    maintainVisibleContentPosition: { startRenderingFromBottom: boolean }
    /** O espaço reservado para a resposta. */
    ListFooterComponent: ReactElement
    contentContainerStyle: { paddingTop: number; paddingBottom: number }
    scrollEventThrottle: number
    onLayout: (e: LayoutChangeEvent) => void
    onScroll: (e: ScrollEvent) => void
    onScrollBeginDrag: () => void
    onScrollEndDrag: (e: ScrollEvent) => void
    onMomentumScrollBegin: () => void
    onMomentumScrollEnd: (e: ScrollEvent) => void
    onContentSizeChange: (w: number, h: number) => void
    onCommitLayoutEffect: () => void
  }
  /**
   * "Ir para o fim": prende no fim do conteúdo (a âncora do envio e o espaço reservado acabam); com a
   * janela lá atrás, remonta a última página.
   */
  toEnd: () => void
  /**
   * Você mandou uma mensagem (chamar junto com o "enviando…"): ela sobe até o topo com espaço para a
   * resposta; lendo lá atrás, a janela volta para a última página.
   */
  sent: () => void
}

/**
 * `key` = sessão aberta (trocar recomeça a janela e a rolagem); `rows` = linhas do caminho; `hidden` =
 * linhas das compactadas escondidas antes do divisor (`SessionView.hiddenRows`); `ready` = as
 * mensagens dela já carregaram (antes disso a janela acompanha as últimas, sem se fixar); `tail` =
 * envio e rascunho (entram no fim, com a janela no fim). A lista precisa de `key` = `key`.
 */
export function useMessageWindow(
  key: string,
  rows: readonly Row[],
  hidden: number,
  ready: boolean,
  list: RefObject<FlashListRef<Row> | null>,
  tail: readonly Row[]
): MessageWindow {
  const total = rows.length
  /** A janela e a chave da linha do topo quando ela foi feita (a âncora). */
  const [state, setState] = useState<{ key: string; w: MsgWindow; top: string | null } | null>(null)
  // a janela se fixa na 1ª vez em que a sessão tem mensagens: as que chegarem depois entram no fim
  // sem empurrar as de cima para fora (só o encolher, lá embaixo, as tira); as que chegarem acima
  // ficam fora dela (a âncora)
  if (ready && total > 0 && state?.key !== key) {
    const w0 = initialWindow(total, hidden)
    setState({ key, w: w0, top: windowTop(w0, rows, hidden) })
  }
  // mesma referência enquanto nada acima da janela muda (a lista não recalcula à toa)
  const win = useMemo(
    () =>
      state?.key === key
        ? anchorWindow(state.w, state.top, rows, hidden)
        : initialWindow(total, hidden),
    [state, key, rows, hidden, total]
  )
  const r = resolveWindow(win, total, hidden)
  const [atBottomRaw, setAtBottom] = useState(true)
  const atBottom = atBottomRaw && r.attached

  // a mesma lista enquanto a janela e as linhas não mudam (a lista não recalcula à toa)
  const shown = useMemo(() => rows.slice(r.start, r.end), [rows, r.start, r.end])
  /** As linhas da lista. */
  const real = useMemo<Row[]>(
    () => (r.attached && tail.length ? [...shown, ...tail] : shown),
    [r.attached, tail, shown]
  )
  const [spacerStore] = useState(createSpacerStore)
  /** A lista não termina num rascunho: o rodapé segura a altura do que acabou de sair (FollowSpacer). */
  const hold = r.attached && real[real.length - 1]?.kind !== 'draft'
  const spacer = useMemo(
    () => createElement(FollowSpacer, { store: spacerStore, hold }),
    [spacerStore, hold]
  )
  /** Sessão em que você já enviou: a conversa fica no topo (não mais alinhada embaixo). */
  const [topKey, setTopKey] = useState<string | null>(null)
  const fromBottom = topKey !== key
  const mvcp = useMemo(() => ({ startRenderingFromBottom: fromBottom }), [fromBottom])

  /** O render atual, para as checagens que rodam depois (lista parada, commit do layout). */
  const cur = useRef({ key, win, r, total, hidden, rows, tail, real, fromBottom, hold })
  useLayoutEffect(() => {
    cur.current = { key, win, r, total, hidden, rows, tail, real, fromBottom, hold }
  })
  /** Última medida da lista: deslocamento, altura do conteúdo e da janela visível. */
  const m = useRef({ y: 0, content: 0, viewport: 0 })
  const lastY = useRef(0)
  const dragging = useRef(false)
  /** Troca feita rolando e ainda não desenhada (não pede outra antes do conteúdo mudar). */
  const pending = useRef(false)
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** Estado do acompanhamento (só os callbacks mexem; a sessão nova recomeça tudo). */
  const f = useRef({
    /** Preso ao fim: o conteúdo crescendo leva a tela (pela regra do último bloco). */
    pinned: true,
    /** Ao abrir / "Ir para o fim": fica no fim enquanto as linhas são medidas (até a conversa crescer). */
    toEnd: true,
    sig: '',
    /** Envio feito nesta tela: segura a tela na sua mensagem até um gesto seu. */
    anchor: null as SendState | null,
    /** O espaço reservado para a resposta (preso à mensagem): dura até outro envio/outra sessão. */
    reserve: null as SendState | null,
    /** A tela está subindo até a mensagem enviada (o acompanhamento espera). */
    animUntil: 0,
    /** Arremesso do seu gesto (o arrasto acabou e a lista segue andando). */
    fling: false,
    dragEnd: 0,
    /** Direção do seu último movimento (prender de novo só descendo). */
    dir: null as 'up' | 'down' | null,
    /** Encolher o espaço reservado: 0 = nada marcado; senão, a hora em que pode. */
    shrinkAt: 0,
    /** Já vai soltar a altura guardada do rascunho que saiu. */
    draftClear: false,
    /** O FlashList está levando a tela ao fim (`endNow`). */
    endBusy: false,
    /** Linhas de cima desmontadas (no fim): a tela volta ao fim no próximo tamanho de conteúdo. */
    cutTop: false
  })
  /** O `tick` do último render (os timers chamam o atual). */
  const tickRef = useRef<() => void>(() => {})
  useLayoutEffect(() => {
    // outra sessão: a lista é montada de novo (key) — preso ao fim, sem envio nem espaço reservado
    const s = f.current
    s.pinned = true
    s.toEnd = true
    s.sig = ''
    s.anchor = null
    s.reserve = null
    s.animUntil = 0
    s.fling = false
    s.dir = null
    s.shrinkAt = 0
    s.draftClear = false
    s.cutTop = false
    spacerStore.set(0)
    spacerStore.setDraft(0)
    // a rolagem inicial do FlashList dura ~100 ms: confere o fim depois dela
    const t1 = setTimeout(() => tickRef.current(), 160)
    const t2 = setTimeout(() => tickRef.current(), 450)
    return () => {
      clearTimeout(t1)
      clearTimeout(t2)
    }
  }, [key, spacerStore])
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const t = timers.current
    return () => {
      if (idle.current) clearTimeout(idle.current)
      for (const x of t) clearTimeout(x)
    }
  }, [])
  const after = (ms: number, fn: () => void): void => {
    const t = setTimeout(() => {
      timers.current.delete(t)
      fn()
    }, ms)
    timers.current.add(t)
  }

  // ---------------- medida e acompanhamento ----------------

  /**
   * Onde a lista está rolada. O FlashList guarda a rolagem do último evento, mas há mudanças sem
   * evento (a rolagem inicial que passa do fim, a correção de posição nativa): vale o evento, a
   * rolagem que esta tela pediu e, se o FlashList mudou a dele depois disso, a dele.
   */
  const pos = useRef({ y: 0, tracker: Number.NaN })
  /** Altura do rodapé agora (o espaço reservado e, se for o caso, o rascunho que acabou de sair). */
  const footer = (): number => spacerStore.get() + (cur.current.hold ? spacerStore.draft() : 0)
  const readY = (l: FlashListRef<Row>): number => {
    const t = l.getAbsoluteLastScrollOffset()
    const p = pos.current
    if (t !== p.tracker) {
      p.tracker = t
      p.y = t
    }
    return p.y
  }
  /**
   * A lista agora (pelo FlashList): rolagem (`y` = a do evento, se houver), tela, onde começam as
   * linhas e o fim do conteúdo.
   */
  const geo = (y?: number) => {
    const l = list.current
    const n = cur.current.real.length
    if (!l || !n) return null
    try {
      // a altura da lista pelos eventos dela (o FlashList só relê a dele quando redesenha: com o
      // teclado fechando, a dele fica velha)
      const viewport = m.current.viewport || l.getWindowSize().height
      const last = l.getLayout(n - 1)
      if (!viewport || !last) return null
      const first = l.getFirstItemOffset()
      const child = l.getChildContainerDimensions().height
      // poucas linhas: o FlashList as empurra para baixo (startRenderingFromBottom; o rodapé não conta)
      const margin = cur.current.fromBottom ? Math.max(0, viewport - child - first) : 0
      const base = first + margin
      const endRel = last.y + last.height + LIST_PAD_END
      // a rolagem que o FlashList guarda pode passar do máximo (a rolagem inicial vai até o topo da
      // última linha e a nativa para no fim, sem evento): limita ao que a lista rola de verdade
      const max = Math.max(0, base + child + footer() + LIST_PAD_END - viewport)
      return {
        l,
        viewport,
        base,
        max,
        y: Math.min(max, Math.max(0, y ?? readY(l))),
        /** Fim do conteúdo de verdade (sem o espaço reservado), na origem das linhas. */
        endRel,
        /** O mesmo, na origem da rolagem. */
        end: base + endRel
      }
    } catch {
      // o FlashList ainda não tem layout
      return null
    }
  }
  type Geo = NonNullable<ReturnType<typeof geo>>
  const scrollTo = (y: number, animated = false): void => {
    pos.current.y = Math.max(0, y)
    list.current?.scrollToOffset({ offset: y, animated })
  }
  /** Onde está a mensagem do envio (-1 = ainda não); se ela não existe mais, o envio acaba. */
  const where = (s: SendState): number => {
    const res = resolveSend(cur.current.real, s.ref)
    if (!res) {
      const fs = f.current
      if (fs.anchor === s) fs.anchor = null
      if (fs.reserve === s) fs.reserve = null
      return -1
    }
    s.ref = res.ref
    return res.index
  }
  /** A linha da mensagem enviada, já medida (-1 = ainda não): fixa o deslocamento do envio. */
  const measureSend = (g: Geo, s: SendState): number => {
    const i = where(s)
    const lay = i >= 0 ? g.l.getLayout(i) : undefined
    if (!lay || !lay.isHeightMeasured) return -1
    if (s.delta === null) s.delta = sendDelta(lay.height, g.viewport)
    return i
  }
  /** O espaço reservado: preso à mensagem enviada; sem ela, só encolhe até o que mantém a tela. */
  const syncSpacer = (g: Geo): void => {
    const s = f.current.reserve
    // você mexeu antes de a mensagem ser medida: a tela não sobe, mas o espaço fica preso a ela
    if (s && s.delta === null && s !== f.current.anchor) measureSend(g, s)
    const now = spacerStore.get()
    let want = now
    if (s && s.delta === null) {
      // a tela ainda vai subir: o espaço que o envio já garantiu fica
    } else {
      const i = s ? where(s) : -1
      const lay = i >= 0 ? g.l.getLayout(i) : undefined
      want =
        s && lay && s.delta !== null
          ? reserveHeight(lay.y, s.delta, g.viewport, g.endRel)
          : trimHeight(now, g.y, g.viewport, g.end)
    }
    const fs = f.current
    if (want > now + 0.5) {
      fs.shrinkAt = 0
      spacerStore.set(want)
    } else if (want < now - 0.5) {
      // encolhe depois que o conteúdo assentar (ver SHRINK_MS)
      const t = clock()
      if (!fs.shrinkAt) {
        fs.shrinkAt = t + SHRINK_MS
        after(SHRINK_MS + 10, tick)
      } else if (t >= fs.shrinkAt) {
        fs.shrinkAt = 0
        spacerStore.set(want)
      }
    } else fs.shrinkAt = 0
  }
  /** A mensagem enviada sobe até o topo (uma vez, quando a linha dela já foi medida). */
  const startSend = (g: Geo, a: SendState): void => {
    const i = measureSend(g, a)
    const lay = i >= 0 ? g.l.getLayout(i) : undefined
    if (!lay || a.delta === null) return
    syncSpacer(g)
    const target = Math.max(0, g.base + lay.y + a.delta)
    if (a.jump || Math.abs(target - g.y) < 4) {
      if (a.jump) a.jumpAt = clock() + JUMP_MEASURE_MS
      scrollTo(target)
      return
    }
    // animação curta, desacelerando (a nativa do Android); o acompanhamento espera ela acabar
    const fs = f.current
    fs.animUntil = clock() + SEND_ANIM_MS
    scrollTo(target, true)
    after(SEND_ANIM_MS + 20, () => {
      if (fs.animUntil && clock() >= fs.animUntil) {
        fs.animUntil = 0
        tick()
      }
    })
  }
  /**
   * O fim pelo próprio FlashList (ao abrir / "Ir para o fim"): ele monta a última linha se precisar
   * e rola até o fim nativo num setTimeout — depois da rolagem inicial dele, que se repete por ~100 ms.
   * Não usa as medidas (depois de trocar a janela inteira, as do FlashList são das linhas de antes,
   * por índice). Sem espaço reservado, o fim nativo é o fim do conteúdo.
   */
  const endNow = (animated: boolean): void => {
    const fs = f.current
    const l = list.current
    if (!l || fs.endBusy) return
    fs.endBusy = true
    void Promise.resolve(l.scrollToEnd({ animated })).finally(() => {
      fs.endBusy = false
    })
  }
  /** Preso: leva a tela pela regra do último bloco (nunca para cima, fora o envio e o "ir ao fim"). */
  const follow = (g: Geo): void => {
    const fs = f.current
    if (!fs.pinned || !cur.current.r.attached || clock() < fs.animUntil) return
    if (fs.toEnd) {
      endNow(false)
      return
    }
    const a = fs.anchor
    const si = a && a.delta !== null ? where(a) : -1
    if (a && si >= 0 && clock() < a.jumpAt) {
      // logo depois de voltar para a última página: a altura da linha pode ter sido a de antes
      const lay = g.l.getLayout(si)
      if (lay?.isHeightMeasured) a.delta = sendDelta(lay.height, g.viewport)
    }
    const hold = holdOf(cur.current.real, si)
    const lay = hold.kind === 'end' ? undefined : g.l.getLayout(hold.index)
    const t = followTo(
      hold,
      g.y,
      g.viewport,
      g.end,
      lay ? g.base + lay.y : null,
      fs.anchor?.delta ?? 0
    )
    if (t !== null) scrollTo(t)
  }
  /** Depois de cada layout (linha nova, resposta crescendo, espaço mudando, tela mudando de altura). */
  const tick = (): void => {
    const g = geo()
    if (!g) return
    const fs = f.current
    // a conversa cresceu de verdade: o "fica no fim" de abrir/ir para o fim acabou (com a janela lá
    // atrás a última linha montada não é o fim da conversa — e voltar para a última página não conta)
    if (cur.current.r.attached) {
      const sig = contentSig(cur.current.real)
      if (sig !== fs.sig) {
        if (fs.sig) fs.toEnd = false
        fs.sig = sig
      }
    } else fs.sig = ''
    // a altura do rascunho no fim (o rodapé a segura quando ele sai antes da resposta gravada entrar)
    const c = cur.current
    const li = c.real.length - 1
    if (c.real[li]?.kind === 'draft') {
      const lay = g.l.getLayout(li)
      if (lay?.isHeightMeasured) spacerStore.setDraft(lay.height)
    } else if (spacerStore.draft() > 0 && !fs.draftClear) {
      fs.draftClear = true
      after(DRAFT_HOLD_MS, () => {
        fs.draftClear = false
        const now = cur.current.real
        if (now[now.length - 1]?.kind !== 'draft') spacerStore.setDraft(0)
      })
    }
    const a = fs.anchor
    if (a && a.delta === null) startSend(g, a)
    else {
      syncSpacer(g)
      follow(g)
    }
    // depois de rolar (o que esta tela pediu)
    const bottom = atRealBottom(Math.min(g.max, pos.current.y), g.viewport, g.end)
    setAtBottom((b) => (b === bottom ? b : bottom))
  }

  useLayoutEffect(() => {
    tickRef.current = tick
  })

  // ---------------- janela ----------------

  const slack = (viewport: number): number => Math.max(SLACK_MIN, viewport * SLACK_SCREENS)
  const set = (w: MsgWindow): void => {
    const c = cur.current
    if (w === c.win) return
    setState({ key: c.key, w, top: windowTop(w, c.rows, c.hidden) })
  }
  /**
   * Desmontar em cima: só preso, com a tela no fim de verdade (sem espaço reservado, sem envio
   * segurando, sem texto parando a tela antes do fim) — lá a tela volta ao fim sozinha.
   */
  const topCutOk = (): boolean => {
    const fs = f.current
    if (!fs.pinned || fs.anchor || spacerStore.get() > 0) return false
    const g = geo()
    if (!g || !atRealBottom(g.y, g.viewport, g.end)) return false
    if (fs.toEnd) return true
    const hold = holdOf(cur.current.real, -1)
    const lay = hold.kind === 'end' ? undefined : g.l.getLayout(hold.index)
    return followsToEnd(hold, g.viewport, g.end, lay ? g.base + lay.y : null)
  }

  /**
   * O próximo passo da janela pela folga de cada lado (null = nada a fazer). `moving` = rolando:
   * montar acima só com o dedo na tela (no arremesso a correção de posição se perderia) e desmontar
   * em cima só parada. Passando do máximo, primeiro desmonta a ponta longe da tela; só depois monta.
   */
  const step = (moving: boolean): [MsgWindow, boolean] | null => {
    const c = cur.current
    const { y, content, viewport } = m.current
    if (!viewport) return null
    const below = content - y - viewport
    const fl = slack(viewport)
    const size = c.r.end - c.r.start
    // dá para desmontar daquele lado sem tirar a folga
    const cutBelow = below > fl + viewport
    const cutAbove = y > fl + viewport
    if (size > WINDOW_MAX) {
      if (cutBelow && (below >= y || !cutAbove))
        return [shrinkBottom(c.win, c.total, c.hidden), false]
      // em cima, só no fim e preso: a tela volta ao fim sozinha (`follow`). Tirar linhas de cima com
      // você lendo depende da correção do FlashList, que no Android não vem (a tela fica em branco)
      if (c.r.attached && !moving && topCutOk()) {
        f.current.cutTop = true
        return [shrinkTop(c.win, c.total, c.hidden), false]
      }
    }
    if (
      y < fl &&
      c.r.start > 0 &&
      size < WINDOW_MAX + 2 * WINDOW_PAGE &&
      (!moving || dragging.current)
    )
      return [growUp(c.win, c.total, c.hidden), !moving]
    // abaixo não mexe na posição: monta sempre que faltar (descendo, a janela cresce até o fim)
    if (!c.r.attached && below < fl) return [growDown(c.win, c.total, c.hidden), false]
    return null
  }
  /**
   * Linha do topo da tela antes de uma troca na ponta de cima (lista parada): depois da troca ela
   * volta ao mesmo lugar, se a correção de posição do FlashList não tiver chegado (= desktop).
   */
  const anchor = useRef<{ key: string; layoutY: number; scrollY: number } | null>(null)
  const capture = (): void => {
    const l = list.current
    const i = l?.getFirstVisibleIndex() ?? -1
    const row = i >= 0 ? cur.current.real[i] : undefined
    const lay = row ? l?.getLayout(i) : undefined
    anchor.current =
      row && lay
        ? { key: row.key, layoutY: lay.y, scrollY: l!.getAbsoluteLastScrollOffset() }
        : null
  }
  const restore = (): void => {
    const a = anchor.current
    anchor.current = null
    const l = list.current
    if (!a || !l) return
    const i = cur.current.real.findIndex((r) => r.key === a.key)
    const lay = i >= 0 ? l.getLayout(i) : undefined
    if (!lay) return
    const target = a.scrollY + (lay.y - a.layoutY)
    const now = l.getAbsoluteLastScrollOffset()
    if (Math.abs(now - target) < 2) return
    scrollTo(Math.max(0, target))
  }
  /** Lista parada: repõe a folga ou desmonta o que ficou longe (uma ponta por vez). */
  const check = (): void => {
    pending.current = false
    // a medida de agora, da própria lista (ao abrir ainda não houve evento de rolagem)
    const l = list.current
    if (l) {
      try {
        const viewport = m.current.viewport || l.getWindowSize().height
        if (viewport > 0)
          m.current = {
            y: geo()?.y ?? l.getAbsoluteLastScrollOffset(),
            content: l.getChildContainerDimensions().height,
            viewport
          }
      } catch {
        // ainda sem layout
      }
    }
    const s = step(false)
    if (!s || s[0] === cur.current.win) return
    if (s[1]) capture()
    set(s[0])
  }
  /** Rolando: o que não depende da correção de posição já pode trocar (e acima, com o dedo). */
  const whileMoving = (): void => {
    if (pending.current) return
    const s = step(true)
    if (!s || s[0] === cur.current.win) return
    pending.current = true
    set(s[0])
  }
  const later = (): void => {
    if (idle.current) clearTimeout(idle.current)
    idle.current = setTimeout(check, IDLE_MS)
  }
  const laterRef = useRef(later)
  useLayoutEffect(() => {
    laterRef.current = later
  })
  // entraram linhas acima da janela (o histórico chegando em segundo plano, a âncora andou): com o
  // topo do que está montado na tela, monta acima com a lista parada (como ao rolar até lá); longe
  // do topo nada muda — montam quando você chegar
  const topIndex = r.start
  useEffect(() => {
    const { y, viewport } = m.current
    if (viewport > 0 && y < viewport) laterRef.current()
  }, [topIndex])

  // ---------------- gestos ----------------

  /** No fim de verdade (sem o espaço reservado), com a rolagem `y` do evento. */
  const bottomAt = (y: number, n?: NativeScrollEvent): boolean => {
    if (!r.attached) return false
    const g = geo(y)
    if (g) return atRealBottom(g.y, g.viewport, g.end)
    return !!n && atRealBottom(y, n.layoutMeasurement.height, n.contentSize.height)
  }
  const onScroll = (e: ScrollEvent): void => {
    const n = e.nativeEvent
    const y = n.contentOffset.y
    m.current = {
      y,
      // o rodapé não é conteúdo
      content: n.contentSize.height - footer(),
      viewport: n.layoutMeasurement.height
    }
    pos.current.y = y
    if (list.current) pos.current.tracker = list.current.getAbsoluteLastScrollOffset()
    const delta = y - lastY.current
    lastY.current = y
    const bottom = bottomAt(y, n)
    if (bottom !== atBottomRaw) setAtBottom(bottom)
    const fs = f.current
    // só gesto SEU solta ou prende: as rolagens que a lista faz sozinha (correção de posição, o
    // acompanhamento, a tela subindo no envio) não contam
    const hand = dragging.current || fs.fling
    if (hand && Math.abs(delta) > 1) fs.dir = delta > 0 ? 'down' : 'up'
    // janela solta do fim (lendo lá atrás): nunca fixa — o "fim" do que está montado não é o fim
    // (enviando ou indo para o fim, a janela volta para a última página no próximo desenho)
    if (!r.attached) {
      if (!fs.anchor && !fs.toEnd) fs.pinned = false
    } else if (hand && delta < -1) fs.pinned = false
    else if (hand && delta > 1 && bottom) fs.pinned = true
    // sem a mensagem enviada como referência, o espaço reservado encolhe conforme você sobe
    const g = geo(y)
    if (g) syncSpacer(g)
    whileMoving()
    later()
  }
  const onScrollBeginDrag = (): void => {
    dragging.current = true
    const fs = f.current
    // você mexeu: a âncora do envio (e a animação dele) acaba — a tela é sua
    fs.pinned = false
    fs.anchor = null
    fs.toEnd = false
    fs.animUntil = 0
    fs.fling = false
    fs.dir = null
  }
  /** Seu gesto acabou: no fim de verdade, descendo, prende de novo. */
  const settle = (e: ScrollEvent): void => {
    const fs = f.current
    if (fs.dir === 'down' && bottomAt(e.nativeEvent.contentOffset.y, e.nativeEvent))
      fs.pinned = true
  }
  const onScrollEndDrag = (e: ScrollEvent): void => {
    dragging.current = false
    f.current.dragEnd = clock()
    settle(e)
  }
  const onMomentumScrollBegin = (): void => {
    const fs = f.current
    // o arremesso do seu arrasto (a rolagem animada do envio também gera este evento no Android)
    if (dragging.current || clock() - fs.dragEnd < FLING_GAP_MS) fs.fling = true
  }
  const onMomentumScrollEnd = (e: ScrollEvent): void => {
    const fs = f.current
    if (fs.fling) settle(e)
    fs.fling = false
    // a tela chegou na mensagem enviada: confere o alvo (o conteúdo pode ter mudado no caminho)
    if (fs.animUntil) {
      fs.animUntil = 0
      tick()
    }
  }
  const onContentSizeChange = (_w: number, h: number): void => {
    m.current = { ...m.current, content: h - footer() }
    pending.current = false
    const fs = f.current
    if (fs.cutTop) {
      // desmontou em cima (no fim): a correção de posição do FlashList não vem no Android — o fim
      // pelo próprio FlashList (monta a última linha se precisar e rola até lá), como antes
      fs.cutTop = false
      if (fs.pinned) list.current?.scrollToEnd({ animated: false })
    }
    restore()
    // pouco montado (não chega a rolar) ou acabou de trocar: confere de novo com a lista parada
    later()
    tick()
  }
  const onLayout = (e: LayoutChangeEvent): void => {
    m.current = { ...m.current, viewport: e.nativeEvent.layout.height }
    // teclado/composer mudaram a altura da lista: preso, continua acompanhando
    tick()
  }

  const toEnd = (): void => {
    const fs = f.current
    // o fim do conteúdo: sem a âncora do envio nem o espaço reservado (o fim nativo passa a ser ele)
    fs.anchor = null
    fs.reserve = null
    fs.shrinkAt = 0
    spacerStore.set(0)
    fs.pinned = true
    fs.toEnd = true
    fs.sig = ''
    if (!r.attached) {
      // janela lá atrás: remonta a última página; o acompanhamento (fica no fim) leva a tela até lá
      fs.animUntil = 0
      const w0 = initialWindow(total, hidden)
      setState({ key, w: w0, top: windowTop(w0, rows, hidden) })
      requestAnimationFrame(() => endNow(false))
      return
    }
    fs.animUntil = clock() + SEND_ANIM_MS
    endNow(true)
    after(SEND_ANIM_MS + 20, () => {
      if (fs.animUntil && clock() >= fs.animUntil) {
        fs.animUntil = 0
        tick()
      }
    })
  }
  const sent = useCallback((): void => {
    const c = cur.current
    const fs = f.current
    const s: SendState = {
      ref: sendRef(c.rows, c.tail),
      delta: null,
      jump: !c.r.attached,
      jumpAt: 0
    }
    fs.anchor = s
    fs.reserve = s
    fs.pinned = true
    fs.toEnd = false
    fs.animUntil = 0
    // o lugar da resposta já fica garantido (uma tela basta para qualquer alvo); ajusta quando a
    // linha da mensagem for medida
    const vp = m.current.viewport
    if (vp) spacerStore.set(Math.max(spacerStore.get(), Math.ceil(vp)))
    // a conversa passa a ficar no topo (o espaço reservado é que preenche a tela)
    setTopKey(c.key)
    // lendo lá atrás: a sua mensagem e a resposta aparecem na última página
    if (!c.r.attached) {
      const w0 = initialWindow(c.total, c.hidden)
      setState({ key: c.key, w: w0, top: windowTop(w0, c.rows, c.hidden) })
    }
  }, [spacerStore])

  return {
    r,
    data: real,
    atBottom,
    listProps: {
      maintainVisibleContentPosition: mvcp,
      ListFooterComponent: spacer,
      contentContainerStyle: LIST_PAD,
      scrollEventThrottle: 50,
      onLayout,
      onScroll,
      onScrollBeginDrag,
      onScrollEndDrag,
      onMomentumScrollBegin,
      onMomentumScrollEnd,
      onContentSizeChange,
      onCommitLayoutEffect: tick
    },
    toEnd,
    sent
  }
}
