// Caixa de busca (lupa + texto + limpar) — a mesma da busca dos chats.
// Visual: DESIGN.md §5 — pílula de 44, `surface`, sem borda, lupa 18 `subtle`, texto 16.
import Ionicons from '@expo/vector-icons/Ionicons'
import { Pressable, TextInput, View } from 'react-native'
import { makeStyles, radius, spacing, useTheme } from './theme'

export function SearchField({
  value,
  onChange,
  placeholder,
  onSubmit,
  testID
}: {
  value: string
  onChange: (v: string) => void
  placeholder: string
  onSubmit?: () => void
  testID?: string
}) {
  const st = useStyles()
  const { colors } = useTheme()
  return (
    <View style={st.box}>
      <Ionicons name="search-outline" size={18} color={colors.subtle} />
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={colors.faint}
        selectionColor={colors.accentStrong}
        cursorColor={colors.accentStrong}
        style={st.input}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
      />
      {value ? (
        <Pressable onPress={() => onChange('')} hitSlop={10} accessibilityLabel="Limpar busca">
          <Ionicons name="close-circle" size={18} color={colors.subtle} />
        </Pressable>
      ) : null}
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: c.surface
  },
  input: { flex: 1, color: c.fg, fontSize: 16, paddingVertical: 0 }
}))
