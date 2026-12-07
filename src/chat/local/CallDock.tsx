// Chamada de voz na conversa (chats executados neste celular): o "dock" no lugar do composer —
// fase do turno (Ouvindo/Transcrevendo/Pensando/Falando), relógio, nível do microfone, o texto da
// fala (parcial/especulativo/final), "falando por cima" (a voz do assistente abaixada — ducking),
// mudo, Interromper (barge-in pelo botão — sem fone o microfone fica surdo enquanto o assistente
// fala, sem cancelamento de eco), desligar, erro e o "Gerar clipes" quando faltam os dos
// preâmbulos. E a folha "Chamada de voz…" do menu (config de voz do chat, ★ = herdado).
import Ionicons from '@expo/vector-icons/Ionicons'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { formatCallClock } from '@shared/voiceCallMarks'
import { normalizeVoiceCallConfig, type VoiceCallConfig } from '@shared/voice'
import type { ToolName } from '@shared/types'
import { describeError } from '@/account/errors'
import { store } from '@/data/native'
import { hostStack } from '@/host/native'
import { settings } from '@/settings/react'
import { VoiceConfigEditor } from '@/settings/VoiceConfigEditor'
import { toolSearchViewOf } from '@/settings/toolSearchUi'
import { useVoiceCallInheritance } from '@/settings/voiceUi'
import { Sheet } from '@/ui/Sheet'
import { useToast } from '@/ui/Toast'
import { BottomInset } from '@/ui/BottomBar'
import { makeStyles, spacing, useTheme } from '@/ui/theme'
import { useCallView, voice } from '@/voice/react'

const PHASE: Record<string, string> = {
  listening: 'Ouvindo…',
  transcribing: 'Transcrevendo…',
  thinking: 'Pensando…',
  speaking: 'Falando…'
}

