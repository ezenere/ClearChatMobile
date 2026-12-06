// Configurações → Voz → Chamada de voz → "Frases de espera" (`voiceCallDefaults.delayPhrases`, deste
// aparelho) — = `DelayPhrasesSettings.tsx` do desktop: liga/desliga, "Manter viva após (silêncio)",
// "Agradecer se a última frase foi há mais de" e os três pools (recolhidos; uma frase por linha;
// "Restaurar padrão" em cada) — "manter viva" pensando / com uma ferramenta rodando e "obrigado por
// aguardar". As regras são do `VoiceCallManager` vendorado (SPEC → "Frases de demora").
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import Ionicons from '@expo/vector-icons/Ionicons'
import {
  DEFAULT_DELAY_PHRASES,
  DEFAULT_KEEPALIVE_POOL,
  DEFAULT_KEEPALIVE_TOOL_POOL,
  DEFAULT_THANKS_POOL,
  DELAY_PHRASE_MS_RANGE,
  normalizeDelayPhrasePool,
  THANKS_AFTER_MS_RANGE,
  type VoiceDelayPhrases
} from '@shared/voice'
import { KEEPALIVE_MAX_PER_TURN } from '@shared/voicePolicy'
import { TextButton } from '@/ui/Button'
import { ToggleRow } from '@/ui/Card'
import { makeStyles, spacing, useTheme } from '@/ui/theme'
import { Group } from './config/common'
import { Multiline, NumberField } from './ui'

const poolText = (pool: readonly string[]): string => pool.join('\n')
const seconds = (ms: number): string => String(ms / 1000).replace('.', ',')

/** Pool editável (uma frase por linha; grava ao sair do campo; igual ao padrão ou vazio → padrão). */
function PoolField({
  label,
  value,
  defaults,
  testID,
  onCommit
}: {
  label: string
  value: string[] | null
  defaults: readonly string[]
  testID: string
  onCommit: (pool: string[] | null) => void
}) {
  const st = useStyles()
  const effective = value ?? defaults
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    if (draft == null) return
    setDraft(null)
    const pool = normalizeDelayPhrasePool(draft.split('\n'))
    const next = !pool || poolText(pool) === poolText(defaults) ? null : pool
    if (poolText(next ?? defaults) !== poolText(effective)) onCommit(next)
  }
  return (
    <View style={{ gap: 4 }}>
      <View style={st.poolHead}>
        <Text style={st.poolLabel}>{label}</Text>
        {value ? (
          <TextButton
            title="Restaurar padrão"
            onPress={() => {
              setDraft(null)
              onCommit(null)
            }}
            testID={`${testID}-reset`}
          />
        ) : null}
      </View>
      <Multiline
        value={draft ?? poolText(effective)}
        onChangeText={setDraft}
        onBlur={commit}
        minHeight={64}
        testID={testID}
      />
    </View>
  )
}

