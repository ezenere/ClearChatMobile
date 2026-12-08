// Topo da conversa enquanto as mensagens anteriores chegam (protocolo 1.22.0 — §23.5 passo 2, §7.3
// "Mais novas primeiro"): "Carregando as mensagens anteriores…" e, se o segundo plano parou, o aviso
// com "Tentar de novo". É o `ListHeaderComponent` da lista com ALTURA FIXA enquanto a lista existe:
// o cabeçalho fica acima de todas as linhas, e mudar a altura dele moveria a tela (nem a correção de
// posição do FlashList nem a âncora da janela o contam). Por isso, terminado o histórico, ele fica em
// branco (mesma altura) até a lista ser montada de novo; e com a janela longe do topo (linhas acima
// ainda não montadas) também fica em branco.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useMemo, useState, type ReactElement } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { makeStyles, spacing, useTheme } from '@/ui/theme'

/** Altura do cabeçalho (fixa: ver o topo do arquivo). */
export const OLDER_HEADER_HEIGHT = 44

export type OlderState = 'loading' | 'error' | 'blank'

export function OlderHeader({
  state,
  error,
  onRetry
}: {
  state: OlderState
  error?: string | null
  onRetry?: () => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  return (
    <View style={st.root} testID={`older-header-${state}`}>
      {state === 'loading' ? (
        <>
          <ActivityIndicator size={14} color={colors.subtle} />
          <Text style={st.text} numberOfLines={1}>
            Carregando as mensagens anteriores…
          </Text>
        </>
      ) : state === 'error' ? (
        <>
          <Ionicons name="cloud-offline-outline" size={16} color={colors.warning} />
          <Text style={st.text} numberOfLines={1}>
            {error ? `Anteriores: ${error}` : 'Não deu para carregar as anteriores.'}
          </Text>
          {onRetry ? (
            <Pressable onPress={onRetry} hitSlop={8} testID="older-retry">
              <Text style={st.link}>Tentar de novo</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
    </View>
  )
}

/**
 * O cabeçalho da lista da sessão `key`: existe (com a altura fixa) desde que a sessão apareceu
 * incompleta nesta montagem; `atTop` = a janela começa na 1ª linha (senão em branco). undefined = a
 * sessão abriu completa (sem cabeçalho, como antes).
 */
export function useOlderHeader(
  key: string,
  partial: boolean,
  atTop: boolean,
  error: string | null,
  onRetry: (() => void) | undefined
): ReactElement | undefined {
  const [on, setOn] = useState<string | null>(null)
  if (partial && key && on !== key) setOn(key)
  const state: OlderState = !partial || !atTop ? 'blank' : error ? 'error' : 'loading'
  return useMemo(
    () => (on === key ? <OlderHeader state={state} error={error} onRetry={onRetry} /> : undefined),
    [on, key, state, error, onRetry]
  )
}

const useStyles = makeStyles((c) => ({
  root: {
    height: OLDER_HEADER_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg
  },
  text: { flexShrink: 1, fontSize: 13, lineHeight: 18, color: c.subtle },
  link: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: c.accentStrong }
}))
