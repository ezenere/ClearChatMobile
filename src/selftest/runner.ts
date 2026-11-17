// Executa os casos do self-test (vetores + plataforma) e mede o Argon2id/AES-GCM no aparelho.
import { ARGON2_DEFAULT, encryptBlob, decryptBlob, passwordKek, type Subkeys } from '@/crypto'
import { gcmBackend, setNativeGcmEnabled } from '@/platform/primitives'
import { platformCases } from './platformChecks'
import { vectorCases, type VectorCase } from './vectors'
import { SileroVad, sileroWeights, VAD_BUDGET_MS, VAD_CHUNK } from '@shared/sileroVad'

export interface CaseResult {
  suite: string
  name: string
  ok: boolean
  ms: number
  error?: string
}

export interface Bench {
  name: string
  ms: number
}

export const allCases = (): VectorCase[] => [...vectorCases(), ...platformCases()]

export async function runCase(c: VectorCase): Promise<CaseResult> {
  const t0 = Date.now()
  try {
    await c.run()
    return { suite: c.suite, name: c.name, ok: true, ms: Date.now() - t0 }
  } catch (e) {
    const err = e instanceof Error ? `${e.name}: ${e.message}` : String(e)
    return { suite: c.suite, name: c.name, ok: false, ms: Date.now() - t0, error: err }
  }
}

/** Tempos de referência: Argon2id de produção (64 MiB, t=3, p=1) e AES-GCM de 1 MiB (blob). */
export async function runBenchmarks(): Promise<Bench[]> {
  const out: Bench[] = []
  const salt = new Uint8Array(16).fill(7)
  for (let i = 1; i <= 2; i++) {
    const t0 = Date.now()
    await passwordKek('benchmark-password', salt, ARGON2_DEFAULT)
    out.push({ name: `Argon2id produção #${i} (m=64 MiB, t=3, p=1)`, ms: Date.now() - t0 })
  }
  const sk = { blob: new Uint8Array(32).fill(1), blobId: new Uint8Array(32) } as Subkeys
  const pt = new Uint8Array(1 << 20).fill(42)
  let t0 = Date.now()
  const ct = await encryptBlob(sk, 'u', 'b', pt, salt)
  out.push({ name: 'AES-256-GCM cifrar 1 MiB (blob CCB1)', ms: Date.now() - t0 })
  t0 = Date.now()
  await decryptBlob(sk, 'u', 'b', ct)
  out.push({
    name: `AES-256-GCM decifrar 1 MiB (blob CCB1, ${await gcmBackend()})`,
    ms: Date.now() - t0
  })
  setNativeGcmEnabled(false)
  try {
    t0 = Date.now()
    await decryptBlob(sk, 'u', 'b', ct)
    out.push({ name: 'AES-256-GCM decifrar 1 MiB (blob CCB1, noble JS)', ms: Date.now() - t0 })
  } finally {
    setNativeGcmEnabled(true)
  }
  // detecção de voz da chamada (Silero — @shared/sileroVad): acima do orçamento por bloco, o app usa
  // a regra por nível neste aparelho
  t0 = Date.now()
  const vad = new SileroVad(sileroWeights())
  out.push({ name: 'Silero VAD: decodificar os pesos (1ª chamada)', ms: Date.now() - t0 })
  const block = new Float32Array(VAD_CHUNK)
  for (let i = 0; i < VAD_CHUNK; i++)
    block[i] = 0.1 * Math.sin(i * 0.37) + 0.05 * Math.sin(i * 1.91)
  for (let i = 0; i < 5; i++) vad.process(block)
  const N = 50
  t0 = Date.now()
  for (let i = 0; i < N; i++) vad.process(block)
  const total = Date.now() - t0
  out.push({
    name: `Silero VAD: ${(total / N).toFixed(1)} ms por bloco de 32 ms (orçamento ${VAD_BUDGET_MS} ms${total / N > VAD_BUDGET_MS ? ' — ESTOURADO: a chamada usa a regra por nível' : ''})`,
    ms: total
  })
  return out
}
