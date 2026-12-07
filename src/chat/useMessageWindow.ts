// Janela de mensagens e rolagem da conversa (= desktop, `@vendor/renderer/messageWindow`).
//
// Janela: a lista recebe só as últimas linhas ao abrir (40) e, se precisar, mais acima em segundo
// plano até ter uma folga de ~8 telas; rolando, a folga é reposta antes de você chegar à ponta, de 40
// em 40. Subindo, passando de 120 linhas desmonta as de baixo (longe da tela); descendo de volta, monta
// abaixo até o fim e, lá, preso ao fim, desmonta as de cima. Os dados continuam todos no store — isto
// limita o que vira célula, o tamanho da rolagem e o que precisa ser medido.
//
// Cada troca mexe numa ponta só (`windowSteps`): trocar as duas juntas pode desmontar a linha que o
// FlashList usa de âncora e a tela saltaria. Montar ACIMA precisa da correção de posição, que no
// Android se perde no meio de um arremesso: monta na hora com o dedo na tela e, no arremesso, assim
// que ele para (a folga grande é para um arremesso não chegar à ponta). Montar abaixo e desmontar
// abaixo não mexem na posição. Desmontar EM CIMA com você lendo depende de uma correção que no
// Android não vem (a tela fica em branco): só acontece no fim, preso, onde a tela volta ao fim sozinha.
//
// Acompanhar o fim ("preso"): o conteúdo crescendo (resposta chegando, imagem carregando, teclado)
// leva a tela junto. Só você solta ou prende: arrastar para cima solta; voltar ao fim descendo prende.
// Antes, qualquer leitura "a menos de 80 px do fim" prendia de novo — inclusive no começo de um
// arrasto para cima — e a medição das linhas de cima puxava a tela de volta para o fim (o "pula
// tudo"). Pelo mesmo motivo o auto-scroll do FlashList fica desligado: quem acompanha é esta regra.
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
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
import { growDown, growUp, shrinkBottom, shrinkTop } from './windowSteps'
import type { Row } from './viewModel'

/** Folga montada acima/abaixo da tela (dp): menos que isso, monta mais daquele lado. */
const SLACK_MIN = 6000
/** A folga em telas (a maior das duas vale). */
const SLACK_SCREENS = 8
/** "No fim" (px do fim do conteúdo). */
const BOTTOM_PX = 80
/** Sem rolagem por isto (ms) = lista parada (o FlashList já atualizou a âncora em 100 ms). */
const IDLE_MS = 120

type ScrollEvent = NativeSyntheticEvent<NativeScrollEvent>

export interface MessageWindow {
  /** Janela efetiva sobre as linhas do caminho (`rows` do modelo da tela). */
  r: ResolvedWindow
  /** As linhas montadas (sem envio/rascunho: quem chama junta no fim quando `r.attached`). */
  shown: Row[]
  /** No fim de verdade da conversa (janela no fim e a tela lá embaixo). */
  atBottom: boolean
  /** Props da lista: rolagem, arrasto, tamanho do conteúdo, medida e a posição mantida. */
  listProps: {
    maintainVisibleContentPosition: { startRenderingFromBottom: true }
    scrollEventThrottle: number
    onLayout: (e: LayoutChangeEvent) => void
    onScroll: (e: ScrollEvent) => void
    onScrollBeginDrag: () => void
    onScrollEndDrag: (e: ScrollEvent) => void
    onMomentumScrollEnd: (e: ScrollEvent) => void
    onContentSizeChange: (w: number, h: number) => void
  }
  /** "Ir para o fim": prende no fim; com a janela lá atrás, remonta a última página. */
  toEnd: () => void
  /** Volta a janela para a última página e prende no fim (ex.: enviar lendo lá atrás). */
  reset: () => void
}

/**
 * `key` = sessão aberta (trocar recomeça a janela); `ready` = as mensagens dela já carregaram (antes
 * disso a janela acompanha as últimas, sem se fixar); `hidden` = linhas das compactadas escondidas
 * antes do divisor (`SessionView.hiddenRows`); `stickRef` = preso ao fim (a tela também prende ao
 * enviar e ao trocar de sessão).
 */