export function DelayPhrasesSettings({
  value,
  onChange
}: {
  value: VoiceDelayPhrases | null | undefined
  onChange: (next: VoiceDelayPhrases) => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const dp = value ?? DEFAULT_DELAY_PHRASES
  const [open, setOpen] = useState(false)
  const set = (patch: Partial<VoiceDelayPhrases>) => onChange({ ...dp, ...patch })
  return (
    <View style={{ gap: spacing.sm }} testID="voice-call-delay-phrases">
      <Group>
        <ToggleRow
          title="Frases de espera"
          help={`“Só mais um instante…” quando a resposta demora; “Obrigado por aguardar.” antes da resposta que demorou.\n\n“Manter viva”: a cada “Manter viva após” de silêncio sem a resposta — com a ferramenta rodando ou com o modelo pensando de novo depois dela —, no máximo ${KEEPALIVE_MAX_PER_TURN} por turno. “Obrigado por aguardar”: só depois de uma “manter viva”; fica pronto na hora (clipe de “Gerar clipes” ou sintetizado enquanto você espera) — a resposta nunca espera por ele.\n\nNunca enquanto você fala (um ruído só pausa), depois de um barge-in, da despedida ou com uma aprovação/pergunta esperando você. Não entram no histórico; os caracteres sintetizados contam no custo da voz.`}
          value={dp.enabled}
          onChange={(enabled) => set({ enabled })}
          testID="voice-call-delay"
        />
        {dp.enabled ? (
          <NumberField
            key="keepalive"
            label="Manter viva após (silêncio)"
            value={dp.keepAliveAfterMs}
            onChange={(n) => set({ keepAliveAfterMs: n ?? DEFAULT_DELAY_PHRASES.keepAliveAfterMs })}
            min={DELAY_PHRASE_MS_RANGE.min}
            max={DELAY_PHRASE_MS_RANGE.max}
            suffix="ms"
            placeholder={String(DEFAULT_DELAY_PHRASES.keepAliveAfterMs)}
            help={`Silêncio desde o fim da última fala (preâmbulo, frase de ferramenta, a “manter viva” anterior — ou o envio da sua fala) até a próxima “manter viva”; é também o espaço entre duas delas. Padrão ${seconds(DEFAULT_DELAY_PHRASES.keepAliveAfterMs)} s.`}
            testID="voice-call-keepalive-after"
          />
        ) : null}
        {dp.enabled ? (
          <NumberField
            key="thanks"
            label="Agradecer se a última frase foi há mais de"
            value={dp.thanksAfterMs}
            onChange={(n) => set({ thanksAfterMs: n ?? DEFAULT_DELAY_PHRASES.thanksAfterMs })}
            min={THANKS_AFTER_MS_RANGE.min}
            max={THANKS_AFTER_MS_RANGE.max}
            suffix="ms"
            placeholder={String(DEFAULT_DELAY_PHRASES.thanksAfterMs)}
            help={`“Obrigado por aguardar” antes da resposta só se a última frase de espera terminou há mais que isto (a resposta logo depois do “só mais um instante” dispensa o agradecimento). Padrão ${seconds(DEFAULT_DELAY_PHRASES.thanksAfterMs)} s.`}
            testID="voice-call-thanks-after"
          />
        ) : null}
      </Group>
      {dp.enabled ? (
        <>
          <Pressable
            onPress={() => setOpen((o) => !o)}
            style={st.expand}
            accessibilityRole="button"
            testID="voice-call-delay-pools-edit"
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
            <View style={st.pools} testID="voice-call-delay-pools">
              <PoolField
                label="Manter viva — pensando"
                value={dp.keepAlivePool}
                defaults={DEFAULT_KEEPALIVE_POOL}
                testID="voice-call-keepalive-pool"
                onCommit={(keepAlivePool) => set({ keepAlivePool })}
              />
              <PoolField
                label="Manter viva — ferramenta rodando"
                value={dp.keepAliveToolPool}
                defaults={DEFAULT_KEEPALIVE_TOOL_POOL}
                testID="voice-call-keepalive-tool-pool"
                onCommit={(keepAliveToolPool) => set({ keepAliveToolPool })}
              />
              <PoolField
                label="Obrigado por aguardar"
                value={dp.thanksPool}
                defaults={DEFAULT_THANKS_POOL}
                testID="voice-call-thanks-pool"
                onCommit={(thanksPool) => set({ thanksPool })}
              />
            </View>
          ) : null}
        </>
      ) : null}
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  // rótulo do texto longo (= FieldLabel: 13/500 subtle)
  poolHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 28 },
  poolLabel: { flex: 1, color: c.subtle, fontSize: 13, fontWeight: '500', marginLeft: 4 },
  pools: { gap: spacing.lg },
  expand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: spacing.sm,
    marginLeft: 4,
    alignSelf: 'flex-start'
  },
  expandText: { color: c.muted, fontSize: 15, fontWeight: '500' }
}))
