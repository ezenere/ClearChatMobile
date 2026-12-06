// Memória de um chat/persona (= aba Memória do desktop, enxuta): ligar/desligar, coleções ativas
// por categoria (categoria desligada ignora as coleções sem perder a seleção), ONDE o agente grava
// (uma coleção de escrita por categoria), extração automática depois da compactação e subagentes
// consultando. Usado na folha "Memória…" do chat e no editor de personas — é a persona (a
// "Padrão" nos chats novos) que define quais coleções vêm ativas.
import Ionicons from '@expo/vector-icons/Ionicons'
import { Fragment } from 'react'
import { Pressable, Text, View } from 'react-native'
import {
  MEMORY_CATEGORIES,
  MEMORY_CATEGORY_HINTS,
  MEMORY_CATEGORY_LABELS,
  type MemoryCategory,
  type MemoryCollection,
  type MemoryConfig
} from '@shared/memory'
import {
  setWriteTarget,
  sharedCollections,
  toggleCategory,
  toggleCollection
} from '@vendor/renderer/memory'
import { Card, ToggleRow } from '@/ui/Card'
import { HelpButton } from '@/ui/Help'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'
import { GroupDivider, GroupRow } from './config/common'

/** Partes do editor (as telas de configuração em árvore mostram cada uma no seu lugar). */
export type MemoryEditorPart = 'enabled' | 'collections' | 'extraction' | 'subagents'
const ALL_PARTS: readonly MemoryEditorPart[] = ['enabled', 'collections', 'extraction', 'subagents']

export function MemoryConfigEditor({
  cfg,
  cols,
  onChange,
  emptyText = 'Nenhuma coleção de memória. Crie coleções em Configurações → Memórias (aqui ou no computador).',
  show = ALL_PARTS
}: {
  cfg: MemoryConfig
  cols: MemoryCollection[]
  onChange: (next: MemoryConfig) => void
  emptyText?: string
  /** O que mostrar (padrão: tudo). */
  show?: readonly MemoryEditorPart[]
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const has = (p: MemoryEditorPart) => show.includes(p)
  const counts: Record<string, number> = Object.fromEntries(cols.map((c) => [c.id, c.count ?? 0]))

  // mesmas regras do desktop (lib/memory.ts vendorado): ligar coleção numa categoria desligada
  // liga a categoria; desligar a de escrita limpa a escrita; gravar exige a coleção ativa (ativa
  // junto, como a folha fazia)
  const toggleCol = (c: MemoryCollection, on: boolean): void =>
    onChange(toggleCollection(cfg, c, on))
  const setWrite = (c: MemoryCollection): void => {
    const cur = cfg.writeTo[c.category]
    const base = cur === c.id ? cfg : toggleCollection(cfg, c, true)
    onChange(setWriteTarget(base, cols, c.category, cur === c.id ? null : c.id).mem)
  }
  const toggleCat = (cat: MemoryCategory, on: boolean): void =>
    onChange(toggleCategory(cfg, cat, on))

  const byCat = MEMORY_CATEGORIES.map((cat) => ({
    cat,
    list: sharedCollections(cols, cat)
  })).filter((g) => g.list.length)

  return (
    <View style={st.body}>
      {has('enabled') ? (
        <ToggleRow
          title="Memória ligada"
          help="Desligada, nada de memória vai ao modelo (sem índice, sem tools)."
          value={cfg.enabled}
          onChange={(v) => onChange({ ...cfg, enabled: v })}
          testID="memory-enabled"
        />
      ) : null}
      {has('collections') && !cols.length ? (
        <Text style={st.empty} testID="memory-no-collections">
          {emptyText}
        </Text>
      ) : null}
      {(has('collections') ? byCat : []).map(({ cat, list }) => {
        const catOn = cfg.categories.includes(cat)
        return (
          <View key={cat} style={st.group}>
            <View style={st.catRow}>
              <Text style={st.cat}>{MEMORY_CATEGORY_LABELS[cat]}</Text>
              <HelpButton title={MEMORY_CATEGORY_LABELS[cat]} testID={`memory-cat-${cat}-help`}>
                {MEMORY_CATEGORY_HINTS[cat]}
              </HelpButton>
              <View style={{ flex: 1 }} />
              <Pressable
                onPress={() => toggleCat(cat, !catOn)}
                hitSlop={8}
                accessibilityRole="switch"
                accessibilityState={{ checked: catOn }}
                accessibilityLabel={`Categoria ${MEMORY_CATEGORY_LABELS[cat]}`}
                testID={`memory-cat-${cat}`}
              >
                <Text style={[st.catToggle, !catOn && { color: colors.faint }]}>
                  {catOn ? 'ligada' : 'desligada'}
                </Text>
              </Pressable>
            </View>
            <Card padded={false}>
              {list.map((c, i) => {
                const active = cfg.collections.includes(c.id)
                const writes = cfg.writeTo[cat] === c.id
                return (
                  <Fragment key={c.id}>
                    {i ? <GroupDivider /> : null}
                    <GroupRow style={[st.row, (!cfg.enabled || !catOn) && st.dim]}>
                      <View style={{ flex: 1 }}>
                        <ToggleRow
                          title={`${c.name} (${counts[c.id] ?? 0})`}
                          value={active}
                          onChange={(v) => toggleCol(c, v)}
                          testID={`memory-col-${c.id}`}
                        />
                      </View>
                      <Pressable
                        onPress={() => setWrite(c)}
                        style={({ pressed }) => [
                          st.pill,
                          writes && st.pillOn,
                          pressed && { opacity: 0.7 }
                        ]}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: writes }}
                        accessibilityLabel={`Gravar em ${c.name}`}
                        testID={`memory-write-${c.id}`}
                        hitSlop={6}
                      >
                        <Ionicons
                          name={writes ? 'create' : 'create-outline'}
                          size={14}
                          color={writes ? colors.accentStrong : colors.subtle}
                        />
                        <Text style={[st.pillText, writes && { color: colors.accentStrong }]}>
                          {writes ? 'grava aqui' : 'só leitura'}
                        </Text>
                      </Pressable>
                    </GroupRow>
                  </Fragment>
                )
              })}
            </Card>
          </View>
        )
      })}
      {has('extraction') ? (
        <ToggleRow
          title="Extrair memórias depois de compactar"
          help="O modelo de extração lê o resumo e grava o que for durável."
          value={cfg.extraction.auto}
          onChange={(v) => onChange({ ...cfg, extraction: { ...cfg.extraction, auto: v } })}
          testID="memory-extract-auto"
        />
      ) : null}
      {has('subagents') ? (
        <ToggleRow
          title="Subagentes consultam a memória"
          help="Só busca e leitura; subagentes nunca gravam."
          value={cfg.subagents}
          onChange={(v) => onChange({ ...cfg, subagents: v })}
          testID="memory-subagents"
        />
      ) : null}
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  body: { gap: spacing.sm },
  empty: { color: c.muted, fontSize: 14, lineHeight: 20, padding: 10 },
  // cada categoria: o rótulo (caixa normal) e um grupo com uma linha por coleção
  group: { gap: spacing.sm, marginTop: spacing.xs },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 4, minHeight: 28 },
  cat: { color: c.subtle, fontSize: 13, fontWeight: '500' },
  catToggle: { color: c.accentStrong, fontSize: 13, fontWeight: '500' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  dim: { opacity: 0.45 },
  // "grava aqui" / "só leitura": pílula sem borda (marcada = `accentSoft`)
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: c.hover
  },
  pillOn: { backgroundColor: c.accentSoft },
  pillText: { color: c.subtle, fontSize: 12, fontWeight: '500' }
}))
