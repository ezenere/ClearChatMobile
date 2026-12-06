// Configurações → Novos chats (= desktop): persona padrão do Novo chat, modelo padrão (o par
// provedor + modelo), system prompt padrão, título automático (modelo, memórias, limite de tokens,
// prompt) e o limite de saída das ferramentas. Settings `defaultPresetId`, `defaultModel`,
// `defaultSystemPrompt`, `autoTitle` e `toolOutputSpillChars` (sincronizados). A pasta de
// trabalho padrão é do computador (§4.4) e não aparece aqui.
// Cada parte é uma subpágina de Configurações → Novos chats (árvore em `@/settings/global/tree`).
import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import {
  AUTO_TITLE_DEFAULTS,
  normalizeAutoTitleSettings,
  type AutoTitleSettings
} from '@shared/autoTitle'
import { DEFAULT_AUTO_TITLE_PROMPT, DEFAULT_SYSTEM_PROMPT } from '@shared/defaults'
import { clampSpillChars, LIMITS, TOOL_SPILL_SETTING } from '@shared/limits'
import { ChatAvatar } from '@/chat/ChatBits'
import { ModelField } from '@/settings/ModelPicker'
import { readAt, settings, useSettingsVersion } from '@/settings/react'
import { FieldLabel, Multiline, NumberField } from '@/settings/ui'
import { TextButton } from '@/ui/Button'
import { Card, ToggleRow } from '@/ui/Card'
import { Group, GroupDivider } from '@/settings/config/common'
import { makeStyles, spacing, useTheme } from '@/ui/theme'

export function readDefaults() {
  const def = settings.setting<{ providerId?: string | null; model?: string | null }>(
    'defaultModel'
  )
  return {
    providers: settings.providers(),
    presets: settings.presets(),
    defaultPresetId: settings.setting<string>('defaultPresetId') ?? null,
    defaultModel:
      def?.providerId && def?.model ? { providerId: def.providerId, model: def.model } : null,
    prompt: settings.setting<string>('defaultSystemPrompt') ?? DEFAULT_SYSTEM_PROMPT,
    autoTitle: normalizeAutoTitleSettings(settings.setting('autoTitle')),
    spill: clampSpillChars(settings.setting(TOOL_SPILL_SETTING))
  }
}

/**
 * Texto longo salvo ao sair do campo e ao sair da página (voltar com o teclado aberto nem sempre
 * tira o foco); muda de fora (outro dispositivo) → acompanha.
 */
function useDraft(
  value: string,
  save: (v: string) => void
): [string, (v: string) => void, () => void] {
  const [text, setText] = useState(value)
  const [seen, setSeen] = useState(value)
  const latest = useRef({ text, value, save })
  if (value !== seen) {
    setSeen(value)
    setText(value)
  }
  useEffect(() => {
    latest.current = { text, value, save }
  })
  const commit = useCallback(() => {
    const l = latest.current
    if (l.text !== l.value) l.save(l.text)
  }, [])
  useEffect(() => commit, [commit])
  return [text, setText, commit]
}

export const DEFAULTS_HELP =
  'Os padrões desta página valem para os campos que a persona não define (a persona “Padrão” não define nenhum) e quando não há persona.\n\nPersonas que não definem um campo usam estes padrões — e os chats delas também, ao vivo: mudar aqui muda esses chats (menos os campos que um chat mudou para si).'

export const AUTO_TITLE_HELP =
  'Uma chamada separada, quando um chat novo recebe a primeira mensagem digitada — fora do histórico e sem atrasar o turno. O prompt abaixo vai ao modelo exatamente como está escrito.'

export type DefaultsPart = 'persona' | 'model' | 'prompt' | 'title' | 'spill'

