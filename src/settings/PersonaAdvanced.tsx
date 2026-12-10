// Partes "avançadas" do editor de persona (= desktop: SignatureSection, ContextSettingsSection e
// RootOptions do painel/persona): janela de contexto e compactação, assinatura do app (headers
// HTTP-Referer / X-Title), as opções que só valem no computador (raiz, sandbox) e o bloco de
// ambiente (celular e computador; o texto do celular aparece por inteiro).
// O diretório raiz da persona é local de cada dispositivo (§4.3.3/§4.4) — não aparece aqui.
// Também nas configurações do chat (herança ao vivo da persona, 1.10.0): `label` desenha os
// rótulos com a marca de campo próprio e, na assinatura, a ★ marca a herdada.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useState, type ReactNode } from 'react'
import { Text, View } from 'react-native'
import {
  APP_SIGNATURES,
  normalizeAppSignatureId,
  resolveAppSignatureHeaders
} from '@shared/appSignatures'
import { autoCompactThreshold } from '@shared/context'
import { DEFAULT_COMPACT_PROMPT, DEFAULT_COMPACT_THRESHOLD } from '@shared/defaults'
import type { ChatConfig } from '@shared/types'
import { environmentBlock } from '@/agent/request'
import { FieldLabel, Multiline, NumberField, Row } from '@/settings/ui'
import { Chip, Chips } from '@/ui/Help'
import { TextButton } from '@/ui/Button'
import { Card, ToggleRow } from '@/ui/Card'
import { Switch } from '@/ui/Switch'
import { TextField } from '@/ui/TextField'
import { font, makeStyles, radius, spacing, useTheme } from '@/ui/theme'
import { useSurface } from '@/ui/surface'
import { Group, GroupDivider } from './config/common'

type Patch = (p: Partial<ChatConfig>) => void
/** Rótulo de uma seção (`units` = as unidades da herança que ela cobre). */
export type LabelFn = (
  title: string,
  units: readonly string[],
  right?: ReactNode,
  /** Explicação da seção no (?) ao lado do rótulo. */
  help?: ReactNode
) => ReactNode
interface Props {
  cfg: Partial<ChatConfig>
  patch: Patch
  /** Rótulos (padrão: o FieldLabel simples). */
  label?: LabelFn
  /** "nesta persona" / "neste chat" (as notas). */
  where?: string
}

const plainLabel: LabelFn = (title, _units, right, help) => (
  <FieldLabel key={title} right={right} help={help}>
    {title}
  </FieldLabel>
)

/** O limite da automática (1.21.0) de uma config parcial (persona): sem sugestão, o padrão. */
const autoPctOf = (cfg: Partial<ChatConfig>): number =>
  Math.round(
    autoCompactThreshold({
      compactThreshold: cfg.compactThreshold ?? DEFAULT_COMPACT_THRESHOLD,
      autoCompactThreshold: cfg.autoCompactThreshold
    }) * 100
  )

/**
 * "automática em N%" dos resumos (protocolo 1.21.0, §4.3.6): o limite próprio da automática, ou o da
 * sugestão sem ele (= desktop `compactionSummary`).
 */
export function autoCompactText(cfg: Partial<ChatConfig>): string {
  if (!cfg.autoCompact) return 'automática: não'
  return `automática em ${autoPctOf(cfg)}%`
}

/**
 * Janela de contexto (manual), limite da sugestão, "Compactar automaticamente em [ ] %" (o limite
 * próprio da automática — 1.21.0 — com a chave na mesma linha; vazio = o da sugestão) e prompt de
 * compactação.
 */
