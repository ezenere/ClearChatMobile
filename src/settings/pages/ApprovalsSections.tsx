// Configurações → Aprovações (= desktop): modo GLOBAL de cada item (Sempre / Smart-Approve /
// Listas ou Perguntar), padrões do Smart-Approve (aceitar edições na raiz, descrição do ambiente,
// coleta automática de contexto com o modelo do resumidor) e as listas globais (whitelist /
// blacklist) de comandos, processos e páginas. Settings `approvalModes`, `approvalLists` e
// `smartApproveDefaults` (sincronizados). Cada chat/persona pode ajustar no computador.
// Cada parte é uma subpágina de Configurações → Aprovações (um grupo de itens, "Neste celular",
// Smart-Approve, uma lista) — árvore em `@/settings/global/tree`.
import Ionicons from '@expo/vector-icons/Ionicons'
import { Fragment, useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import {
  APPROVAL_ITEM_GROUPS,
  APPROVAL_LISTS_SETTING,
  APPROVAL_MODES,
  APPROVAL_MODES_SETTING,
  broadPatternWarning,
  ITEM_LABEL,
  ITEM_TOOL,
  modeHint,
  modeLabel,
  normalizeApprovalSettings,
  validateListEntry
} from '@shared/approvalPolicy'
import { SMART_DEFAULTS_SETTING } from '@shared/smartDefaults'
import type { ApprovalItem, ApprovalListItem, ApprovalSettings } from '@shared/types'
import { useRouter } from 'expo-router'
import { MOBILE_TOOLS } from '@/agent/request'
import { locationPrefs } from '@/location/native'
import { useLocationPrefs } from '@/location/react'
import {
  APPROVAL_HINT as LOCATION_APPROVAL_HINT,
  APPROVAL_LABEL as LOCATION_APPROVAL_LABEL
} from '@/location/settings'
import { ModelField } from '@/settings/ModelPicker'
import { approvalGroupId } from '@/settings/tree/core'
import { readAt, settings, useSettingsVersion } from '@/settings/react'
import { Multiline, Segmented, SubLabel } from '@/settings/ui'
import { Button, TextButton } from '@/ui/Button'
import { Card, ToggleRow } from '@/ui/Card'
import { Group, GroupDivider } from '@/settings/config/common'
import { Chip, HelpButton } from '@/ui/Help'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

function read(): ApprovalSettings & { providers: ReturnType<typeof settings.providers> } {
  return {
    ...normalizeApprovalSettings(
      settings.setting(APPROVAL_MODES_SETTING),
      settings.setting(APPROVAL_LISTS_SETTING),
      settings.setting(SMART_DEFAULTS_SETTING)
    ),
    providers: settings.providers()
  }
}

export { approvalGroupId }

export const APPROVALS_HELP =
  'Modo padrão de cada item em todos os chats. Cada chat e persona pode ajustar (no computador). No celular rodam só pesquisa na web, abrir páginas e as ferramentas conversacionais — o resto vale para os chats do computador.'

/** (?) da página de cada lista. */
export const listHelp = (item: ApprovalListItem): string =>
  item === 'pages'
    ? 'Páginas: domínio (github.com, *.github.com) ou prefixo de URL.'
    : 'Comandos: padrão com * (ex.: git status, npm run *). Cada comando é desmontado em sub-comandos (|, &&, ;, $(…)).'

export type ApprovalsPart =
  | { kind: 'group'; id: string }
  | { kind: 'phone' }
  | { kind: 'smart' }
  | { kind: 'list'; item: ApprovalListItem }

/** Os modos atuais (resumo da linha de cada grupo e das aprovações). */
export function readApprovals(): ApprovalSettings {
  return read()
}

export function ApprovalsSections({ part }: { part: ApprovalsPart }) {
  const st = useStyles()
  const version = useSettingsVersion()
  const a = readAt(version, read)
  const loc = useLocationPrefs()
  const router = useRouter()
  const [env, setEnv] = useState(a.smart.environment)
  const [seenEnv, setSeenEnv] = useState(a.smart.environment)
  if (seenEnv !== a.smart.environment) {
    setSeenEnv(a.smart.environment)
    setEnv(a.smart.environment)
  }
  const setSmart = (p: Partial<ApprovalSettings['smart']>) =>
    settings.setSetting(SMART_DEFAULTS_SETTING, { ...a.smart, ...p })

  return (
    <>
      {APPROVAL_ITEM_GROUPS.filter(
        (g) => part.kind === 'group' && approvalGroupId(g.title) === part.id
      ).map((g) => (
        <Group key={g.title} stack>
          {g.items.map((item: ApprovalItem) => (
            <View key={item} style={{ gap: spacing.sm }}>
              <View style={st.itemHead}>
                <Text style={st.itemTitle}>{ITEM_LABEL[item]}</Text>
                <HelpButton title={ITEM_LABEL[item]} testID={`global-mode-${item}-help`}>
                  {APPROVAL_MODES.map((m) => `${modeLabel(item, m)}: ${modeHint(item, m)}`).join(
                    '\n\n'
                  )}
                </HelpButton>
                {MOBILE_TOOLS.includes(ITEM_TOOL[item]) ? (
                  <Chip label="também no celular" tone="accent" />
                ) : null}
                <View style={{ flex: 1 }} />
              </View>
              <Segmented
                options={APPROVAL_MODES.map((m) => ({ value: m, label: modeLabel(item, m) }))}
                value={a.modes[item]}
                onChange={(m) =>
                  settings.setSetting(APPROVAL_MODES_SETTING, { ...a.modes, [item]: m })
                }
                testID={`global-mode-${item}`}
              />
            </View>
          ))}
        </Group>
      ))}
      {part.kind === 'phone' ? (
        <>
          <Group stack>
            <View style={{ gap: spacing.sm }}>
              <View style={st.itemHead}>
                <Text style={st.itemTitle}>Localização</Text>
                <HelpButton title="Localização" testID="location-approval-help">
                  {(['ask', 'always', 'never'] as const)
                    .map((v) => `${LOCATION_APPROVAL_LABEL[v]}: ${LOCATION_APPROVAL_HINT[v]}.`)
                    .join('\n\n')}
                </HelpButton>
                <View>
                  <Chip label="só neste aparelho" />
                </View>
                <View style={{ flex: 1 }} />
                <TextButton
                  title="Precisão"
                  icon="settings-outline"
                  onPress={() => router.push('/settings/location')}
                  testID="location-approval-settings"
                />
              </View>
              <Segmented
                options={(['ask', 'always', 'never'] as const).map((v) => ({
                  value: v,
                  label: LOCATION_APPROVAL_LABEL[v]
                }))}
                value={loc.approval}
                onChange={(v) => locationPrefs.set('approval', v)}
                testID="location-approval-mode"
              />
            </View>
          </Group>
        </>
      ) : null}
      {part.kind === 'smart' ? (
        <>
          <Group>
            <ToggleRow
              title="Aceitar edições dentro da raiz do chat"
              help="write_file/edit_file dentro da raiz rodam sem perguntar e sem o juiz (caminhos protegidos continuam perguntando)."
              value={a.smart.acceptEditsInRoot}
              onChange={(acceptEditsInRoot) => setSmart({ acceptEditsInRoot })}
              testID="smart-accept-edits"
            />
          </Group>
          <SubLabel help="Vai para o juiz do Smart-Approve de todos os chats, exatamente como está escrita.">
            Descrição do ambiente
          </SubLabel>
          <Multiline
            testID="smart-environment"
            value={env}
            onChangeText={setEnv}
            onBlur={() => env !== a.smart.environment && setSmart({ environment: env })}
            placeholder="Ex.: Notebook pessoal (Linux). Projetos em ~/dev; o servidor de produção é acessado por ssh prod."
            minHeight={90}
          />
          <Group>
            <ToggleRow
              title="Coleta automática de contexto"
              help="Um modelo resume o que você pediu e permitiu, para o juiz decidir melhor (só age com modelo escolhido e algum item em Smart-Approve)."
              value={a.smart.capture.enabled}
              onChange={(enabled) => setSmart({ capture: { ...a.smart.capture, enabled } })}
              testID="smart-capture"
            />
          </Group>
          {a.smart.capture.enabled ? (
            <ModelField
              providers={a.providers}
              value={
                a.smart.capture.providerId
                  ? { providerId: a.smart.capture.providerId, model: a.smart.capture.model }
                  : null
              }
              onChange={(v) =>
                setSmart({
                  capture: {
                    ...a.smart.capture,
                    providerId: v?.providerId ?? null,
                    model: v?.model ?? null
                  }
                })
              }
              placeholder="Modelo do resumidor"
              noneLabel="Nenhum"
              note={a.smart.capture.providerId ? undefined : 'sem modelo · a coleta não age'}
              noteTone="warning"
              testID="smart-capture-model"
            />
          ) : null}
        </>
      ) : null}
      {part.kind === 'list' ? (
        <>
          <ListEditor key={`${part.item}-allow`} item={part.item} list="allow" a={a} />
          <ListEditor key={`${part.item}-deny`} item={part.item} list="deny" a={a} />
        </>
      ) : null}
    </>
  )
}

function ListEditor({
  item,
  list,
  a
}: {
  item: ApprovalListItem
  list: 'allow' | 'deny'
  a: ApprovalSettings
}) {
  const entries = a.lists[item][list]
  const [editing, setEditing] = useState<number | 'new' | null>(null)
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const allow = list === 'allow'
  const save = (next: string[]) =>
    settings.setSetting(APPROVAL_LISTS_SETTING, {
      ...a.lists,
      [item]: { ...a.lists[item], [list]: next }
    })
  const commit = () => {
    const v = text.replace(/\s+/g, ' ').trim()
    const err = validateListEntry(item, v)
    if (err) return setError(err)
    if (editing === 'new') save(entries.includes(v) ? entries : [...entries, v])
    else if (typeof editing === 'number') save(entries.map((x, k) => (k === editing ? v : x)))
    setEditing(null)
    setText('')
    setError(null)
  }
  const st = useStyles()
  const { colors } = useTheme()
  const warn = item !== 'pages' && text.trim() ? broadPatternWarning(text.trim()) : null
  const shownEntries = entries.map((e, i) => ({ e, i })).filter(({ i }) => editing !== i)
  return (
    <Card padded={false} testID={`list-${item}-${list}`}>
      <View style={st.listHead}>
        <Ionicons
          name={allow ? 'checkmark-circle-outline' : 'ban-outline'}
          size={18}
          color={allow ? colors.success : colors.danger}
        />
        <Text style={st.listTitle}>{allow ? 'Whitelist' : 'Blacklist'}</Text>
        <Text style={st.count}>
          {entries.length} {entries.length === 1 ? 'entrada' : 'entradas'}
        </Text>
        {/* o Button `full={false}` alinha no topo da linha: a View centraliza */}
        <View>
          <Button
            title="Adicionar"
            icon="add"
            variant="secondary"
            size="sm"
            full={false}
            onPress={() => {
              setEditing('new')
              setText('')
              setError(null)
            }}
            testID={`list-add-${list}`}
          />
        </View>
      </View>
      {entries.length === 0 && editing !== 'new' ? (
        <>
          <GroupDivider />
          <Text style={st.empty}>Vazia.</Text>
        </>
      ) : null}
      {shownEntries.map(({ e, i }) => (
        <Fragment key={`${e}-${i}`}>
          <GroupDivider />
          <View style={st.entry}>
            <Text style={st.entryText} numberOfLines={2} testID="list-entry">
              {e}
            </Text>
            <Pressable
              onPress={() => {
                setEditing(i)
                setText(e)
                setError(null)
              }}
              hitSlop={8}
              accessibilityLabel={`Editar ${e}`}
              style={({ pressed }) => [st.iconBtn, pressed && { backgroundColor: colors.hover }]}
            >
              <Ionicons name="pencil-outline" size={18} color={colors.subtle} />
            </Pressable>
            <Pressable
              onPress={() => save(entries.filter((_, k) => k !== i))}
              hitSlop={8}
              accessibilityLabel={`Remover ${e}`}
              testID={`list-remove-${e}`}
              style={({ pressed }) => [st.iconBtn, pressed && { backgroundColor: colors.hover }]}
            >
              <Ionicons name="close" size={18} color={colors.subtle} />
            </Pressable>
          </View>
        </Fragment>
      ))}
      {editing !== null ? (
        <>
          <GroupDivider />
          <View style={st.editor}>
            <TextInput
              testID={`list-input-${list}`}
              value={text}
              onChangeText={(v) => {
                setText(v)
                setError(null)
              }}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              placeholder={
                item === 'pages' ? 'github.com, *.github.com ou https://…' : 'git status, npm run *'
              }
              placeholderTextColor={colors.faint}
              selectionColor={colors.accentStrong}
              cursorColor={colors.accentStrong}
              onSubmitEditing={commit}
              style={st.input}
            />
            {error ? <Text style={[st.hint, { color: colors.danger }]}>{error}</Text> : null}
            {warn && !error ? (
              <Text style={[st.hint, { color: colors.warning }]}>{warn}</Text>
            ) : null}
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Button
                title="Cancelar"
                variant="secondary"
                size="sm"
                full={false}
                style={{ flex: 1 }}
                onPress={() => {
                  setEditing(null)
                  setError(null)
                }}
              />
              <Button
                title={editing === 'new' ? 'Adicionar' : 'Salvar'}
                size="sm"
                full={false}
                style={{ flex: 1 }}
                disabled={!text.trim()}
                onPress={commit}
                testID={`list-save-${list}`}
              />
            </View>
          </View>
        </>
      ) : null}
    </Card>
  )
}

const useStyles = makeStyles((c) => ({
  itemHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  itemTitle: { color: c.fg, fontSize: 16 },
  hint: { color: c.subtle, fontSize: 13, lineHeight: 18, marginLeft: 4 },
  listHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: spacing.lg,
    paddingRight: spacing.md,
    minHeight: 56
  },
  listTitle: { color: c.fg, fontSize: 16, fontWeight: '500' },
  count: { flex: 1, color: c.subtle, fontSize: 13 },
  empty: { color: c.subtle, fontSize: 14, paddingHorizontal: spacing.lg, paddingVertical: 14 },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingLeft: spacing.lg,
    paddingRight: spacing.sm,
    paddingVertical: 6,
    minHeight: 52
  },
  entryText: { flex: 1, color: c.fg, fontSize: 14, fontFamily: 'monospace', marginRight: 4 },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center'
  },
  editor: { padding: spacing.lg, gap: spacing.sm },
  // campo dentro do grupo: `hover`, sem borda
  input: {
    color: c.fg,
    fontSize: 15,
    fontFamily: 'monospace',
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    backgroundColor: c.hover
  }
}))
