// Diálogo no tema do app (o AlertDialog nativo do Android segue o tema claro do sistema).
// Visual: DESIGN.md §5 — `elevated`, raio 24, padding 24, título 18/600, texto 15 `muted`, ações em
// linha (gap 8), véu `overlay`, sombra, sem borda.
import Ionicons from '@expo/vector-icons/Ionicons'
import type { ReactNode } from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { Button } from './Button'
import { makeStyles, radius, spacing, useTheme } from './theme'
import { SurfaceContext } from './surface'

export function Dialog({
  visible,
  title,
  children,
  onClose,
  actions,
  withInput
}: {
  visible: boolean
  title: string
  children?: ReactNode
  onClose: () => void
  actions: ReactNode
  /** Tem campo de texto: fica no alto da tela para o teclado não cobrir (o Modal é outra janela). */
  withInput?: boolean
}) {
  const styles = useStyles()
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <Pressable
        style={[styles.bg, withInput && fixed.bgTop]}
        onPress={onClose}
        accessibilityLabel="Fechar"
      >
        <Pressable style={styles.box} onPress={() => undefined} accessible={false}>
          <Text style={styles.title} accessibilityRole="header">
            {title}
          </Text>
          <SurfaceContext.Provider value="sheet">
            {typeof children === 'string' ? <Text style={styles.text}>{children}</Text> : children}
            <View style={fixed.actions}>{actions}</View>
          </SurfaceContext.Provider>
        </Pressable>
      </Pressable>
    </Modal>
  )
}

/** Confirmação simples (ex.: "Sair da conta?"). */
export function ConfirmDialog({
  visible,
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
  destructive,
  busy,
  warning
}: {
  visible: boolean
  title: string
  message: string
  confirmLabel: string
  onConfirm: () => void
  onClose: () => void
  destructive?: boolean
  busy?: boolean
  /** Aviso forte acima da mensagem (caixa âmbar) — ex.: assumir um chat com ferramentas locais. */
  warning?: string | null
}) {
  const styles = useStyles()
  const { colors } = useTheme()
  // rótulo longo (ex.: "Apagar a outra versão e manter esta", §9.2): botões empilhados, sem cortar
  const stacked = confirmLabel.length > 22
  const cancel = (
    <Button
      title="Cancelar"
      variant="secondary"
      full={stacked}
      style={stacked ? undefined : fixed.action}
      onPress={onClose}
      testID="dialog-cancel"
    />
  )
  const confirm = (
    <Button
      title={confirmLabel}
      variant={destructive ? 'danger' : 'primary'}
      full={stacked}
      style={stacked ? undefined : fixed.action}
      loading={busy}
      onPress={onConfirm}
      testID="dialog-confirm"
    />
  )
  return (
    <Dialog
      visible={visible}
      title={title}
      onClose={onClose}
      actions={
        stacked ? (
          <View style={fixed.stack}>
            {confirm}
            {cancel}
          </View>
        ) : (
          <>
            {cancel}
            {confirm}
          </>
        )
      }
    >
      {warning ? (
        <>
          <View style={styles.warn} testID="dialog-warning">
            <Ionicons name="warning" size={18} color={colors.warning} style={fixed.warnIcon} />
            <Text style={styles.warnText}>{warning}</Text>
          </View>
          <Text style={styles.text}>{message}</Text>
        </>
      ) : (
        message
      )}
    </Dialog>
  )
}

const fixed = StyleSheet.create({
  bgTop: { justifyContent: 'flex-start', paddingTop: '22%' },
  actions: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  action: { flex: 1 },
  stack: { flex: 1, gap: spacing.sm },
  warnIcon: { marginTop: 1 }
})

const useStyles = makeStyles((c, t) => ({
  bg: {
    flex: 1,
    backgroundColor: c.overlay,
    justifyContent: 'center',
    padding: spacing.xl
  },
  box: {
    backgroundColor: c.elevated,
    borderRadius: radius.sheet,
    padding: spacing.xl,
    gap: spacing.md,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    shadowColor: '#000',
    shadowOpacity: t.scheme === 'dark' ? 0.5 : 0.16,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 16
  },
  title: { color: c.fg, fontSize: 18, lineHeight: 24, fontWeight: '600' },
  text: { color: c.muted, fontSize: 15, lineHeight: 22 },
  // aviso forte = banner de aviso (fundo do tom, sem borda — DESIGN.md §5)
  warn: {
    flexDirection: 'row',
    gap: spacing.md,
    backgroundColor: c.warningSoft,
    borderRadius: radius.md,
    paddingVertical: spacing.md,
    paddingHorizontal: 14
  },
  warnText: { flex: 1, color: c.fg, fontSize: 14, lineHeight: 20, fontWeight: '500' }
}))
