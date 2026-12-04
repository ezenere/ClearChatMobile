// Caixa de busca (lupa + texto + limpar) — a mesma aparência da busca dos chats.
import Ionicons from '@expo/vector-icons/Ionicons'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { colors, radius } from './theme'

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
  return (
    <View style={st.box}>
      <Ionicons name="search" size={17} color={colors.subtle} />
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={colors.faint}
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

const st = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    height: 42,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border
  },
  input: { flex: 1, color: colors.fg, fontSize: 15, paddingVertical: 0 }
})
