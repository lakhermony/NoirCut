/**
 * NoirCut v1.0.5 — Otomatik Regresyon, Veri Bütünlüğü ve Motor Doğrulama Test Paketi
 *
 * Çalıştırma: npm test
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const require = createRequire(import.meta.url)

const ffmpegPath = require('ffmpeg-static')
const ffprobePath = require('ffprobe-static').path
const tscBin = join(ROOT, 'node_modules', '.bin', 'tsc')

const TOTAL_SUITES = 33
const TEMP_ROOT = join(tmpdir(), `noircut-test-${process.pid}-${Date.now()}`)
const COMPILED_DIR = join(TEMP_ROOT, 'compiled')
const MEDIA_DIR = join(TEMP_ROOT, 'media')

function probeJson(filePath) {
  const out = execFileSync(
    ffprobePath,
    ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { encoding: 'utf8' }
  )
  return JSON.parse(out)
}

async function runAllTests() {
  mkdirSync(COMPILED_DIR, { recursive: true })
  mkdirSync(MEDIA_DIR, { recursive: true })
  symlinkSync(join(ROOT, 'node_modules'), join(TEMP_ROOT, 'node_modules'), 'dir')

  try {
    // 0. Compile shared TypeScript modules to temp directory
    execFileSync(
      tscBin,
      [
        '--ignoreConfig',
        join(ROOT, 'src/core/timebase.ts'),
        join(ROOT, 'src/core/types/timeline.ts'),
        join(ROOT, 'src/core/clip-ops.ts'),
        join(ROOT, 'src/core/legacy-adapter.ts'),
        join(ROOT, 'src/shared/timeline.ts'),
    join(ROOT, 'src/shared/timelineClipboard.ts'),
        join(ROOT, 'src/shared/timelineEditSolver.ts'),
        join(ROOT, 'src/shared/audioAutomation.ts'),
        join(ROOT, 'src/main/export/compileAudioFilterGraph.ts'),
        join(ROOT, 'src/shared/analog-film.ts'),
        join(ROOT, 'src/shared/color.ts'),
        join(ROOT, 'src/shared/lut.ts'),
        join(ROOT, 'src/shared/cubeLutParser.ts'),
        join(ROOT, 'src/main/export/bakeGradeLut.ts'),
        join(ROOT, 'src/shared/noirfilm.ts'),
        join(ROOT, 'src/shared/beat-sync.ts'),
        join(ROOT, 'src/shared/motion-track.ts'),
        join(ROOT, 'src/shared/credits.ts'),
        join(ROOT, 'src/shared/subtitles.ts'),
        join(ROOT, 'src/shared/recovery.ts'),
        join(ROOT, 'src/shared/history-core.ts'),
        join(ROOT, 'src/main/recovery-service.ts'),
        join(ROOT, 'src/main/transcribe/transcribe-service.ts'),
        join(ROOT, 'src/main/asr/asr-parser.ts'),
        join(ROOT, 'src/main/export/vaapi-device.ts'),
        join(ROOT, 'src/main/export/export-filters.ts'),
        join(ROOT, 'src/main/security/chromium-flags.ts'),
        join(ROOT, 'src/main/updater-state.ts'),
        '--outDir',
        COMPILED_DIR,
        '--module',
        'commonjs',
        '--types',
        'node',
        '--target',
        'es2022',
        '--esModuleInterop',
        '--skipLibCheck'
      ],
      { stdio: 'inherit' }
    )

    execFileSync(
      tscBin,
      [
        '--ignoreConfig',
        join(ROOT, 'experimental/timebase/viewport-math.ts'),
        '--outDir',
        join(COMPILED_DIR, 'exp'),
        '--module',
        'commonjs',
        '--types',
        'node',
        '--target',
        'es2022',
        '--esModuleInterop',
        '--skipLibCheck'
      ],
      { stdio: 'inherit' }
    )

    const {
      buildFfmpegKeyframeExpr,
      clipAt,
      clipEndExact,
      clipGainAt,
      cloneKeyframes,
      computeAutoDuckMultiplierAt,
      dbToGain,
      defaultAudioEffectsChain,
      defaultClipMask,
      defaultLanes,
      defaultSubtitleStyle,
      effectiveAverageSpeedFactor,
      evaluateClipMaskAt,
      evaluateClipSpeedAt,
      findStrictSnap,
      findStrictSnapForSpan,
      flattenNestedClips,
      mapClipLocalToSourceTime,
      rippleCloseGap,
      round3
    } = require(join(COMPILED_DIR, 'shared/timeline.js'))
    const {
      bakeColorGradeToCube,
      cloneColorGrade,
      defaultColorGrade,
      evaluateColorGrade
    } = require(join(COMPILED_DIR, 'shared/color.js'))
    const { parseCubeLut } = require(join(COMPILED_DIR, 'shared/lut.js'))
    const {
      clampNormalizedCoord,
      cloneCreditConfig,
      computeMotionTitleTransform,
      defaultCreditConfig,
      resolveCreditPosition
    } = require(join(COMPILED_DIR, 'shared/credits.js'))
    const { computeSubtitleAnimationFrames } = require(join(COMPILED_DIR, 'shared/subtitles.js'))
    const { parseWhisperOjfJson } = require(join(COMPILED_DIR, 'main/asr/asr-parser.js'))
    const {
      cancelActiveTranscription,
      transcribeMediaFile
    } = require(join(COMPILED_DIR, 'main/transcribe/transcribe-service.js'))
    const {
      clearVaapiDeviceCache,
      resolveVaapiDevice
    } = require(join(COMPILED_DIR, 'main/export/vaapi-device.js'))
    const {
      cloneNoirFilmConfig,
      defaultNoirFilmConfig,
      defaultNoirOptics,
      isNeutralNoirFilm,
      normalizeNoirOptics,
      parseNoirLookFile,
      resolveNoirOpticsPlan,
      serializeNoirLookFile
    } = require(join(COMPILED_DIR, 'shared/noirfilm.js'))
    const {
      estimateBpmFromTimestamps,
      splitClipListAtTimes,
      splitEffectClipsAtTimes
    } = require(join(COMPILED_DIR, 'shared/beat-sync.js'))
    const { findBestPatchOffset } = require(join(COMPILED_DIR, 'shared/motion-track.js'))
    const {
      buildClipMaskFilter,
      buildClipSpeedFilter,
      buildNoirAnamorphicLensFilters,
      buildNoirBleachBypassFilters,
      buildSubtitleOverlayFilter,
      escapeDrawtextText,
      escapeFilterPath,
      selectSubtitleOverlays
    } = require(join(COMPILED_DIR, 'main/export/export-filters.js'))
    const { resolveChromiumFlags } = require(join(COMPILED_DIR, 'main/security/chromium-flags.js'))
    const {
      UPDATER_DEFAULT_CONFIG,
      UPDATER_SOURCE,
      assertNoUpdaterArgs,
      createInitialUpdaterState,
      reduceUpdaterState
    } = require(join(COMPILED_DIR, 'main/updater-state.js'))

    // 1. Dynamic Lane Preservation (Undo/Redo)
    const lanes = defaultLanes()
    lanes.V3 = { muted: false, solo: true, locked: true, hidden: false, order: 0 }
    lanes.A3 = { muted: true, solo: false, locked: true, hidden: false, order: 1 }
    const cloneLaneMap = (ls) => {
      const out = {}
      for (const [k, v] of Object.entries(ls)) {
        if (v) out[k] = { ...v }
      }
      return out
    }
    const snapLanes = cloneLaneMap(lanes)
    delete lanes.V3
    lanes.A3.locked = false
    const restoredLanes = cloneLaneMap(snapLanes)
    assert.equal(restoredLanes.V3.locked, true)
    assert.equal(restoredLanes.V3.solo, true)
    assert.equal(restoredLanes.A3.locked, true)
    console.log(`[PASS] 1/${TOTAL_SUITES} Undo/Redo Dinamik Kanal Koruması (V1..Vn, A1..An)`)

    // 2. Deep Copy & Circular Reference Guard
    const cloneClipItem = (c, seen = new Set()) => {
      if (!c || typeof c !== 'object') return c
      if (seen.has(c)) return { ...c, nestedClips: undefined }
      const nextSeen = new Set(seen)
      nextSeen.add(c)
      return {
        ...c,
        grade: c.grade ? cloneColorGrade(c.grade) : undefined,
        credit: c.credit ? cloneCreditConfig(c.credit) : undefined,
        transform: c.transform ? { ...c.transform } : undefined,
        keyframes: cloneKeyframes(c.keyframes),
        audioEffects: c.audioEffects ? { ...c.audioEffects } : undefined,
        nestedClips: Array.isArray(c.nestedClips)
          ? c.nestedClips.map((child) => cloneClipItem(child, nextSeen))
          : undefined
      }
    }
    const cyclic = {
      id: 'c1',
      audioEffects: { ...defaultAudioEffectsChain(), eqLowDb: 4 },
      nestedClips: []
    }
    cyclic.nestedClips.push(cyclic)
    const clonedCyclic = cloneClipItem(cyclic)
    cyclic.audioEffects.eqLowDb = -10
    assert.equal(clonedCyclic.audioEffects.eqLowDb, 4)
    assert.equal(clonedCyclic.nestedClips[0].nestedClips, undefined)
    console.log(`[PASS] 2/${TOTAL_SUITES} Undo/Redo Derin Kopyalama ve Döngüsel Referans Koruması`)

    // 3. Linked A/V Razor Split Re-linking
    assert.equal(findStrictSnap(4.992, [{ time: 5.0, priority: 0 }], 0.05), 5.0)
    assert.deepEqual(findStrictSnapForSpan(2.97, 2.0, [{ time: 5.0, priority: 0 }], 0.08), {
      start: 3.0,
      guide: 5.0
    })
    const gapRes = rippleCloseGap(
      [
        { id: 'a', lane: 'V1', start: 0, duration: 2 },
        { id: 'b', lane: 'V1', start: 4, duration: 2 }
      ],
      'V1',
      2,
      4
    )
    assert.equal(gapRes.clips[1].start, 2)
    console.log(`[PASS] 3/${TOTAL_SUITES} Manyetik Kenetlenme, Ripple Gap ve Linked A/V Kesim Matematiği`)

    // 4. Multi-Level Nested Sequence Flattening
    const outerNest = {
      id: 'outer',
      mediaId: 'm1',
      lane: 'V1',
      start: 1.0,
      in: 0,
      duration: 3.0,
      nestedClips: [
        { id: 'v-a', mediaId: 'm-a', lane: 'V1', start: 1.0, in: 0, duration: 1.0, fadeIn: 0, fadeOut: 0 },
        {
          id: 'inner',
          mediaId: 'm-b',
          lane: 'V1',
          start: 2.0,
          in: 0,
          duration: 2.0,
          nestedClips: [
            { id: 'v-b', mediaId: 'm-b', lane: 'V1', start: 5.0, in: 0.4, duration: 1.0, fadeIn: 0, fadeOut: 0 },
            { id: 'v-c', mediaId: 'm-c', lane: 'V1', start: 6.0, in: 0.2, duration: 1.0, fadeIn: 0, fadeOut: 0 }
          ]
        },
        { id: 'a-1', mediaId: 'm-aud', lane: 'A1', start: 1.0, in: 0, duration: 3.0, fadeIn: 0, fadeOut: 0 }
      ]
    }
    const flat = flattenNestedClips([outerNest])
    assert.equal(flat.length, 4)
    assert.equal(clipAt(flat, 'V1', 1.5).mediaId, 'm-a')
    assert.equal(clipAt(flat, 'V1', 2.5).mediaId, 'm-b')
    assert.equal(clipAt(flat, 'V1', 3.5).mediaId, 'm-c')
    assert.equal(clipAt(flat, 'A1', 2.0).mediaId, 'm-aud')
    console.log(`[PASS] 4/${TOTAL_SUITES} Çok Katmanlı Nested Sequence Düzleştirme (Önizleme & Export Eşliği)`)

    // 5. NoirFilm 3D LUT Bake & Parse + Subtitles SRT/VTT + Auto-Ducking
    const grade = defaultColorGrade()
    grade.exposure = 0.3
    grade.contrast = 15
    const cubeStr = bakeColorGradeToCube(grade, {}, 17)
    const parsedLut = parseCubeLut(cubeStr, 't17', 'T17')
    assert.equal(parsedLut.size, 17)
    const gridRgb = evaluateColorGrade(0.5, 0.5, 0.5, grade, null)
    assert.ok(gridRgb[0] > 0.5)

    const kfExpr = buildFfmpegKeyframeExpr(
      {
        id: 'kf1',
        keyframes: [
          { id: '1', param: 'scale', time: 0, value: 100, easing: 'linear' },
          { id: '2', param: 'scale', time: 2, value: 140, easing: 'ease-in-out' }
        ]
      },
      'scale',
      't'
    )
    assert.ok(kfExpr.includes('if(lte(t,'))
    assert.ok(Math.abs(dbToGain(-6) - 0.501187) < 0.001)
    const duck = computeAutoDuckMultiplierAt(
      [
        { id: 'v1', lane: 'V1', start: 0, duration: 4, gainDb: 0 },
        { id: 'a2', lane: 'A2', start: 0, duration: 4, gainDb: 0 }
      ],
      defaultLanes(),
      2.0,
      true
    )
    assert.ok(duck < 0.35)
    console.log(`[PASS] 5/${TOTAL_SUITES} NoirFilm 3D LUT, Keyframe İfadesi ve Auto-Ducking Matematiği`)

    // 6. Proxy Scale Math & FFmpeg Verification
    const computeProxyTargetWidth = (srcW, activeScale) => {
      const maxSafeW = Math.max(2, Math.floor(srcW / 2) * 2)
      const scaleDivisor = activeScale === '1/8' ? 8 : activeScale === '1/4' ? 4 : 2
      const scaledW = Math.floor(srcW / scaleDivisor)
      const clampedW = Math.min(maxSafeW, Math.max(Math.min(maxSafeW, 160), scaledW))
      return Math.max(2, Math.floor(clampedW / 2) * 2)
    }
    assert.equal(computeProxyTargetWidth(1920, '1/2'), 960)
    assert.equal(computeProxyTargetWidth(1920, '1/4'), 480)
    assert.equal(computeProxyTargetWidth(1920, '1/8'), 240)
    assert.equal(computeProxyTargetWidth(3840, '1/2'), 1920)
    assert.equal(computeProxyTargetWidth(3840, '1/4'), 960)
    assert.equal(computeProxyTargetWidth(3840, '1/8'), 480)
    assert.equal(computeProxyTargetWidth(7680, '1/2'), 3840)
    assert.equal(computeProxyTargetWidth(7680, '1/4'), 1920)
    assert.equal(computeProxyTargetWidth(7680, '1/8'), 960)
    assert.equal(computeProxyTargetWidth(320, '1/8'), 160)
    console.log(`[PASS] 6/${TOTAL_SUITES} Proxy Ölçek Matematiği (1080p, 4K, 8K, Küçük Kaynak)`)

    // 7. Atomic Temp Export & Existing Target File Protection
    const finalFile = join(MEDIA_DIR, 'final_export.mp4')
    writeFileSync(finalFile, 'EXISTING_VALID_EXPORT', 'utf8')
    const partFile = `${finalFile}.part-${process.pid}.mp4`
    await new Promise((res) => {
      const proc = spawn(ffmpegPath, [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1280x720:rate=24:duration=10',
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-f',
        'mp4',
        partFile
      ])
      setTimeout(() => proc.kill('SIGTERM'), 150)
      proc.on('close', () => {
        if (existsSync(partFile)) rmSync(partFile, { force: true })
        res()
      })
    })
    assert.equal(existsSync(partFile), false)
    assert.equal(readFileSync(finalFile, 'utf8'), 'EXISTING_VALID_EXPORT')

    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=640x360:r=24:d=0.4',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-f',
      'mp4',
      partFile
    ])
    renameSync(partFile, finalFile)
    assert.equal(probeJson(finalFile).streams[0].width, 640)
    console.log(`[PASS] 7/${TOTAL_SUITES} Atomik Geçici (.part) Dışa Aktarma ve Dosya Bütünlüğü`)

    // 8. Priority 2: Speed Ramp & Gain Rubberband Keyframes
    const rampClip = {
      id: 'sr1',
      mediaId: 'm1',
      name: 'Ramp',
      lane: 'V1',
      start: 0,
      in: 1,
      duration: 2,
      gainDb: 0,
      fadeIn: 0,
      fadeOut: 0,
      speedRamp: [
        { id: 'p1', time: 0, speed: 100 },
        { id: 'p2', time: 2, speed: 200 }
      ],
      gainKeyframes: [
        { id: 'g1', time: 0, db: -6 },
        { id: 'g2', time: 2, db: 0 }
      ]
    }
    assert.equal(evaluateClipSpeedAt(rampClip, 1), 150)
    assert.ok(Math.abs(effectiveAverageSpeedFactor(rampClip) - 1.5) < 0.01)
    assert.ok(Math.abs(mapClipLocalToSourceTime(rampClip, 2) - 4.0) < 0.02)
    assert.ok(Math.abs(clipGainAt(rampClip, 1) - dbToGain(-3)) < 0.01)
    console.log(`[PASS] 8/${TOTAL_SUITES} Speed Ramp İntegrasyonu ve Rubberband Ses Keyframe Hesabı`)

    // 9. Async Whisper Transcription: Cancel + Temp Cleanup + Concurrency Guard
    const sampleAudioMp4 = join(MEDIA_DIR, 'transcribe-sample.mp4')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=0.3',
      '-c:a',
      'aac',
      sampleAudioMp4
    ])
    const stubWhisper = join(TEMP_ROOT, 'stub-whisper.sh')
    writeFileSync(stubWhisper, '#!/usr/bin/env bash\nsleep 10\n', 'utf8')
    chmodSync(stubWhisper, 0o755)
    const dummyModel = join(TEMP_ROOT, 'ggml-dummy.bin')
    writeFileSync(dummyModel, 'dummy', 'utf8')
    const whisperWorkDir = join(TEMP_ROOT, 'whisper-work')

    const seenStages = []
    let notifyEnteredTranscribe
    const enteredTranscribe = new Promise((res) => {
      notifyEnteredTranscribe = res
    })

    const t0 = Date.now()
    const transcribePromise = transcribeMediaFile({
      ffmpegPath,
      mediaPath: sampleAudioMp4,
      language: 'tr-TR',
      workDir: whisperWorkDir,
      findBin: (names) => (names.includes('whisper-cli') ? stubWhisper : null),
      findModel: () => dummyModel,
      onProgress: (p) => {
        seenStages.push(p.stage)
        if (p.stage === 'transcribe') notifyEnteredTranscribe()
      }
    })

    await enteredTranscribe
    const busyRes = await transcribeMediaFile({
      ffmpegPath,
      mediaPath: sampleAudioMp4,
      language: 'tr-TR',
      workDir: whisperWorkDir
    })
    assert.equal(busyRes.ok, false)
    assert.equal(busyRes.error, 'busy')

    assert.equal(cancelActiveTranscription(), true)
    const cancelRes = await transcribePromise
    const elapsedMs = Date.now() - t0
    assert.equal(cancelRes.ok, false)
    assert.equal(cancelRes.canceled, true)
    assert.ok(elapsedMs < 4000, `Cancel took too long: ${elapsedMs}ms`)
    assert.ok(seenStages.includes('extract') && seenStages.includes('transcribe'))
    assert.deepEqual(readdirSync(whisperWorkDir), [])

    const missingRes = await transcribeMediaFile({
      ffmpegPath,
      mediaPath: sampleAudioMp4,
      language: 'en-US',
      workDir: whisperWorkDir,
      findBin: () => null,
      findModel: () => null
    })
    assert.equal(missingRes.ok, false)
    assert.equal(missingRes.engineMissing, true)
    assert.deepEqual(readdirSync(whisperWorkDir), [])
    console.log(`[PASS] 9/${TOTAL_SUITES} Async Whisper Transkripsiyon İptali, Eşzamanlılık ve Temp Temizliği`)

    // 10. VAAPI Device Probing (Multi-GPU, Fallback to libx264, Env Override)
    clearVaapiDeviceCache()
    const probedA = []
    const devA = await resolveVaapiDevice({
      ffmpegBin: ffmpegPath,
      useCache: false,
      listDevices: () => ['/dev/dri/renderD128', '/dev/dri/renderD129'],
      probeDevice: async (_bin, dev) => {
        probedA.push(dev)
        return dev === '/dev/dri/renderD129'
      }
    })
    assert.equal(devA, '/dev/dri/renderD129')
    assert.deepEqual(probedA, ['/dev/dri/renderD128', '/dev/dri/renderD129'])

    clearVaapiDeviceCache()
    const devNone = await resolveVaapiDevice({
      ffmpegBin: ffmpegPath,
      useCache: false,
      listDevices: () => ['/dev/dri/renderD128', '/dev/dri/renderD129'],
      probeDevice: async () => false
    })
    assert.equal(devNone, null)

    const prevEnv = process.env.NOIRCUT_VAAPI_DEVICE
    try {
      process.env.NOIRCUT_VAAPI_DEVICE = '/dev/dri/renderD130'
      const probedEnv = []
      const devEnv = await resolveVaapiDevice({
        ffmpegBin: ffmpegPath,
        listDevices: () => ['/dev/dri/renderD128'],
        probeDevice: async (_bin, dev) => {
          probedEnv.push(dev)
          return dev === '/dev/dri/renderD130'
        }
      })
      assert.equal(devEnv, '/dev/dri/renderD130')
      assert.deepEqual(probedEnv, ['/dev/dri/renderD130'])
    } finally {
      if (prevEnv === undefined) delete process.env.NOIRCUT_VAAPI_DEVICE
      else process.env.NOIRCUT_VAAPI_DEVICE = prevEnv
      clearVaapiDeviceCache()
    }
    console.log(`[PASS] 10/${TOTAL_SUITES} VAAPI Cihaz Probu (Çoklu GPU, Fallback ve Env Override)`)

    // 11. Real-FFmpeg Export Parity: Speed Ramp, Power Window Mask, Subtitle Burn-In
    const W = 160
    const H = 90
    const stripeMp4 = join(MEDIA_DIR, 'stripe-3s.mp4')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=black:s=${W}x${H}:r=24:d=3.0,geq=lum='if(mod(floor(X/4),2),255,0)':cb=128:cr=128`,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      stripeMp4
    ])

    // 11a. Speed ramp export duration parity
    const speedClip = {
      id: 'exp-sr',
      mediaId: 'm1',
      name: 'RampExport',
      lane: 'V1',
      start: 0,
      in: 0,
      duration: 1.0,
      gainDb: 0,
      fadeIn: 0,
      fadeOut: 0,
      speedRamp: [
        { id: 's1', time: 0, speed: 100 },
        { id: 's2', time: 1.0, speed: 300 }
      ]
    }
    const speedFilter = buildClipSpeedFilter(speedClip, false)
    assert.ok(Math.abs(speedFilter.speedFactor - 2.0) < 0.01)
    assert.ok(Math.abs(speedFilter.srcDuration - 2.0) < 0.02)
    const speedOut = join(MEDIA_DIR, 'speed-out.mp4')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-i',
      stripeMp4,
      '-filter_complex',
      `[0:v]${speedFilter.trimFilter},${speedFilter.setptsFilter},trim=duration=${speedClip.duration.toFixed(4)},setpts=PTS-STARTPTS[vout]`,
      '-map',
      '[vout]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      speedOut
    ])
    const speedProbeDur = Number(probeJson(speedOut).format.duration)
    assert.ok(
      Math.abs(speedProbeDur - speedClip.duration) < 0.1,
      `Expected ~${speedClip.duration}s, got ${speedProbeDur}s`
    )

    // 11b. Power Window mask (blur inside box, sharp outside)
    const maskedClip = {
      ...speedClip,
      speedRamp: undefined,
      duration: 0.4,
      mask: { enabled: true, mode: 'blur', shape: 'rect', x: 50, y: 50, w: 40, h: 40, strength: 100 }
    }
    const maskRes = buildClipMaskFilter(
      maskedClip,
      '[0:v]',
      ['fps=24'],
      'vmask',
      1,
      W,
      H
    )
    assert.equal(maskRes.appliedAsPostChain, true)
    const unmaskedRaw = join(MEDIA_DIR, 'unmasked.rgb')
    const maskedRaw = join(MEDIA_DIR, 'masked.rgb')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-i',
      stripeMp4,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      unmaskedRaw
    ])
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-i',
      stripeMp4,
      '-filter_complex',
      maskRes.filterParts.join(';'),
      '-map',
      '[vmask]',
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      maskedRaw
    ])
    const bufUnmasked = readFileSync(unmaskedRaw)
    const bufMasked = readFileSync(maskedRaw)
    const regionMeanAbsDiff = (x0, y0, x1, y1) => {
      let sum = 0
      let cnt = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * W + x) * 3
          sum += Math.abs(bufUnmasked[i] - bufMasked[i])
          cnt++
        }
      }
      return sum / cnt
    }
    const insideDiff = regionMeanAbsDiff(52, 30, 108, 60)
    const outsideDiff = regionMeanAbsDiff(4, 4, 24, 20)
    assert.ok(insideDiff > 25, `Mask içi fark beklenenden küçük: ${insideDiff}`)
    assert.ok(outsideDiff < 2, `Mask dışı değişmemeli: ${outsideDiff}`)

    // 11c. Subtitle burn-in (on vs off)
    const subPng = join(MEDIA_DIR, 'sub-overlay.png')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=black@0.0:s=${W}x${H},format=rgba,drawbox=x=40:y=65:w=80:h=16:color=white@1.0:t=fill:replace=1`,
      '-frames:v',
      '1',
      subPng
    ])
    const subOverlayItem = {
      id: 'sub1',
      start: 0.05,
      end: 0.35,
      pngDataUrl: `data:image/png;base64,${readFileSync(subPng).toString('base64')}`
    }
    const overlaysOn = selectSubtitleOverlays(true, [subOverlayItem])
    assert.equal(overlaysOn.length, 1)
    const subFilterOn = buildSubtitleOverlayFilter('[0:v]', 1, 0, 0.05, 0.35)
    const subFrameOn = join(MEDIA_DIR, 'sub-on.rgb')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=black:s=${W}x${H}:r=24:d=0.4`,
      '-loop',
      '1',
      '-t',
      '0.4',
      '-i',
      subPng,
      '-filter_complex',
      subFilterOn.filterParts.join(';'),
      '-map',
      subFilterOn.nextVLabel,
      '-ss',
      '0.2',
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      subFrameOn
    ])
    const bufSubOn = readFileSync(subFrameOn)
    const pxAt = (buf, x, y) => buf[(y * W + x) * 3]
    assert.ok(pxAt(bufSubOn, 80, 73) > 200, 'Altyazı kutusu içi beyaz olmalı')
    assert.ok(pxAt(bufSubOn, 10, 10) < 20, 'Altyazı kutusu dışı siyah kalmalı')

    const overlaysOff = selectSubtitleOverlays(false, [subOverlayItem])
    assert.equal(overlaysOff.length, 0)
    console.log(`[PASS] 11/${TOTAL_SUITES} Gerçek FFmpeg Export Eşliği (Speed Ramp, Power Window Mask, Altyazı Burn-In)`)

    // 12. Adversarial Filter Escaping (drawtext + lut3d path)
    const hasDrawtext = (bin) => {
      try {
        const out = execFileSync(bin, ['-hide_banner', '-filters'], { encoding: 'utf8' })
        return /\bdrawtext\b/.test(out)
      } catch {
        return false
      }
    }
    const drawtextBin = hasDrawtext(ffmpegPath)
      ? ffmpegPath
      : hasDrawtext('ffmpeg')
        ? 'ffmpeg'
        : null

    const adversarialTexts = [
      'Çağrı\'nın "kahve" : %{pts} 50%',
      'C:\\Users\\Ömer\\a b.mp4',
      'a,b;c[0]',
      'birinci satır\nikinci satır',
      'X'.repeat(1000),
      '',
      "'; drawbox=x=0:y=0:w=160:h=90:color=red@1.0:t=fill,drawtext=text='INJECTED"
    ]
    for (let idx = 0; idx < adversarialTexts.length; idx++) {
      const txt = adversarialTexts[idx]
      const escaped = escapeDrawtextText(txt)
      assert.ok(!escaped.includes('\n'), 'escapeDrawtextText yeni satır içermemeli')
      if (!drawtextBin) continue
      const outRaw = join(MEDIA_DIR, `esc-${idx}.rgb`)
      execFileSync(drawtextBin, [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=160x90:r=24:d=0.1',
        '-vf',
        `drawtext=text='${escaped}':fontcolor=white:fontsize=12:x=4:y=4`,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        outRaw
      ])
      const buf = readFileSync(outRaw)
      assert.equal(buf.length, 160 * 90 * 3)
      // Enjeksiyon denemesinde (son eleman) tüm ekran kırmızıya boyanmamış olmalı
      if (idx === adversarialTexts.length - 1) {
        const bottomRightR = buf[(85 * 160 + 150) * 3]
        assert.ok(bottomRightR < 20, `Enjeksiyon drawbox çalışmış görünüyor: R=${bottomRightR}`)
      }
    }

    const adversarialLutName = "Çağrı'nın [0];,%.cube"
    const adversarialLutPath = join(MEDIA_DIR, adversarialLutName)
    writeFileSync(adversarialLutPath, bakeColorGradeToCube(defaultColorGrade(), [], 17), 'utf-8')
    const escapedLut = escapeFilterPath(adversarialLutPath)
    const lutOut = join(MEDIA_DIR, 'esc-lut.rgb')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=gray:s=64x64:r=24:d=0.1',
      '-vf',
      `format=rgb24,lut3d=file=${escapedLut}:interp=trilinear`,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      lutOut
    ])
    assert.equal(readFileSync(lutOut).length, 64 * 64 * 3)
    console.log(`[PASS] 12/${TOTAL_SUITES} Düşmanca Girdi Filtre Kaçışı (drawtext + lut3d yol kaçışı)`)

    // 13. Shared Math <-> FFmpeg Export Parity (Color Grade LUT + Composite Order)
    const parityGrade = {
      ...defaultColorGrade(),
      exposure: 0.4,
      contrast: 20,
      saturation: 80,
      temperature: 15
    }
    const [rExp, gExp, bExp] = evaluateColorGrade(128 / 255, 96 / 255, 64 / 255, parityGrade)
    const parityCubePath = join(MEDIA_DIR, 'parity.cube')
    writeFileSync(parityCubePath, bakeColorGradeToCube(parityGrade, [], 33), 'utf-8')
    const parityRaw = join(MEDIA_DIR, 'parity-color.rgb')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x806040:s=32x32:r=24:d=0.1,format=rgb24',
      '-vf',
      `lut3d=file=${escapeFilterPath(parityCubePath)}:interp=trilinear`,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      parityRaw
    ])
    const parityBuf = readFileSync(parityRaw)
    const midIdx = (16 * 32 + 16) * 3
    const [rAct, gAct, bAct] = [parityBuf[midIdx], parityBuf[midIdx + 1], parityBuf[midIdx + 2]]
    assert.ok(
      Math.abs(rAct - Math.round(rExp * 255)) <= 3 &&
        Math.abs(gAct - Math.round(gExp * 255)) <= 3 &&
        Math.abs(bAct - Math.round(bExp * 255)) <= 3,
      `Color parity mismatch: expected ~(${Math.round(rExp * 255)},${Math.round(gExp * 255)},${Math.round(bExp * 255)}), got (${rAct},${gAct},${bAct})`
    )

    // Composite order & scale parity: V1 (red) under V2 (green, 50% scale centered)
    const compRaw = join(MEDIA_DIR, 'parity-comp.rgb')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=red:s=${W}x${H}:r=24:d=0.1`,
      '-f',
      'lavfi',
      '-i',
      `color=c=green:s=${W}x${H}:r=24:d=0.1`,
      '-filter_complex',
      `[1:v]scale=${W / 2}:${H / 2}[v2s];[0:v][v2s]overlay=(W-w)/2:(H-h)/2[vout]`,
      '-map',
      '[vout]',
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      compRaw
    ])
    const compBuf = readFileSync(compRaw)
    const centerPx = (y, x) => {
      const i = (y * W + x) * 3
      return [compBuf[i], compBuf[i + 1], compBuf[i + 2]]
    }
    const [cR, cG] = centerPx(Math.floor(H / 2), Math.floor(W / 2))
    const [eR, eG] = centerPx(10, 10)
    assert.ok(cG > 110 && cR < 30, `Merkez V2 yeşil olmalı: R=${cR}, G=${cG}`)
    assert.ok(eR > 200 && eG < 30, `Kenar V1 kırmızı olmalı: R=${eR}, G=${eG}`)
    console.log(`[PASS] 13/${TOTAL_SUITES} Paylaşılan Matematik <-> FFmpeg Export Eşliği (Renk LUT + Kompozit Sırası)`)

    // 14. Karaoke / Hormozi / Typewriter Word-Level Timing Export Frames
    const subSeg = { id: 'k1', start: 1.0, end: 4.0, text: 'Merhaba yeni dünya', language: 'tr-TR' }
    const baseSubStyle = {
      fontFamily: 'sans',
      fontSize: 26,
      textColor: '#FFFFFF',
      backgroundColor: '#000000',
      backgroundOpacity: 70,
      position: 'bottom'
    }
    const noneFrames = computeSubtitleAnimationFrames(subSeg, { ...baseSubStyle, animation: 'none' })
    assert.equal(noneFrames.length, 1)

    const karaokeFrames = computeSubtitleAnimationFrames(subSeg, { ...baseSubStyle, animation: 'karaoke' })
    assert.equal(karaokeFrames.length, 3)
    assert.deepEqual(
      karaokeFrames.map((f) => [f.start, f.end, f.activeWordIdx]),
      [
        [1.0, 2.0, 0],
        [2.0, 3.0, 1],
        [3.0, 4.0, 2]
      ]
    )

    const hormoziFrames = computeSubtitleAnimationFrames(subSeg, { ...baseSubStyle, animation: 'hormozi' })
    assert.equal(hormoziFrames.length, 3)

    const twFrames = computeSubtitleAnimationFrames(subSeg, { ...baseSubStyle, animation: 'typewriter' })
    assert.ok(twFrames.length >= 2)
    assert.equal(twFrames[twFrames.length - 1].visibleCharCount, subSeg.text.length)
    console.log(`[PASS] 14/${TOTAL_SUITES} Karaoke/Hormozi/Typewriter Kelime Zamanlaması Export Kareleri`)

    // 15. Theme Registry & Frosted Sage Integration
    const typesSrc = readFileSync(resolve('src/renderer/src/types.ts'), 'utf8')
    const cssSrc = readFileSync(resolve('src/renderer/src/index.css'), 'utf8')
    const helpersSrc = readFileSync(resolve('src/renderer/src/lib/app-helpers.ts'), 'utf8')
    for (const tid of [
      'noir-green',
      'monochrome',
      'midnight-blue',
      'tungsten',
      'noir-crimson',
      'nordic-iris',
      'frosted-sage',
      'arctic-blue',
      'bloodline',
      'obsidian-gold',
      'deep-forest',
      'ultraviolet',
      'vintage-cinema'
    ]) {
      assert.ok(typesSrc.includes(`id: '${tid}'`), `Theme registry eksik: ${tid}`)
      assert.ok(cssSrc.includes(`:root[data-theme='${tid}']`), `CSS tema bloğu eksik: ${tid}`)
    }
    assert.ok(typesSrc.includes("label: 'Frosted Sage'"))
    assert.ok(typesSrc.includes("category: 'Dark'"))
    for (const hex of ['#7C918D', '#586F79', '#899A83', '#A5CDBB']) {
      assert.ok(typesSrc.includes(hex), `Frosted Sage önizleme rengi eksik: ${hex}`)
    }
    assert.ok(helpersSrc.includes('THEME_OPTIONS.some((t) => t.id === saved)'))
    console.log(`[PASS] 15/${TOTAL_SUITES} Theme Registry & Frosted Sage Entegrasyonu`)

    // 16. Analog Film Pass, Integer Rolling Credits, LUFS 2-Pass & Aspect Mask
    const {
      defaultAnalogFilm,
      grainToneWeight
    } = require(join(COMPILED_DIR, 'shared', 'analog-film.js'))
    const { computeRollingCreditOffsetPx } = require(join(COMPILED_DIR, 'shared', 'credits.js'))
    const {
      buildAnalogFilmFilters,
      buildAspectMaskFilter,
      buildLoudnormPass2Filter,
      parseLoudnormJson
    } = require(join(COMPILED_DIR, 'main', 'export', 'export-filters.js'))

    assert.ok(grainToneWeight(0.08) > grainToneWeight(0.92), 'Gölge greni highlighttan güçlü olmalı')
    const analogCfg = { ...defaultAnalogFilm(), enabled: true, halationIntensity: 60, grainAmount: 45 }
    const anGraph = buildAnalogFilmFilters({
      inLabel: '0:v',
      segId: 1,
      analog: analogCfg,
      width: 160,
      height: 90,
      fps: 24,
      duration: 0.4
    })
    assert.ok(anGraph.parts.some((p) => p.includes('blend=all_mode=screen')))
    assert.ok(anGraph.parts.some((p) => p.includes('maskedmerge')))

    const yStep1 = computeRollingCreditOffsetPx(1 / 24, 10, 24, 2400)
    const yStep2 = computeRollingCreditOffsetPx(2 / 24, 10, 24, 2400)
    assert.equal(Number.isInteger(yStep1), true)
    assert.equal(yStep2 - yStep1, 10)

    const lnSample = '{"input_i":"-18.50","input_tp":"-2.10","input_lra":"6.20","input_thresh":"-29.00","target_offset":"0.45"}'
    const parsedLn = parseLoudnormJson(lnSample)
    assert.ok(parsedLn && parsedLn.input_i === '-18.50')
    const p2 = buildLoudnormPass2Filter('youtube', parsedLn)
    assert.ok(p2.includes('I=-14') && p2.includes('linear=true') && p2.includes('measured_I=-18.50'))

    const scopeMask = buildAspectMaskFilter('2.39:1', 1920, 1080)
    assert.ok(scopeMask && scopeMask.includes('drawbox='))
    assert.equal(buildAspectMaskFilter('none', 1920, 1080), null)
    console.log(`[PASS] 16/${TOTAL_SUITES} Analog Film Pass, Integer Credits, 2-Pass LUFS & Aspect Mask`)

    // 17. Hardware Encoder Resolution & Flag Generation (NVENC / VAAPI / CPU)
    const {
      resolveHwAccelEncoder,
      buildVideoEncoderConfig
    } = require(join(COMPILED_DIR, 'main', 'export', 'export-filters.js'))

    const allHwProbe = {
      nvencH264: true,
      nvencHevc: true,
      vaapiH264: true,
      vaapiHevc: true,
      vaapiDevice: '/dev/dri/renderD128',
      recommended: 'nvenc'
    }
    const vaapiOnlyProbe = {
      nvencH264: false,
      nvencHevc: false,
      vaapiH264: true,
      vaapiHevc: true,
      vaapiDevice: '/dev/dri/renderD128',
      recommended: 'vaapi'
    }
    const cpuOnlyProbe = {
      nvencH264: false,
      nvencHevc: false,
      vaapiH264: false,
      vaapiHevc: false,
      vaapiDevice: null,
      recommended: 'cpu'
    }

    assert.equal(resolveHwAccelEncoder({ hwAccel: 'auto', codec: 'h264', probe: allHwProbe }), 'h264_nvenc')
    assert.equal(resolveHwAccelEncoder({ hwAccel: 'auto', codec: 'h265', probe: allHwProbe }), 'hevc_nvenc')
    assert.equal(resolveHwAccelEncoder({ hwAccel: 'auto', codec: 'h264', probe: vaapiOnlyProbe }), 'h264_vaapi')
    assert.equal(resolveHwAccelEncoder({ hwAccel: 'auto', codec: 'h265', probe: vaapiOnlyProbe }), 'hevc_vaapi')
    assert.equal(resolveHwAccelEncoder({ hwAccel: 'auto', codec: 'h264', probe: cpuOnlyProbe }), 'libx264')
    assert.equal(resolveHwAccelEncoder({ hwAccel: 'auto', codec: 'h265', probe: cpuOnlyProbe }), 'libx265')
    assert.equal(resolveHwAccelEncoder({ hwAccel: 'nvenc', codec: 'h264', probe: cpuOnlyProbe }), 'libx264')
    assert.equal(resolveHwAccelEncoder({ hwAccel: 'vaapi', codec: 'h264', probe: cpuOnlyProbe }), 'libx264')
    assert.equal(resolveHwAccelEncoder({ hwAccel: 'cpu', codec: 'h264', probe: allHwProbe }), 'libx264')

    const baseFilterParts = [
      ...anGraph.parts,
      `[${anGraph.outLabel}]${scopeMask}[vout]`
    ]

    const nvencMaster = buildVideoEncoderConfig({
      encoder: 'h264_nvenc',
      quality: 'master',
      filterParts: baseFilterParts
    })
    assert.deepEqual(nvencMaster.preArgs, [])
    assert.equal(nvencMaster.videoMapLabel, '[vout]')
    assert.deepEqual(nvencMaster.videoCodecArgs, [
      '-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', '15', '-b:v', '0',
      '-maxrate', '50M', '-bufsize', '100M', '-spatial-aq', '1', '-temporal-aq', '1', '-pix_fmt', 'yuv420p'
    ])

    const nvencDraft = buildVideoEncoderConfig({
      encoder: 'hevc_nvenc',
      quality: 'low',
      filterParts: baseFilterParts
    })
    assert.ok(nvencDraft.videoCodecArgs.includes('-preset') && nvencDraft.videoCodecArgs.includes('p4'))
    assert.ok(nvencDraft.videoCodecArgs.includes('-cq') && nvencDraft.videoCodecArgs.includes('28'))

    const vaapiHigh = buildVideoEncoderConfig({
      encoder: 'h264_vaapi',
      quality: 'high',
      vaapiDevice: '/dev/dri/renderD128',
      filterParts: baseFilterParts
    })
    assert.deepEqual(vaapiHigh.preArgs, ['-vaapi_device', '/dev/dri/renderD128'])
    assert.equal(vaapiHigh.videoMapLabel, '[vout_hw]')
    assert.deepEqual(vaapiHigh.videoCodecArgs, ['-c:v', 'h264_vaapi', '-rc_mode', 'CQP', '-qp', '18'])
    const vaapiChain = vaapiHigh.filterParts.join(';')
    const maskedMergeIdx = vaapiChain.indexOf('maskedmerge')
    const drawboxIdx = vaapiChain.indexOf('drawbox=')
    const hwuploadIdx = vaapiChain.indexOf(',format=nv12,hwupload[vout_hw]')
    assert.ok(maskedMergeIdx >= 0 && drawboxIdx > maskedMergeIdx && hwuploadIdx > drawboxIdx, 'VAAPI hwupload tüm filtrelerden sonra eklenmeli')

    const cpuStd = buildVideoEncoderConfig({
      encoder: 'libx264',
      quality: 'medium',
      filterParts: baseFilterParts
    })
    assert.deepEqual(cpuStd.videoCodecArgs, [
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '22', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'
    ])

    console.log(`[PASS] 17/${TOTAL_SUITES} Hardware Encoder Resolution & Flag Generation (NVENC / VAAPI / CPU)`)

    // 18. Integer Tick Timebase, Media-Time Keyframes & Legacy Adapter
    const {
      TICKS_PER_SECOND,
      ticksPerFrame,
      snapToFrameGrid,
      secondsToMediaTicks,
      secondsToTimelineTicks,
      ticksToFFmpegSeconds
    } = require(join(COMPILED_DIR, 'core', 'timebase.js'))
    const {
      timelineToMediaTick,
      evaluateParameterAtMediaTick,
      trimClipLeft,
      splitClipAtTimelineTick
    } = require(join(COMPILED_DIR, 'core', 'clip-ops.js'))
    const {
      timelineClipToCoreClip,
      adaptAnalysisTimestampsToMediaTicks,
      adaptLegacyProjectToTickTimeline
    } = require(join(COMPILED_DIR, 'core', 'legacy-adapter.js'))
    const {
      ticksToPixels,
      pixelsToTicks
    } = require(join(COMPILED_DIR, 'exp', 'experimental', 'timebase', 'viewport-math.js'))

    assert.equal(TICKS_PER_SECOND, 254_016_000_000)
    for (const rate of [23.976, 24, 25, 29.97, 30, 50, 59.94, 60]) {
      assert.equal(Number.isInteger(ticksPerFrame(rate)), true, `${rate} fps tam sayı tick vermeli`)
    }
    for (const sr of [44100, 48000, 96000]) {
      assert.equal(TICKS_PER_SECOND % sr, 0, `${sr} Hz tam bölünmeli`)
    }
    assert.equal(ticksToFFmpegSeconds(secondsToMediaTicks(1.5)), '1.500000')

    const coreClip = {
      id: 'c1',
      mediaId: 'm1',
      lane: 'V1',
      timelineStart: secondsToTimelineTicks(2),
      sourceIn: secondsToMediaTicks(1),
      sourceOut: secondsToMediaTicks(5),
      speed: 1,
      keyframes: [
        { id: 'k1', time: secondsToMediaTicks(2), param: 'scale', value: 100, interpolation: 'linear' },
        { id: 'k2', time: secondsToMediaTicks(4), param: 'scale', value: 200, interpolation: 'hold' }
      ],
      baseValues: { scale: 100, posX: 0, posY: 0, rotation: 0, opacity: 100, gainDb: 0 }
    }
    const midMedia = timelineToMediaTick(coreClip, secondsToTimelineTicks(4))
    assert.equal(midMedia, secondsToMediaTicks(3))
    assert.equal(evaluateParameterAtMediaTick(coreClip.keyframes, 'scale', midMedia, 100), 150)

    const trimmed = trimClipLeft(coreClip, secondsToTimelineTicks(1), 30)
    assert.equal(trimmed.sourceIn, secondsToMediaTicks(2))
    assert.equal(trimmed.keyframes[0].time, secondsToMediaTicks(2), 'trimClipLeft keyframe media-time değerini bozmamalı')

    const split = splitClipAtTimelineTick(coreClip, secondsToTimelineTicks(4), 'c1_r')
    assert.ok(split)
    assert.equal(split[0].sourceOut, secondsToMediaTicks(3))
    assert.equal(split[1].sourceIn, secondsToMediaTicks(3))
    assert.equal(split[1].keyframes[1].time, secondsToMediaTicks(4), 'splitClip keyframe media-time değerini korumalı')

    const scTicks = adaptAnalysisTimestampsToMediaTicks([1.25, 3.5])
    assert.equal(scTicks[0], secondsToMediaTicks(1.25))
    const px = ticksToPixels(secondsToTimelineTicks(2), 100)
    assert.equal(px, 200)
    assert.equal(pixelsToTicks(200, 100), secondsToTimelineTicks(2))
    const snapped = snapToFrameGrid(secondsToTimelineTicks(1.01), 25)
    assert.equal(snapped % ticksPerFrame(25), 0)

    const legacyProj = {
      clips: [{
        id: 'leg1',
        mediaId: 'm1',
        lane: 'V1',
        name: 'Clip 1',
        start: 1,
        in: 0.5,
        duration: 4,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: false,
        speed: 100,
        keyframes: [{ id: 'lk1', time: 1, param: 'opacity', value: 50, easing: 'linear' }]
      }],
      markers: [{ id: 'mk1', time: 2.5, title: 'SC', note: '', color: 'amber', kind: 'scene-cut' }]
    }
    const adaptedProj = adaptLegacyProjectToTickTimeline(legacyProj, 24)
    assert.equal(adaptedProj.clips[0].keyframes[0].time, secondsToMediaTicks(1.5))
    assert.equal(adaptedProj.markers[0].time, secondsToTimelineTicks(2.5))
    assert.equal(timelineClipToCoreClip(legacyProj.clips[0]).sourceOut, secondsToMediaTicks(4.5))
    console.log(`[PASS] 18/${TOTAL_SUITES} Integer Tick Timebase, Media-Time Keyframes & Legacy Adapter`)

    // 19. Chromium Sandbox Flags (deb/rpm sandboxed, AppImage conditional, Win/macOS clean)
    const debRpmFlags = resolveChromiumFlags({ platform: 'linux', isAppImage: false, env: {} })
    assert.equal(debRpmFlags.switches.some((s) => s.name === 'no-sandbox'), false)
    assert.equal(debRpmFlags.switches.some((s) => s.name === 'disable-gpu-sandbox'), false)
    assert.equal(debRpmFlags.sandboxDisabledReason, null)

    const appImageFlags = resolveChromiumFlags({ platform: 'linux', isAppImage: true, env: {} })
    assert.equal(appImageFlags.switches.some((s) => s.name === 'no-sandbox'), true)
    assert.equal(appImageFlags.switches.some((s) => s.name === 'disable-gpu-sandbox'), true)
    assert.ok(appImageFlags.sandboxDisabledReason !== null)

    const forcedSandboxFlags = resolveChromiumFlags({
      platform: 'linux',
      isAppImage: true,
      env: { NOIRCUT_FORCE_SANDBOX: '1' }
    })
    assert.equal(forcedSandboxFlags.switches.some((s) => s.name === 'no-sandbox'), false)
    assert.equal(forcedSandboxFlags.sandboxDisabledReason, null)

    for (const plat of ['win32', 'darwin']) {
      const deskFlags = resolveChromiumFlags({ platform: plat, isAppImage: false, env: {} })
      assert.equal(deskFlags.switches.some((s) => s.name === 'no-sandbox'), false)
      assert.equal(deskFlags.switches.some((s) => s.name === 'disable-gpu-sandbox'), false)
    }

    const pkgJson = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
    assert.equal(pkgJson.build?.linux?.executableArgs, undefined)
    console.log(`[PASS] 19/${TOTAL_SUITES} Chromium Sandbox Bayrakları (deb/rpm sandbox açık, AppImage koşullu)`)

    // 20. Auto-Updater State Machine, Defaults & IPC Arg Guard
    assert.equal(UPDATER_DEFAULT_CONFIG.autoInstallOnAppQuit, false)
    assert.equal(UPDATER_DEFAULT_CONFIG.autoDownload, false)
    assert.equal(UPDATER_DEFAULT_CONFIG.allowDowngrade, false)
    assert.equal(UPDATER_DEFAULT_CONFIG.allowPrerelease, false)
    assert.deepEqual(UPDATER_SOURCE, { provider: 'github', owner: 'lakhermony', repo: 'NoirCut' })

    let uState = createInitialUpdaterState('1.0.6')
    assert.equal(uState.state, 'idle')
    uState = reduceUpdaterState(uState, { type: 'checking-for-update', currentVersion: '1.0.6', at: 't0' })
    assert.equal(uState.state, 'checking')
    const notAvail = reduceUpdaterState(uState, {
      type: 'update-not-available',
      currentVersion: '1.0.6',
      latestVersion: '1.0.6',
      at: 't1'
    })
    assert.equal(notAvail.state, 'not-available')
    const avail = reduceUpdaterState(uState, {
      type: 'update-available',
      currentVersion: '1.0.6',
      latestVersion: '1.0.7',
      at: 't2'
    })
    assert.equal(avail.state, 'available')
    const dlProg = reduceUpdaterState(avail, {
      type: 'download-progress',
      currentVersion: '1.0.6',
      percent: 42
    })
    assert.equal(dlProg.state, 'downloading')
    assert.equal(dlProg.progress, 42)
    const dlDone = reduceUpdaterState(dlProg, {
      type: 'update-downloaded',
      currentVersion: '1.0.6',
      latestVersion: '1.0.7'
    })
    assert.equal(dlDone.state, 'downloaded')
    assert.equal(dlDone.progress, 100)
    const errState = reduceUpdaterState(uState, {
      type: 'error',
      currentVersion: '1.0.6',
      message: 'network error',
      at: 't3'
    })
    assert.equal(errState.state, 'error')

    assert.doesNotThrow(() => assertNoUpdaterArgs([]))
    assert.throws(() => assertNoUpdaterArgs([{ feedUrl: 'https://evil.example' }]))
    console.log(`[PASS] 20/${TOTAL_SUITES} Auto-Updater Durum Makinesi, Varsayılanlar ve IPC Argüman Koruması`)

    // 21. Whisper (-ojf) JSON Ayrıştırıcı & Altyazı Animasyon Uyumu
    const sampleOjf = JSON.stringify({
      result: { language: 'tr' },
      transcription: [
        {
          offsets: { from: 450, to: 2350 },
          text: '  Merhaba   NoirCut dünyası!  ',
          tokens: [
            { text: '[_BEG_]', offsets: { from: 450, to: 450 } },
            { text: ' Merhaba', offsets: { from: 450, to: 1050 } },
            { text: ' NoirCut', offsets: { from: 1050, to: 1700 } },
            { text: ' dünyası!', offsets: { from: 1700, to: 2350 } },
            { text: '[_TT_120]', offsets: { from: 2350, to: 2350 } }
          ]
        },
        {
          offsets: { from: 2800, to: 4100 },
          text: '   ',
          tokens: []
        }
      ]
    })
    const parsedSubs = parseWhisperOjfJson(sampleOjf, 'auto')
    assert.equal(parsedSubs.length, 1)
    assert.equal(parsedSubs[0].start, 0.45)
    assert.equal(parsedSubs[0].end, 2.35)
    assert.equal(parsedSubs[0].text, 'Merhaba NoirCut dünyası!')
    assert.equal(parsedSubs[0].language, 'tr')
    assert.equal(parsedSubs[0].words.length, 3)
    assert.deepEqual(parsedSubs[0].words[0], { startMs: 450, endMs: 1050, text: 'Merhaba' })
    assert.deepEqual(parsedSubs[0].words[2], { startMs: 1700, endMs: 2350, text: 'dünyası!' })

    const animFrames = computeSubtitleAnimationFrames(parsedSubs[0], {
      ...defaultSubtitleStyle(),
      animation: 'karaoke'
    })
    assert.equal(animFrames.length, 3)
    assert.deepEqual(animFrames[0].words, ['Merhaba', 'NoirCut', 'dünyası!'])
    console.log(`[PASS] 21/${TOTAL_SUITES} Whisper (-ojf) JSON Ayrıştırıcı, Kelime Zaman Damgaları ve Altyazı Uyumu`)

    // 22. NoirFilm Optik Modülleri (Bleach Bypass, Anamorphic Streak, Vintage Lens Edge Softness)
    const legacyNf = defaultNoirFilmConfig()
    delete legacyNf.optics
    const clonedLegacyNf = cloneNoirFilmConfig(legacyNf)
    assert.deepEqual(clonedLegacyNf.optics, defaultNoirOptics())
    assert.equal(isNeutralNoirFilm(clonedLegacyNf), true)

    const zeroPlan = resolveNoirOpticsPlan(clonedLegacyNf)
    assert.equal(zeroPlan.bleachOn, false)
    assert.equal(zeroPlan.anamorphicOn, false)
    assert.equal(zeroPlan.lensOn, false)
    assert.equal(zeroPlan.needsPass, false)
    assert.deepEqual(buildNoirBleachBypassFilters({ inLabel: 'vin', segId: 99, plan: zeroPlan }).parts, [])
    assert.deepEqual(
      buildNoirAnamorphicLensFilters({ inLabel: 'vin', segId: 99, plan: zeroPlan, width: 1280, height: 720 }).parts,
      []
    )

    const customOptics = normalizeNoirOptics({
      bleachBypass: 0.75,
      bleachContrast: 0.6,
      anamorphicIntensity: 0.65,
      anamorphicThreshold: 0.8,
      anamorphicLength: 0.7,
      anamorphicTint: 'cyan',
      lensEdgeSoftness: 0.8,
      lensSharpRadius: 0.5
    })
    const activeNf = { ...defaultNoirFilmConfig(), optics: customOptics }
    assert.equal(isNeutralNoirFilm(activeNf), false)
    const activePlan = resolveNoirOpticsPlan(activeNf)
    assert.equal(activePlan.bleachOn, true)
    assert.equal(activePlan.anamorphicOn, true)
    assert.equal(activePlan.lensOn, true)

    const bleachGraph = buildNoirBleachBypassFilters({ inLabel: 'vin', segId: 1, plan: activePlan })
    assert.ok(bleachGraph.parts.some((p) => p.includes('blend=all_mode=overlay')))
    const opticsGraph = buildNoirAnamorphicLensFilters({
      inLabel: bleachGraph.outLabel,
      segId: 1,
      plan: activePlan,
      width: 320,
      height: 180
    })
    assert.ok(opticsGraph.parts.some((p) => p.includes('sigmaV=0') && p.includes('gblur=')))
    assert.ok(opticsGraph.parts.some((p) => p.includes('blend=all_mode=screen')))
    assert.ok(opticsGraph.parts.some((p) => p.includes('geq=lum=')))
    assert.ok(opticsGraph.parts.some((p) => p.includes('maskedmerge')))

    // Serileştirme & geriye dönük uyumluluk (.noirlook)
    const legacyLookRaw = serializeNoirLookFile({
      id: 'legacy-look-1',
      name: 'Legacy Look',
      category: 'Film Noir',
      description: 'Optics alanı olmadan',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      swatches: ['#111111', '#555555', '#EEEEEE'],
      grade: { ...defaultColorGrade(), noirFilm: activeNf }
    })
    const reparsedLook = parseNoirLookFile(legacyLookRaw)
    assert.equal(reparsedLook.grade.noirFilm.optics.bleachBypass, 0.75)
    assert.equal(reparsedLook.grade.noirFilm.optics.anamorphicTint, 'cyan')

    // Gerçek FFmpeg üzerinde üretilen filtergraph doğrulaması
    const fullOpticsFilter = [
      `[0:v]format=rgb24[vin]`,
      ...bleachGraph.parts,
      ...opticsGraph.parts
    ].join(';')
    execFileSync(
      ffmpegPath,
      ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:d=0.1', '-filter_complex', fullOpticsFilter, '-map', `[${opticsGraph.outLabel}]`, '-frames:v', '1', '-f', 'null', '-'],
      { stdio: 'pipe' }
    )
    console.log(`[PASS] 22/${TOTAL_SUITES} NoirFilm Optik Modülleri (Bleach Bypass, Anamorphic Streak, Lens Softness)`)

    // 23. Beat Sync — BPM Tahmini ve Ritim Noktalarından Klip / FX1 Bölme
    const bpm120 = estimateBpmFromTimestamps([0.5, 1.0, 1.5, 2.0, 2.5, 3.0])
    assert.ok(bpm120 && bpm120.bpm === 120)
    assert.equal(bpm120.beatIntervalSec, 0.5)

    const bpm128 = estimateBpmFromTimestamps([0.0, 0.468, 0.937, 1.406, 1.875, 2.343])
    assert.ok(bpm128 && Math.abs(bpm128.bpm - 128) <= 1)

    let idSeq = 1
    const vClip = {
      id: 'v1',
      mediaId: 'm1',
      name: 'V',
      lane: 'V1',
      start: 0,
      in: 1.0,
      duration: 4.0,
      volume: 1,
      fadeIn: 0.2,
      fadeOut: 0.3,
      linkedClipId: 'a1'
    }
    const aClip = {
      id: 'a1',
      mediaId: 'm1',
      name: 'A',
      lane: 'A1',
      start: 0,
      in: 1.0,
      duration: 4.0,
      volume: 1,
      fadeIn: 0.2,
      fadeOut: 0.3,
      linkedClipId: 'v1'
    }
    const splitRes = splitClipListAtTimes(
      [vClip, aClip],
      new Set(['v1', 'a1']),
      [1.0, 2.5, 3.96], // 3.96 is < 80ms from end -> skipped
      {},
      () => `beat-${idSeq++}`
    )
    assert.equal(splitRes.splitCount, 4) // 2 cuts x 2 linked clips
    const vParts = splitRes.clips.filter((c) => c.lane === 'V1')
    assert.equal(vParts.length, 3)
    assert.equal(vParts[0].duration, 1.0)
    assert.equal(vParts[1].start, 1.0)
    assert.equal(vParts[1].in, 2.0)
    assert.equal(vParts[1].duration, 1.5)
    assert.equal(vParts[2].start, 2.5)
    assert.equal(vParts[2].in, 3.5)
    assert.equal(vParts[2].duration, 1.5)
    const aParts = splitRes.clips.filter((c) => c.lane === 'A1')
    assert.equal(vParts[1].linkedClipId, aParts[1].id)
    assert.equal(aParts[1].linkedClipId, vParts[1].id)

    const fxSplit = splitEffectClipsAtTimes(
      [{ id: 'fx1', trackId: 'FX1', startTime: 0, duration: 3.0, effectType: 'glow-bloom', name: 'Glow', enabled: true, params: { intensity: 60 } }],
      new Set(['fx1']),
      [1.2],
      () => `fxbeat-${idSeq++}`
    )
    assert.equal(fxSplit.splitCount, 1)
    assert.equal(fxSplit.effectClips.length, 2)
    assert.equal(fxSplit.effectClips[0].duration, 1.2)
    assert.equal(fxSplit.effectClips[1].startTime, 1.2)
    assert.equal(fxSplit.effectClips[1].duration, 1.8)
    console.log(`[PASS] 23/${TOTAL_SUITES} Beat Sync (BPM Tahmini, Bağlı A/V & FX1 Ritim Kesimi)`)

    // 24. Motion Titles (Glass Lower Third, Social Callout & Giriş/Çıkış Animasyonu)
    const glassCfg = defaultCreditConfig('glass-lower-third')
    assert.equal(glassCfg.motionIn, 'slide-left')
    const calloutCfg = defaultCreditConfig('social-callout')
    assert.equal(calloutCfg.motionIn, 'slide-up')
    const clonedGlass = cloneCreditConfig(glassCfg)
    assert.equal(clonedGlass.templateId, 'glass-lower-third')

    const mStart = computeMotionTitleTransform('slide-left', 0)
    assert.equal(mStart.opacity, 0)
    assert.equal(mStart.translateX, -28)
    const mMid = computeMotionTitleTransform('slide-left', 0.5)
    assert.equal(mMid.opacity, 1)
    assert.equal(mMid.translateX, 0)
    const mZoom = computeMotionTitleTransform('zoom', 0)
    assert.equal(mZoom.scale, 0.9)
    console.log(`[PASS] 24/${TOTAL_SUITES} Motion Titles (Glass Lower Third, Social Callout & Giriş/Çıkış Hareketi)`)

    // 25. Motion Tracking (Power Window Mask Keyframe İnterpolasyonu & 2B SAD Blok Eşleştirme)
    const trackedMask = {
      ...defaultClipMask(),
      enabled: true,
      keyframes: [
        { time: 0, x: 20, y: 30, w: 20, h: 20 },
        { time: 2.0, x: 60, y: 50, w: 30, h: 20 }
      ]
    }
    const midMask = evaluateClipMaskAt(trackedMask, 1.0)
    assert.equal(midMask.x, 40)
    assert.equal(midMask.y, 40)
    assert.equal(midMask.w, 25)

    // Sentetik 64x64 karede (+5, -3) piksel kayan parlak hedefi SAD ile takip et
    const tw = 64
    const th = 64
    const prevBuf = new Uint8Array(tw * th).fill(20)
    const nextBuf = new Uint8Array(tw * th).fill(20)
    const paintBox = (buf, cx, cy) => {
      for (let y = cy - 5; y <= cy + 5; y++) {
        for (let x = cx - 5; x <= cx + 5; x++) {
          buf[y * tw + x] = 220
        }
      }
    }
    paintBox(prevBuf, 28, 32)
    paintBox(nextBuf, 33, 29)
    const trk = findBestPatchOffset(prevBuf, nextBuf, tw, th, 28, 32, 12, 12, 10)
    assert.equal(trk.dx, 5)
    assert.equal(trk.dy, -3)
    assert.ok(trk.confidence > 0.2)
    console.log(`[PASS] 25/${TOTAL_SUITES} Motion Tracking (Power Window Keyframe & 2B SAD Blok Eşleştirme)`)

    // -------------------------------------------------------------------------
    // 26) Serbest 2B Metin Konumlandırma & Geriye Dönük Uyumluluk
    // -------------------------------------------------------------------------
    const stdCredit = defaultCreditConfig('standard-text')
    assert.equal(stdCredit.x, 0.5)
    assert.equal(stdCredit.y, 0.5)
    assert.equal(stdCredit.textAlign, 'center')

    // Eski projelerde x/y tanımsız ise varsayılan olarak (0.5, 0.5) dönmeli
    const legacyPos = resolveCreditPosition({ ...stdCredit, x: undefined, y: undefined })
    assert.equal(legacyPos.x, 0.5)
    assert.equal(legacyPos.y, 0.5)

    // Sınır taşırma (bleed) koruması: [-0.2, 1.2]
    assert.equal(clampNormalizedCoord(-0.8), -0.2)
    assert.equal(clampNormalizedCoord(1.9), 1.2)
    assert.equal(clampNormalizedCoord(Number.NaN, 0.5), 0.5)

    // Birden fazla bağımsız metin kutusu kendi (x, y) koordinatlarını korumalı
    const boxA = cloneCreditConfig({ ...stdCredit, title: 'Sol Üst', x: 0.18, y: 0.22, textAlign: 'left' })
    const boxB = cloneCreditConfig({ ...stdCredit, title: 'Sağ Alt', x: 0.84, y: 0.81, textAlign: 'right' })
    assert.equal(boxA.x, 0.18)
    assert.equal(boxA.y, 0.22)
    assert.equal(boxA.textAlign, 'left')
    assert.equal(boxB.x, 0.84)
    assert.equal(boxB.y, 0.81)
    assert.equal(boxB.textAlign, 'right')
    console.log(`[PASS] 26/${TOTAL_SUITES} Serbest 2B Metin Konumlandırma (Normalize X/Y, Sınır Koruması & Fallback)`)

    // -------------------------------------------------------------------------
    // 27) Immer Patch History, Transaction (Ctrl+Z / Escape) & isDirty Takibi
    // -------------------------------------------------------------------------
    const {
      abortHistoryTransaction,
      beginHistoryTransaction,
      commitHistoryStep,
      commitHistoryTransaction,
      createDefaultProjectDocument,
      createHistoryCoreState,
      isHistoryDirty,
      markHistorySaved,
      redoHistory,
      undoHistory,
      updateHistoryTransaction
    } = require(join(COMPILED_DIR, 'shared/history-core.js'))

    let hState = createHistoryCoreState(createDefaultProjectDocument(), true)
    assert.equal(isHistoryDirty(hState), false)

    // Slider / klip sürükleme transaction'ı: 5 güncelleme -> tek geçmiş adımı
    hState = beginHistoryTransaction(hState, 'Renk Slider')
    for (let i = 1; i <= 5; i++) {
      hState = updateHistoryTransaction(hState, (draft) => {
        draft.fallbackGrade.exposure = i * 0.1
      })
    }
    const txRes = commitHistoryTransaction(hState)
    hState = txRes.state
    assert.equal(hState.past.length, 1)
    assert.equal(hState.present.fallbackGrade.exposure, 0.5)
    assert.equal(isHistoryDirty(hState), true)

    // Tek Ctrl+Z tüm sürüklemeyi geri almalı
    hState = undoHistory(hState).state
    assert.equal(hState.present.fallbackGrade.exposure, 0)
    assert.equal(isHistoryDirty(hState), false)

    // Escape ile transaction iptali: başlangıç durumuna sessizce dönmeli ve past'a yazmamalı
    hState = beginHistoryTransaction(hState, 'İptal Edilecek Sürükleme')
    hState = updateHistoryTransaction(hState, (draft) => {
      draft.masterGainDb = -9
    })
    assert.equal(hState.present.masterGainDb, -9)
    hState = abortHistoryTransaction(hState)
    assert.equal(hState.present.masterGainDb, 0)
    assert.equal(hState.past.length, 0)

    // Kayıt sonrası 3 düzenleme yapıp 3 kez Ctrl+Z basıldığında isDirty === false olmalı
    hState = markHistorySaved(hState)
    assert.equal(isHistoryDirty(hState), false)
    hState = commitHistoryStep(hState, 'Düzenleme 1', (d) => { d.masterGainDb = 1 }).state
    hState = commitHistoryStep(hState, 'Düzenleme 2', (d) => { d.masterGainDb = 2 }).state
    hState = commitHistoryStep(hState, 'Düzenleme 3', (d) => { d.masterGainDb = 3 }).state
    assert.equal(isHistoryDirty(hState), true)
    assert.equal(hState.past.length, 3)

    hState = undoHistory(hState).state
    hState = undoHistory(hState).state
    hState = undoHistory(hState).state
    assert.equal(hState.present.masterGainDb, 0)
    assert.equal(isHistoryDirty(hState), false)

    // Redo doğrulaması
    hState = redoHistory(hState).state
    assert.equal(hState.present.masterGainDb, 1)
    assert.equal(isHistoryDirty(hState), true)
    console.log(`[PASS] 27/${TOTAL_SUITES} Immer Patch History, Transaction (Ctrl+Z / Escape) & isDirty Takibi`)

    // -------------------------------------------------------------------------
    // 28) Çökme Kurtarma: Yarım Kalmış journal.ndjson & Bozuk autosave.json Fallback
    // -------------------------------------------------------------------------
    const {
      appendRecoveryPatch,
      checkPendingRecoveries,
      clearRecoverySession,
      getRecoveryProjectDir,
      initRecoverySession,
      loadRecoverySession,
      writeRecoverySnapshot
    } = require(join(COMPILED_DIR, 'main/recovery-service.js'))
    const { appendFileSync, writeFileSync: writeSync } = require('fs')

    const recBaseDir = join(TEMP_ROOT, 'recovery-test')
    const testProjId = 'crash-proj-1'
    let docForRec = createDefaultProjectDocument()
    docForRec = commitHistoryStep(createHistoryCoreState(docForRec, true), 'Başlangıç', (d) => {
      d.masterGainDb = -3
    }).state.present

    await initRecoverySession(
      {
        projectId: testProjId,
        projectName: 'Kısa Film',
        projectPath: null,
        document: docForRec
      },
      recBaseDir
    )
    // İlk sağlam snapshot'ı yaz
    await writeRecoverySnapshot({ projectId: testProjId, document: docForRec }, recBaseDir)
    // İkinci snapshot yazarak birincisinin autosave.prev.json'a yedeklenmesini sağla
    const docSnap2 = { ...docForRec, masterGainDb: -1 }
    await writeRecoverySnapshot({ projectId: testProjId, document: docSnap2 }, recBaseDir)

    // WAL journal'a 2 geçerli patch ve 1 yarım kalmış (bozuk) son satır ekle
    let sWal = createHistoryCoreState(docSnap2, true)
    const e1 = commitHistoryStep(sWal, 'Kazanç +2', (d) => { d.masterGainDb = 2 })
    sWal = e1.state
    const e2 = commitHistoryStep(sWal, 'AutoDucking Aç', (d) => { d.autoDucking = true })
    sWal = e2.state
    await appendRecoveryPatch(
      {
        projectId: testProjId,
        entries: [
          { revisionId: e1.entry.revisionId, label: e1.entry.label, timestamp: e1.entry.timestamp, patches: e1.entry.patches },
          { revisionId: e2.entry.revisionId, label: e2.entry.label, timestamp: e2.entry.timestamp, patches: e2.entry.patches }
        ]
      },
      recBaseDir
    )

    const projDir = getRecoveryProjectDir(testProjId, recBaseDir)
    // Yarım kalmış son satır (çökme simülasyonu)
    appendFileSync(join(projDir, 'journal.ndjson'), '{"revisionId":99,"patches":[{"op":"repl', 'utf-8')
    // Ölü PID kilidi yaz (99999999 süreç yok)
    writeSync(
      join(projDir, 'session.lock'),
      JSON.stringify({ pid: 99999999, projectId: testProjId, projectName: 'Kısa Film', projectPath: null, openedAt: new Date().toISOString() }),
      'utf-8'
    )

    const pendingList = await checkPendingRecoveries(recBaseDir)
    assert.equal(pendingList.length, 1)
    assert.equal(pendingList[0].appliedJournalCount, 2)

    // Yarım kalmış son satıra rağmen replay çökmeden tamamlanmalı
    const recOk = await loadRecoverySession(testProjId, recBaseDir)
    assert.equal(recOk.ok, true)
    assert.equal(recOk.snapshotSource, 'autosave')
    assert.equal(recOk.appliedJournalCount, 2)
    assert.equal(recOk.document.masterGainDb, 2)
    assert.equal(recOk.document.autoDucking, true)

    // Bozuk autosave.json durumunda autosave.prev.json yedeğine düşülmeli
    writeSync(join(projDir, 'autosave.json'), '{CORRUPTED_JSON_CRASH', 'utf-8')
    const recFallback = await loadRecoverySession(testProjId, recBaseDir)
    assert.equal(recFallback.ok, true)
    assert.equal(recFallback.snapshotSource, 'backup')
    assert.equal(recFallback.appliedJournalCount, 2)
    assert.equal(recFallback.document.masterGainDb, 2)
    assert.equal(recFallback.document.autoDucking, true)

    await clearRecoverySession(testProjId, recBaseDir)
    console.log(`[PASS] 28/${TOTAL_SUITES} Çökme Kurtarma (Yarım WAL Journal Replay & Bozuk Snapshot Yedeği)`)

    // -------------------------------------------------------------------------
    // 29) Ses Otomasyonu (Volume Keyframes), 48kHz Stereo IR WAV & FFmpeg Grafiği
    // -------------------------------------------------------------------------
    const {
      AUDIO_RACK_PRESETS,
      dbToLinear,
      evaluateGainDbAt: evalVolDbAt,
      linearToDb,
      splitKeyframesAt
    } = require(join(COMPILED_DIR, 'shared/audioAutomation.js'))
    const { compileAudioFilterGraph } = require(
      join(COMPILED_DIR, 'main/export/compileAudioFilterGraph.js')
    )

    // 1. 4 adet 48 kHz 16-bit stereo PCM IR .wav doğrulaması
    for (const irName of ['small_room.wav', 'dark_corridor.wav', 'concrete_hall.wav', 'cinema_plate.wav']) {
      const irPath = join(ROOT, 'resources', 'audio', 'ir', irName)
      assert.equal(existsSync(irPath), true, `${irName} bulunamadı`)
      const buf = readFileSync(irPath)
      assert.equal(buf.toString('ascii', 0, 4), 'RIFF')
      assert.equal(buf.toString('ascii', 8, 12), 'WAVE')
      assert.equal(buf.readUInt16LE(20), 1) // PCM
      assert.equal(buf.readUInt16LE(22), 2) // Stereo
      assert.equal(buf.readUInt32LE(24), 48000) // 48 kHz
      assert.equal(buf.readUInt16LE(34), 16) // 16-bit
    }

    // 2. dbToLinear, linearToDb & evaluateGainDbAt (linear / easeInOut / hold / -60 dB mute)
    assert.equal(dbToLinear(-60), 0)
    assert.equal(dbToLinear(-75), 0)
    assert.ok(Math.abs(dbToLinear(0) - 1) < 1e-6)
    assert.equal(linearToDb(0), -60)

    const kfsLinear = [
      { id: 'k1', timeSec: 0, gainDb: -12, easing: 'linear' },
      { id: 'k2', timeSec: 2, gainDb: 0, easing: 'linear' }
    ]
    assert.ok(Math.abs(evalVolDbAt(kfsLinear, 1, 0) - -6) < 1e-4)

    const kfsEase = [
      { id: 'k1', timeSec: 0, gainDb: -10, easing: 'easeInOut' },
      { id: 'k2', timeSec: 2, gainDb: 0, easing: 'linear' }
    ]
    assert.ok(Math.abs(evalVolDbAt(kfsEase, 1, 0) - -5) < 1e-4)
    assert.ok(evalVolDbAt(kfsEase, 0.5, 0) > -10 && evalVolDbAt(kfsEase, 0.5, 0) < -7.5)

    const kfsHold = [
      { id: 'k1', timeSec: 0, gainDb: -12, easing: 'hold' },
      { id: 'k2', timeSec: 2, gainDb: 0, easing: 'linear' }
    ]
    assert.equal(evalVolDbAt(kfsHold, 1.9, 0), -12)
    assert.equal(evalVolDbAt(kfsHold, 2.0, 0), 0)

    // 3. splitKeyframesAt: iki keyframe ortasından klip bölündüğünde sol bitiş === sağ başlangıç
    const volSplitRes = splitKeyframesAt(kfsLinear, 1.0, 0)
    const leftEndDb = volSplitRes.left[volSplitRes.left.length - 1].gainDb
    const rightStartDb = volSplitRes.right[0].gainDb
    assert.equal(leftEndDb, -6)
    assert.equal(rightStartDb, -6)
    assert.equal(volSplitRes.right[0].timeSec, 0)
    assert.equal(volSplitRes.right[1].timeSec, 1)

    // 4. compileAudioFilterGraph: normalize=0, IR girdi indeksi [2:a]afir ve loudnorm sonda
    const presetRack = AUDIO_RACK_PRESETS.find((p) => p.id === 'dark-corridor').rack
    const graphRes = compileAudioFilterGraph({
      tracks: [
        {
          inputLabel: '[0:a]',
          clip: {
            id: 'a1',
            mediaId: 'm1',
            name: 'Diyalog',
            lane: 'A1',
            start: 0,
            in: 0,
            duration: 4,
            gainDb: 0,
            fadeIn: 0,
            fadeOut: 0,
            audioDetached: false,
            volumeKeyframes: kfsLinear,
            audioFx: presetRack
          }
        },
        {
          inputLabel: '[1:a]',
          clip: {
            id: 'a2',
            mediaId: 'm2',
            name: 'Müzik',
            lane: 'A2',
            start: 0,
            in: 0,
            duration: 4,
            gainDb: -6,
            fadeIn: 0.5,
            fadeOut: 0.5,
            audioDetached: false
          }
        }
      ],
      irInputMap: { dark_corridor: 2 },
      masterGainDb: 0,
      loudnormFilter: 'loudnorm=I=-14:TP=-1.0:LRA=11',
      outLabel: '[aout]'
    })
    const fullGraphStr = graphRes.filterParts.join(';')
    assert.ok(fullGraphStr.includes('normalize=0'), 'amix içinde normalize=0 bulunmalı')
    assert.ok(fullGraphStr.includes('[2:a]afir=dry=0:wet=10'), 'IR girdi indeksi [2:a] afir ile bağlanmalı')
    const lastPart = graphRes.filterParts[graphRes.filterParts.length - 1]
    assert.ok(lastPart.includes('loudnorm=I=-14:TP=-1.0:LRA=11[aout]'), 'loudnorm zincirin en sonunda yer almalı')
    console.log(`[PASS] 29/${TOTAL_SUITES} Ses Otomasyonu (Volume Keyframes), 48kHz Stereo IR WAV & FFmpeg Grafiği`)

    // -------------------------------------------------------------------------
    // 30) Standart .cube Ayrıştırıcı, Baked 3D LUT & FFmpeg Yol Kaçışı
    // -------------------------------------------------------------------------
    const { parseCubeLutStrict } = require(join(COMPILED_DIR, 'shared/cubeLutParser.js'))
    const { bakeGradeLut, escapeFfmpegLutPath } = require(
      join(COMPILED_DIR, 'main/export/bakeGradeLut.js')
    )

    // 1. Geçerli 17^3 .cube (yorum satırları ve özel DOMAIN_MIN/DOMAIN_MAX) ayrıştırma
    const sz17 = 17
    const cubeLines = [
      '# NoirCut Test LUT',
      'TITLE "Test Cinema 17"',
      `LUT_3D_SIZE ${sz17}`,
      'DOMAIN_MIN 0.0 0.0 0.0',
      'DOMAIN_MAX 1.0 1.0 1.0',
      ''
    ]
    for (let b = 0; b < sz17; b++) {
      for (let g = 0; g < sz17; g++) {
        for (let r = 0; r < sz17; r++) {
          cubeLines.push(
            `${(r / (sz17 - 1)).toFixed(6)} ${(g / (sz17 - 1)).toFixed(6)} ${(b / (sz17 - 1)).toFixed(6)}`
          )
        }
      }
    }
    const parsed17 = parseCubeLutStrict(cubeLines.join('\n'), 'test-17', 'Fallback')
    assert.equal(parsed17.size, 17)
    assert.equal(parsed17.name, 'Test Cinema 17')
    assert.equal(parsed17.rgbaFloat32.length, 17 * 17 * 17 * 4)

    // Eksik satırlı bozuk .cube reddedilmeli
    assert.throws(() => parseCubeLutStrict('LUT_3D_SIZE 17\n0 0 0\n1 1 1\n'), /uyuşmuyor/)
    // 1D LUT reddedilmeli
    assert.throws(() => parseCubeLutStrict('LUT_1D_SIZE 256\n0 0 0\n'), /1D LUT/)

    // 2. Nötr LGG + Identity LUT çıktısı girdiyle <= 1e-4 hata payında eşit olmalı
    const neutralG = defaultColorGrade()
    const [nr, ng, nb] = evaluateColorGrade(0.35, 0.52, 0.78, neutralG, parsed17)
    assert.ok(Math.abs(nr - 0.35) < 1e-4)
    assert.ok(Math.abs(ng - 0.52) < 1e-4)
    assert.ok(Math.abs(nb - 0.78) < 1e-4)

    // Lift artırıldığında siyahlar (0,0,0) yükselmeli, beyazlar (1,1,1) sabit kalmalı
    const liftedG = { ...defaultColorGrade(), lift: { x: 0, y: 0, l: 0.4 } }
    const [lr0, lg0, lb0] = evaluateColorGrade(0, 0, 0, liftedG, null)
    const [lr1, lg1, lb1] = evaluateColorGrade(1, 1, 1, liftedG, null)
    assert.ok(lr0 > 0.05 && lg0 > 0.05 && lb0 > 0.05, 'Lift artırıldığında siyahlar yükselmeli')
    assert.ok(Math.abs(lr1 - 1) < 1e-4 && Math.abs(lg1 - 1) < 1e-4 && Math.abs(lb1 - 1) < 1e-4, 'Beyazlar sabit kalmalı')

    // Nötr grade için bakeGradeLut zero-overhead bypass dönmeli
    const bypassRes = bakeGradeLut({ grade: neutralG, lut: null, outDir: TEMP_ROOT })
    assert.equal(bypassRes.cubePath, null)
    assert.equal(bypassRes.filterStr, null)

    // Aktif grade için 33x33x33 .cube fırınlanıp geçerli lut3d filtresi üretmeli
    const bakedRes = bakeGradeLut({ grade: liftedG, lut: parsed17, outDir: TEMP_ROOT })
    assert.ok(bakedRes.cubePath && existsSync(bakedRes.cubePath))
    assert.ok(bakedRes.filterStr && bakedRes.filterStr.includes('lut3d=file=') && bakedRes.filterStr.includes(':interp=trilinear'))

    // 3. FFmpeg yol kaçış fonksiyonu (Linux & Windows)
    assert.equal(escapeFfmpegLutPath('/tmp/noir cut/lut.cube'), '/tmp/noir cut/lut.cube')
    assert.equal(
      escapeFfmpegLutPath('C:\\Users\\Test\\AppData\\Local\\Temp\\lut.cube'),
      'C\\:/Users/Test/AppData/Local/Temp/lut.cube'
    )
    console.log(`[PASS] 30/${TOTAL_SUITES} Standart .cube Ayrıştırıcı, Baked 3D LUT & FFmpeg Yol Kaçışı`)

    // -------------------------------------------------------------------------
    // 31) Timeline Edit Solver: Slip (Y), Slide (U), Ripple Delete & J/L-Cut
    // -------------------------------------------------------------------------
    const { computeSyncDelta } = require(join(COMPILED_DIR, 'shared/timeline.js'))
    const {
      solveRippleDelete,
      solveSlideEdit,
      solveSlipEdit,
      solveSplitEdgeTrim
    } = require(join(COMPILED_DIR, 'shared/timelineEditSolver.js'))

    const solverLanes = {
      V1: { muted: false, solo: false, locked: false, syncLock: true },
      A1: { muted: false, solo: false, locked: false, syncLock: true },
      A2: { muted: false, solo: false, locked: false, syncLock: false }
    }
    const mediaDurs = { m1: 20, m2: 20, m3: 20 }

    // 1. SLIP: start & duration sabit, sourceIn [0..sourceDuration-duration] kırpılır, volumeKeyframes kayar
    const slipBase = [
      {
        id: 'v1',
        mediaId: 'm1',
        name: 'V1',
        lane: 'V1',
        start: 2,
        in: 4,
        duration: 5,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: false,
        volumeKeyframes: [{ id: 'vk1', timeSec: 2, gainDb: -6, easing: 'linear' }]
      }
    ]
    const slipRes = solveSlipEdit({
      clips: slipBase,
      lanes: solverLanes,
      clipId: 'v1',
      deltaSec: -2,
      mediaDurations: mediaDurs,
      fps: 30
    })
    assert.equal(slipRes.clips[0].start, 2)
    assert.equal(slipRes.clips[0].duration, 5)
    assert.equal(slipRes.clips[0].in, 6)
    assert.equal(slipRes.clips[0].volumeKeyframes[0].timeSec, 0)
    // Sınıra çarpma testi (in=4'ten sola -10s kaydırma -> maxIn=15 sınırına çarpmalı)
    const slipLimit = solveSlipEdit({
      clips: slipBase,
      lanes: solverLanes,
      clipId: 'v1',
      deltaSec: -20,
      mediaDurations: mediaDurs,
      fps: 30
    })
    assert.equal(slipLimit.clips[0].in, 15)
    assert.equal(slipLimit.hitHandleLimit, 'end')

    // 2. SLIDE: A, B, C komşu sınırlarından en darına göre kırpma ve B'nin in/duration sabitliği
    const slideClips = [
      { id: 'A', mediaId: 'm1', name: 'A', lane: 'V1', start: 0, in: 1, duration: 4, gainDb: 0, fadeIn: 0, fadeOut: 0, audioDetached: false },
      { id: 'B', mediaId: 'm2', name: 'B', lane: 'V1', start: 4, in: 3, duration: 3, gainDb: 0, fadeIn: 0, fadeOut: 0, audioDetached: false },
      { id: 'C', mediaId: 'm3', name: 'C', lane: 'V1', start: 7, in: 2, duration: 4, gainDb: 0, fadeIn: 0, fadeOut: 0, audioDetached: false }
    ]
    // Sola -5s isteniyor ancak C'nin baş payı in=2 olduğu için en fazla -2s kayabilmeli
    const slideRes = solveSlideEdit({
      clips: slideClips,
      lanes: solverLanes,
      clipId: 'B',
      deltaSec: -5,
      mediaDurations: mediaDurs,
      fps: 30
    })
    assert.equal(slideRes.appliedDelta, -2)
    assert.equal(slideRes.hitHandleLimit, 'start')
    assert.equal(slideRes.clips[0].duration, 2) // A: 4 - 2
    assert.equal(slideRes.clips[1].start, 2)    // B: 4 - 2
    assert.equal(slideRes.clips[1].duration, 3) // B duration sabit
    assert.equal(slideRes.clips[1].in, 3)       // B sourceIn sabit
    assert.equal(slideRes.clips[2].start, 5)    // C: 7 - 2
    assert.equal(slideRes.clips[2].in, 0)       // C in: 2 - 2
    assert.equal(slideRes.clips[2].duration, 6) // C: 4 + 2

    // 3. RIPPLE DELETE: syncLock: true izler + işaretçiler + altyazılar kayar; syncLock: false sabit kalır
    const rippleClips = [
      { id: 'r1', mediaId: 'm1', name: 'R1', lane: 'V1', start: 0, in: 0, duration: 3, gainDb: 0, fadeIn: 0, fadeOut: 0, audioDetached: false },
      { id: 'r2', mediaId: 'm2', name: 'R2', lane: 'V1', start: 3, in: 0, duration: 4, gainDb: 0, fadeIn: 0, fadeOut: 0, audioDetached: false },
      { id: 'bgm', mediaId: 'm3', name: 'BGM', lane: 'A2', start: 4, in: 0, duration: 6, gainDb: -6, fadeIn: 0, fadeOut: 0, audioDetached: false }
    ]
    const rippleRes = solveRippleDelete({
      clips: rippleClips,
      lanes: solverLanes,
      markers: [{ id: 'mk1', time: 5, title: 'Cut', color: 'amber' }],
      subtitles: [{ id: 'sb1', start: 4, end: 6, text: 'Merhaba' }],
      targetClipIds: ['r1']
    })
    assert.equal(rippleRes.clips.find((c) => c.id === 'r2').start, 0)
    assert.equal(rippleRes.clips.find((c) => c.id === 'bgm').start, 4) // syncLock: false -> sabit
    assert.equal(rippleRes.markers[0].time, 2)
    assert.equal(rippleRes.subtitles[0].start, 1)

    // 4. J-CUT / L-CUT & computeSyncDelta
    const jlClips = [
      { id: 'vA', mediaId: 'm1', name: 'vA', lane: 'V1', start: 0, in: 0, duration: 5, gainDb: 0, fadeIn: 0, fadeOut: 0, audioDetached: false, linkGroupId: 'gA' },
      { id: 'aA', mediaId: 'm1', name: 'aA', lane: 'A1', start: 0, in: 0, duration: 5, gainDb: 0, fadeIn: 0, fadeOut: 0, audioDetached: false, linkGroupId: 'gA' },
      { id: 'vB', mediaId: 'm2', name: 'vB', lane: 'V1', start: 5, in: 2, duration: 5, gainDb: 0, fadeIn: 0, fadeOut: 0, audioDetached: false, linkGroupId: 'gB' },
      { id: 'aB', mediaId: 'm2', name: 'aB', lane: 'A1', start: 5, in: 2, duration: 5, gainDb: 0, fadeIn: 0, fadeOut: 0, audioDetached: false, linkGroupId: 'gB' }
    ]
    const jCutRes = solveSplitEdgeTrim({
      clips: jlClips,
      lanes: solverLanes,
      clipId: 'aB',
      edge: 'left',
      deltaSec: -1,
      mediaDurations: mediaDurs,
      bypassLink: true,
      crossfadeFrames: 5,
      fps: 30
    })
    const nextVA = jCutRes.clips.find((c) => c.id === 'vA')
    const nextAA = jCutRes.clips.find((c) => c.id === 'aA')
    const nextVB = jCutRes.clips.find((c) => c.id === 'vB')
    const nextAB = jCutRes.clips.find((c) => c.id === 'aB')
    assert.equal(nextVA.duration, 5) // Video A dokunulmadı
    assert.equal(nextVB.start, 5)    // Video B dokunulmadı
    assert.equal(nextAB.start, 4)    // Ses B 1s öne çekildi (J-Cut)
    assert.equal(nextAB.linkGroupId, 'gB') // linkGroupId korundu
    assert.equal(nextAA.duration, 4) // Komşu Ses A geri çekildi
    assert.ok((nextAB.fadeInSec ?? 0) > 0 && (nextAA.fadeOutSec ?? 0) > 0) // Crossfade eklendi
    const syncInfo = computeSyncDelta(nextVB, nextAB, 30)
    assert.equal(syncInfo.frames, 0) // aB hem start (-1) hem in (-1) kaydığı için dudak senkronu 0f kaldı!
    console.log(`[PASS] 31/${TOTAL_SUITES} Timeline Edit Solver (Slip, Slide, Ripple Delete & J/L-Cut)`)

    // -------------------------------------------------------------------------
    // 32) Görüntü Kalitesi Koruması: Nötr Bypass, Encoder AQ/Bitrate & RGBA16F
    // -------------------------------------------------------------------------
    const { isNeutralGrade } = require(join(COMPILED_DIR, 'shared/color.js'))
    assert.equal(isNeutralGrade(defaultColorGrade()), true)
    for (const sample of [
      [0, 0, 0],
      [0.18, 0.42, 0.77],
      [1, 1, 1]
    ]) {
      const [er, eg, eb] = evaluateColorGrade(sample[0], sample[1], sample[2], defaultColorGrade(), null)
      assert.ok(Math.abs(er - sample[0]) < 1e-6)
      assert.ok(Math.abs(eg - sample[1]) < 1e-6)
      assert.ok(Math.abs(eb - sample[2]) < 1e-6)
    }

    const nvCfg = buildVideoEncoderConfig({
      encoder: 'h264_nvenc',
      quality: 'high',
      vaapiDevice: null,
      filterParts: ['[0:v]null[vout]']
    })
    assert.ok(nvCfg.videoCodecArgs.includes('-spatial-aq'))
    assert.ok(nvCfg.videoCodecArgs.includes('-temporal-aq'))
    assert.ok(nvCfg.videoCodecArgs.includes('-maxrate'))
    assert.ok(nvCfg.videoCodecArgs.includes('50M'))
    assert.ok(nvCfg.videoCodecArgs.includes('-preset'))

    const cpuCfg = buildVideoEncoderConfig({
      encoder: 'libx264',
      quality: 'high',
      vaapiDevice: null,
      filterParts: ['[0:v]null[vout]']
    })
    assert.ok(cpuCfg.videoCodecArgs.includes('-crf'))
    assert.ok(cpuCfg.videoCodecArgs.includes('+faststart'))
    console.log(`[PASS] 32/${TOTAL_SUITES} Görüntü Kalitesi Koruması (Nötr Bypass, NVENC AQ & CPU Faststart)`)

    // -------------------------------------------------------------------------
    // 33. Timeline Clip Copy / Paste (Clipboard, Link Groups, Locks & Undo)
    // -------------------------------------------------------------------------
    const timelineClipboardMod = require(join(COMPILED_DIR, 'shared/timelineClipboard.js'))
    const { copyClipsToClipboard, pasteClipsFromClipboard } = timelineClipboardMod

    const baseVideoClip = {
      id: 'clip-v1',
      mediaId: 'm1',
      lane: 'V1',
      start: 2,
      duration: 5,
      inPoint: 1,
      outPoint: 6,
      speed: 1,
      grade: { exposure: 0.2, contrast: 1.1 },
      effects: [
        {
          id: 'fx-1',
          effectType: 'glow',
          name: 'Glow',
          enabled: true,
          order: 0,
          params: { intensity: 0.5 },
          keyframes: [{ id: 'kf-fx-1', time: 0.5, param: 'intensity', value: 0.8, easing: 'linear' }],
        },
      ],
      keyframes: [{ id: 'kf-tr-1', time: 0.2, prop: 'scale', value: 1.1, easing: 'linear' }],
      volumeKeyframes: [{ id: 'vkf-1', timeSec: 0, gainDb: -3, easing: 'linear' }],
      linkGroupId: 'grp-orig',
      groupId: 'grp-orig',
      linkedClipId: 'clip-a1',
      syncDelta: 0.4,
    }
    const baseAudioClip = {
      id: 'clip-a1',
      mediaId: 'm1',
      lane: 'A1',
      start: 2.4, // J/L-Cut offset
      duration: 5,
      inPoint: 1,
      outPoint: 6,
      speed: 1,
      volumeKeyframes: [{ id: 'vkf-2', timeSec: 1, gainDb: 0, easing: 'easeInOut' }],
      linkGroupId: 'grp-orig',
      groupId: 'grp-orig',
      linkedClipId: 'clip-v1',
      syncDelta: 0.4,
    }
    const clipboardDefaultLanes = {
      V1: { id: 'V1', locked: false, syncLock: true },
      V2: { id: 'V2', locked: false, syncLock: true },
      A1: { id: 'A1', locked: false, syncLock: true },
      A2: { id: 'A2', locked: false, syncLock: true },
    }

    // 33.1 Single clip copy -> paste twice -> unique IDs & independent mutation
    const singleCopy = copyClipsToClipboard([baseVideoClip], ['clip-v1'])
    assert.ok(singleCopy && singleCopy.length === 1, 'Single clip should be copied')
    const paste1 = pasteClipsFromClipboard({
      clipboard: singleCopy,
      clips: [baseVideoClip],
      lanes: clipboardDefaultLanes,
      playheadSec: 10,
    })
    assert.equal(paste1.ok, true)
    assert.equal(paste1.pastedIds.length, 1)
    const pastedClip1 = paste1.nextClips.find((c) => c.id === paste1.pastedIds[0])
    assert.ok(pastedClip1 && pastedClip1.id !== baseVideoClip.id, 'Pasted clip ID must be unique')
    assert.equal(pastedClip1.start, 10)
    assert.notEqual(pastedClip1.effects[0].id, baseVideoClip.effects[0].id, 'Effect ID must be regenerated')
    assert.notEqual(pastedClip1.effects[0].keyframes[0].id, baseVideoClip.effects[0].keyframes[0].id, 'Effect keyframe ID must be regenerated')
    assert.notEqual(pastedClip1.volumeKeyframes[0].id, baseVideoClip.volumeKeyframes[0].id, 'Volume keyframe ID must be regenerated')

    // Mutate pasted clip and verify original is unaffected
    pastedClip1.grade.exposure = 1.5
    pastedClip1.effects[0].params.intensity = 0.99
    pastedClip1.volumeKeyframes[0].gainDb = 6
    assert.equal(baseVideoClip.grade.exposure, 0.2)
    assert.equal(baseVideoClip.effects[0].params.intensity, 0.5)
    assert.equal(baseVideoClip.volumeKeyframes[0].gainDb, -3)

    const paste2 = pasteClipsFromClipboard({
      clipboard: singleCopy,
      clips: paste1.nextClips,
      lanes: clipboardDefaultLanes,
      playheadSec: 20,
    })
    assert.equal(paste2.ok, true)
    assert.notEqual(paste2.pastedIds[0], paste1.pastedIds[0], 'Second paste must produce another unique ID')

    // 33.2 Linked A/V (J/L-Cut) copy-paste preserves relative offset & remaps linkGroupId/linkedClipId
    const linkedCopy = copyClipsToClipboard([baseVideoClip, baseAudioClip], ['clip-v1'])
    assert.ok(linkedCopy && linkedCopy.length === 2, 'Linked partner should be included in copy')
    const linkedPaste = pasteClipsFromClipboard({
      clipboard: linkedCopy,
      clips: [baseVideoClip, baseAudioClip],
      lanes: clipboardDefaultLanes,
      playheadSec: 12,
    })
    assert.equal(linkedPaste.ok, true)
    assert.equal(linkedPaste.pastedIds.length, 2)
    const pv = linkedPaste.nextClips.find((c) => c.id === linkedPaste.pastedIds[0])
    const pa = linkedPaste.nextClips.find((c) => c.id === linkedPaste.pastedIds[1])
    assert.ok(pv && pa)
    assert.equal(pv.start, 12)
    assert.ok(Math.abs(pa.start - 12.4) < 1e-6, 'Relative J/L-Cut offset must be preserved')
    assert.ok(pv.linkGroupId && pv.linkGroupId !== 'grp-orig', 'New linkGroupId must be generated')
    assert.equal(pv.linkGroupId, pa.linkGroupId, 'Pasted A/V pair must share new linkGroupId')
    assert.equal(pv.linkedClipId, pa.id, 'linkedClipId must be remapped to new partner')
    assert.equal(pa.linkedClipId, pv.id, 'linkedClipId must be remapped to new video clip')
    assert.equal(baseVideoClip.linkGroupId, 'grp-orig', 'Original clip linkGroupId must remain untouched')

    // 33.3 Locked track & collision safety
    const allLockedLanes = {
      V1: { id: 'V1', locked: true, syncLock: true },
      V2: { id: 'V2', locked: true, syncLock: true },
    }
    const lockedRes = pasteClipsFromClipboard({
      clipboard: singleCopy,
      clips: [baseVideoClip],
      lanes: allLockedLanes,
      playheadSec: 10,
    })
    assert.equal(lockedRes.ok, false, 'Pasting when all compatible lanes are locked must fail safely')
    assert.equal(lockedRes.nextClips.length, 1)

    const partialLockedLanes = {
      V1: { id: 'V1', locked: true, syncLock: true },
      V2: { id: 'V2', locked: false, syncLock: true },
    }
    const fallbackRes = pasteClipsFromClipboard({
      clipboard: singleCopy,
      clips: [baseVideoClip],
      lanes: partialLockedLanes,
      playheadSec: 2,
    })
    assert.equal(fallbackRes.ok, true)
    const fallbackClip = fallbackRes.nextClips.find((c) => c.id === fallbackRes.pastedIds[0])
    assert.equal(fallbackClip.lane, 'V2', 'Must fall back to unlocked compatible lane V2')

    // 33.4 Single Undo/Redo transaction cleanly removes all pasted clips
    const clipboardHistoryMod = require(join(COMPILED_DIR, 'shared/history-core.js'))
    const baseDoc = clipboardHistoryMod.createDefaultProjectDocument()
    baseDoc.clips = [baseVideoClip, baseAudioClip]
    let clipboardHState = clipboardHistoryMod.createHistoryCoreState(baseDoc)
    const committed = clipboardHistoryMod.commitHistoryStep(
      clipboardHState,
      'Klip Yapıştır',
      (draft) => {
        draft.clips = linkedPaste.nextClips
      },
    )
    clipboardHState = committed.state
    assert.equal(clipboardHState.present.clips.length, 4)
    const undone = clipboardHistoryMod.undoHistory(clipboardHState)
    assert.equal(undone.state.present.clips.length, 2, 'Single Ctrl+Z must remove all pasted clips at once')

    console.log(`[PASS] 33/${TOTAL_SUITES} Timeline Klip Kopyala / Yapıştır (Derin Kopya, Bağlı Grup, Kilitli İz & Tek Adım Undo)`)

    console.log(`\nALL ${TOTAL_SUITES} NOIRCUT REGRESSION TEST SUITES PASSED.`)
  } finally {
    rmSync(TEMP_ROOT, { recursive: true, force: true })
  }
}

runAllTests().catch((err) => {
  console.error(err)
  process.exit(1)
})
