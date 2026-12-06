// Configurações → Provedores: os endpoints sincronizados (OpenAI-compatible, OpenRouter, Anthropic
// nativa e ElevenLabs só de voz), com a chave mascarada; o do modelo padrão leva o selo "padrão".
import Ionicons from '@expo/vector-icons/Ionicons'
import { useRouter } from 'expo-router'
import { View } from 'react-native'
import { providerKind } from '@shared/providerKinds'
import { KIND_SHORT, maskApiKey } from '@/settings/records'
import { readAt, settings, useSettingsVersion } from '@/settings/react'
import { useSession } from '@/account/react'
import { Group } from '@/settings/config/common'
import { Note, Row, SettingsScreen } from '@/settings/ui'
import { Button } from '@/ui/Button'
import { makeStyles, radius, useTheme } from '@/ui/theme'

export default function Providers() {
  const router = useRouter()
  const st = useStyles()
  const { colors } = useTheme()
  const version = useSettingsVersion()
  const local = useSession().phase === 'local'
  const { list, def } = readAt(version, () => ({
    list: settings.providers(),
    def: settings.setting<{ providerId?: string | null }>('defaultModel')?.providerId ?? null
  }))
  return (
    <SettingsScreen
      title="Provedores"
      testID="screen-providers"
      help={`Endpoints compatíveis com a API da OpenAI (chat/completions), OpenRouter ou a API nativa da Anthropic — e provedores só de voz (ElevenLabs).\n\n${local ? 'Sem conta, a chave fica só neste celular e vai apenas ao próprio provedor.' : 'A chave fica cifrada no sync e só é decifrada nos seus aparelhos.'}`}
    >
      {list.length ? (
        <Group bare icon>
          {list.map((p) => {
            const kind = providerKind(p)
            const key = maskApiKey(p.apiKey)
            return (
              <View key={p.id}>
                <Row
                  testID={`provider-row-${p.name}`}
                  left={
                    <View style={st.tile}>
                      <Ionicons
                        name={kind === 'elevenlabs' ? 'mic-outline' : 'server-outline'}
                        size={18}
                        color={colors.subtle}
                      />
                    </View>
                  }
                  title={p.name || 'Provedor'}
                  badge={p.id === def ? 'padrão' : null}
                  subtitle={`${KIND_SHORT[kind]} · ${p.baseUrl.replace(/^https?:\/\//, '')}${key ? ` · ${key}` : ' · sem chave'}`}
                  onPress={() =>
                    router.push({ pathname: '/settings/provider/[id]', params: { id: p.id } })
                  }
                  right={<Ionicons name="chevron-forward" size={18} color={colors.faint} />}
                />
              </View>
            )
          })}
        </Group>
      ) : (
        <Note>Nenhum provedor ainda.</Note>
      )}
      <Button
        title="Adicionar provedor"
        icon="add"
        variant="secondary"
        size="sm"
        full={false}
        onPress={() => router.push({ pathname: '/settings/provider/[id]', params: { id: 'new' } })}
        testID="provider-add"
      />
    </SettingsScreen>
  )
}

// tile de ícone neutro (DESIGN.md §5)
const useStyles = makeStyles((c) => ({
  tile: {
    width: 32,
    height: 32,
    borderRadius: radius.sm,
    backgroundColor: c.hover,
    alignItems: 'center',
    justifyContent: 'center'
  }
}))
