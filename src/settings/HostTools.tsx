// Tools de um chat que roda em OUTRO dispositivo (protocolo 1.28.0, §4.3.6 "Tools de um tipo de
// aparelho"): os grupos seguem o tipo de aparelho do HOST — num computador valem as dele (arquivos,
// terminal, agendamentos) e as só do celular aparecem esmaecidas; num celular, o inverso. A lista
// do chat é a mesma em todo aparelho; os interruptores continuam alternáveis. Sem chip de
// compactação nem "Definição": são prévias da request montadas com as tools deste aparelho.
import type { ReactNode } from 'react'
import { View } from 'react-native'
import type { DeviceKind } from '@shared/deviceTools'
import type { ToolName } from '@shared/types'
import { locationToolHelp, toolLabel } from '@/agent/toolLabels'
import { hostToolHelp } from '@/remote/hostEnvUi'
import { ToggleRow } from '@/ui/Card'
import { Group, TOOL_HELP } from './config/common'
import { FieldLabel } from './ui'

export function HostToolGroup({
  names,
  tools,
  onToggle,
  kind,
  dim,
  title,
  note,
  wrap,
  rowTestID = (t) => `tool-${t}`,
  testID
}: {
  names: readonly ToolName[]
  /** A lista inteira do chat (`enabledTools`). */
  tools: readonly string[]
  onToggle: (tool: ToolName, on: boolean) => void
  /** Tipo de aparelho do HOST (a ajuda de datetime/weather depende dele). */
  kind: DeviceKind
  /** O grupo é do outro tipo de aparelho: esmaecido, mas alternável. */
  dim?: boolean
  title?: string
  /** (?) do título do grupo. */
  note?: string
  /** Envolve cada linha (a marca "↺ neste chat" da herança). */
  wrap?: (tool: ToolName, row: ReactNode) => ReactNode
  rowTestID?: (tool: ToolName) => string
  testID?: string
}) {
  if (!names.length) return null
  return (
    <>
      {title ? (
        <FieldLabel help={note} testID={testID ? `${testID}-label` : undefined}>
          {title}
        </FieldLabel>
      ) : null}
      <Group testID={testID}>
        {names.map((t) => {
          const row = (
            <ToggleRow
              dim={dim}
              title={toolLabel(t)}
              help={hostToolHelp(t, kind) ?? TOOL_HELP[t] ?? locationToolHelp(t)}
              value={tools.includes(t)}
              onChange={(v) => onToggle(t, v)}
              testID={rowTestID(t)}
            />
          )
          return <View key={t}>{wrap ? wrap(t, row) : row}</View>
        })}
      </Group>
    </>
  )
}
