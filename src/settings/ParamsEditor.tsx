// Parâmetros que o modelo aceita (@shared/modelParams: `paramRules`) — Novo chat, personas e as
// configurações do chat. Vazio = padrão do provedor (o parâmetro não vai na request). No chat que
// herda a persona (1.10.0) cada linha ganha a marca de próprio (`wrap`) e, no raciocínio, a ★ marca
// o nível herdado — tocar nela volta a herdar (sem opção "herdar" duplicada).
import Ionicons from '@expo/vector-icons/Ionicons'
import { Fragment, type ReactNode } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import { EFFORT_ORDER, PARAM_KEYS, paramRules, type ParamKey } from '@shared/modelParams'
import { providerKind } from '@shared/providerKinds'
import type { ChatParams, ModelInfo, Provider, ReasoningEffort } from '@shared/types'
import { Chip } from '@/ui/Help'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'
import { Group } from './config/common'

const PARAM_UI: Record<
  Exclude<ParamKey, 'reasoning_effort'>,
  { label: string; min: number; max: number; int?: boolean }
> = {
  temperature: { label: 'Temperature', min: 0, max: 2 },
  top_p: { label: 'Top P', min: 0, max: 1 },
  top_k: { label: 'Top K', min: 0, max: 500, int: true },
  max_tokens: { label: 'Máx. de tokens', min: 1, max: 1_000_000, int: true },
  frequency_penalty: { label: 'Frequency penalty', min: -2, max: 2 },
  presence_penalty: { label: 'Presence penalty', min: -2, max: 2 },
  repetition_penalty: { label: 'Repetition penalty', min: 0, max: 2 },
  seed: { label: 'Seed', min: 0, max: 2 ** 31, int: true }
}

export const EFFORT_LABEL: Partial<Record<ReasoningEffort, string>> = {
  none: 'nenhum',
  minimal: 'mínimo',
  low: 'baixo',
  medium: 'médio',
  high: 'alto',
  xhigh: 'muito alto',
  max: 'máximo'
}

