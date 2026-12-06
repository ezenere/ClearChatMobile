// Configurações → Memórias (= desktop, global): por categoria, as coleções (criar, editar, abrir) e
// a busca em todas as memórias. Chats e personas só escolhem quais coleções o modelo lê e onde grava
// (a persona "Padrão" define a memória dos chats novos). Tudo o que se edita aqui vale para todos os
// dispositivos (registros `memory_collection`/`memory`, outbox LWW).
import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Text, View } from 'react-native'
import {
  MEMORY_CATEGORIES,
  MEMORY_CATEGORY_HINTS,
  MEMORY_CATEGORY_LABELS,
  type MemoryCategory
} from '@shared/memory'
import { matchesMemory, sharedCollections } from '@vendor/renderer/memory'
import { CollectionForm, CollectionIcon } from '@/settings/memoryUi'
import { readAt, settings, useSettingsVersion } from '@/settings/react'
import { Row, SettingsScreen } from '@/settings/ui'
import { Group } from '@/settings/config/common'
import { Button } from '@/ui/Button'
import { SearchField } from '@/ui/SearchField'
import { useToast } from '@/ui/Toast'
import { makeStyles, spacing, useTheme } from '@/ui/theme'

function read() {
  try {
    return { cols: settings.collections(), all: settings.memories(), error: null }
  } catch (e) {
    return { cols: [], all: [], error: (e as Error).message }
  }
}

export default function MemorySettings() {
  const router = useRouter()
  const toast = useToast()
  const st = useStyles()
  const { colors } = useTheme()
  const version = useSettingsVersion()
  const { cols, all } = readAt(version, read)
  const [query, setQuery] = useState('')
  const [creating, setCreating] = useState<MemoryCategory | null>(null)
  const results = query.trim() ? all.filter((m) => matchesMemory(m, query)) : null
  const colName = (id: string) => cols.find((c) => c.id === id)?.name ?? 'coleção apagada'

  return (
    <SettingsScreen
      title="Memórias"
      testID="screen-memory"
      help="Coleções globais, cada uma de uma categoria. Os chats e as personas escolhem quais o modelo lê e em qual ele grava (menu do chat → Memória…, ou a aba Memória da persona)."
    >
      <SearchField
        testID="memory-search"
        value={query}
        onChange={setQuery}
        placeholder="Buscar em todas as memórias"
      />

      {results ? (
        <>
          <Text style={st.count}>
            {results.length} {results.length === 1 ? 'resultado' : 'resultados'}
          </Text>
          {results.length ? (
            <Group bare>
              {results.map((m) => (
                <View key={m.id}>
                  <Row
                    title={m.title}
                    subtitle={`${MEMORY_CATEGORY_LABELS[m.category]} · ${colName(m.collectionId)}${m.summary ? ` — ${m.summary}` : ''}`}
                    onPress={() =>
                      router.push({ pathname: '/settings/memory/item/[id]', params: { id: m.id } })
                    }
                  />
                </View>
              ))}
            </Group>
          ) : null}
        </>
      ) : (
        MEMORY_CATEGORIES.map((cat) => {
          const list = sharedCollections(cols, cat)
          return (
            <View key={cat} style={st.cat} testID={`memory-cat-${cat}`}>
              <View style={st.catHead}>
                <View style={st.catText}>
                  <Text style={st.catTitle}>{MEMORY_CATEGORY_LABELS[cat]}</Text>
                  <Text style={st.catHint} numberOfLines={1}>
                    {MEMORY_CATEGORY_HINTS[cat]}
                  </Text>
                </View>
                <Button
                  title="Nova"
                  icon="add"
                  variant="secondary"
                  size="sm"
                  full={false}
                  onPress={() => setCreating(cat)}
                  testID={`memory-new-${cat}`}
                />
              </View>
              {creating === cat ? (
                <CollectionForm
                  category={cat}
                  onDone={(saved) => {
                    setCreating(null)
                    if (saved) toast(`Coleção “${saved.name}” criada`)
                  }}
                />
              ) : null}
              {list.length ? (
                <Group bare icon>
                  {list.map((c) => (
                    <View key={c.id}>
                      <Row
                        testID={`memory-collection-${c.name}`}
                        left={<CollectionIcon collection={c} />}
                        title={c.name}
                        subtitle={`${c.count ?? 0} ${(c.count ?? 0) === 1 ? 'memória' : 'memórias'}${c.description ? ` · ${c.description}` : ''}`}
                        onPress={() =>
                          router.push({
                            pathname: '/settings/memory/collection/[id]',
                            params: { id: c.id }
                          })
                        }
                        right={<Ionicons name="chevron-forward" size={18} color={colors.faint} />}
                      />
                    </View>
                  ))}
                </Group>
              ) : creating !== cat ? (
                <Text style={st.none}>Nenhuma coleção.</Text>
              ) : null}
            </View>
          )
        })
      )}
    </SettingsScreen>
  )
}

// categorias = seções (rótulo 13/500 subtle + dica) com "Nova" = Button sm secondary; coleções = um
// grupo com uma linha por coleção (DESIGN.md §7)
const useStyles = makeStyles((c) => ({
  count: { color: c.subtle, fontSize: 13, marginLeft: 4 },
  cat: { gap: spacing.sm, marginTop: spacing.md },
  catHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  catText: { flex: 1, marginLeft: 4, gap: 1 },
  catTitle: { color: c.subtle, fontSize: 13, fontWeight: '500' },
  catHint: { color: c.faint, fontSize: 13 },
  none: { color: c.faint, fontSize: 14, paddingHorizontal: 4 }
}))
