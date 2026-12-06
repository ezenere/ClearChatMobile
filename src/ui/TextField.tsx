// Campo de texto com rótulo, dica, erro e (para senhas) botão de mostrar/esconder.
import Ionicons from '@expo/vector-icons/Ionicons'
import { forwardRef, useState, type ComponentRef, type ReactNode } from 'react'
import {
  Pressable,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle
} from 'react-native'
import type { IconName } from './Button'
import { HelpButton } from './Help'
import { font, makeStyles, radius, spacing, useTheme } from './theme'

export interface TextFieldProps extends Omit<TextInputProps, 'style'> {
  label?: string
  /** Estado/erro curto embaixo do campo — explicação estática vai no `help` (?). */
  hint?: ReactNode
  /** Explicação do campo: (?) ao lado do rótulo. */
  help?: ReactNode
  error?: string | null
  icon?: IconName
  secure?: boolean
  mono?: boolean
  inputStyle?: StyleProp<TextStyle>
  /** Conteúdo abaixo do campo (ex.: medidor de força). */
  below?: ReactNode
}

export const TextField = forwardRef<ComponentRef<typeof TextInput>, TextFieldProps>(
  function TextField(
    { label, hint, help, error, icon, secure, mono, inputStyle, below, editable = true, ...rest },
    ref
  ) {
    const styles = useStyles()
    const { colors } = useTheme()
    const [focused, setFocused] = useState(false)
    const [reveal, setReveal] = useState(false)
    const border = error ? colors.danger : focused ? colors.subtle : colors.borderStrong
    return (
      <View style={styles.wrap}>
        {label && help ? (
          <View style={styles.labelRow}>
            <Text style={[styles.label, styles.labelInRow]}>{label}</Text>
            <HelpButton title={label} testID={rest.testID ? `${rest.testID}-help` : undefined}>
              {help}
            </HelpButton>
          </View>
        ) : label ? (
          <Text style={styles.label}>{label}</Text>
        ) : null}
        <View style={[styles.box, { borderColor: border, opacity: editable ? 1 : 0.6 }]}>
          {icon ? (
            <Ionicons name={icon} size={18} color={colors.subtle} style={styles.icon} />
          ) : null}
          <TextInput
            ref={ref}
            placeholderTextColor={colors.faint}
            selectionColor={colors.accentStrong}
            cursorColor={colors.accentStrong}
            secureTextEntry={secure && !reveal}
            editable={editable}
            accessibilityLabel={rest.accessibilityLabel ?? label}
            {...rest}
            onFocus={(e) => {
              setFocused(true)
              rest.onFocus?.(e)
            }}
            onBlur={(e) => {
              setFocused(false)
              rest.onBlur?.(e)
            }}
            style={[styles.input, mono && styles.mono, inputStyle]}
          />
          {secure ? (
            <Pressable
              onPress={() => setReveal((r) => !r)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={reveal ? 'Esconder senha' : 'Mostrar senha'}
              style={styles.eye}
            >
              <Ionicons
                name={reveal ? 'eye-off-outline' : 'eye-outline'}
                size={20}
                color={colors.subtle}
              />
            </Pressable>
          ) : null}
        </View>
        {below}
        {error ? (
          <View style={styles.errorRow}>
            <Ionicons name="alert-circle" size={14} color={colors.danger} />
            <Text style={styles.error} accessibilityLiveRegion="polite">
              {error}
            </Text>
          </View>
        ) : hint ? (
          typeof hint === 'string' ? (
            <Text style={styles.hint}>{hint}</Text>
          ) : (
            hint
          )
        ) : null}
      </View>
    )
  }
)

const useStyles = makeStyles((c) => ({
  wrap: { gap: 6 },
  label: { color: c.muted, fontSize: 13, fontWeight: '500', marginLeft: 4 },
  labelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  labelInRow: { flexShrink: 1 },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1,
    backgroundColor: c.control,
    paddingHorizontal: spacing.md
  },
  icon: { marginRight: spacing.sm },
  input: {
    flex: 1,
    color: c.fg,
    fontSize: 16,
    paddingVertical: 11
  },
  mono: { fontFamily: font.mono, letterSpacing: 0.5 },
  eye: { paddingLeft: spacing.sm, paddingVertical: spacing.xs },
  hint: { color: c.subtle, fontSize: 13, lineHeight: 18, marginLeft: 4 },
  errorRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginLeft: 4 },
  error: { color: c.danger, fontSize: 13, flexShrink: 1 }
}))
