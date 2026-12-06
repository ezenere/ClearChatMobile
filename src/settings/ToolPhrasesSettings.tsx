// Configurações → Voz → Chamada de voz → "Frases de ferramenta" (`voiceCallDefaults.toolPhrases`,
// deste aparelho): liga/desliga e as frases por categoria de tool (recolhidas; uma por linha;
// "Restaurar padrão") — = `ToolPhrasesSettings.tsx` do desktop. A frase sai na 1ª tool do turno —
// clipe pré-gerado (`TOOL_<n>`, "Gerar clipes") ou síntese ao vivo sem ele.
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import {
  DEFAULT_TOOL_PHRASE_POOL,
  DEFAULT_TOOL_PHRASES,
  TOOL_PHRASE_CATEGORIES,
  type ToolPhrase,
  type ToolPhraseCategory,
  type VoiceToolPhrases
} from '@shared/voice'
import {
  replaceCategoryLines,
  TOOL_PHRASE_CATEGORY_LABELS
} from '@vendor/renderer/voice/toolPhrases'
import { TextButton } from '@/ui/Button'
import { ToggleRow } from '@/ui/Card'
import { Chip } from '@/ui/Help'
import { makeStyles, spacing, useTheme } from '@/ui/theme'
import { Group } from './config/common'
import { Multiline } from './ui'

/** Frases de uma categoria (na ordem do pool). */
const linesOf = (pool: readonly ToolPhrase[], cat: ToolPhraseCategory): string[] =>
  pool.filter((p) => p.categories.includes(cat)).map((p) => p.text)

/** Frases de UMA categoria (uma por linha; grava ao sair do campo). */
function CategoryField({
  cat,
  pool,
  onCommit
}: {
  cat: ToolPhraseCategory
  pool: readonly ToolPhrase[]
  onCommit: (pool: ToolPhrase[] | null) => void
}) {
  const st = useStyles()
  const lines = linesOf(pool, cat)
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft == null) return
    setDraft(null)
    const next = draft
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    if (next.join('\n') === lines.join('\n')) return
    onCommit(replaceCategoryLines(pool, cat, next))
  }
  return (
    <View style={{ gap: 4 }}>
      <Text style={st.cat}>{TOOL_PHRASE_CATEGORY_LABELS[cat]}</Text>
      <Multiline
        value={draft ?? lines.join('\n')}
        onChangeText={setDraft}
        onBlur={commit}
        minHeight={56}
        testID={`voice-call-tool-phrases-${cat}`}
      />
    </View>
  )
}

export function ToolPhrasesSettings({
  value,
  onChange
}: {
  value: VoiceToolPhrases | null | undefined
  onChange: (next: VoiceToolPhrases) => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const tp = value ?? DEFAULT_TOOL_PHRASES
  const pool = tp.pool ?? DEFAULT_TOOL_PHRASE_POOL
  const [open, setOpen] = useState(false)
  const set = (patch: Partial<VoiceToolPhrases>) => onChange({ ...tp, ...patch })
  return (
    <View style={{ gap: spacing.sm }} testID="voice-call-tool-phrases">
      <Group>
        <ToggleRow
          title="Frases de ferramenta"
          help={
            '“Vou pesquisar isso.”, “Deixa eu ver onde você está.” — uma frase curta na 1ª ferramenta do turno.\n\nSó na 1ª tool do turno, nunca mais de uma por turno, no instante em que a tool começa: no lugar do preâmbulo quando ele ainda não tocou; com o preâmbulo (ou uma frase de espera) tocando, entra na fila e toca logo depois dele, sem cortá-lo. Pulada quando o assistente já falou algo antes da tool ou quando você está falando; na fila, cai se a resposta começar antes.\n\nUsa os clipes pré-gerados (“Gerar clipes”); sem eles, sintetiza na hora. Persona/chat podem ligar/desligar (★ segue este padrão).'
          }
          value={tp.enabled}
          onChange={(enabled) => set({ enabled })}
          testID="voice-call-tool-phrases-toggle"
        />
      </Group>
      {tp.enabled ? (
        <>
          <Pressable
            onPress={() => setOpen((o) => !o)}
            style={st.expand}
            accessibilityRole="button"
            testID="voice-call-tool-phrases-edit"
          >
            <Ionicons
              name={open ? 'chevron-down' : 'chevron-forward'}
              size={16}
              color={colors.subtle}
            />
            <Text style={st.expandText}>Editar as frases</Text>
          </Pressable>
          {open ? (
            // textos longos: rótulo acima do campo, soltos na página (sem campo dentro de cartão)
            <View style={st.pools} testID="voice-call-tool-phrases-pools">
              {tp.pool ? (
                <View style={st.custom}>
                  <Chip
                    label="personalizadas"
                    detail="Gere os clipes de novo depois de editar — sem eles, as frases são sintetizadas na hora."
                    testID="voice-call-tool-phrases-custom"
                  />
                  <View style={{ flex: 1 }} />
                  <TextButton
                    title="Restaurar padrão"
                    onPress={() => set({ pool: null })}
                    testID="voice-call-tool-phrases-reset"
                  />
                </View>
              ) : null}
              {TOOL_PHRASE_CATEGORIES.map((cat) => (
                <CategoryField
                  key={`${cat}-${tp.pool ? 'custom' : 'default'}`}
                  cat={cat}
                  pool={pool}
                  onCommit={(next) => set({ pool: next })}
                />
              ))}
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  // rótulo do texto longo (= FieldLabel: 13/500 subtle)
  cat: { color: c.subtle, fontSize: 13, fontWeight: '500', marginLeft: 4 },
  pools: { gap: spacing.lg },
  expand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: spacing.sm,
    marginLeft: 4,
    alignSelf: 'flex-start'
  },
  expandText: { color: c.muted, fontSize: 15, fontWeight: '500' },
  custom: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm }
}))