export function useMessageWindow(
  key: string,
  rows: readonly Row[],
  hidden: number,
  ready: boolean,
  list: RefObject<FlashListRef<Row> | null>,
  stickRef: MutableRefObject<boolean>
): MessageWindow {
  const total = rows.length
  const [state, setState] = useState<{ key: string; w: MsgWindow } | null>(null)
  // a janela se fixa na 1ª vez em que a sessão tem mensagens: as que chegarem depois entram no fim
  // sem empurrar as de cima para fora (só o encolher, lá embaixo, as tira)
  if (ready && total > 0 && state?.key !== key) setState({ key, w: initialWindow(total, hidden) })
  const win = state?.key === key ? state.w : initialWindow(total, hidden)
  const r = resolveWindow(win, total, hidden)
  const [atBottomRaw, setAtBottom] = useState(true)
  const atBottom = atBottomRaw && r.attached

  // a mesma lista enquanto a janela e as linhas não mudam (a lista não recalcula à toa)
  const shown = useMemo(() => rows.slice(r.start, r.end), [rows, r.start, r.end])

  /** O render atual, para as checagens que rodam depois (lista parada). */
  const cur = useRef({ key, win, r, total, hidden, shown })
  useLayoutEffect(() => {
    cur.current = { key, win, r, total, hidden, shown }
  })
  /** Última medida da lista: deslocamento, altura do conteúdo e da janela visível. */
  const m = useRef({ y: 0, content: 0, viewport: 0 })
  const lastY = useRef(0)
  const dragging = useRef(false)
  /** Troca feita rolando e ainda não desenhada (não pede outra antes do conteúdo mudar). */
  const pending = useRef(false)
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (idle.current) clearTimeout(idle.current)
    },
    []
  )

  const follow = (): void => {
    if (stickRef.current && cur.current.r.attached) list.current?.scrollToEnd({ animated: false })
  }
  const slack = (viewport: number): number => Math.max(SLACK_MIN, viewport * SLACK_SCREENS)
  const set = (w: MsgWindow): void => {
    const c = cur.current
    if (w === c.win) return
    setState({ key: c.key, w })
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
    const f = slack(viewport)
    const size = c.r.end - c.r.start
    // dá para desmontar daquele lado sem tirar a folga
    const cutBelow = below > f + viewport
    const cutAbove = y > f + viewport
    if (size > WINDOW_MAX) {
      if (cutBelow && (below >= y || !cutAbove))
        return [shrinkBottom(c.win, c.total, c.hidden), false]
      // em cima, só no fim e preso: a tela volta ao fim sozinha (`follow`). Tirar linhas de cima com
      // você lendo depende da correção do FlashList, que no Android não vem (a tela fica em branco)
      if (c.r.attached && stickRef.current && !moving)
        return [shrinkTop(c.win, c.total, c.hidden), false]
    }
    if (
      y < f &&
      c.r.start > 0 &&
      size < WINDOW_MAX + 2 * WINDOW_PAGE &&
      (!moving || dragging.current)
    )
      return [growUp(c.win, c.total, c.hidden), !moving]
    // abaixo não mexe na posição: monta sempre que faltar (descendo, a janela cresce até o fim)
    if (!c.r.attached && below < f) return [growDown(c.win, c.total, c.hidden), false]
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
    const row = i >= 0 ? cur.current.shown[i] : undefined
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
    const i = cur.current.shown.findIndex((r) => r.key === a.key)
    const lay = i >= 0 ? l.getLayout(i) : undefined
    if (!lay) return
    const target = a.scrollY + (lay.y - a.layoutY)
    const now = l.getAbsoluteLastScrollOffset()
    if (Math.abs(now - target) < 2) return
    l.scrollToOffset({ offset: Math.max(0, target), animated: false })
  }
  /** Lista parada: repõe a folga ou desmonta o que ficou longe (uma ponta por vez). */
  const check = (): void => {
    pending.current = false
    // a medida de agora, da própria lista (ao abrir ainda não houve evento de rolagem)
    const l = list.current
    if (l) {
      const viewport = l.getWindowSize().height
      if (viewport > 0)
        m.current = {
          y: l.getAbsoluteLastScrollOffset(),
          content: l.getChildContainerDimensions().height,
          viewport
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
  const bottomOf = (n: NativeScrollEvent): boolean =>
    r.attached && n.contentSize.height - n.contentOffset.y - n.layoutMeasurement.height < BOTTOM_PX

  const onScroll = (e: ScrollEvent): void => {
    const n = e.nativeEvent
    const y = n.contentOffset.y
    m.current = { y, content: n.contentSize.height, viewport: n.layoutMeasurement.height }
    const delta = y - lastY.current
    lastY.current = y
    const bottom = bottomOf(n)
    if (bottom !== atBottomRaw) setAtBottom(bottom)
    if (!r.attached) stickRef.current = false
    else if (dragging.current && delta < -1) stickRef.current = false
    else if (bottom && delta > 1) stickRef.current = true
    whileMoving()
    later()
  }
  const onScrollBeginDrag = (): void => {
    dragging.current = true
    stickRef.current = false
  }
  const settle = (e: ScrollEvent): void => {
    if (bottomOf(e.nativeEvent)) stickRef.current = true
  }
  const onScrollEndDrag = (e: ScrollEvent): void => {
    dragging.current = false
    settle(e)
  }
  const onContentSizeChange = (_w: number, h: number): void => {
    m.current = { ...m.current, content: h }
    pending.current = false
    restore()
    // pouco montado (não chega a rolar) ou acabou de trocar: confere de novo com a lista parada
    later()
    follow()
  }
  const onLayout = (e: LayoutChangeEvent): void => {
    m.current = { ...m.current, viewport: e.nativeEvent.layout.height }
    // teclado/composer mudaram a altura da lista: preso ao fim, continua no fim
    follow()
  }

  const reset = useCallback((): void => {
    stickRef.current = true
    setState({ key, w: initialWindow(total, hidden) })
    requestAnimationFrame(() => list.current?.scrollToEnd({ animated: false }))
  }, [key, total, hidden, list, stickRef])
  const toEnd = (): void => {
    stickRef.current = true
    if (r.attached) list.current?.scrollToEnd({ animated: true })
    else reset()
  }

  return {
    r,
    shown,
    atBottom,
    listProps: {
      maintainVisibleContentPosition: { startRenderingFromBottom: true },
      scrollEventThrottle: 50,
      onLayout,
      onScroll,
      onScrollBeginDrag,
      onScrollEndDrag,
      onMomentumScrollEnd: settle,
      onContentSizeChange
    },
    toEnd,
    reset
  }
}
