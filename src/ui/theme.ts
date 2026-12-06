// Tema do app (design system — ver DESIGN.md). A paleta é a MESMA do desktop: `@shared/appearance`
// (vendorado de ClearChatDesktop/src/shared/appearance.ts) dá os neutros, as 12 cores do tema e o
// contraste; aqui ela vira cores do React Native (o desktop usa variáveis CSS com `color-mix`).
//
// A aparência é LOCAL do aparelho (não sincroniza, como no desktop): fica no kv (`ui.appearance`),
// lido de forma síncrona ao carregar o módulo — a primeira tela já sai na cor certa.
//
// Uso nos componentes (a troca de tema re-renderiza só quem lê o tema):
//   const useStyles = makeStyles((c) => ({ root: { backgroundColor: c.bg } }))
//   function Tela() { const styles = useStyles(); const { colors: c } = useTheme(); … }
// Nunca guarde uma cor do tema em constante de módulo: ela não acompanharia a troca.
import { useSyncExternalStore } from 'react'
import {
  Appearance as RNAppearance,
  StyleSheet,
  type ImageStyle,
  type TextStyle,
  type ViewStyle
} from 'react-native'
import { Storage } from 'expo-sqlite/kv-store'
import {
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  resolveScheme,
  themePalette,
  type AppearanceSettings,
  type ColorScheme
} from '@shared/appearance'
import { alpha, nativeColors, type Colors } from './palette'

export type { AppearanceSettings, ColorScheme } from '@shared/appearance'
export { alpha, nativeColors, type Colors } from './palette'

export interface Theme {
  colors: Colors
  scheme: ColorScheme
  appearance: AppearanceSettings
  /** Muda a cada troca (dependência de listas: `extraData`). */
  version: number
}

// ---------------------------------------------------------------------------------------------
// Estado: aparência gravada + esquema do sistema → tema atual (um objeto novo a cada troca: o React
// Compiler memoriza por identidade, então nada pode ser mutado no lugar).

const KV_KEY = 'ui.appearance'

function loadAppearance(): AppearanceSettings {
  try {
    const raw = Storage.getItemSync(KV_KEY)
    return raw ? normalizeAppearance(JSON.parse(raw)) : DEFAULT_APPEARANCE
  } catch {
    return DEFAULT_APPEARANCE
  }
}

/** O esquema do SISTEMA (com o override do app desligado no modo "Sistema"). */
let systemDark = RNAppearance.getColorScheme() !== 'light'

function build(a: AppearanceSettings, version: number): Theme {
  const scheme = resolveScheme(a.mode, systemDark)
  return {
    colors: nativeColors(themePalette(a, scheme), a.bubbles),
    scheme,
    appearance: a,
    version
  }
}

let current: Theme = build(loadAppearance(), 1)
const listeners = new Set<() => void>()

function emit(next: Theme): void {
  current = next
  for (const l of listeners) l()
}

/** Diálogos nativos, teclado e seletores do sistema seguem o esquema do app. */
function applyNativeScheme(a: AppearanceSettings): void {
  try {
    RNAppearance.setColorScheme(a.mode === 'system' ? 'unspecified' : a.mode)
  } catch {
    // sem suporte (testes): ignora
  }
}

applyNativeScheme(current.appearance)

try {
  RNAppearance.addChangeListener(({ colorScheme }) => {
    // com override (Claro/Escuro) o RN reporta o próprio override: só vale no modo Sistema
    if (current.appearance.mode !== 'system') return
    const dark = colorScheme !== 'light'
    if (dark === systemDark) return
    systemDark = dark
    emit(build(current.appearance, current.version + 1))
  })
} catch {
  // sem suporte (testes)
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

const snapshot = (): Theme => current

/** O tema atual; re-renderiza o componente quando ele muda. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/** Só as cores (atalho de `useTheme().colors`). */
export function useColors(): Colors {
  return useTheme().colors
}

/** O tema atual fora do React (código imperativo: barra de status, sistema). Não use no render. */
export function getTheme(): Theme {
  return current
}

/** Troca a aparência (grava no aparelho e aplica na hora). */
export function setAppearance(next: AppearanceSettings): void {
  const a = normalizeAppearance(next)
  try {
    Storage.setItemSync(KV_KEY, JSON.stringify(a))
  } catch {
    // sem armazenamento: vale só nesta sessão
  }
  if (a.mode === 'system' && current.appearance.mode !== 'system') {
    // saindo do override: o esquema do sistema volta a valer (lido depois de soltar o override)
    applyNativeScheme(a)
    systemDark = RNAppearance.getColorScheme() !== 'light'
  } else applyNativeScheme(a)
  emit(build(a, current.version + 1))
}

type NamedStyles = Record<string, ViewStyle | TextStyle | ImageStyle>

/**
 * Estilos que acompanham o tema: devolve um hook (`useStyles`) que dá o `StyleSheet` do tema atual,
 * criado uma vez por tema.
 */
export function makeStyles<T extends NamedStyles>(
  factory: (c: Colors, t: Theme) => T & NamedStyles
): () => Readonly<T> {
  let cache: { v: number; s: Readonly<T> } | null = null
  return function useStyles(): Readonly<T> {
    const t = useTheme()
    if (!cache || cache.v !== t.version)
      cache = { v: t.version, s: StyleSheet.create(factory(t.colors, t)) }
    return cache.s
  }
}

// ---------------------------------------------------------------------------------------------
// Escalas (não mudam com o tema).

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const

/**
 * Raios: 8 controles pequenos e linhas · 12 botões, campos e blocos · 16 cards, grupos e composer ·
 * 22 balões e a folha · pílula em busca, chips e botões de ícone.
 */
export const radius = { sm: 8, md: 12, lg: 16, xl: 22, sheet: 24, pill: 999 } as const

export const font = {
  mono: 'monospace'
} as const

/** Escala tipográfica (corpo de 16/22 como o composer e as mensagens). */
export const type = {
  display: { fontSize: 30, lineHeight: 36, fontWeight: '700' },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '600' },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  caption: { fontSize: 12, lineHeight: 16 }
} as const

export type Tone = 'info' | 'success' | 'warning' | 'danger'

/** Cores de um tom de estado (alertas, chips): texto/ícone e fundo suave, sem borda. */
export function toneColors(c: Colors): Record<Tone, { fg: string; bg: string; border: string }> {
  return {
    info: { fg: c.accentStrong, bg: c.accentSoft, border: c.accentBorder },
    success: { fg: c.success, bg: c.successSoft, border: alpha(c.success, 30) },
    warning: { fg: c.warning, bg: c.warningSoft, border: alpha(c.warning, 32) },
    danger: { fg: c.danger, bg: c.dangerSoft, border: alpha(c.danger, 32) }
  }
}
