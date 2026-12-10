// Skills de um chat que roda em OUTRO dispositivo (protocolo 1.28.0, §8.6 "Ambiente do host"): as que
// o HOST acha para este chat (nome, de onde vêm, se estão ativas) — nunca as deste aparelho. Host
// antigo ou sem resposta: a lista do snapshot do stream (nome e descrição), se houver.
import { Text } from 'react-native'
import type { EnvView } from '@/remote/hostEnv'
import { skillsView } from '@/remote/hostEnvUi'
import { Group } from './config/common'
import { Row } from './ui'
import { makeStyles } from '@/ui/theme'

export function HostSkillsList({
  view,
  snapshot
}: {
  view: EnvView | null
  /** Skills do snapshot do stream do host (`{ name, description }`). */
  snapshot: readonly { name: string; description: string }[]
}) {
  const st = useStyles()
  const host = view?.host.name ?? 'o host'
  if (view?.status === 'phone')
    return (
      <Text style={st.hint} testID="host-skills-none">
        {`${host} é um celular: não tem skills.`}
      </Text>
    )
  const exact = view?.status === 'host' || view?.status === 'stale'
  const { enabled, disabled } = skillsView(exact ? view!.env : null)
  const rows = exact
    ? [...enabled, ...disabled].map((s) => ({
        key: `${s.origin}\u0000${s.name}`,
        name: s.name,
        description: s.description,
        badge: s.origin || null,
        off: !s.enabled
      }))
    : snapshot.map((s) => ({
        key: s.name,
        name: s.name,
        description: s.description,
        badge: null,
        off: false
      }))
  return (
    <>
      {view?.note && !exact ? (
        <Text style={st.hint} testID="host-skills-note">
          {view.note}
        </Text>
      ) : null}
      {rows.length ? (
        <Group bare testID="host-skills">
          {rows.map((s) => (
            <Row
              key={s.key}
              title={s.name}
              badge={s.badge}
              subtitle={[s.off ? 'Desligada neste chat' : null, s.description || null]
                .filter(Boolean)
                .join(' · ')}
              testID={`host-skill-${s.key.replace('\u0000', '-')}`}
            />
          ))}
        </Group>
      ) : (
        <Text style={st.hint} testID="host-skills-empty">
          {exact ? `${host} não achou skills para este chat.` : 'Sem a lista de skills do host.'}
        </Text>
      )}
    </>
  )
}

const useStyles = makeStyles((c) => ({
  hint: { color: c.subtle, fontSize: 13, lineHeight: 18, marginHorizontal: 4 }
}))
