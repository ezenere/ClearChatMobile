// Herança ao vivo da persona nas telas do chat (protocolo 1.10.0, §4.3.6) — as peças visuais (=
// `panel/inherit.tsx` do desktop, no jeito do celular): o chip "↺ neste chat" num campo PRÓPRIO do
// chat; tocar abre, logo abaixo do campo, o valor que voltaria e de onde ele vem (persona “X” ou
// "Novos chats") com "Voltar a herdar" — nada de diálogo do sistema. Campo herdado = sem marca (a
// linha da persona no topo explica). Fora de um chat que herda (persona, chat sem persona, chat
// antigo ainda não migrado) não há contexto e nada aparece.
import Ionicons from '@expo/vector-icons/Ionicons'
import { createContext, useContext, useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'
import { FieldLabel } from '@/settings/ui'
import { Button } from '@/ui/Button'
import { makeStyles, radius, spacing, useTheme } from '@/ui/theme'
import { unitLabel, type InheritView } from './inheritUi'

export interface ChatInheritCtx {
  view: InheritView
  /** Volta a herdar as unidades (salva na hora). */
  revert: (units: readonly string[]) => void
}

const Ctx = createContext<ChatInheritCtx | null>(null)

export function ChatInheritProvider({
  value,
  children
}: {
  value: ChatInheritCtx | null
  children: ReactNode
}) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** Contexto da herança do chat (null = sem herança aqui). */
export function useChatInherit(): ChatInheritCtx | null {
  const c = useContext(Ctx)
  return c?.view.active ? c : null
}

/** Unidades próprias entre `units` (vazio = nenhuma marca). */
export function useOwnUnits(units: readonly string[]): string[] {
  const c = useChatInherit()
  return c ? units.filter(c.view.isOwn) : []
}

/** O chip "↺ neste chat" (só com unidade própria). */
export function InheritChip({
  units,
  open,
  onPress,
  testID
}: {
  units: readonly string[]
  open?: boolean
  onPress: () => void
  testID?: string
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const c = useChatInherit()
  const own = useOwnUnits(units)
  if (!c || !own.length) return null
  const one = own.length === 1 ? own[0] : null
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => [st.chip, open && st.chipOn, pressed && { opacity: 0.7 }]}
      accessibilityRole="button"
      accessibilityLabel={
        one
          ? `${unitLabel(one)}: deste chat. Toque para ver o valor da persona “${c.view.personaName}” e voltar a herdar`
          : `${own.length} campos deste chat. Toque para voltar a herdar da persona “${c.view.personaName}”`
      }
      testID={testID ?? 'inherit-mark'}
    >
      {/* aberto/pressionado: o chip vira o preenchimento da cor do tema */}
      {open ? (
        <>
          <Ionicons name="arrow-undo" size={12} color={colors.onAccent} />
          <Text style={[st.chipText, { color: colors.onAccent }]}>neste chat</Text>
        </>
      ) : (
        <>
          <Ionicons name="arrow-undo" size={12} color={colors.accentStrong} />
          <Text style={st.chipText}>neste chat</Text>
        </>
      )}
    </Pressable>
  )
}

/** Painel aberto pelo chip: o valor herdado, a origem e "Voltar a herdar". */
export function RevertPanel({ units, onDone }: { units: readonly string[]; onDone: () => void }) {
  const st = useStyles()
  const c = useChatInherit()
  const own = useOwnUnits(units)
  if (!c || !own.length) return null
  const one = own.length === 1 ? own[0] : null
  return (
    <View style={st.panel} testID="inherit-panel">
      {one ? (
        <>
          <Text style={st.panelText}>
            <Text style={st.panelStrong}>Herdando, ficaria: </Text>
            {c.view.inheritedText(one)}
          </Text>
          <Text style={st.panelSub}>De onde: {c.view.source(one)}.</Text>
        </>
      ) : (
        <>
          <Text style={st.panelText}>
            <Text style={st.panelStrong}>Deste chat: </Text>
            {own.map(unitLabel).join(', ')}
          </Text>
          <Text style={st.panelSub}>
            Voltam a seguir a persona “{c.view.personaName}” (ou “Novos chats”, onde ela não
            define).
          </Text>
        </>
      )}
      <View style={st.panelActions}>
        <Button
          title="Cancelar"
          variant="secondary"
          size="sm"
          full={false}
          onPress={onDone}
          testID="inherit-cancel"
        />
        <Button
          title={one ? 'Voltar a herdar' : `Voltar a herdar (${own.length})`}
          icon="arrow-undo"
          size="sm"
          full={false}
          onPress={() => {
            onDone()
            c.revert(own)
          }}
          testID="inherit-revert"
        />
      </View>
    </View>
  )
}

/** Rótulo de campo com a marca de próprio (o painel abre logo abaixo). */
export function InheritLabel({
  title,
  units,
  right,
  help,
  testID
}: {
  title: string
  units: readonly string[]
  right?: ReactNode
  /** Explicação da seção no (?). */
  help?: ReactNode
  testID?: string
}) {
  const st = useStyles()
  const [open, setOpen] = useState(false)
  return (
    <>
      <FieldLabel
        help={help}
        right={
          <View style={st.labelRight}>
            {right}
            <InheritChip
              units={units}
              open={open}
              onPress={() => setOpen((v) => !v)}
              testID={testID}
            />
          </View>
        }
      >
        {title}
      </FieldLabel>
      {open ? <RevertPanel units={units} onDone={() => setOpen(false)} /> : null}
    </>
  )
}

/** Marca dentro de uma linha (tool, parâmetro): o chip e, aberto, o painel embaixo da linha. */
export function InheritInline({
  units,
  children,
  testID
}: {
  units: readonly string[]
  children: ReactNode
  testID?: string
}) {
  const st = useStyles()
  const [open, setOpen] = useState(false)
  const own = useOwnUnits(units)
  return (
    <View>
      {children}
      {own.length ? (
        <View style={st.inline}>
          <InheritChip
            units={units}
            open={open}
            onPress={() => setOpen((v) => !v)}
            testID={testID}
          />
        </View>
      ) : null}
      {open ? <RevertPanel units={units} onDone={() => setOpen(false)} /> : null}
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  // Chip: pílula de 24, fundo suave da cor do tema, 12/500, sem borda
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 24,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    backgroundColor: c.accentSoft
  },
  chipOn: { backgroundColor: c.accent },
  chipText: { color: c.accentStrong, fontSize: 12, fontWeight: '500' },
  labelRight: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  inline: { flexDirection: 'row', paddingBottom: 6, marginTop: -2 },
  // painel do chip: como um Banner (raio 12, 12×14, fundo suave do tom, sem borda)
  panel: {
    borderRadius: radius.md,
    backgroundColor: c.accentSoft,
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 4
  },
  panelText: { color: c.fg, fontSize: 14, lineHeight: 20 },
  panelStrong: { color: c.fg, fontWeight: '600' },
  panelSub: { color: c.subtle, fontSize: 13, lineHeight: 18 },
  panelActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
    marginTop: 8
  }
}))