export function ContextEditor({
  cfg,
  patch,
  label = plainLabel,
  where = 'nesta persona',
  hostWindow
}: Props & {
  /** Chat remoto (1.28.0): a janela efetiva que o HOST informou (referência; a manual é do chat). */
  hostWindow?: string
}) {
  const st = useStyles()
  const override = cfg.contextWindow != null && cfg.contextWindow > 0
  const pct = Math.round((cfg.compactThreshold ?? DEFAULT_COMPACT_THRESHOLD) * 100)
  const autoPct = cfg.autoCompactThreshold != null ? autoPctOf(cfg) : null
  const [promptOpen, setPromptOpen] = useState(cfg.compactPrompt != null)
  return (
    <>
      {label('Janela e compactação', [
        'contextWindow',
        'compactThreshold',
        'autoCompact',
        'autoCompactThreshold'
      ])}
      <Group>
        <ToggleRow
          key="override"
          title="Definir janela manualmente"
          help="Para endpoints que não informam o tamanho do contexto."
          value={override}
          onChange={(v) => patch({ contextWindow: v ? 128_000 : null })}
          testID="persona-window-override"
        />
        {override ? (
          <NumberField
            key="window"
            label="Janela (tokens)"
            value={cfg.contextWindow ?? null}
            min={1}
            max={10_000_000}
            onChange={(v) => v && patch({ contextWindow: v })}
            testID="persona-window"
          />
        ) : null}
        <NumberField
          key="threshold"
          label="Sugerir compactação em"
          value={pct}
          min={10}
          max={100}
          suffix="%"
          onChange={(v) =>
            patch({ compactThreshold: v == null ? DEFAULT_COMPACT_THRESHOLD : v / 100 })
          }
          testID="persona-compact-threshold"
        />
        <NumberField
          key="auto"
          label="Compactar automaticamente em"
          help={
            'A sessão principal compacta sozinha ao atingir este limite (com a chave ligada); os subagentes compactam sempre.\nVazio = o mesmo limite da sugestão.'
          }
          value={autoPct}
          // vazio: mostra o valor da sugestão (o que vale) e grava null
          placeholder={String(pct)}
          min={10}
          max={100}
          suffix="%"
          disabled={!cfg.autoCompact}
          onChange={(v) => patch({ autoCompactThreshold: v == null ? null : v / 100 })}
          testID="persona-autocompact-threshold"
          trailing={
            <Switch
              value={!!cfg.autoCompact}
              onValueChange={(autoCompact) => patch({ autoCompact })}
              accessibilityLabel="Compactar automaticamente"
              testID="persona-autocompact"
            />
          }
        />
      </Group>
      {hostWindow ? (
        <Text style={st.hostWindow} testID="chat-host-window">
          {hostWindow}
        </Text>
      ) : null}
      {label(
        'Prompt de compactação',
        ['compactPrompt'],
        <View style={st.rowRight}>
          {/* o Chip se alinha no topo (alignSelf): a View o centraliza na linha */}
          <View>
            <Chip
              label={cfg.compactPrompt != null ? `personalizado ${where}` : 'padrão do app'}
              testID="persona-compact-prompt-source"
            />
          </View>
          {cfg.compactPrompt != null ? (
            <TextButton
              title="Restaurar padrão"
              icon="arrow-undo-outline"
              onPress={() => patch({ compactPrompt: null })}
              testID="persona-compact-prompt-reset"
            />
          ) : !promptOpen ? (
            <TextButton title="Editar" icon="create-outline" onPress={() => setPromptOpen(true)} />
          ) : null}
        </View>,
        'O resumo que substitui o histórico ao compactar — vai ao modelo como está escrito aqui.'
      )}
      {promptOpen || cfg.compactPrompt != null ? (
        <Multiline
          testID="persona-compact-prompt"
          value={cfg.compactPrompt ?? DEFAULT_COMPACT_PROMPT}
          onChangeText={(compactPrompt) => patch({ compactPrompt })}
          minHeight={140}
        />
      ) : null}
    </>
  )
}

/**
 * Assinatura do app: headers de atribuição de cada request (o OpenRouter usa; outros ignoram).
 * `inherited` (chat que herda a persona): a ★ vai na assinatura herdada; com a própria, tocar na ★
 * volta a herdar.
 */
export function SignatureEditor({
  cfg,
  patch,
  label = plainLabel,
  inherited
}: Props & { inherited?: { id: string; own: boolean; revert: () => void } }) {
  const st = useStyles()
  const { colors } = useTheme()
  const id = normalizeAppSignatureId(cfg.appSignature)
  const custom = cfg.appSignatureCustom ?? { referer: '', title: '' }
  const headers = resolveAppSignatureHeaders(id, cfg.appSignatureCustom)
  const lines = Object.entries(headers).map(([k, v]) => `${k}: ${v}`)
  return (
    <>
      {label('Assinatura do app', ['appSignature'])}
      <Card padded={false}>
        {APP_SIGNATURES.map((s, i) => {
          const star = !!inherited && normalizeAppSignatureId(inherited.id) === s.id
          return (
            <View key={s.id}>
              {i ? <GroupDivider /> : null}
              <Row
                title={s.label}
                subtitle={s.referer ?? (s.id === 'none' ? 'Não envia os headers' : null)}
                onPress={() =>
                  star && inherited.own && s.id !== 'custom'
                    ? inherited.revert()
                    : patch(
                        s.id === 'custom'
                          ? { appSignature: s.id, appSignatureCustom: custom }
                          : { appSignature: s.id }
                      )
                }
                right={
                  <View style={st.rowRight}>
                    {star ? (
                      <Ionicons
                        name="star"
                        size={12}
                        color={id === s.id ? colors.accentStrong : colors.subtle}
                        accessibilityLabel="herdada da persona"
                      />
                    ) : null}
                    {id === s.id ? (
                      <Ionicons name="checkmark" size={20} color={colors.accentStrong} />
                    ) : null}
                  </View>
                }
                testID={`persona-signature-${s.id}${star ? '-star' : ''}`}
              />
            </View>
          )
        })}
      </Card>
      {id === 'custom' ? (
        <>
          <TextField
            label="HTTP-Referer"
            value={custom.referer}
            onChangeText={(referer) => patch({ appSignatureCustom: { ...custom, referer } })}
            autoCapitalize="none"
            placeholder="https://…"
            testID="persona-signature-referer"
          />
          <TextField
            label="X-Title"
            value={custom.title}
            onChangeText={(title) => patch({ appSignatureCustom: { ...custom, title } })}
            placeholder="Nome do app"
            testID="persona-signature-title"
          />
        </>
      ) : null}
      <Chips>
        <Chip
          label={lines.length ? `${lines.length} headers em cada request` : 'sem headers'}
          detail={
            lines.length
              ? `Enviados em cada request:\n\n${lines.join('\n')}`
              : 'Nenhum header de atribuição será enviado.'
          }
          testID="persona-signature-headers"
        />
      </Chips>
    </>
  )
}

