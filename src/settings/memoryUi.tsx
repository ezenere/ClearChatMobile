// Peças das telas de Memórias: ícone da coleção (o escolhido ou o da categoria), formulário de
// coleção (criar/editar: ícone, nome, descrição — a categoria não muda) e o contador de caracteres.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useState } from 'react'
import { Pressable, Text, TextInput, View } from 'react-native'
import { MEMORY_CATEGORY_LABELS, type MemoryCategory, type MemoryCollection } from '@shared/memory'
import { counter, MEMORY_LIMITS } from '@vendor/renderer/memory'
import { describeError } from '@/account/errors'
import { ChatAvatar } from '@/chat/ChatBits'
import { settings } from './react'
import { IconPicker } from './ui'
import { Button } from '@/ui/Button'
import type { IconName } from '@/ui/Button'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'

export const CATEGORY_ICON: Record<MemoryCategory, IconName> = {
  profile: 'person-outline',
  topics: 'bulb-outline',
  areas: 'folder-open-outline',
  people: 'people-outline',
  preferences: 'options-outline'
}

export function CollectionIcon({
  collection,
  size = 36
}: {
  collection: Pick<MemoryCollection, 'icon' | 'category'>
  size?: number
}) {
  const st = useStyles()
  const { colors } = useTheme()
  if (collection.icon) return <ChatAvatar icon={collection.icon} size={size} />
  return (
    <View style={[st.catIcon, { width: size, height: size, borderRadius: size * 0.3 }]}>
      <Ionicons name={CATEGORY_ICON[collection.category]} size={size * 0.5} color={colors.subtle} />
    </View>
  )
}

export function Counter({ text, max }: { text: string; max: number }) {
  const st = useStyles()
  const { colors } = useTheme()
  const c = counter(text, max)
  return (
    <Text
      style={[
        st.counter,
        c.over ? { color: colors.danger } : c.near ? { color: colors.warning } : null
      ]}
    >
      {c.label}
    </Text>
  )
}

export function CollectionForm({
  category,
  collection,
  onDone
}: {
  category: MemoryCategory
  collection?: MemoryCollection
  onDone: (saved: MemoryCollection | null) => void
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const [name, setName] = useState(collection?.name ?? '')
  const [description, setDescription] = useState(collection?.description ?? '')
  const [icon, setIcon] = useState<string | null>(collection?.icon ?? null)
  const [icons, setIcons] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = () => {
    const n = name.trim()
    if (!n) return
    try {
      const saved = collection
        ? settings.updateCollection(collection.id, {
            name: n,
            description: description.trim(),
            icon
          })
        : settings.createCollection({ category, name: n, description: description.trim(), icon })
      onDone(saved)
    } catch (e) {
      setError(describeError(e))
    }
  }
  return (
    <View style={st.form} testID="memory-collection-form">
      <View style={st.formRow}>
        <Pressable onPress={() => setIcons((v) => !v)} accessibilityLabel="Escolher ícone">
          <CollectionIcon collection={{ icon, category }} size={40} />
        </Pressable>
        <TextInput
          testID="collection-name"
          value={name}
          onChangeText={setName}
          autoFocus={!collection}
          placeholder={`Nome — ex.: ${category === 'areas' ? 'Projeto TCC' : category === 'people' ? 'Família' : 'Pessoal'}`}
          placeholderTextColor={colors.faint}
          selectionColor={colors.accentStrong}
          cursorColor={colors.accentStrong}
          maxLength={MEMORY_LIMITS.collectionName}
          style={[st.input, { flex: 1 }]}
        />
      </View>
      {icons ? (
        <IconPicker
          value={icon}
          allowNone="Usar o ícone da categoria"
          onChange={(v) => {
            setIcon(v)
            setIcons(false)
          }}
        />
      ) : null}
      <TextInput
        testID="collection-description"
        value={description}
        onChangeText={setDescription}
        placeholder="Descrição — vai no índice para o modelo saber o que há aqui"
        placeholderTextColor={colors.faint}
        selectionColor={colors.accentStrong}
        cursorColor={colors.accentStrong}
        maxLength={MEMORY_LIMITS.collectionDescription}
        multiline
        style={st.input}
      />
      <Text style={st.cat}>Categoria: {MEMORY_CATEGORY_LABELS[category]} (não muda depois)</Text>
      {error ? <Text style={st.error}>{error}</Text> : null}
      <View style={st.formRow}>
        <Button
          title="Cancelar"
          variant="secondary"
          size="sm"
          full={false}
          style={{ flex: 1 }}
          onPress={() => onDone(null)}
        />
        <Button
          title={collection ? 'Salvar' : 'Criar coleção'}
          size="sm"
          full={false}
          style={{ flex: 1 }}
          disabled={!name.trim()}
          onPress={save}
          testID="collection-save"
        />
      </View>
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  // ícone da categoria: tile neutro (= o tile de ícone das linhas)
  catIcon: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.hover
  },
  counter: { color: c.faint, fontSize: 12, fontVariant: ['tabular-nums'] },
  // formulário da coleção: um cartão (`surface`, sem borda) com os campos em `hover`, sem borda
  form: {
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: c.surface
  },
  formRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  input: {
    color: c.fg,
    fontSize: 16,
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    backgroundColor: c.hover
  },
  cat: { color: c.subtle, fontSize: 13 },
  error: { color: c.danger, fontSize: 13 }
}))