export function DefaultsSections({ part }: { part: DefaultsPart }) {
  const st = useStyles()
  const { colors } = useTheme()
  const version = useSettingsVersion()
  const d = readAt(version, readDefaults)
  const setAutoTitle = (p: Partial<AutoTitleSettings>) =>
    settings.setSetting('autoTitle', normalizeAutoTitleSettings({ ...d.autoTitle, ...p }))
  const [prompt, setPrompt, commitPrompt] = useDraft(d.prompt, (v) =>
    settings.setSetting('defaultSystemPrompt', v)
  )
  const [titlePrompt, setTitlePrompt, commitTitle] = useDraft(
    d.autoTitle.prompt ?? DEFAULT_AUTO_TITLE_PROMPT,
    (v) => setAutoTitle({ prompt: v.trim() && v !== DEFAULT_AUTO_TITLE_PROMPT ? v : null })
  )
  const defaultPresetValid = d.presets.some((p) => p.id === d.defaultPresetId)

  return (
    <>
      {part === 'persona' ? (
        <>
          <Card padded={false}>
            {[
              ...d.presets.map((p) => ({
                id: p.id,
                name: p.name,
                icon: p.icon,
                desc: p.description
              })),
              null
            ].map((p, i) => {
              const on = p ? p.id === d.defaultPresetId : !defaultPresetValid
              return (
                <Fragment key={p?.id ?? 'none'}>
                  {i ? <GroupDivider icon /> : null}
                  <Pressable
                    onPress={() => settings.setSetting('defaultPresetId', p?.id ?? null)}
                    style={({ pressed }) => [
                      st.option,
                      pressed && { backgroundColor: colors.hover }
                    ]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    testID={`default-preset-${p?.name ?? 'nenhuma'}`}
                  >
                    {p ? <ChatAvatar icon={p.icon} size={32} /> : <View style={{ width: 32 }} />}
                    <View style={{ flex: 1 }}>
                      <Text style={st.optTitle} numberOfLines={1}>
                        {p ? p.name : 'Nenhuma (só os padrões abaixo)'}
                      </Text>
                      {p?.desc ? (
                        <Text style={st.optSub} numberOfLines={1}>
                          {p.desc}
                        </Text>
                      ) : null}
                    </View>
                    <View style={[st.radio, on && st.radioOn]}>
                      {on ? <View style={st.radioDot} /> : null}
                    </View>
                  </Pressable>
                </Fragment>
              )
            })}
          </Card>
        </>
      ) : null}
      {part === 'model' ? (
        <>
          <ModelField
            providers={d.providers}
            value={d.defaultModel}
            onChange={(v) => settings.setSetting('defaultModel', v ? v : null)}
            placeholder="Não definido"
            noneLabel="Não definido"
            testID="default-model"
          />
        </>
      ) : null}
      {part === 'prompt' ? (
        <>
          <FieldLabel
            right={
              prompt !== DEFAULT_SYSTEM_PROMPT ? (
                <TextButton
                  title="Restaurar padrão"
                  icon="refresh-outline"
                  onPress={() => {
                    setPrompt(DEFAULT_SYSTEM_PROMPT)
                    settings.setSetting('defaultSystemPrompt', DEFAULT_SYSTEM_PROMPT)
                  }}
                />
              ) : undefined
            }
          >
            System prompt padrão
          </FieldLabel>
          <Multiline
            testID="default-system-prompt"
            value={prompt}
            onChangeText={setPrompt}
            onBlur={commitPrompt}
            minHeight={120}
          />
        </>
      ) : null}
      {part === 'title' ? (
        <>
          <ModelField
            providers={d.providers}
            value={
              d.autoTitle.providerId
                ? { providerId: d.autoTitle.providerId, model: d.autoTitle.model }
                : null
            }
            onChange={(v) =>
              setAutoTitle({ providerId: v?.providerId ?? null, model: v?.model ?? null })
            }
            placeholder="Nenhum (desligado)"
            noneLabel="Nenhum (desligado)"
            testID="auto-title-model"
          />
          <Group>
            <ToggleRow
              title="Usar as memórias"
              help="Manda um índice compacto das memórias ativas do chat junto com a 1ª mensagem."
              value={d.autoTitle.useMemory}
              onChange={(useMemory) => setAutoTitle({ useMemory })}
              testID="auto-title-memory"
            />
            <NumberField
              label="Limite de tokens"
              value={d.autoTitle.maxTokens}
              min={AUTO_TITLE_DEFAULTS.minMaxTokens}
              max={AUTO_TITLE_DEFAULTS.maxMaxTokens}
              onChange={(v) => setAutoTitle({ maxTokens: v ?? AUTO_TITLE_DEFAULTS.maxTokens })}
              testID="auto-title-tokens"
            />
          </Group>
          <FieldLabel
            right={
              d.autoTitle.prompt ? (
                <TextButton
                  title="Restaurar padrão"
                  icon="refresh-outline"
                  onPress={() => {
                    setTitlePrompt(DEFAULT_AUTO_TITLE_PROMPT)
                    setAutoTitle({ prompt: null })
                  }}
                />
              ) : undefined
            }
          >
            Prompt de geração do título
          </FieldLabel>
          <Multiline
            testID="auto-title-prompt"
            value={titlePrompt}
            onChangeText={setTitlePrompt}
            onBlur={commitTitle}
            minHeight={110}
          />
        </>
      ) : null}
      {part === 'spill' ? (
        <>
          <NumberField
            label="Saída grande vai para arquivo acima de"
            value={d.spill}
            min={LIMITS.spillThresholdMin}
            max={LIMITS.spillThresholdMax}
            suffix="car."
            onChange={(v) => settings.setSetting(TOOL_SPILL_SETTING, v ?? null)}
            help="No computador, saídas de ferramentas maiores que isso são guardadas em arquivo e o modelo recebe um trecho. No celular as saídas são cortadas no limite do chat."
            testID="tool-spill"
          />
        </>
      ) : null}
    </>
  )
}

const useStyles = makeStyles((c) => ({
  // escolha da persona padrão: linhas de grupo (avatar, título 16, descrição 14 subtle, rádio)
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    minHeight: 56
  },
  optTitle: { color: c.fg, fontSize: 16 },
  optSub: { color: c.subtle, fontSize: 14 },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: c.borderStrong,
    alignItems: 'center',
    justifyContent: 'center'
  },
  radioOn: { borderColor: c.accent },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: c.accent }
}))
