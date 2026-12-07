// Passos da janela de mensagens no celular, uma ponta por vez (os tamanhos são os do desktop:
// `WINDOW_PAGE`/`WINDOW_MAX` de `@vendor/renderer/messageWindow`). No desktop um passo monta acima e
// desmonta abaixo na mesma troca; no celular isso quebra a correção de posição do FlashList (a linha
// que ele usa de âncora pode ser uma das desmontadas, e a tela salta para as recém-montadas). Aqui
// montar e desmontar são trocas separadas, e só a ponta longe da tela é desmontada. Puro (testes em
// tests/messageWindow.test.ts).
import {
  resolveWindow,
  WINDOW_MAX,
  WINDOW_PAGE,
  type MsgWindow
} from '@vendor/renderer/messageWindow'

/** Monta mais uma página acima (a de baixo fica). */
export function growUp(w: MsgWindow, total: number, hidden: number): MsgWindow {
  const r = resolveWindow(w, total, hidden)
  if (r.start === 0) return w
  return { start: Math.max(0, r.start - WINDOW_PAGE), end: r.attached ? null : r.end, hidden }
}

/** Monta mais uma página abaixo (a de cima fica); chegando ao fim, prende nele. */
export function growDown(w: MsgWindow, total: number, hidden: number): MsgWindow {
  const r = resolveWindow(w, total, hidden)
  if (r.attached) return w
  const end = Math.min(total, r.end + WINDOW_PAGE)
  return { start: r.start, end: end >= total ? null : end, hidden }
}

/** Passou do máximo: desmonta as de baixo (a janela solta do fim). */
export function shrinkBottom(w: MsgWindow, total: number, hidden: number): MsgWindow {
  const r = resolveWindow(w, total, hidden)
  if (r.end - r.start <= WINDOW_MAX) return w
  const end = r.start + WINDOW_MAX
  return { start: r.start, end: end >= total ? null : end, hidden }
}

/** Passou do máximo: desmonta as de cima. */
export function shrinkTop(w: MsgWindow, total: number, hidden: number): MsgWindow {
  const r = resolveWindow(w, total, hidden)
  if (r.end - r.start <= WINDOW_MAX) return w
  return { start: r.end - WINDOW_MAX, end: r.attached ? null : r.end, hidden }
}
