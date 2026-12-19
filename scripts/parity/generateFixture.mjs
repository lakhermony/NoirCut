/**
 * Sentetik Referans Test Projesi Üretici (Faz 3 — Golden Frame Parity).
 * FFmpeg ile deterministik 3s, 1280x720, 30fps, bt709 test videosu ve
 * 3 kontrol noktalı (t=0.5s nötr, t=1.2s LGG+halation+efekt+metin, t=2.5s efekt sonrası)
 * NoirCut proje fikstürü üretir.
 */
import { execFileSync } from 'child_process'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'

export function generateParityFixture({ outDir, ffmpegPath }) {
  mkdirSync(outDir, { recursive: true })
  const videoPath = join(outDir, 'synthetic_bt709_1280x720.mp4')
  const projectPath = join(outDir, 'parity_fixture.noircut')

  // 3s, 1280x720, 30fps, BT.709 smptehdbars + yüksek kontrastlı parlak vurgu kutuları
  const vf = [
    'drawbox=x=120:y=100:w=220:h=160:color=white@1.0:t=fill',
    'drawbox=x=940:y=460:w=220:h=160:color=0xFFE8B0@1.0:t=fill',
    'drawbox=x=520:y=280:w=240:h=160:color=0x1A1D24@1.0:t=fill',
    'format=yuv420p'
  ].join(',')

  execFileSync(
    ffmpegPath,
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'smptehdbars=size=1280x720:rate=30:duration=3',
      '-vf',
      vf,
      '-c:v',
      'libx264',
      '-crf',
      '10',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-color_primaries',
      'bt709',
      '-color_trc',
      'bt709',
      '-colorspace',
      'bt709',
      '-color_range',
      'tv',
      videoPath
    ],
    { stdio: 'inherit' }
  )

  const project = {
    version: 1,
    schemaVersion: 2,
    savedAt: '2026-12-19T00:00:00.000Z',
    activeMediaId: 'parity-m1',
    mediaRefs: [{ id: 'parity-m1', path: videoPath, name: 'synthetic_bt709_1280x720.mp4', duration: 3 }],
    lanes: {
      FX1: { muted: false, solo: false, locked: false, syncLock: true },
      V2: { muted: false, solo: false, locked: false, syncLock: true },
      V1: { muted: false, solo: false, locked: false, syncLock: true }
    },
    clips: [
      {
        id: 'parity-c1-neutral',
        mediaId: 'parity-m1',
        lane: 'V1',
        name: 'Neutral Segment',
        start: 0.0,
        in: 0.0,
        duration: 1.0,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: true
      },
      {
        id: 'parity-c2-graded',
        mediaId: 'parity-m1',
        lane: 'V1',
        name: 'Graded + Halation Segment',
        start: 1.0,
        in: 1.0,
        duration: 1.0,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: true,
        grade: {
          exposure: 0.15,
          contrast: 12,
          saturation: 90,
          temperature: 8,
          tint: 0,
          shadows: 0,
          highlights: 0,
          vignette: 0,
          halation: 0,
          filmGrain: 0,
          analogFilm: {
            enabled: true,
            halationThreshold: 80,
            halationIntensity: 35,
            halationRadius: 40,
            grainAmount: 0,
            grainSize: 35,
            grainRoughness: 50
          },
          lift: { r: 0.04, g: 0.0, b: -0.04, luma: 0.02 },
          gamma: { r: 0.0, g: 0.02, b: 0.03, luma: 0.0 },
          gain: { r: 0.05, g: 0.02, b: -0.02, luma: 0.03 },
          lutId: null,
          lutIntensity: 100
        }
      },
      {
        id: 'parity-c3-post',
        mediaId: 'parity-m1',
        lane: 'V1',
        name: 'Post-Effect Neutral Segment',
        start: 2.0,
        in: 2.0,
        duration: 1.0,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: true
      },
      {
        id: 'parity-text-1',
        mediaId: 'text-overlay',
        lane: 'V2',
        name: 'Positioned Text',
        start: 1.0,
        in: 0,
        duration: 1.0,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: true,
        credit: {
          templateId: 'free-text',
          title: 'NOIRCUT PARITY',
          subtitle: '',
          duration: 1.0,
          x: 0.72,
          y: 0.25,
          textAlign: 'center',
          fontSize: 36,
          color: '#FFFFFF'
        }
      }
    ],
    effectClips: [
      {
        id: 'parity-fx-bw',
        trackId: 'FX1',
        startTime: 1.0,
        duration: 1.0,
        effectType: 'black_white',
        name: 'Black & White',
        enabled: true,
        params: { contrast: 15 }
      }
    ],
    customLuts: {}
  }

  writeFileSync(projectPath, JSON.stringify(project, null, 2), 'utf8')
  return { videoPath, projectPath, project }
}
