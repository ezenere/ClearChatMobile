// Configurações → Pesquisa na web (= desktop): buscadores do web_search em ordem de prioridade (o
// primeiro habilitado responde; se falhar, a mesma pesquisa passa ao próximo), liga/desliga, ↑/↓,
// chave de API mascarada (sem chave o buscador com API fica desligado), resultados por pesquisa,
// profundidade do Tavily e o intervalo mínimo entre pesquisas. Settings `webSearchEngines`,
// `webSearchApiKeys` e `webSearchMinIntervalSec` (sincronizados). Tela com FLAG_SECURE (chaves).
// A página tem a lista (ordem e liga/desliga) e o intervalo; a chave, os resultados e a profundidade
// de cada buscador com API ficam na página dele (Pesquisa na web → <buscador>).
import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { Fragment, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import {
  ENGINE_META,
  isApiEngine,
  moveEngine,
  SEARCH_INTERVAL_DEFAULT_S,
  SEARCH_INTERVAL_MAX_S,
  SEARCH_RESULTS_MAX,
  SEARCH_RESULTS_MIN,
  type ApiEngineId,
  type EngineConfig,
  type SearchEngineId
} from '@shared/webSearchSettings'
import { describeError } from '@/account/errors'
import type { EngineState } from '@/settings/records'
import { readAt, settings, useSettingsVersion } from '@/settings/react'
import { NumberField, Segmented } from '@/settings/ui'
import { treeHref } from '@/settings/tree/TreePage'
import { Chip, HelpButton } from '@/ui/Help'
import { Button, TextButton } from '@/ui/Button'
import { Banner, Card } from '@/ui/Card'
import { Group, GroupDivider, GroupRow } from '@/settings/config/common'
import { Switch } from '@/ui/Switch'
import { useSecureScreen } from '@/ui/secure'
import { TextField } from '@/ui/TextField'
import { useToast } from '@/ui/Toast'
import { makeStyles, spacing, useTheme } from '@/ui/theme'

const toConfig = (e: EngineState): EngineConfig => ({
  id: e.id,
  enabled: e.enabled,
  options: e.options
})

export const WEB_HELP =
  'O web_search usa o primeiro buscador habilitado da lista. Se ele falhar (sem chave, cota, captcha, rede ou resposta vazia), a mesma pesquisa passa para o próximo — os resultados nunca se misturam. Vale para todos os seus dispositivos.'

export type WebPart = { kind: 'page' } | { kind: 'engine'; id: ApiEngineId }

export function WebSections({ part }: { part: WebPart }) {
  useSecureScreen()
  const st = useStyles()
  const { colors } = useTheme()
  const router = useRouter()
  const toast = useToast()
  const version = useSettingsVersion()
  const { engines, interval } = readAt(version, () => ({
    engines: settings.engines(),
    interval: settings.searchInterval()
  }))
  const [error, setError] = useState<string | null>(null)
  const [keyFor, setKeyFor] = useState<SearchEngineId | null>(null)

  const save = (next: EngineConfig[]) => {
    try {
      settings.setEngines(next)
      setError(null)
    } catch (e) {
      setError(describeError(e))
    }
  }
  const patch = (id: SearchEngineId, p: Partial<EngineConfig>) =>
    save(engines.map((e) => (e.id === id ? { ...toConfig(e), ...p } : toConfig(e))))
  const move = (from: number, to: number) => save(moveEngine(engines.map(toConfig), from, to))
  const firstEnabled = engines.find((e) => e.enabled && !e.desktopOnly)?.id

  const engine = part.kind === 'engine' ? engines.find((e) => e.id === part.id) : undefined
  if (part.kind === 'engine')
    return (
      <>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        {engine ? (
          <View style={{ gap: spacing.md }} testID={`engine-page-${engine.id}`}>
            {keyFor === engine.id ? (
              // a chave: campo solto na página (TextField padrão), fora do grupo
              <KeyEditor
                id={engine.id}
                hasKey={engine.hasKey}
                onClose={() => setKeyFor(null)}
                onSaved={(msg) => toast(msg)}
              />
            ) : null}
            <Card padded={false}>
              {keyFor !== engine.id ? (
                <>
                  <GroupRow>
                    {engine.keyMask || engine.hasKey ? (
                      <View style={st.keyLine}>
                        <Ionicons name="key-outline" size={18} color={colors.success} />
                        <Text style={[st.keyText, st.mono]} testID={`engine-key-${engine.id}`}>
                          {engine.keyMask ?? '••••'}
                        </Text>
                        <TextButton
                          title="Trocar"
                          onPress={() => setKeyFor(engine.id)}
                          testID={`engine-setkey-${engine.id}`}
                        />
                      </View>
                    ) : (
                      // sem chave: o aviso é o botão
                      <Button
                        title="Sem chave · Informar"
                        variant="warning"
                        size="sm"
                        full={false}
                        onPress={() => setKeyFor(engine.id)}
                        testID={`engine-setkey-${engine.id}`}
                      />
                    )}
                  </GroupRow>
                  <GroupDivider />
                </>
              ) : null}
              <GroupRow>
                <NumberField
                  label="Resultados por pesquisa"
                  value={engine.options.maxResults}
                  min={SEARCH_RESULTS_MIN}
                  max={SEARCH_RESULTS_MAX}
                  onChange={(v) =>
                    patch(engine.id, { options: { ...engine.options, maxResults: v ?? undefined } })
                  }
                  testID={`engine-results-${engine.id}`}
                />
              </GroupRow>
              {engine.id === 'tavily' ? (
                <>
                  <GroupDivider />
                  <GroupRow stack>
                    <Segmented
                      options={[
                        { value: 'basic', label: 'Básica' },
                        { value: 'advanced', label: 'Avançada' }
                      ]}
                      value={engine.options.depth ?? 'advanced'}
                      onChange={(depth) =>
                        patch(engine.id, { options: { ...engine.options, depth } })
                      }
                      testID="engine-depth"
                    />
                  </GroupRow>
                </>
              ) : null}
            </Card>
          </View>
        ) : null}
      </>
    )

  return (
    <>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <Card padded={false}>
        {engines.map((e, i) => {
          const meta = ENGINE_META[e.id]
          const canEnable = !meta.needsKey || e.hasKey
          return (
            <Fragment key={e.id}>
              {i ? <GroupDivider /> : null}
              <View style={st.engine} testID={`engine-${e.id}`}>
                <View style={st.engineTop}>
                  <View style={st.order}>
                    <Pressable
                      onPress={() => move(i, i - 1)}
                      disabled={i === 0}
                      hitSlop={6}
                      accessibilityLabel={`Subir ${meta.label}`}
                      testID={`engine-up-${e.id}`}
                    >
                      <Ionicons
                        name="chevron-up"
                        size={18}
                        color={i === 0 ? colors.faint : colors.muted}
                      />
                    </Pressable>
                    <Pressable
                      onPress={() => move(i, i + 1)}
                      disabled={i === engines.length - 1}
                      hitSlop={6}
                      accessibilityLabel={`Descer ${meta.label}`}
                      testID={`engine-down-${e.id}`}
                    >
                      <Ionicons
                        name="chevron-down"
                        size={18}
                        color={i === engines.length - 1 ? colors.faint : colors.muted}
                      />
                    </Pressable>
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={st.titleLine}>
                      <Text style={st.name}>{meta.label}</Text>
                      <HelpButton title={meta.label} testID={`engine-help-${e.id}`}>
                        {meta.description}
                      </HelpButton>
                      {e.id === firstEnabled ? (
                        <Chip label="principal" tone="accent" testID={`engine-primary-${e.id}`} />
                      ) : null}
                      {e.desktopOnly ? (
                        <Chip
                          label="só no computador"
                          detail="O celular pula este buscador."
                          testID={`engine-desktop-${e.id}`}
                        />
                      ) : null}
                    </View>
                  </View>
                  <Switch
                    value={e.enabled}
                    disabled={!canEnable}
                    onValueChange={(v) => patch(e.id, { enabled: v })}
                    accessibilityLabel={`Habilitar ${meta.label}`}
                    testID={`engine-toggle-${e.id}`}
                  />
                </View>
                {isApiEngine(e.id) ? (
                  <Pressable
                    onPress={() => router.push(treeHref('/settings', ['web', e.id]))}
                    style={({ pressed }) => [st.extra, st.link, pressed && { opacity: 0.6 }]}
                    accessibilityRole="button"
                    accessibilityLabel={`Ajustes de ${meta.label}`}
                    testID={`engine-open-${e.id}`}
                  >
                    <Ionicons
                      name="key-outline"
                      size={16}
                      color={e.keyMask || e.hasKey ? colors.success : colors.warning}
                    />
                    <Text style={st.keyText} numberOfLines={1}>
                      {[
                        e.keyMask || e.hasKey ? (e.keyMask ?? '••••') : 'Sem chave · Informar',
                        e.options.maxResults ? `${e.options.maxResults} resultados` : null,
                        e.id === 'tavily'
                          ? e.options.depth === 'basic'
                            ? 'básica'
                            : 'avançada'
                          : null
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                    <Ionicons name="chevron-forward" size={18} color={colors.faint} />
                  </Pressable>
                ) : null}
              </View>
            </Fragment>
          )
        })}
      </Card>
      {!engines.some((e) => e.enabled && !e.desktopOnly) ? (
        <Banner tone="warning">Nenhum buscador habilitado aqui — o web_search vai falhar.</Banner>
      ) : null}

      <Group>
        <NumberField
          label="Intervalo mínimo entre pesquisas"
          value={interval}
          min={0}
          max={SEARCH_INTERVAL_MAX_S}
          int={false}
          suffix="s"
          placeholder={String(SEARCH_INTERVAL_DEFAULT_S)}
          onChange={(v) => settings.setSearchInterval(v ?? SEARCH_INTERVAL_DEFAULT_S)}
          help="Espera entre uma pesquisa e a próxima (evita captcha e limite de uso)."
          testID="web-interval"
        />
      </Group>
    </>
  )
}

/**
 * Chave no lugar (não num diálogo: o Modal do Android é outra janela e não herda o FLAG_SECURE).
 */
function KeyEditor({
  id,
  hasKey,
  onClose,
  onSaved
}: {
  id: SearchEngineId
  hasKey: boolean
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const meta = ENGINE_META[id]
  const [key, setKey] = useState('')
  const [error, setError] = useState<string | null>(null)
  const apply = (value: string | null) => {
    try {
      settings.setEngineKey(id, value)
      onSaved(value ? `Chave do ${meta.label} salva` : `Chave do ${meta.label} removida`)
      onClose()
    } catch (e) {
      setError(describeError(e))
    }
  }
  return (
    <View style={{ gap: spacing.sm }}>
      <TextField
        testID="engine-key-input"
        value={key}
        onChangeText={(v) => {
          setKey(v)
          setError(null)
        }}
        secure
        mono
        icon="key-outline"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        autoFocus
        placeholder={meta.keyHint}
        error={error}
        hint={hasKey ? 'A chave atual fica até você salvar outra.' : meta.site}
      />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button
          title="Cancelar"
          variant="secondary"
          size="sm"
          full={false}
          style={{ flex: 1 }}
          onPress={onClose}
        />
        <Button
          title="Salvar chave"
          size="sm"
          full={false}
          style={{ flex: 1 }}
          disabled={!key.trim()}
          onPress={() => apply(key)}
          testID="engine-key-save"
        />
      </View>
      {hasKey ? (
        <TextButton
          title="Remover a chave (desliga o buscador)"
          tone="danger"
          onPress={() => apply(null)}
          testID="engine-key-remove"
        />
      ) : null}
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  engine: {
    paddingLeft: spacing.md,
    paddingRight: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.sm,
    minHeight: 56
  },
  engineTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  order: { gap: 2 },
  titleLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  name: { color: c.fg, fontSize: 16 },
  extra: { paddingLeft: 30, gap: 4 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 2 },
  keyLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  keyText: { flex: 1, color: c.subtle, fontSize: 14 },
  // mono só na chave mascarada (o que se confere/copia)
  mono: { fontFamily: 'monospace', color: c.fg }
}))
