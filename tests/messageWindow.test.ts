// Janela de mensagens no celular (= desktop): abre com as últimas, monta acima/abaixo uma página por
// vez e só desmonta a ponta longe da tela, numa troca separada (windowSteps).
import { describe, expect, it } from 'vitest'
import {
  initialWindow,
  resolveWindow,
  trimToEnd,
  WINDOW_MAX,
  WINDOW_PAGE,
  type MsgWindow
} from '@vendor/renderer/messageWindow'
import { growDown, growUp, shrinkBottom, shrinkTop } from '@/chat/windowSteps'

const T = 1000

describe('janela de mensagens', () => {
  it('abre com a última página, presa ao fim (as novas entram sozinhas)', () => {
    const w = initialWindow(T, 0)
    expect(resolveWindow(w, T, 0)).toEqual({ start: T - WINDOW_PAGE, end: T, attached: true })
    // chegou mensagem: continua no fim, a de cima não sai
    expect(resolveWindow(w, T + 3, 0)).toEqual({
      start: T - WINDOW_PAGE,
      end: T + 3,
      attached: true
    })
  })

  it('montar acima não mexe na ponta de baixo; desmontar é outra troca', () => {
    let w = initialWindow(T, 0)
    w = growUp(w, T, 0)
    w = growUp(w, T, 0)
    w = growUp(w, T, 0)
    // 160 montadas, ainda presa ao fim: nenhuma das de baixo saiu junto
    expect(resolveWindow(w, T, 0)).toEqual({
      start: T - 4 * WINDOW_PAGE,
      end: T,
      attached: true
    })
    // lendo lá em cima: desmonta as de baixo (solta do fim)
    const cut = shrinkBottom(w, T, 0)
    expect(resolveWindow(cut, T, 0)).toEqual({
      start: T - 4 * WINDOW_PAGE,
      end: T - 4 * WINDOW_PAGE + WINDOW_MAX,
      attached: false
    })
    // no máximo, desmontar não faz nada (mesma referência)
    expect(shrinkBottom(cut, T, 0)).toBe(cut)
    expect(shrinkTop(cut, T, 0)).toBe(cut)
  })

  it('descendo: monta abaixo, desmonta em cima e prende ao chegar no fim', () => {
    let w: MsgWindow = { start: 100, end: 100 + WINDOW_MAX, hidden: 0 }
    w = growDown(w, T, 0)
    expect(resolveWindow(w, T, 0)).toEqual({
      start: 100,
      end: 100 + WINDOW_MAX + WINDOW_PAGE,
      attached: false
    })
    w = shrinkTop(w, T, 0)
    expect(resolveWindow(w, T, 0).start).toBe(100 + WINDOW_PAGE)
    // perto do fim: a próxima página encosta no fim e a janela volta a ser presa
    const near = growDown({ start: T - 130, end: T - 10, hidden: 0 }, T, 0)
    expect(near.end).toBeNull()
    expect(resolveWindow(near, T, 0).attached).toBe(true)
    expect(growDown(near, T, 0)).toBe(near)
  })

  it('no topo e presa: as pontas não andam além do que existe', () => {
    const top = { start: 0, end: null, hidden: 0 }
    expect(growUp(top, 30, 0)).toBe(top)
    expect(resolveWindow(initialWindow(30, 0), 30, 0)).toEqual({
      start: 0,
      end: 30,
      attached: true
    })
  })

  it('abrir as compactadas desloca a janela para continuar nas mesmas mensagens', () => {
    // 12 linhas escondidas antes do divisor; ao mostrá-las, os índices andam 12
    const w = initialWindow(T, 12)
    const before = resolveWindow(w, T, 12)
    const after = resolveWindow(w, T + 12, 0)
    expect(after.start).toBe(before.start + 12)
    expect(after.attached).toBe(true)
  })

  it('de volta ao fim: encolhe para a última página', () => {
    let w = initialWindow(T, 0)
    w = growUp(growUp(w, T, 0), T, 0)
    const t = trimToEnd(w, T, 0)
    expect(resolveWindow(t, T, 0)).toEqual({ start: T - WINDOW_PAGE, end: T, attached: true })
  })
})
