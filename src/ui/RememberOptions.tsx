// "Lembrar neste dispositivo" (DEK no Keystore/Keychain) + "Exigir biometria" (só se o aparelho tiver
// biometria cadastrada) — §3.13. Visual: um grupo (DESIGN.md §5) com uma linha por opção e o
// separador recuado entre elas.
import { StyleSheet, View } from 'react-native'
import { Card, ToggleRow } from './Card'
import { makeStyles, spacing } from './theme'

export function RememberOptions({
  remember,
  setRemember,
  biometric,
  setBiometric,
  canUseBiometrics,
  disabled
}: {
  remember: boolean
  setRemember: (v: boolean) => void
  biometric: boolean
  setBiometric: (v: boolean) => void
  canUseBiometrics: boolean
  disabled?: boolean
}) {
  const styles = useStyles()
  return (
    <Card padded={false}>
      <View style={styles.row}>
        <ToggleRow
          testID="remember-toggle"
          title="Lembrar neste dispositivo"
          subtitle={
            remember
              ? 'A chave fica no armazenamento seguro do aparelho: abre direto na próxima vez.'
              : 'Pede a senha toda vez que o app abrir.'
          }
          value={remember}
          onChange={setRemember}
          disabled={disabled}
        />
      </View>
      {remember && canUseBiometrics ? (
        <>
          <View style={styles.divider} />
          <View style={styles.row}>
            <ToggleRow
              testID="biometric-toggle"
              title="Exigir biometria para abrir"
              subtitle="Digital ou rosto antes de abrir seus dados."
              value={biometric}
              onChange={setBiometric}
              disabled={disabled}
            />
          </View>
        </>
      ) : null}
    </Card>
  )
}

const useStyles = makeStyles((c) => ({
  row: {
    minHeight: 52,
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: c.borderStrong,
    marginHorizontal: spacing.lg
  }
}))
