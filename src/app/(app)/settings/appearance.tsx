// Configurações → Aparência (= a do desktop): prévia da conversa no tema atual, Tema (Sistema / Claro /
// Escuro), Cor do tema (12 cores: uma volta pela roda de cores + Grafite), Fundo tingido e Seus balões.
// Local DESTE aparelho (não sincroniza): salva na hora e o app inteiro troca junto (ui/theme.ts).
import Ionicons from '@expo/vector-icons/Ionicons'
import {
  APPEARANCE_MODES,
  BUBBLE_STYLES,
  THEME_COLORS,
  themePalette,
  type AppearanceSettings,
  type ThemeColorId
} from '@shared/appearance'
import { Pressable, Text, View } from 'react-native'
import { FieldLabel, Segmented, SettingsScreen } from '@/settings/ui'
import { Card, ToggleRow } from '@/ui/Card'
import { makeStyles, radius, setAppearance, spacing, useTheme } from '@/ui/theme'

export default function AppearanceSettingsScreen() {
  const { appearance: a, scheme } = useTheme()
  const styles = useStyles()
  const save = (patch: Partial<AppearanceSettings>) => setAppearance({ ...a, ...patch })
  const colorLabel = THEME_COLORS.find((c) => c.id === a.color)?.label ?? ''

  return (
    <SettingsScreen
      title="Aparência"
      testID="appearance-settings"
      help={
        'Cores do app neste celular (não sincroniza com o computador). A troca vale na hora, ' +
        'em todas as telas.'
      }
    >
      <ThemePreview />

      <FieldLabel help="Cores claras ou escuras. “Sistema” segue o ajuste do celular.">
        Tema
      </FieldLabel>
      <Segmented
        testID="appearance-mode"
        options={APPEARANCE_MODES.map((m) => ({ value: m.id, label: m.label }))}
        value={a.mode}
        onChange={(mode) => save({ mode })}
      />

      <FieldLabel help="Destaques, seleção, links e os seus balões.">Cor do tema</FieldLabel>
      <Card padded={false} style={styles.colorsCard}>
        <View style={styles.swatches} accessibilityRole="radiogroup" testID="theme-colors">
          {THEME_COLORS.map((c) => (
            <View key={c.id} style={styles.swatchCell}>
              <Swatch
                id={c.id}
                label={c.label}
                selected={a.color === c.id}
                fill={themePalette({ ...a, color: c.id, tinted: false }, scheme).accent}
                onPress={() => save({ color: c.id })}
              />
            </View>
          ))}
        </View>
        <Text style={styles.colorName} testID="theme-color-name">
          {colorLabel}
        </Text>
      </Card>

      <Card padded={false} style={styles.rowCard}>
        <ToggleRow
          title="Fundo tingido"
          help="Fundo, barras e superfícies com um toque da cor do tema."
          value={a.tinted}
          disabled={a.color === 'mono'}
          onChange={(tinted) => save({ tinted })}
          testID="appearance-tinted"
        />
      </Card>

      <FieldLabel help="Sólido usa a cor do tema; Suave, um tom dela; Clássico, cinza.">
        Seus balões
      </FieldLabel>
      <Segmented
        testID="appearance-bubbles"
        options={BUBBLE_STYLES.map((b) => ({ value: b.id, label: b.label }))}
        value={a.bubbles}
        onChange={(bubbles) => save({ bubbles })}
      />
    </SettingsScreen>
  )
}

function Swatch({
  id,
  label,
  selected,
  fill,
  onPress
}: {
  id: ThemeColorId
  label: string
  selected: boolean
  fill: string
  onPress: () => void
}) {
  const styles = useStyles()
  const { colors } = useTheme()
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      testID={`theme-color-${id}`}
      hitSlop={4}
      style={({ pressed }) => [
        styles.swatchRing,
        selected && { borderColor: colors.fg },
        pressed && { transform: [{ scale: 0.94 }] }
      ]}
    >
      {id === 'mono' ? (
        // Grafite: sem matiz — metade clara, metade escura (prévia, não um token)
        <View style={[styles.swatch, styles.mono]}>
          <View style={[styles.monoHalf, { backgroundColor: '#f0f0f0' }]} />
          <View style={[styles.monoHalf, { backgroundColor: '#1c1c1e' }]} />
        </View>
      ) : (
        <View style={[styles.swatch, { backgroundColor: fill }]} />
      )}
    </Pressable>
  )
}

