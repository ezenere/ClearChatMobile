// Código de 6 dígitos: um TextInput invisível por cima de 6 caixas (colar, autofill de SMS/e-mail,
// apagar e digitar funcionam como num campo normal).
// Visual: caixas de 48+ raio 12 `control` (como o TextField), foco = borda `subtle`, erro = `danger`.
import { forwardRef, useState, type ComponentRef } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { font, makeStyles, radius } from './theme'

export const CODE_LENGTH = 6

export const onlyDigits = (s: string, max = CODE_LENGTH): string =>
  s.replace(/\D/g, '').slice(0, max)

export const CodeInput = forwardRef<
  ComponentRef<typeof TextInput>,
  {
    value: string
    onChange: (v: string) => void
    onComplete?: (v: string) => void
    error?: boolean
    disabled?: boolean
    autoFocus?: boolean
    testID?: string
  }
>(function CodeInput({ value, onChange, onComplete, error, disabled, autoFocus, testID }, ref) {
  const styles = useStyles()
  const [focused, setFocused] = useState(false)
  const digits = value.split('')
  const active = Math.min(value.length, CODE_LENGTH - 1)
  return (
    <Pressable style={fixed.row} accessible={false}>
      {Array.from({ length: CODE_LENGTH }, (_, i) => {
        const filled = i < digits.length
        const isActive = focused && i === active && !disabled
        return (
          <View
            key={i}
            style={[
              styles.cell,
              isActive && styles.cellActive,
              error && styles.cellError,
              disabled && fixed.cellDisabled
            ]}
          >
            <Text style={styles.digit}>{digits[i] ?? ''}</Text>
            {isActive && !filled ? <View style={styles.caret} /> : null}
          </View>
        )
      })}
      <TextInput
        ref={ref}
        testID={testID}
        value={value}
        onChangeText={(t) => {
          const d = onlyDigits(t)
          onChange(d)
          if (d.length === CODE_LENGTH) onComplete?.(d)
        }}
        editable={!disabled}
        autoFocus={autoFocus}
        keyboardType="number-pad"
        inputMode="numeric"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        maxLength={CODE_LENGTH + 4}
        caretHidden
        contextMenuHidden={false}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityLabel="Código de 6 dígitos"
        style={fixed.hidden}
      />
    </Pressable>
  )
})

const fixed = StyleSheet.create({
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  cellDisabled: { opacity: 0.6 },
  hidden: {
    ...StyleSheet.absoluteFill,
    color: 'transparent',
    backgroundColor: 'transparent',
    opacity: 0.011,
    fontSize: 1
  }
})

const useStyles = makeStyles((c) => ({
  cell: {
    flex: 1,
    aspectRatio: 0.82,
    minHeight: 48,
    maxHeight: 64,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cellActive: { borderColor: c.subtle },
  cellError: { borderColor: c.danger },
  digit: { color: c.fg, fontSize: 26, fontWeight: '600', fontFamily: font.mono },
  caret: {
    position: 'absolute',
    width: 2,
    height: 26,
    borderRadius: 1,
    backgroundColor: c.accentStrong
  }
}))
