// Aparência (design system, 2026-12-05): a paleta vendorada do desktop vira as cores do React Native
// (src/ui/palette.ts) — padrão escuro + violeta com os neutros do desktop, texto legível sobre a cor do
// tema em todas as 12 cores, nos dois esquemas, e os três estilos de balão.
import { describe, expect, it } from 'vitest'
import {
  contrast,
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  THEME_COLORS,
  themePalette,
  type AppearanceSettings
} from '@shared/appearance'
import { alpha, nativeColors } from '@/ui/palette'

const colorsOf = (a: Partial<AppearanceSettings>, scheme: 'dark' | 'light') => {
  const ap = { ...DEFAULT_APPEARANCE, ...a }
  return nativeColors(themePalette(ap, scheme), ap.bubbles)
}

describe('aparência → cores do app', () => {
  it('padrão: escuro + violeta, sem tinta, balão sólido', () => {
    expect(DEFAULT_APPEARANCE).toEqual({
      mode: 'dark',
      color: 'violet',
      tinted: false,
      bubbles: 'solid'
    })
    const c = colorsOf({}, 'dark')
    expect(c.frame).toBe('#0d0d0d')
    expect(c.bg).toBe('#1a1a1a')
    expect(c.surface).toBe('#212121')
    expect(c.elevated).toBe('#242424')
    expect(c.fg).toBe('#ffffff')
    expect(c.accent).toBe('#904fcc')
    expect(c.onAccent).toBe('#ffffff')
    expect(c.bubble).toBe(c.accent)
    expect(c.onBubble).toBe('#ffffff')
    expect(c.action).toBe('#f0f0f0')
    expect(c.onAction).toBe('#141414')
  })

  it('claro: neutros do desktop', () => {
    const c = colorsOf({}, 'light')
    expect(c.frame).toBe('#e8e8eb')
    expect(c.bg).toBe('#f5f5f6')
    expect(c.surface).toBe('#ffffff')
    expect(c.fg).toBe('#141414')
    expect(c.action).toBe('#1c1c1e')
  })

  it('translúcidos viram rgba (o RN não tem color-mix)', () => {
    expect(alpha('#ffffff', 6)).toBe('rgba(255, 255, 255, 0.06)')
    expect(alpha('#141414', 12.5)).toBe('rgba(20, 20, 20, 0.125)')
    const c = colorsOf({}, 'dark')
    expect(c.hover).toBe('rgba(255, 255, 255, 0.06)')
    expect(c.border).toBe('rgba(255, 255, 255, 0.08)')
  })

  for (const scheme of ['dark', 'light'] as const)
    it(`todas as cores do tema legíveis (${scheme})`, () => {
      for (const { id } of THEME_COLORS) {
        const c = colorsOf({ color: id }, scheme)
        // texto sobre o preenchimento (botão primário, balão sólido, switch)
        expect(contrast(c.onAccent, c.accent), `${id}: onAccent`).toBeGreaterThanOrEqual(3)
        // a cor do tema como texto/ícone sobre a folha
        expect(contrast(c.accentStrong, c.bg), `${id}: accentStrong`).toBeGreaterThanOrEqual(4.5)
        expect(contrast(c.fg, c.bg), `${id}: fg`).toBeGreaterThanOrEqual(12)
        expect(contrast(c.onBubble, c.bubble), `${id}: balão`).toBeGreaterThanOrEqual(3)
        // texto branco sobre a cor do tema (pedido do usuário) — no Grafite, a cor da folha
        expect(c.onAccent).toBe(id === 'mono' ? c.bg : '#ffffff')
      }
    })

  it('balões Suave e Clássico usam o texto normal', () => {
    for (const bubbles of ['soft', 'classic'] as const)
      for (const scheme of ['dark', 'light'] as const) {
        const c = colorsOf({ bubbles }, scheme)
        expect(c.onBubble).toBe(c.fg)
        expect(c.bubble).not.toBe(c.accent)
        expect(contrast(c.onBubble, c.bubble)).toBeGreaterThanOrEqual(7)
      }
  })

  it('fundo tingido muda os neutros (menos no Grafite)', () => {
    expect(colorsOf({ tinted: true }, 'dark').bg).not.toBe('#1a1a1a')
    expect(colorsOf({ tinted: true, color: 'mono' }, 'dark').bg).toBe('#1a1a1a')
  })

  it('valor gravado inválido volta ao padrão campo a campo', () => {
    expect(normalizeAppearance({ mode: 'sepia', color: 'violet', bubbles: 'x' })).toEqual(
      DEFAULT_APPEARANCE
    )
    expect(normalizeAppearance({ mode: 'light' }).mode).toBe('light')
  })
})
