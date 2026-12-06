// Peças da regra "sem texto solto nas configurações" (= desktop 18f4d8c, SPEC → "Texto solto nas
// telas de configuração"): explicação estática, listas de modelos aceitos e limites ficam atrás do
// (?) — `HelpButton`, que abre uma folha pequena (o celular não tem hover); fato curto da seleção
// atual (capacidade, transporte, idioma, disponibilidade) vira `Chip` neutro, com o detalhe numa folha
// ao tocar. O estado que pede ação mora no próprio botão (Button variant="warning").
// Visual: DESIGN.md §5 — (?) 18 `faint`; Chip = pílula de 24, fundo suave do tom, 12/500, sem borda.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useState, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import type { IconName } from './Button'
import { Sheet } from './Sheet'
import { makeStyles, radius, useTheme, type Colors } from './theme'

/** Corpo de uma folha de ajuda: texto (parágrafos separados por linha em branco) ou nós. */
function HelpBody({ children }: { children: ReactNode }) {
  const st = useStyles()
  if (typeof children !== 'string') return <View style={st.body}>{children}</View>
  return (
    <View style={st.body}>
      {children.split(/\n{2,}/).map((p, i) => (
        <Text key={i} style={st.text}>
          {p}
        </Text>
      ))}
    </View>
  )
}

/** (?) ao lado de um título/campo: a explicação abre numa folha pequena. */
export function HelpButton({
  title,
  children,
  testID,
  size = 18
}: {
  title: string
  children: ReactNode
  testID?: string
  size?: number
}) {
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel={`Ajuda: ${title}`}
        testID={testID}
        style={({ pressed }) => [fixed.help, pressed && { opacity: 0.6 }]}
      >
        {/* ao lado de um título: `faint` (decoração); no cabeçalho (20+), ícone secundário `subtle` */}
        <Ionicons
          name="help-circle-outline"
          size={size}
          color={size >= 20 ? colors.subtle : colors.faint}
        />
      </Pressable>
      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        title={title}
        testID={testID ? `${testID}-sheet` : undefined}
      >
        <HelpBody>{children}</HelpBody>
      </Sheet>
    </>
  )
}

export type ChipTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

/** Cores de cada tom do chip (texto/ícone e fundo suave) — função das cores do tema atual. */
function chipTones(c: Colors): Record<ChipTone, { fg: string; bg: string }> {
  return {
    neutral: { fg: c.muted, bg: c.hover },
    accent: { fg: c.accentStrong, bg: c.accentSoft },
    success: { fg: c.success, bg: c.successSoft },
    warning: { fg: c.warning, bg: c.warningSoft },
    danger: { fg: c.danger, bg: c.dangerSoft }
  }
}

/**
 * Fato curto da seleção atual ("tags", "HTTP", "também no ditado", "usa o padrão daqui"). Com
 * `detail`, tocar abre o detalhe numa folha (o texto também vai para o leitor de tela).
 */
export function Chip({
  label,
  detail,
  tone = 'neutral',
  icon,
  testID
}: {
  label: string
  detail?: string | null
  tone?: ChipTone
  icon?: IconName
  testID?: string
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const [open, setOpen] = useState(false)
  const c = chipTones(colors)[tone]
  const body = (
    <>
      {icon ? <Ionicons name={icon} size={12} color={c.fg} /> : null}
      <Text style={[st.chipText, { color: c.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </>
  )
  const style = [st.chip, { backgroundColor: c.bg }]
  if (!detail)
    return (
      <View style={style} testID={testID} accessibilityLabel={label}>
        {body}
      </View>
    )
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        hitSlop={6}
        style={({ pressed }) => [...style, pressed && { opacity: 0.7 }]}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${detail}`}
        testID={testID}
      >
        {body}
      </Pressable>
      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        title={label}
        testID={testID ? `${testID}-sheet` : undefined}
      >
        <HelpBody>{detail}</HelpBody>
      </Sheet>
    </>
  )
}

/** Linha de chips (quebra de linha quando não cabem). */
export function Chips({ children }: { children: ReactNode }) {
  return <View style={fixed.chips}>{children}</View>
}

const fixed = StyleSheet.create({
  help: { padding: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }
})

const useStyles = makeStyles((c) => ({
  body: { gap: 12, paddingHorizontal: 8, paddingBottom: 8 },
  text: { color: c.muted, fontSize: 15, lineHeight: 22 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
    height: 24,
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    maxWidth: 260
  },
  chipText: { fontSize: 12, fontWeight: '500' }
}))
