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

/**
 * Linha do topo da janela (a chave dela): é a âncora que mantém a janela nas mesmas linhas quando
 * entram linhas ACIMA dela (histórico das mais novas para as mais antigas, protocolo 1.22.0).
 */
export function windowTop(
  w: MsgWindow,
  rows: readonly { key: string }[],
  hidden: number
): string | null {
  return rows[resolveWindow(w, rows.length, hidden).start]?.key ?? null
}

/**
 * A janela por chave, não por índice: se a linha `top` (a do topo quando a janela foi feita) mudou de
 * índice — linhas entraram ou saíram acima dela —, os índices andam junto, e as linhas que entraram
 * acima ficam FORA da janela (montam ao rolar até lá, como as outras). Presa ao fim continua presa.
 * `top` que não existe mais (apagada, escondida) → a janela de sempre (só o deslocamento de `hidden`).
 * Nada mudou → a mesma referência.
 */
export function anchorWindow(
  w: MsgWindow,
  top: string | null,
  rows: readonly { key: string }[],
  hidden: number
): MsgWindow {
  if (top === null) return w
  const r = resolveWindow(w, rows.length, hidden)
  if (rows[r.start]?.key === top) return w
  const at = rows.findIndex((x) => x.key === top)
  if (at < 0) return w
  const delta = at - r.start
  return {
    start: at,
    end: w.end === null ? null : Math.min(rows.length, Math.max(at + 1, r.end + delta)),
    hidden
  }
}