/** Parâmetros + raciocínio do modelo. `onParam(k, undefined)` = voltar ao padrão. */
export function ParamsEditor({
  provider,
  model,
  info,
  params,
  onParam,
  wrap,
  inheritedEffort
}: {
  provider: Provider
  model: string
  info: ModelInfo | null
  params: ChatParams
  onParam: (k: ParamKey, v: number | string | undefined) => void
  /** Envolve a linha de cada parâmetro (a marca de próprio do chat). */
  wrap?: (k: ParamKey, row: ReactNode) => ReactNode
  /**
   * Raciocínio herdado da persona: a ★ vai no nível herdado; com o valor próprio, tocar na ★ volta
   * a herdar (`revert`).
   */
  inheritedEffort?: { value: ReasoningEffort | undefined; own: boolean; revert: () => void }
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const rules = paramRules({ kind: providerKind(provider), model, info })
  const wrapped = (k: ParamKey, row: ReactNode): ReactNode => (
    <Fragment key={k}>{wrap ? wrap(k, row) : row}</Fragment>
  )
  const levels = rules.effort
    ? [undefined, ...EFFORT_ORDER.filter((e) => rules.effort!.levels.includes(e))]
    : []
  // escolha curta (até 4) = segmentado; mais que isso = pílulas que quebram linha
  const seg = levels.length <= 4
  const hidden = PARAM_KEYS.filter((k) => !rules.supported.includes(k))
  return (
    <View style={st.box}>
      <Group>
        {PARAM_KEYS.filter((k) => k !== 'reasoning_effort' && rules.supported.includes(k)).map(
          (k) => {
            const ui = PARAM_UI[k as Exclude<ParamKey, 'reasoning_effort'>]
            const v = params[k] as number | undefined
            return wrapped(
              k,
              <View style={st.paramRow}>
                <Text style={st.paramLabel}>{ui.label}</Text>
                <TextInput
                  testID={`param-${k}`}
                  value={v === undefined ? '' : String(v)}
                  placeholder="padrão"
                  placeholderTextColor={colors.faint}
                  keyboardType="decimal-pad"
                  onChangeText={(t) => {
                    const n = Number(t.replace(',', '.'))
                    if (!t.trim()) onParam(k, undefined)
                    else if (Number.isFinite(n))
                      onParam(k, Math.min(ui.max, Math.max(ui.min, ui.int ? Math.round(n) : n)))
                  }}
                  style={st.paramInput}
                />
              </View>
            )
          }
        )}
        {rules.effort
          ? wrapped(
              'reasoning_effort',
              <View style={st.effort}>
                <Text style={st.paramLabel}>Raciocínio</Text>
                <View style={seg ? st.seg : st.pills}>
                  {levels.map((e) => {
                    const on = params.reasoning_effort === e
                    const star = !!inheritedEffort && inheritedEffort.value === e
                    return (
                      <Pressable
                        key={e ?? 'padrao'}
                        onPress={() =>
                          star && inheritedEffort.own
                            ? inheritedEffort.revert()
                            : onParam('reasoning_effort', e)
                        }
                        style={({ pressed }) =>
                          seg
                            ? [st.segItem, on && st.segOn]
                            : [st.pill, pressed && !on && st.pillPressed, on && st.pillOn]
                        }
                        accessibilityLabel={`${e ? (EFFORT_LABEL[e] ?? e) : 'padrão'}${star ? ' (★ herdado da persona)' : ''}`}
                        testID={`effort-${e ?? 'padrao'}${star ? '-star' : ''}`}
                      >
                        <Text
                          style={[st.optText, on && (seg ? st.segTextOn : st.pillTextOn)]}
                          numberOfLines={1}
                        >
                          {e ? (EFFORT_LABEL[e] ?? e) : 'padrão'}
                        </Text>
                        {star ? (
                          <Ionicons
                            name="star"
                            size={11}
                            color={on ? colors.accentStrong : colors.faint}
                          />
                        ) : null}
                      </Pressable>
                    )
                  })}
                </View>
              </View>
            )
          : null}
      </Group>
      {hidden.length ? (
        <View style={st.hidden}>
          <Chip
            label={`${hidden.length} ocultos`}
            detail={`O modelo não aceita: ${hidden.join(', ')} — esses não vão na request.`}
            testID="params-hidden"
          />
        </View>
      ) : null}
    </View>
  )
}

/** Patch de um parâmetro sobre os atuais (undefined/vazio = remove). */
export function withParam(p: ChatParams, k: ParamKey, v: number | string | undefined): ChatParams {
  const next = { ...p } as Record<string, unknown>
  if (v === undefined || v === '') delete next[k]
  else next[k] = v
  return next as ChatParams
}

const useStyles = makeStyles((c, t) => ({
  box: { gap: spacing.md },
  hidden: { flexDirection: 'row', marginLeft: 4 },
  // um parâmetro = linha de grupo com o número à direita (= NumberField: `hover`, sem borda)
  paramRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  paramLabel: { flex: 1, color: c.fg, fontSize: 16 },
  paramInput: {
    width: 104,
    minHeight: 40,
    color: c.fg,
    fontSize: 15,
    textAlign: 'right',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: c.hover
  },
  effort: { gap: spacing.sm, paddingVertical: spacing.sm },
  optText: { color: c.muted, fontSize: 14, fontWeight: '500', flexShrink: 1 },
  // até 4 níveis: o segmentado de Configurações
  seg: {
    flexDirection: 'row',
    borderRadius: radius.md,
    backgroundColor: c.hover,
    padding: 3,
    gap: 3
  },
  segItem: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 34,
    paddingHorizontal: 4,
    borderRadius: 9
  },
  segOn:
    t.scheme === 'dark'
      ? { backgroundColor: c.active }
      : {
          backgroundColor: c.surface,
          shadowColor: '#000',
          shadowOpacity: 0.08,
          shadowRadius: 3,
          shadowOffset: { width: 0, height: 1 },
          elevation: 1
        },
  segTextOn: { color: c.fg },
  // mais níveis: pílulas de 36 (`hover`; marcada `accentSoft` + `accentStrong`), sem borda
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    backgroundColor: c.hover
  },
  pillPressed: { backgroundColor: c.active },
  pillOn: { backgroundColor: c.accentSoft },
  pillTextOn: { color: c.accentStrong }
}))
