/**
 * Deterministik 48 kHz 16-bit stereo PCM Impulse Response (.wav) üreticisi.
 * Çıktılar: resources/audio/ir/{small_room,dark_corridor,concrete_hall,cinema_plate}.wav
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const OUT_DIR = join(__dirname, '..', 'resources', 'audio', 'ir')

const SAMPLE_RATE = 48000
const NUM_CHANNELS = 2
const BITS_PER_SAMPLE = 16

function createMulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function encodeStereoWav16(left, right) {
  const numFrames = left.length
  const dataBytes = numFrames * NUM_CHANNELS * (BITS_PER_SAMPLE / 8)
  const buf = Buffer.alloc(44 + dataBytes)

  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(36 + dataBytes, 4)
  buf.write('WAVE', 8, 'ascii')
  buf.write('fmt ', 12, 'ascii')
  buf.writeUInt32LE(16, 16) // PCM chunk size
  buf.writeUInt16LE(1, 20) // PCM format = 1
  buf.writeUInt16LE(NUM_CHANNELS, 22)
  buf.writeUInt32LE(SAMPLE_RATE, 24)
  buf.writeUInt32LE(SAMPLE_RATE * NUM_CHANNELS * (BITS_PER_SAMPLE / 8), 28)
  buf.writeUInt16LE(NUM_CHANNELS * (BITS_PER_SAMPLE / 8), 32)
  buf.writeUInt16LE(BITS_PER_SAMPLE, 34)
  buf.write('data', 36, 'ascii')
  buf.writeUInt32LE(dataBytes, 40)

  let offset = 44
  for (let i = 0; i < numFrames; i++) {
    const l = Math.max(-1, Math.min(1, left[i]))
    const r = Math.max(-1, Math.min(1, right[i]))
    buf.writeInt16LE(Math.round(l * 32767), offset)
    buf.writeInt16LE(Math.round(r * 32767), offset + 2)
    offset += 4
  }
  return buf
}

function generateIr({ seed, durationSec, decaySec, damping, earlyRefs, stereoSpread }) {
  const len = Math.floor(SAMPLE_RATE * durationSec)
  const left = new Float32Array(len)
  const right = new Float32Array(len)
  const rand = createMulberry32(seed)

  // Direkt darbe + erken yansımalar (early reflections)
  left[0] = 0.85
  right[0] = 0.85
  for (const [ms, gainL, gainR] of earlyRefs) {
    const idx = Math.min(len - 1, Math.max(1, Math.round((ms / 1000) * SAMPLE_RATE)))
    left[idx] += gainL
    right[idx] += gainR
  }

  // Sönümlü gürültü kuyruğu + tek kutuplu alçak geçiren (HF damping)
  let lpL = 0
  let lpR = 0
  const alpha = Math.max(0.05, Math.min(0.98, 1 - damping))
  for (let i = 1; i < len; i++) {
    const t = i / SAMPLE_RATE
    const env = Math.exp((-6.91 * t) / decaySec)
    const nL = rand() * 2 - 1
    const nR = (rand() * 2 - 1) * stereoSpread + nL * (1 - stereoSpread)
    lpL = lpL + alpha * (nL - lpL)
    lpR = lpR + alpha * (nR - lpR)
    left[i] += lpL * env * 0.42
    right[i] += lpR * env * 0.42
  }

  // Normalize peak to ~0.92 to preserve headroom
  let peak = 0
  for (let i = 0; i < len; i++) {
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]))
  }
  if (peak > 0.001) {
    const scale = 0.92 / peak
    for (let i = 0; i < len; i++) {
      left[i] *= scale
      right[i] *= scale
    }
  }
  return encodeStereoWav16(left, right)
}

const PRESETS = [
  {
    name: 'small_room.wav',
    seed: 104729,
    durationSec: 0.45,
    decaySec: 0.38,
    damping: 0.35,
    stereoSpread: 0.55,
    earlyRefs: [
      [4.2, 0.55, 0.42],
      [9.5, 0.38, 0.51],
      [16.8, -0.32, 0.29],
      [25.4, 0.24, -0.26]
    ]
  },
  {
    name: 'dark_corridor.wav',
    seed: 229937,
    durationSec: 1.25,
    decaySec: 1.15,
    damping: 0.68,
    stereoSpread: 0.72,
    earlyRefs: [
      [8.0, 0.52, 0.36],
      [19.5, 0.41, -0.44],
      [34.2, -0.35, 0.33],
      [56.0, 0.26, 0.25]
    ]
  },
  {
    name: 'concrete_hall.wav',
    seed: 441913,
    durationSec: 2.2,
    decaySec: 2.05,
    damping: 0.22,
    stereoSpread: 0.92,
    earlyRefs: [
      [14.5, 0.48, 0.31],
      [29.8, -0.36, 0.46],
      [48.2, 0.34, -0.31],
      [74.0, 0.28, 0.27]
    ]
  },
  {
    name: 'cinema_plate.wav',
    seed: 785119,
    durationSec: 1.5,
    decaySec: 1.38,
    damping: 0.42,
    stereoSpread: 0.85,
    earlyRefs: [
      [3.1, 0.45, 0.44],
      [7.4, -0.39, 0.41],
      [13.9, 0.33, -0.32],
      [22.6, 0.27, 0.26]
    ]
  }
]

mkdirSync(OUT_DIR, { recursive: true })
for (const p of PRESETS) {
  const wav = generateIr(p)
  writeFileSync(join(OUT_DIR, p.name), wav)
  console.log(`Generated ${p.name} (${wav.length} bytes)`)
}
