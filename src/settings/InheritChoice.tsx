// Grupo de opções com herança (persona/chat) — o desenho do `InheritChoice` do desktop
// (components/ui/InheritChoice.tsx, o de `ChatApprovalSection`): só as opções REAIS, com ★ na opção
// igual ao valor herdado (da persona ou do padrão global). Sem override a ★ aparece selecionada;
// tocar na ★ remove o override (segue herdando); outra opção fixa o valor neste nível. Nunca uma
// opção "Padrão"/"herdar" separada duplicando o padrão. Regra pura em `inherit.ts`.
// Visual: o segmentado de Configurações (`Segmented` de ./ui — trilho `hover`, sem borda).
import Ionicons from '@expo/vector-icons/Ionicons'
import { Pressable, Text, View } from 'react-native'
import { Chip } from '@/ui/Help'
import { makeStyles, radius, useTheme } from '@/ui/theme'
import { inheritPick, inheritShown, inheritValueKey } from './inherit'

export interface InheritOption<T> {
  value: T
  label: string
}

export function InheritChoice<T extends string | boolean>({
  label,
  options,
  value,
  inherited,
  inheritedFrom,
  onChange,
  testID
}: {
  /** Nome acessível do grupo. */
  label: string
  options: readonly InheritOption<T>[]
  /** Override deste nível; null = herda. */
  value: T | null | undefined
  /** Valor herdado (persona/global) — a opção dele ganha ★. */
  inherited: T
  /** De onde vem o herdado ("Padrão da persona X" / "Padrão global") — leitor de tela e legenda. */
  inheritedFrom: string
  /** null = volta a herdar (tocou na ★); senão o valor explícito. */
  onChange: (v: T | null) => void
  testID?: string
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const shown = inheritShown(value ?? null, inherited)
  return (
    <View>
      <View
        style={st.seg}
        testID={testID}
        accessibilityRole="radiogroup"
        accessibilityLabel={label}
        accessibilityHint={
          value == null ? `Segue o ${inheritedFrom.replace(/^Padrão/, 'padrão')}` : undefined
        }
      >
        {options.map((o) => {
          const on = shown === o.value
          const star = inherited === o.value
          const key = inheritValueKey(o.value)
          return (
            <Pressable
              key={key}
              onPress={() => onChange(inheritPick(o.value, inherited))}
              style={[st.item, on && st.on]}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={star ? `${o.label} (★ ${inheritedFrom})` : o.label}
              testID={testID ? `${testID}-${key}${star ? '-star' : ''}` : undefined}
            >
              <Text style={[st.text, on && st.textOn]} numberOfLines={1}>
                {o.label}
              </Text>
              {star ? (
                <Ionicons
                  name="star"
                  size={11}
                  color={on ? colors.accentStrong : colors.faint}
                  style={st.star}
                />
              ) : null}
            </Pressable>
          )
        })}
      </View>
      {/* de onde vem o ★ (fato curto); fixado → o jeito de voltar a seguir, ao tocar */}
      <View style={st.source}>
        {value == null ? (
          <Chip label={`★ ${inheritedFrom}`} testID={testID ? `${testID}-source` : undefined} />
        ) : (
          <Chip
            label="fixado aqui"
            tone="accent"
            detail={`Toque na ★ para seguir o ${inheritedFrom.replace(/^Padrão/, 'padrão')}.`}
            testID={testID ? `${testID}-source` : undefined}
          />
        )}
      </View>
    </View>
  )
}

const useStyles = makeStyles((c, t) => ({
  seg: {
    flexDirection: 'row',
    borderRadius: radius.md,
    backgroundColor: c.hover,
    padding: 3,
    gap: 3
  },
  item: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 34,
    paddingVertical: 6,
    paddingHorizontal: 4,
    borderRadius: 9
  },
  // selecionado = o do `Segmented` (escuro: `active`; claro: `surface` com sombra leve)
  on:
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
  text: { color: c.muted, fontSize: 14, fontWeight: '500', flexShrink: 1 },
  textOn: { color: c.fg },
  star: { marginLeft: 4 },
  source: { flexDirection: 'row', marginTop: 6 }
}))
