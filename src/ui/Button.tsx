// Botão com variantes (primário, secundário, fantasma, perigo, aviso), carregando e ícone. `warning`
// = o estado que pede ação mora no próprio botão ("⚠ Clipes desatualizados · Gerar de novo").
// Visual: DESIGN.md §5 — raio 12, sem borda, escala .97 ao pressionar.
import Ionicons from '@expo/vector-icons/Ionicons'
import type { ComponentProps, ReactNode } from 'react'
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
  type StyleProp,
  type ViewStyle
} from 'react-native'
import { makeStyles, radius, spacing, useTheme, type Colors } from './theme'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerGhost' | 'warning'
export type IconName = ComponentProps<typeof Ionicons>['name']

function variants(
  c: Colors
): Record<ButtonVariant, { bg: string; pressed: string; fg: string; spinner: string }> {
  return {
    primary: { bg: c.accent, pressed: c.accentHover, fg: c.onAccent, spinner: c.onAccent },
    secondary: { bg: c.hover, pressed: c.active, fg: c.fg, spinner: c.fg },
    ghost: { bg: 'transparent', pressed: c.hover, fg: c.muted, spinner: c.muted },
    danger: { bg: c.dangerSoft, pressed: c.active, fg: c.danger, spinner: c.danger },
    dangerGhost: { bg: 'transparent', pressed: c.dangerSoft, fg: c.danger, spinner: c.danger },
    warning: { bg: c.warningSoft, pressed: c.active, fg: c.warning, spinner: c.warning }
  }
}

export interface ButtonProps {
  title: string
  onPress?: () => void
  variant?: ButtonVariant
  size?: 'md' | 'sm'
  icon?: IconName
  iconRight?: IconName
  loading?: boolean
  disabled?: boolean
  full?: boolean
  style?: StyleProp<ViewStyle>
  testID?: string
  accessibilityHint?: string
  children?: ReactNode
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  iconRight,
  loading,
  disabled,
  full = true,
  style,
  testID,
  accessibilityHint
}: ButtonProps) {
  const styles = useStyles()
  const { colors } = useTheme()
  const v = variants(colors)[variant]
  // aviso com ação: ⚠ quando não vem outro ícone
  if (variant === 'warning' && !icon) icon = 'warning-outline'
  const inactive = disabled || loading
  const sm = size === 'sm'
  const fs = sm ? 14 : 16
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.base,
        {
          height: sm ? 36 : 48,
          borderRadius: sm ? 10 : radius.md,
          paddingHorizontal: sm ? spacing.md : spacing.lg,
          backgroundColor: pressed ? v.pressed : v.bg,
          alignSelf: full ? 'stretch' : 'flex-start',
          opacity: disabled && !loading ? 0.42 : 1,
          transform: [{ scale: pressed ? 0.97 : 1 }]
        },
        style
      ]}
    >
      <View style={styles.row}>
        {loading ? (
          <ActivityIndicator size="small" color={v.spinner} />
        ) : icon ? (
          <Ionicons name={icon} size={sm ? 16 : 18} color={v.fg} />
        ) : null}
        <Text numberOfLines={1} style={[styles.text, { color: v.fg, fontSize: fs }]}>
          {title}
        </Text>
        {iconRight && !loading ? (
          <Ionicons name={iconRight} size={sm ? 16 : 18} color={v.fg} />
        ) : null}
      </View>
    </Pressable>
  )
}

/** Link de texto (ações secundárias). */
export function TextButton({
  title,
  onPress,
  tone = 'accent',
  testID,
  disabled,
  icon
}: {
  title: string
  onPress?: () => void
  tone?: 'accent' | 'muted' | 'danger'
  testID?: string
  disabled?: boolean
  icon?: IconName
}) {
  const styles = useStyles()
  const { colors } = useTheme()
  const color =
    tone === 'accent' ? colors.accentStrong : tone === 'danger' ? colors.danger : colors.muted
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [styles.link, { opacity: disabled ? 0.42 : pressed ? 0.6 : 1 }]}
    >
      {icon ? <Ionicons name={icon} size={16} color={color} /> : null}
      <Text style={[styles.linkText, { color }]}>{title}</Text>
    </Pressable>
  )
}

/**
 * Botão só de ícone: pílula de 40 (sm 32), ícone `fg` (ou `subtle` com `muted`), pressionado `hover`.
 * `tone="danger"` = ícone vermelho; `active` = fundo `active` (aberto/ligado).
 */
export function IconButton({
  icon,
  label,
  onPress,
  size = 'md',
  muted,
  tone,
  active,
  disabled,
  color,
  testID,
  hitSlop = 6,
  style
}: {
  icon: IconName
  /** Nome acessível (obrigatório: o botão não tem texto). */
  label: string
  onPress?: () => void
  size?: 'md' | 'sm'
  muted?: boolean
  tone?: 'danger'
  active?: boolean
  disabled?: boolean
  /** Cor do ícone (sobrepõe `muted`/`tone`). */
  color?: string
  testID?: string
  hitSlop?: number
  style?: StyleProp<ViewStyle>
}) {
  const { colors } = useTheme()
  const d = size === 'sm' ? 32 : 40
  const fg = color ?? (tone === 'danger' ? colors.danger : muted ? colors.subtle : colors.fg)
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected: !!active }}
      style={({ pressed }) => [
        {
          width: d,
          height: d,
          borderRadius: d / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor:
            pressed || active ? (active ? colors.active : colors.hover) : 'transparent',
          opacity: disabled ? 0.42 : 1
        },
        style
      ]}
    >
      <Ionicons name={icon} size={size === 'sm' ? 18 : 22} color={fg} />
    </Pressable>
  )
}

const useStyles = makeStyles(() => ({
  base: {
    justifyContent: 'center',
    alignItems: 'center'
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  text: { fontWeight: '500' },
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: spacing.sm,
    alignSelf: 'center'
  },
  linkText: { fontSize: 15, fontWeight: '500' }
}))