/** Opções que só fazem diferença no computador (ferramentas locais). */
export function ComputerOptions({ cfg, patch, label = plainLabel }: Props) {
  return (
    <>
      {label(
        'No computador',
        ['confineToRoot', 'sandboxBash'],
        undefined,
        'O diretório raiz da persona é escolhido em cada computador (não sincroniza); no celular os chats não têm pasta.'
      )}
      <Group>
        <ToggleRow
          title="Confinar ferramentas à raiz"
          help="Tools de arquivo recusam caminhos fora dela."
          value={cfg.confineToRoot !== false}
          onChange={(confineToRoot) => patch({ confineToRoot })}
          testID="persona-confine"
        />
        <ToggleRow
          title="Shell em sandbox"
          help="Linux com bubblewrap: só a raiz é gravável."
          value={!!cfg.sandboxBash}
          onChange={(sandboxBash) => patch({ sandboxBash })}
          testID="persona-sandbox"
        />
      </Group>
    </>
  )
}

/** "Bloco de ambiente" (`envInPrompt`): vale no celular E no computador — cada um manda o seu.
 *  No celular é exatamente `environmentBlock()` (sistema Android + aviso de que não há shell nem
 *  arquivos), mostrado aqui por inteiro (nada de texto oculto no system prompt). */
export function EnvironmentOption({
  cfg,
  patch,
  label = plainLabel,
  remoteHost
}: Props & {
  /**
   * Chat que roda em outro dispositivo (1.28.0): o nome do host. O bloco `<environment>` é o DELE
   * (raiz, SO, shell e regras) e é montado lá — esta prévia (a do celular) não aparece.
   */
  remoteHost?: string
}) {
  const st = useStyles()
  const onSheet = useSurface() === 'sheet'
  return (
    <>
      {label(
        'Ambiente no system prompt',
        ['envInPrompt'],
        undefined,
        remoteHost
          ? `Ligado, ${remoteHost} acrescenta ao system prompt o bloco de ambiente dele (raiz, SO, shell e regras) — montado lá, a cada turno.`
          : 'Ligado, o celular acrescenta ao system prompt exatamente o texto abaixo (num computador, o bloco de lá traz raiz, SO, shell e regras).'
      )}
      <Group>
        <ToggleRow
          title="Bloco de ambiente"
          help={
            remoteHost
              ? `O bloco de ambiente é o de ${remoteHost}; este aparelho só liga ou desliga.`
              : 'Sistema (Android) e o aviso de que o celular não tem shell nem arquivos.'
          }
          value={!!cfg.envInPrompt}
          onChange={(envInPrompt) => patch({ envInPrompt })}
          testID="persona-env"
        />
      </Group>
      {remoteHost ? null : (
        <Text style={[st.block, onSheet && st.blockOnSheet]} testID="persona-env-text">
          {environmentBlock()}
        </Text>
      )}
    </>
  )
}

const useStyles = makeStyles((c) => ({
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  hostWindow: { color: c.subtle, fontSize: 13, lineHeight: 18, marginHorizontal: 4 },
  // o texto exato do bloco de ambiente: bloco de código na folha (`surface`, raio 12, sem borda)
  block: {
    color: c.muted,
    fontSize: 13,
    lineHeight: 20,
    fontFamily: font.mono,
    backgroundColor: c.surface,
    borderRadius: radius.md,
    overflow: 'hidden',
    paddingHorizontal: spacing.md,
    paddingVertical: 10
  },
  blockOnSheet: { backgroundColor: c.hover }
}))