export function CallDock() {
  const s = useStyles()
  const { colors } = useTheme()
  const v = useCallView()
  const toast = useToast()
  const [now, setNow] = useState(0)
  useEffect(() => {
    if (!v.call.active) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [v.call.active])
  if (!v.call.active) return null
  const st = v.call
  const elapsed = st.startedAt && now > st.startedAt ? now - st.startedAt : 0
  const phase = st.preparing ?? (st.muted ? 'Microfone mudo' : (PHASE[st.phase] ?? ''))
  // clipes faltando: aviso só pelos preâmbulos (mudos sem clipe) e frases de ferramenta (saem ao
  // vivo, mais lentas) — só o "obrigado por aguardar" sem clipe não avisa (sintetizado em paralelo
  // enquanto o usuário espera) (= `ClipsHint` do desktop)
  const clipsHint =
    v.clips.state === 'generating' ||
    (v.clips.state === 'missing' &&
      (!v.clips.missing || v.clips.missing.some((c) => c !== 'THANKS')))
  return (
    <View style={s.dock} testID="voice-call-dock">
      <View style={s.body}>
        <View style={s.head}>
          <View style={[s.live, { backgroundColor: st.muted ? colors.faint : colors.danger }]} />
          <Text style={s.phase} testID="voice-call-phase">
            {phase}
          </Text>
          <Text style={s.clock}>{formatCallClock(elapsed)}</Text>
          {v.ducked ? (
            <Text style={s.ducked} testID="voice-call-ducked">
              falando por cima · voz baixa
            </Text>
          ) : v.deaf ? (
            <Text style={s.deaf} testID="voice-call-deaf">
              mic em pausa
            </Text>
          ) : null}
        </View>
        <View style={s.meter}>
          <View
            style={[
              s.meterFill,
              { width: `${Math.min(100, Math.round(v.level * 900))}%` },
              st.muted || v.deaf ? { backgroundColor: colors.faint } : null
            ]}
          />
        </View>
        {v.live.text ? (
          <Text
            style={[s.liveText, v.live.state !== 'final' && { opacity: 0.6 }]}
            numberOfLines={2}
            testID="voice-call-live"
          >
            {v.live.text}
          </Text>
        ) : null}
        {v.error ? (
          <Pressable onPress={() => voice.call.clearError()} testID="voice-call-error">
            <Text style={s.err}>{v.error}</Text>
          </Pressable>
        ) : null}
        {clipsHint ? (
          <Pressable
            style={s.clips}
            disabled={v.clips.state === 'generating'}
            onPress={() =>
              void voice.call
                .generateClips()
                .catch((e: unknown) => toast(describeError(e), 'danger'))
            }
            testID="voice-call-gen-clips"
          >
            {v.clips.state === 'generating' ? (
              <ActivityIndicator size={12} color={colors.accentStrong} />
            ) : (
              <Ionicons name="musical-notes-outline" size={16} color={colors.accentStrong} />
            )}
            <Text style={s.clipsText}>
              {v.clips.state === 'generating'
                ? `Gerando clipes… ${v.clips.done ?? 0}/${v.clips.total ?? 0}`
                : v.clips.missing?.includes('FILLER')
                  ? 'Sem clipes dos preâmbulos — gerar com a voz da chamada'
                  : 'Frases de ferramenta sem clipe (saem ao vivo) — gerar com a voz da chamada'}
            </Text>
          </Pressable>
        ) : null}
        <View style={s.actions}>
          <Pressable
            onPress={() => void voice.call.toggleMute()}
            style={({ pressed }) => [
              s.btn,
              st.muted ? s.btnOn : pressed && { backgroundColor: colors.active }
            ]}
            accessibilityLabel={st.muted ? 'Ligar o microfone' : 'Silenciar o microfone'}
            testID="voice-call-mute"
          >
            <Ionicons
              name={st.muted ? 'mic-off' : 'mic-outline'}
              size={20}
              color={st.muted ? colors.danger : colors.fg}
            />
          </Pressable>
          <Pressable
            onPress={() => voice.call.interrupt()}
            disabled={!v.playing}
            style={({ pressed }) => [
              s.btn,
              s.wide,
              pressed && { backgroundColor: colors.active },
              !v.playing && { opacity: 0.42 }
            ]}
            accessibilityLabel="Interromper a fala do assistente"
            testID="voice-call-interrupt"
          >
            <Ionicons name="hand-left-outline" size={18} color={colors.fg} />
            <Text style={s.btnText}>Interromper</Text>
          </Pressable>
          {/* encerrar a chamada: o único preenchimento `danger` (ação destrutiva de mídia) */}
          <Pressable
            onPress={() => voice.call.stop()}
            style={({ pressed }) => [s.btn, s.hang, pressed && { opacity: 0.86 }]}
            accessibilityLabel="Desligar"
            testID="voice-call-hangup"
          >
            <Ionicons
              name="call"
              size={20}
              color={colors.onAccent}
              style={{ transform: [{ rotate: '135deg' }] }}
            />
          </Pressable>
        </View>
      </View>
      <BottomInset />
    </View>
  )
}

/** Folha "Chamada de voz…": a config de voz deste chat (herda da persona → Configurações → Voz). */
export function ChatVoiceSheet({
  chatId,
  visible,
  onClose
}: {
  chatId: string
  visible: boolean
  onClose: () => void
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Chamada de voz neste chat" maxHeight="92%">
      {visible ? <ChatVoiceBody chatId={chatId} /> : null}
    </Sheet>
  )
}

function ChatVoiceBody({ chatId }: { chatId: string }) {
  const [providers] = useState(() => settings.providers())
  const inherit = useVoiceCallInheritance()
  const [cfg] = useState(
    () => store.getPlain('chat', chatId)?.config as Record<string, unknown> | undefined
  )
  // as tools que o chat usa (efetivas — herança ao vivo da persona, 1.10.0) e como vão (1.11.0)
  const [effCfg] = useState(() => hostStack.repo.chat(chatId)?.config ?? null)
  const effTools: ToolName[] | null = effCfg?.enabledTools ?? null
  // busca nativa (1.12.0): o modo efetivo do chat (a definição de cada tool da chamada é a que vai)
  const [toolView] = useState(() => {
    const chat = hostStack.repo.chat(chatId)
    if (!chat) return null
    const provider = providers.find((p) => p.id === chat.config.providerId) ?? null
    return toolSearchViewOf({
      cfg: chat.config,
      provider,
      model: chat.config.model,
      chatId,
      sessionId: chat.mainSessionId,
      history: hostStack.repo.path(chat.mainSessionId),
      noReplay: hostStack.runner.noReplayIds(chat.mainSessionId)
    })
  })
  const [value, setValue] = useState<VoiceCallConfig | null>(
    () => (cfg?.voice as VoiceCallConfig | undefined) ?? null
  )
  // a persona de origem (camada do meio: chat > persona > global), lida ao vivo
  const [persona] = useState(() => {
    const presetId = typeof cfg?.presetId === 'string' ? cfg.presetId : null
    const p = presetId ? settings.preset(presetId) : null
    const pv = (p?.config as Record<string, unknown> | undefined)?.voice
    return p
      ? { name: p.name, voice: pv && typeof pv === 'object' ? normalizeVoiceCallConfig(pv) : null }
      : null
  })
  return (
    <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
      <VoiceConfigEditor
        scope="chat"
        value={value}
        providers={providers}
        defaults={inherit.defaults}
        tagsSupport={inherit.tagsSupport}
        device={inherit.device}
        persona={persona}
        signature={effCfg}
        chatTools={effTools}
        compactCfg={effCfg}
        toolSearch={toolView}
        onChange={(voiceCfg) => {
          setValue(voiceCfg)
          hostStack.repo.updateChat(chatId, { config: { voice: voiceCfg } })
        }}
        testID="chat-voice"
      />
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  // no lugar do composer e da mesma forma: faixa `surface` de ponta a ponta, sem borda nem cantos, que
  // desce até a borda da tela (o recuo inferior fica dentro dela — ui/BottomBar.tsx)
  dock: { alignSelf: 'stretch', backgroundColor: c.surface },
  body: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  live: { width: 8, height: 8, borderRadius: 4 },
  phase: { color: c.fg, fontSize: 16, fontWeight: '600', flex: 1 },
  clock: { color: c.muted, fontSize: 13, fontVariant: ['tabular-nums'] },
  deaf: { color: c.subtle, fontSize: 12 },
  ducked: { color: c.warning, fontSize: 12 },
  meter: { height: 4, borderRadius: 2, backgroundColor: c.active, overflow: 'hidden' },
  meterFill: { height: 4, borderRadius: 2, backgroundColor: c.accentStrong },
  liveText: { color: c.fg, fontSize: 14, fontStyle: 'italic', lineHeight: 20 },
  err: { color: c.danger, fontSize: 13, lineHeight: 18 },
  clips: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  clipsText: { color: c.accentStrong, fontSize: 13, lineHeight: 18, flex: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 2 },
  // botões redondos (pílula de 44): `hover`, pressionado `active`
  btn: {
    height: 44,
    minWidth: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.hover,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: spacing.md
  },
  btnOn: { backgroundColor: c.dangerSoft },
  wide: { flex: 1 },
  btnText: { color: c.fg, fontSize: 15, fontWeight: '500' },
  hang: { backgroundColor: c.danger, width: 56 }
}))