/** Miniatura da conversa no tema atual: moldura com o cabeçalho, folha, balão, resposta e composer. */
function ThemePreview() {
  const styles = useStyles()
  const { colors } = useTheme()
  return (
    <View
      style={styles.preview}
      testID="theme-preview"
      importantForAccessibility="no-hide-descendants"
    >
      <View style={styles.previewHead}>
        <Ionicons name="chevron-back" size={14} color={colors.fg} />
        <View style={styles.previewTitle} />
      </View>
      <View style={styles.previewSheet}>
        <View style={styles.previewBubble}>
          <Text style={styles.previewBubbleText}>Resume o relatório?</Text>
        </View>
        <Text style={styles.previewReply}>
          Claro. As vendas subiram <Text style={styles.previewAccent}>12%</Text> no trimestre.
        </Text>
        <View style={styles.previewComposer}>
          <View style={styles.previewPlus}>
            <Ionicons name="attach" size={14} color={colors.subtle} />
          </View>
          <Text style={styles.previewPlaceholder}>Mensagem…</Text>
          <View style={styles.previewSend}>
            <Ionicons name="arrow-up" size={12} color={colors.onAction} />
          </View>
        </View>
      </View>
    </View>
  )
}

const SWATCH = 34

const useStyles = makeStyles((c) => ({
  colorsCard: { paddingVertical: spacing.lg, paddingHorizontal: spacing.md, gap: spacing.md },
  // 6 por linha (= o desktop): 2 linhas de 6
  swatches: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.sm },
  swatchCell: { width: `${100 / 6}%`, alignItems: 'center' },
  swatchRing: {
    width: SWATCH + 10,
    height: SWATCH + 10,
    borderRadius: (SWATCH + 10) / 2,
    borderWidth: 2,
    borderColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center'
  },
  swatch: { width: SWATCH, height: SWATCH, borderRadius: SWATCH / 2 },
  mono: { flexDirection: 'row', overflow: 'hidden' },
  monoHalf: { flex: 1 },
  colorName: { color: c.subtle, fontSize: 14, textAlign: 'center' },
  rowCard: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  preview: {
    backgroundColor: c.frame,
    borderRadius: radius.lg,
    paddingTop: 6,
    overflow: 'hidden',
    height: 212
  },
  previewHead: {
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10
  },
  previewTitle: { width: 96, height: 7, borderRadius: 4, backgroundColor: c.subtle, opacity: 0.6 },
  previewSheet: {
    flex: 1,
    backgroundColor: c.bg,
    borderTopLeftRadius: 14,
    borderTopRightRadius: 14,
    paddingTop: 12,
    paddingHorizontal: 12,
    gap: 8,
    overflow: 'hidden'
  },
  previewBubble: {
    alignSelf: 'flex-end',
    backgroundColor: c.bubble,
    borderRadius: radius.xl,
    paddingHorizontal: 12,
    paddingVertical: 6
  },
  previewBubbleText: { color: c.onBubble, fontSize: 13 },
  previewReply: { color: c.fg, fontSize: 13, lineHeight: 19 },
  previewAccent: { color: c.accentStrong },
  // o composer é a faixa do pé da tela, de ponta a ponta e até a borda (sem borda nem raio)
  previewComposer: {
    marginTop: 'auto',
    marginHorizontal: -12,
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    backgroundColor: c.surface
  },
  previewPlus: {
    width: 22,
    height: 22,
    alignItems: 'center',
    justifyContent: 'center'
  },
  previewPlaceholder: { flex: 1, color: c.faint, fontSize: 13 },
  previewSend: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: c.action,
    alignItems: 'center',
    justifyContent: 'center'
  }
}))
