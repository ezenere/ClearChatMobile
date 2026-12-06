// Cores do app a partir da paleta da Aparência (= `themeTokens` do desktop, sem CSS): módulo puro (sem
// React Native) — testável no Node (tests/appearance.test.ts). O estado do tema fica em ./theme.ts.
import { hexToRgb, mixHex, type AppearanceSettings, type ThemePalette } from '@shared/appearance'

/** Os papéis de cor do app (mesmos nomes do desktop, em camelCase). */
export interface Colors {
  /** Moldura: barra de status e cabeçalho das telas (atrás da folha). */
  frame: string
  /** Folha: o fundo do conteúdo (conversa, listas, formulários). */
  bg: string
  /** Cards, grupos de configurações, composer, item ativo. */
  surface: string
  /** Campos e selects. */
  control: string
  /** Folhas de baixo (sheets), diálogos, menus e toasts. */
  elevated: string
  /** Estados translúcidos (pressionado / ativo) — funcionam sobre qualquer superfície. */
  hover: string
  active: string
  /** Bordas translúcidas (8% / 13% do texto). */
  border: string
  borderStrong: string
  fg: string
  /** Texto secundário (rótulos, botão ghost). */
  muted: string
  /** Descrições, ícones, placeholders. */
  subtle: string
  /** Horas, chevrons, decoração. */
  faint: string
  /** A cor do tema (preenchimento). */
  accent: string
  /** A cor do tema legível como texto/ícone sobre a folha. */
  accentStrong: string
  accentSoft: string
  accentBorder: string
  /** Preenchimento pressionado. */
  accentHover: string
  /** Texto/ícone sobre `accent` (sempre branco; no Grafite, a cor da folha). */
  onAccent: string
  /** Ação neutra de alto contraste (enviar, "novo"). */
  action: string
  onAction: string
  /** Balão do usuário (Sólido / Suave / Clássico). */
  bubble: string
  onBubble: string
  success: string
  successSoft: string
  warning: string
  warningSoft: string
  danger: string
  dangerSoft: string
  /** Informativo = a cor do tema (o desktop não tem um azul próprio). */
  info: string
  infoSoft: string
  /** Véu atrás de diálogos e folhas de baixo. */
  overlay: string
  /** Markdown: fundo do bloco de código na folha e cor do código inline. */
  codeBg: string
  codeInline: string
  strong: string
}

/** `#rrggbb` com `pct`% de opacidade → `rgba()` (o RN não tem `color-mix`). */
export function alpha(hex: string, pct: number): string {
  const [r, g, b] = hexToRgb(hex).map((v) => Math.round(v * 255))
  return `rgba(${r}, ${g}, ${b}, ${Math.round(pct * 10) / 1000})`
}

/** Paleta → cores do app (= `themeTokens` do desktop). */
export function nativeColors(p: ThemePalette, bubbles: AppearanceSettings['bubbles']): Colors {
  const dark = p.scheme === 'dark'
  const bubble =
    bubbles === 'solid'
      ? { bg: p.accent, fg: p.onAccent }
      : bubbles === 'soft'
        ? { bg: mixHex(p.surface, p.accent, dark ? 22 : 14), fg: p.text }
        : { bg: dark ? mixHex(p.surface, p.text, 6) : mixHex(p.canvas, p.text, 7), fg: p.text }
  return {
    frame: p.frame,
    bg: p.canvas,
    surface: p.surface,
    control: dark ? mixHex(p.surface, p.text, 1) : p.surface,
    elevated: p.elevated,
    hover: alpha(p.text, dark ? 6 : 5),
    active: alpha(p.text, dark ? 10 : 8),
    border: alpha(p.text, dark ? 8 : 9),
    borderStrong: alpha(p.text, dark ? 13 : 14),
    fg: p.text,
    muted: mixHex(p.text, p.textMuted, 55),
    subtle: p.textMuted,
    faint: mixHex(p.textMuted, p.canvas, 30),
    accent: p.accent,
    accentStrong: p.accentText,
    accentSoft: alpha(p.accent, dark ? 16 : 12),
    accentBorder: alpha(p.accentText, dark ? 40 : 35),
    accentHover: mixHex(p.accent, p.text, 15),
    onAccent: p.onAccent,
    action: p.action,
    onAction: p.onAction,
    bubble: bubble.bg,
    onBubble: bubble.fg,
    success: p.success,
    successSoft: alpha(p.success, 12),
    warning: p.warning,
    warningSoft: alpha(p.warning, 15),
    danger: p.danger,
    dangerSoft: alpha(p.danger, 15),
    info: p.accentText,
    infoSoft: alpha(p.accent, dark ? 16 : 12),
    overlay: dark ? 'rgba(0, 0, 0, 0.6)' : 'rgba(20, 20, 20, 0.28)',
    codeBg: p.surface,
    codeInline: p.text,
    strong: p.text
  }
}
