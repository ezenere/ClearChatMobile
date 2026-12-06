// Configurações → Voz → Ditado: "Nível de ativação" do microfone (`audioInput.activationDb`, LOCAL
// deste aparelho — nunca sincroniza; = `MicActivationLevel.tsx` do desktop) com um medidor ao vivo e
// a linha do nível. Abaixo do nível nada é fala: o portão de ativação (`@shared/speechGate`) não
// manda o trecho ao STT (corta as alucinações do whisper em silêncio/ruído — "Tchau.", "Obrigado.")
// e a chamada não abre turno nem abaixa a voz do assistente. O medidor só abre o microfone quando o
// usuário toca em "Testar" (nunca sozinho). Arrastar/tocar no medidor (ou −/+) muda o nível.
import Ionicons from '@expo/vector-icons/Ionicons'
import { useEffect, useRef, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { ACTIVATION_DB_RANGE, DEFAULT_ACTIVATION_DB, rmsToDb } from '@shared/speechGate'
import { captureErrorText } from '@vendor/renderer/voice/dictation'
import { HelpButton } from '@/ui/Help'
import { alpha, makeStyles, radius, spacing, useTheme } from '@/ui/theme'
import type { MicSource } from '@/voice/mic'

/** Faixa do medidor (dBFS): a da ativação com uma folga dos dois lados (= desktop). */
const METER_MIN = -80
const METER_MAX = -10

/** dBFS → posição no medidor (0..100 %). */
export function meterPct(db: number): number {
  const v = Math.min(METER_MAX, Math.max(METER_MIN, db))
  return ((v - METER_MIN) / (METER_MAX - METER_MIN)) * 100
}

/** Posição no medidor (0..1) → nível de ativação (dB inteiro, preso na faixa). */
export function dbAtFraction(f: number): number {
  const db = METER_MIN + Math.min(1, Math.max(0, f)) * (METER_MAX - METER_MIN)
  return Math.min(ACTIVATION_DB_RANGE.max, Math.max(ACTIVATION_DB_RANGE.min, Math.round(db)))
}

export function MicActivationLevel({
  value,
  onChange,
  openMic,
  disabledReason
}: {
  /** Nível salvo (dBFS). */
  value: number
  onChange: (db: number) => void
  /** Abre o microfone do teste (pede a permissão); null = negada. */
  openMic: () => Promise<MicSource | null>
  /** Teste indisponível agora (ex.: chamada em andamento). */
  disabledReason?: string | null
}) {
  const st = useStyles()
  const { colors } = useTheme()
  const [testing, setTesting] = useState(false)
  const [level, setLevel] = useState<number | null>(null)
  const [peak, setPeak] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState<number | null>(null)
  const width = useRef(1)
  const shown = draft ?? value

  useEffect(() => {
    if (!testing) return
    let disposed = false
    let mic: MicSource | null = null
    let peakDb = -120
    void (async () => {
      try {
        mic = await openMic()
        if (disposed) return
        if (!mic) {
          setError(captureErrorText({ name: 'NotAllowedError', message: '' }))
          setTesting(false)
          return
        }
        await mic.start(
          (f) => {
            if (disposed) return
            const db = rmsToDb(f.rms)
            peakDb = Math.max(db, peakDb - 0.6) // pico que cai devagar
            setLevel(db)
            setPeak(peakDb)
          },
          (e) => {
            if (disposed) return
            setError(captureErrorText(e))
            setTesting(false)
          }
        )
        if (disposed) void mic.stop()
      } catch (e) {
        if (disposed) return
        setError(captureErrorText(e as Error))
        setTesting(false)
      }
    })()
    return () => {
      disposed = true
      void mic?.stop().catch(() => undefined)
      setLevel(null)
      setPeak(null)
    }
  }, [testing, openMic])

  const commitAt = (x: number) => {
    const db = dbAtFraction(x / Math.max(1, width.current))
    setDraft(db)
    return db
  }
  const finish = (db: number | null) => {
    setDraft(null)
    if (db != null && db !== value) onChange(db)
  }
  const step = (d: number) => {
    const db = Math.min(ACTIVATION_DB_RANGE.max, Math.max(ACTIVATION_DB_RANGE.min, value + d))
    if (db !== value) onChange(db)
  }
  const above = level != null && level >= shown

  return (
    <View style={st.wrap} testID="mic-activation">
      <View style={st.head}>
        <Text style={st.title}>Nível de ativação</Text>
        <HelpButton title="Nível de ativação" testID="mic-activation-help">
          {`Abaixo deste nível o som não conta como fala: o trecho nem vai para a transcrição (ditado e chamada de voz) e não abaixa a voz do assistente. Evita que silêncio e ruído virem texto inventado — o “Tchau.” ou “Obrigado.” que aparecem do nada.\n\nToque em Testar, fale normalmente e deixe a linha entre o ruído parado e a sua voz (arraste no medidor ou use −/+). Vale só neste aparelho (depende do microfone e do ambiente; não sincroniza). Padrão ${DEFAULT_ACTIVATION_DB} dB.`}
        </HelpButton>
        <View style={{ flex: 1 }} />
        <Text style={st.value} testID="mic-activation-value">
          {shown} dB
        </Text>
      </View>
      <View style={st.row}>
        <Pressable
          onPress={() => step(-1)}
          hitSlop={6}
          style={st.stepBtn}
          accessibilityLabel="Diminuir o nível de ativação"
          testID="mic-activation-minus"
        >
          <Ionicons name="remove" size={16} color={colors.fg} />
        </Pressable>
        <View
          style={st.meter}
          testID="mic-activation-meter"
          onLayout={(e) => (width.current = e.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={(e) => void commitAt(e.nativeEvent.locationX)}
          onResponderMove={(e) => void commitAt(e.nativeEvent.locationX)}
          onResponderRelease={(e) => finish(commitAt(e.nativeEvent.locationX))}
          onResponderTerminate={() => finish(draft)}
          accessibilityRole="adjustable"
          accessibilityLabel={`Nível de ativação do microfone: ${shown} dB`}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
        >
          {level != null ? (
            <View
              pointerEvents="none"
              style={[
                st.fill,
                { width: `${meterPct(level)}%` },
                above ? st.fillAbove : st.fillBelow
              ]}
              testID="mic-activation-fill"
            />
          ) : null}
          {peak != null ? (
            <View pointerEvents="none" style={[st.peak, { left: `${meterPct(peak)}%` }]} />
          ) : null}
          {/* a linha do nível de ativação */}
          <View
            pointerEvents="none"
            style={[st.threshold, { left: `${meterPct(shown)}%` }]}
            testID="mic-activation-threshold"
          />
        </View>
        <Pressable
          onPress={() => step(1)}
          hitSlop={6}
          style={st.stepBtn}
          accessibilityLabel="Aumentar o nível de ativação"
          testID="mic-activation-plus"
        >
          <Ionicons name="add" size={16} color={colors.fg} />
        </Pressable>
        <Pressable
          onPress={() => {
            setError(null)
            setTesting((t) => !t)
          }}
          disabled={!testing && !!disabledReason}
          style={[st.test, testing && st.testOn, !testing && !!disabledReason && { opacity: 0.4 }]}
          accessibilityRole="button"
          accessibilityLabel={testing ? 'Parar o teste do microfone' : 'Testar o microfone'}
          testID="mic-activation-test"
        >
          <Ionicons
            name={testing ? 'stop' : 'mic-outline'}
            size={14}
            color={testing ? colors.onAccent : colors.fg}
          />
          <Text style={[st.testText, testing && { color: colors.onAccent }]}>
            {testing ? 'Parar' : 'Testar'}
          </Text>
        </Pressable>
      </View>
      {testing && level != null ? (
        <Text style={st.status} testID="mic-activation-status">
          {above ? 'Fala detectada' : 'Abaixo do nível — não conta como fala'} · {Math.round(level)}{' '}
          dB
        </Text>
      ) : null}
      {error ? (
        <Text style={st.err} testID="mic-activation-error">
          {error}
        </Text>
      ) : null}
      {!testing && disabledReason ? <Text style={st.status}>{disabledReason}</Text> : null}
    </View>
  )
}

const useStyles = makeStyles((c) => ({
  wrap: { gap: spacing.sm, paddingVertical: 4 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { color: c.fg, fontSize: 16 },
  value: { color: c.muted, fontSize: 14, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.hover
  },
  meter: {
    flex: 1,
    height: 24,
    borderRadius: radius.pill,
    backgroundColor: c.hover,
    overflow: 'hidden',
    justifyContent: 'center'
  },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: radius.pill },
  // medidor: o tom de sucesso (fala) e o texto esmaecido (abaixo do nível), translúcidos
  fillAbove: { backgroundColor: alpha(c.success, 70) },
  fillBelow: { backgroundColor: alpha(c.subtle, 45) },
  peak: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: alpha(c.fg, 45)
  },
  threshold: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 3,
    marginLeft: -1,
    backgroundColor: c.accentStrong
  },
  test: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    height: 32,
    borderRadius: radius.pill,
    backgroundColor: c.hover
  },
  testOn: { backgroundColor: c.accent },
  testText: { color: c.fg, fontSize: 14, fontWeight: '500' },
  status: { color: c.subtle, fontSize: 13 },
  err: { color: c.danger, fontSize: 13 }
}))
