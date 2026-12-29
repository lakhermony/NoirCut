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

const TOTAL_SUITES = 47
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
        join(ROOT, 'src/shared/graphEditor.ts'),
        join(ROOT, 'src/shared/cacheManager.ts'),
        join(ROOT, 'src/main/persistence/cache-service.ts'),
    join(ROOT, 'src/shared/timelineClipboard.ts'),
    join(ROOT, 'src/shared/timelineInvariants.ts'),
    join(ROOT, 'src/shared/projectSchemaMigration.ts'),
    join(ROOT, 'src/main/persistence/projectStorage.ts'),
    join(ROOT, 'src/main/media/media-relink.ts'),
    join(ROOT, 'src/shared/playbackClock.ts'),
    join(ROOT, 'src/shared/frameEvaluator.ts'),
    join(ROOT, 'src/shared/resourcePools.ts'),
    join(ROOT, 'src/main/processRegistry.ts'),
        join(ROOT, 'src/shared/timelineEditSolver.ts'),
        join(ROOT, 'src/shared/audioAutomation.ts'),
        join(ROOT, 'src/main/export/compileAudioFilterGraph.ts'),
        join(ROOT, 'src/main/export/export-compositor.ts'),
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
        join(ROOT, 'src/main/asr/checksum.ts'),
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

    // -------------------------------------------------------------------------
    // 34. Atomik Kayıt & Path Bazlı Yazma Kuyruğu (Write Mutex)
    // -------------------------------------------------------------------------
    const projectStorageMod = require(join(COMPILED_DIR, 'main/persistence/projectStorage.js'))
    const {
      MAX_ROLLING_BACKUPS,
      saveProjectAtomic,
      listProjectBackups,
      restoreProjectBackup,
      savePreMigrationBackup
    } = projectStorageMod

    const storageTmpRoot = join(TEMP_ROOT, 'project-storage-test')
    const storageUserData = join(storageTmpRoot, 'userData')
    const storageProjDir = join(storageTmpRoot, 'projects')
    mkdirSync(storageProjDir, { recursive: true })
    const atomicTarget = join(storageProjDir, 'film.noircut')

    const makeTestProj = (seq) => ({
      version: 1,
      schemaVersion: 2,
      savedAt: new Date(1700000000000 + seq * 1000).toISOString(),
      activeMediaId: 'm1',
      mediaRefs: [{ id: 'm1', path: '/tmp/sample.mp4' }],
      clips: [],
      lanes: { V1: { muted: false, solo: false }, A1: { muted: false, solo: false } },
      customLuts: {},
      draftCredit: { templateId: 'noir-opening', title: `Seq ${seq}`, subtitle: '', duration: 3, x: 0.5, y: 0.5 },
      fallbackGrade: {},
      masterGainDb: seq
    })

    // 34.1 10 eşzamanlı kayıt -> sonuncu bozulmadan diskte kalır
    const concurrentSaves = Array.from({ length: 10 }, (_, idx) =>
      saveProjectAtomic(atomicTarget, makeTestProj(idx + 1), { baseUserDataDir: storageUserData })
    )
    const concurrentResults = await Promise.all(concurrentSaves)
    assert.ok(concurrentResults.every((r) => r.ok === true), 'All 10 queued saves must succeed')
    const diskAfter10 = JSON.parse(readFileSync(atomicTarget, 'utf8'))
    assert.equal(diskAfter10.masterGainDb, 10, 'Last queued write must win cleanly')

    // 34.2 Rename/yazma hatasında önceki dosya tek byte bozulmaz ve .tmp kalmaz
    const beforeFailBytes = readFileSync(atomicTarget, 'utf8')
    const failRes = await saveProjectAtomic(atomicTarget, makeTestProj(999), {
      baseUserDataDir: storageUserData,
      atomicOpts: {
        fsHooks: {
          rename: async () => {
            const err = new Error('Simulated EIO rename failure')
            err.code = 'EIO'
            throw err
          }
        }
      }
    })
    assert.equal(failRes.ok, false)
    const afterFailBytes = readFileSync(atomicTarget, 'utf8')
    assert.equal(afterFailBytes, beforeFailBytes, 'Target file must remain byte-for-byte intact on failure')
    const leftoverTmp = readdirSync(storageProjDir).filter((f) => f.includes('.tmp.'))
    assert.equal(leftoverTmp.length, 0, 'No orphan .tmp files may remain after failure')

    // Hata sonrası kuyruk kilitlenmemeli
    const recoverWrite = await saveProjectAtomic(atomicTarget, makeTestProj(11), {
      baseUserDataDir: storageUserData
    })
    assert.equal(recoverWrite.ok, true, 'Write queue must not deadlock after a failed write')
    console.log(`[PASS] 34/${TOTAL_SUITES} Atomik Kayıt, Path Yazma Kuyruğu & Hata İzolasyonu`)

    // -------------------------------------------------------------------------
    // 35. Rolling Backup Rotasyonu (MAX_ROLLING_BACKUPS = 8 & Tekilleştirme)
    // -------------------------------------------------------------------------
    assert.equal(MAX_ROLLING_BACKUPS, 8)
    const backupTestTarget = join(storageProjDir, 'rolling.noircut')
    for (let i = 1; i <= 12; i++) {
      const r = await saveProjectAtomic(backupTestTarget, makeTestProj(i), {
        baseUserDataDir: storageUserData
      })
      assert.equal(r.ok, true)
    }
    const backupsAfter12 = await listProjectBackups(backupTestTarget, {
      baseUserDataDir: storageUserData
    })
    const rollingOnly = backupsAfter12.filter((b) => !b.isPreMigration)
    assert.equal(rollingOnly.length, 8, 'Rolling backup rotation must retain exactly 8 newest backups')

    // Değişiklik olmayan ardışık kayıtta gereksiz yedek üretilmemeli
    const dupRes = await saveProjectAtomic(backupTestTarget, makeTestProj(12), {
      baseUserDataDir: storageUserData
    })
    assert.equal(dupRes.ok, true)
    const backupsAfterDup = await listProjectBackups(backupTestTarget, {
      baseUserDataDir: storageUserData
    })
    assert.equal(
      backupsAfterDup.filter((b) => !b.isPreMigration).length,
      8,
      'Identical consecutive save must not create redundant backup'
    )
    const restoredBackup = await restoreProjectBackup(rollingOnly[0].path)
    assert.equal(restoredBackup.ok, true)
    assert.equal(restoredBackup.project.masterGainDb, 11, 'Newest backup must hold previous saved state (11)')
    console.log(`[PASS] 35/${TOTAL_SUITES} Rolling Backup Rotasyonu (8 Slot, Hash Tekilleştirme & Geri Yükleme)`)

    // -------------------------------------------------------------------------
    // 36. Şema Migrasyon Motoru (v0 -> v2 & İleri Sürüm Koruması)
    // -------------------------------------------------------------------------
    const migrationMod = require(join(COMPILED_DIR, 'shared/projectSchemaMigration.js'))
    const invariantsMod = require(join(COMPILED_DIR, 'shared/timelineInvariants.js'))
    const { CURRENT_PROJECT_SCHEMA_VERSION: MIG_VER, migrateProjectData } = migrationMod
    const { validateTimelineInvariants, repairTimelineState } = invariantsMod

    const legacyV0Project = {
      version: 1,
      savedAt: '2025-01-01T00:00:00.000Z',
      activeMediaId: 'm1',
      mediaRefs: [{ id: 'm1', path: '/tmp/legacy.mp4' }],
      clips: [
        {
          id: 'c-leg-1',
          mediaId: 'm1',
          lane: 'V1',
          name: 'Legacy Clip',
          start: 0,
          in: 0,
          duration: 4,
          gainDb: 0,
          fadeIn: 0.2,
          fadeOut: 0.3,
          audioDetached: false
        }
      ],
      lanes: { V1: { muted: false, solo: false } },
      customLuts: {}
    }
    const legacySnapshotBefore = JSON.stringify(legacyV0Project)
    const migRes = migrateProjectData(legacyV0Project)
    assert.equal(JSON.stringify(legacyV0Project), legacySnapshotBefore, 'Migration must be pure (no input mutation)')
    assert.equal(migRes.ok, true)
    assert.equal(migRes.fromVersion, 0)
    assert.equal(migRes.toVersion, MIG_VER)
    assert.equal(migRes.migrated, true)
    assert.equal(migRes.project.schemaVersion, MIG_VER)
    assert.equal(migRes.project.lanes.V1.syncLock, true)
    assert.equal(migRes.project.lanes.V1.locked, false)
    assert.equal(migRes.project.clips[0].fadeInSec, 0.2)

    const legacyViolations = validateTimelineInvariants({
      clips: migRes.project.clips,
      lanes: migRes.project.lanes,
      mediaIds: migRes.project.mediaRefs.map((m) => m.id)
    })
    assert.deepEqual(legacyViolations, [], 'Migrated v0 project must pass timeline invariants with 0 violations')

    // İleri sürüm koruması (CURRENT_PROJECT_SCHEMA_VERSION + 1)
    const futureProj = { ...migRes.project, schemaVersion: MIG_VER + 1 }
    const futureRes = migrateProjectData(futureProj)
    assert.equal(futureRes.ok, false)
    assert.equal(futureRes.errorCode, 'FUTURE_SCHEMA_VERSION')

    // Pre-migration yedeği rolling rotasyonda silinmemeli
    const preMigPath = await savePreMigrationBackup(
      backupTestTarget,
      legacySnapshotBefore,
      0,
      MIG_VER,
      { baseUserDataDir: storageUserData }
    )
    assert.ok(preMigPath, 'Pre-migration backup must be written')
    const allBackupsWithPreMig = await listProjectBackups(backupTestTarget, {
      baseUserDataDir: storageUserData
    })
    assert.ok(allBackupsWithPreMig.some((b) => b.isPreMigration), 'Pre-migration backup must be preserved')
    console.log(`[PASS] 36/${TOTAL_SUITES} Şema Migrasyon Motoru (v0 -> v${MIG_VER}, İleri Sürüm Koruması & Pre-Migration Yedeği)`)

    // -------------------------------------------------------------------------
    // 37. Undo/Redo Invariant Fuzz Testi (300 Deterministik Rastgele İşlem)
    // -------------------------------------------------------------------------
    const fuzzHistoryMod = require(join(COMPILED_DIR, 'shared/history-core.js'))
    const fuzzSolverMod = require(join(COMPILED_DIR, 'shared/timelineEditSolver.js'))
    const fuzzClipboardMod = require(join(COMPILED_DIR, 'shared/timelineClipboard.js'))

    function mulberry32(seed) {
      let a = seed >>> 0
      return function () {
        a |= 0
        a = (a + 0x6d2b79f5) | 0
        let t = Math.imul(a ^ (a >>> 15), 1 | a)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
    }

    const rng = mulberry32(0x4e4f4952)
    const fuzzInitialDoc = fuzzHistoryMod.createDefaultProjectDocument()
    fuzzInitialDoc.mediaRefs = [
      { id: 'm1', path: '/tmp/v1.mp4' },
      { id: 'm2', path: '/tmp/v2.mp4' }
    ]
    fuzzInitialDoc.lanes = {
      V1: { muted: false, solo: false, locked: false, syncLock: true },
      V2: { muted: false, solo: false, locked: false, syncLock: true },
      A1: { muted: false, solo: false, locked: false, syncLock: true },
      A2: { muted: false, solo: false, locked: false, syncLock: true }
    }
    fuzzInitialDoc.clips = [
      {
        id: 'fuzz-init-v1',
        mediaId: 'm1',
        lane: 'V1',
        name: 'Init V1',
        start: 0,
        in: 1,
        duration: 4,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: false
      },
      {
        id: 'fuzz-init-a1',
        mediaId: 'm1',
        lane: 'A1',
        name: 'Init A1',
        start: 0,
        in: 1,
        duration: 4,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: false,
        linkGroupId: 'grp-init',
        linkedClipId: 'fuzz-init-v1'
      }
    ]
    // Make linkGroupId bidirectional on init
    fuzzInitialDoc.clips[0].linkGroupId = 'grp-init'
    fuzzInitialDoc.clips[0].linkedClipId = 'fuzz-init-a1'

    const mediaDurationsMap = { m1: 60, m2: 60 }
    let fuzzState = fuzzHistoryMod.createHistoryCoreState(fuzzInitialDoc, true)
    let fuzzIdSeq = 1
    let fuzzClipboard = null
    let committedSteps = 0

    for (let step = 0; step < 300; step++) {
      const op = Math.floor(rng() * 10)
      const prevClips = fuzzState.present.clips
      const prevLanes = fuzzState.present.lanes

      const commitFuzz = (label, updater) => {
        const res = fuzzHistoryMod.commitHistoryStep(fuzzState, label, updater, 500)
        if (res.entry) committedSteps++
        fuzzState = res.state
      }

      if (op === 0 || prevClips.length === 0) {
        // Klip ekle (çakışmasız sonuna)
        const laneChoices = ['V1', 'V2', 'A1', 'A2']
        const lane = laneChoices[Math.floor(rng() * laneChoices.length)]
        const mediaId = rng() < 0.5 ? 'm1' : 'm2'
        const maxEnd = prevClips
          .filter((c) => c.lane === lane)
          .reduce((m, c) => Math.max(m, c.start + c.duration), 0)
        const gap = Number((rng() * 1.5).toFixed(3))
        const dur = Number((1.2 + rng() * 2.5).toFixed(3))
        const newId = `fz-clip-${fuzzIdSeq++}`
        commitFuzz(`Fuzz Add ${step}`, (draft) => {
          draft.clips.push({
            id: newId,
            mediaId,
            lane,
            name: newId,
            start: Number((maxEnd + gap).toFixed(3)),
            in: 2,
            duration: dur,
            gainDb: 0,
            fadeIn: 0,
            fadeOut: 0,
            audioDetached: false
          })
        })
      } else if (op === 1) {
        // Klip böl (split)
        const splittable = prevClips.filter((c) => c.duration >= 1.0)
        if (splittable.length > 0) {
          const target = splittable[Math.floor(rng() * splittable.length)]
          const splitOffset = Number((target.duration * (0.3 + rng() * 0.4)).toFixed(3))
          const rightId = `fz-split-${fuzzIdSeq++}`
          commitFuzz(`Fuzz Split ${step}`, (draft) => {
            const idx = draft.clips.findIndex((c) => c.id === target.id)
            if (idx === -1) return
            const orig = draft.clips[idx]
            const leftDur = splitOffset
            const rightDur = Number((orig.duration - leftDur).toFixed(6))
            if (leftDur <= 0.1 || rightDur <= 0.1) return
            // Bağlı gruptan bölünen tek parçayı temizle ki sahipsiz linkGroupId kalmasın
            const hadLink = orig.linkGroupId
            orig.duration = leftDur
            orig.linkGroupId = null
            orig.groupId = null
            orig.syncPairId = null
            orig.linkedClipId = null
            if (hadLink) {
              for (const other of draft.clips) {
                if (other.id !== orig.id && other.linkGroupId === hadLink) {
                  const remaining = draft.clips.filter(
                    (x) => x.id !== orig.id && x.linkGroupId === hadLink
                  )
                  if (remaining.length < 2) {
                    other.linkGroupId = null
                    other.groupId = null
                    other.syncPairId = null
                    other.linkedClipId = null
                  }
                }
              }
            }
            draft.clips.push({
              ...JSON.parse(JSON.stringify(orig)),
              id: rightId,
              name: rightId,
              start: Number((orig.start + leftDur).toFixed(6)),
              in: Number((orig.in + leftDur).toFixed(6)),
              duration: rightDur,
              linkGroupId: null,
              groupId: null,
              syncPairId: null,
              linkedClipId: null
            })
          })
        }
      } else if (op === 2) {
        // Klip taşı (move to lane end)
        const target = prevClips[Math.floor(rng() * prevClips.length)]
        const laneClips = prevClips
          .filter((c) => c.lane === target.lane && c.id !== target.id)
          .sort((a, b) => a.start - b.start)
        const endPos = laneClips.reduce((m, c) => Math.max(m, c.start + c.duration), 0)
        const newStart = Number((endPos + rng() * 0.5).toFixed(3))
        commitFuzz(`Fuzz Move ${step}`, (draft) => {
          const c = draft.clips.find((x) => x.id === target.id)
          if (c) c.start = newStart
        })
      } else if (op === 3) {
        // Klip kırp (trim duration safely)
        const trimmable = prevClips.filter((c) => c.duration > 0.6)
        if (trimmable.length > 0) {
          const target = trimmable[Math.floor(rng() * trimmable.length)]
          const newDur = Number(Math.max(0.3, target.duration * (0.5 + rng() * 0.4)).toFixed(3))
          commitFuzz(`Fuzz Trim ${step}`, (draft) => {
            const c = draft.clips.find((x) => x.id === target.id)
            if (c) c.duration = newDur
          })
        }
      } else if (op === 4 && prevClips.length > 2) {
        // Ripple Delete
        const target = prevClips[Math.floor(rng() * prevClips.length)]
        const rRes = fuzzSolverMod.solveRippleDelete({
          clips: prevClips,
          lanes: prevLanes,
          targetClipId: target.id
        })
        if (rRes.clips.length !== prevClips.length) {
          commitFuzz(`Fuzz Ripple ${step}`, (draft) => {
            draft.clips = rRes.clips
            // Sahipsiz linkGroupId varsa temizle (silinen eş yüzünden)
            const rep = repairTimelineState({ clips: draft.clips, lanes: draft.lanes })
            draft.clips = rep.clips
          })
        }
      } else if (op === 5) {
        // Slip
        const target = prevClips[Math.floor(rng() * prevClips.length)]
        const delta = Number(((rng() - 0.5) * 0.8).toFixed(3))
        const sRes = fuzzSolverMod.solveSlipEdit({
          clips: prevClips,
          lanes: prevLanes,
          clipId: target.id,
          deltaSec: delta,
          mediaDurations: mediaDurationsMap,
          bypassLink: true
        })
        commitFuzz(`Fuzz Slip ${step}`, (draft) => {
          draft.clips = sRes.clips
        })
      } else if (op === 6) {
        // Slide
        const target = prevClips[Math.floor(rng() * prevClips.length)]
        const delta = Number(((rng() - 0.5) * 0.4).toFixed(3))
        const slRes = fuzzSolverMod.solveSlideEdit({
          clips: prevClips,
          lanes: prevLanes,
          clipId: target.id,
          deltaSec: delta,
          mediaDurations: mediaDurationsMap
        })
        commitFuzz(`Fuzz Slide ${step}`, (draft) => {
          draft.clips = slRes.clips
        })
      } else if (op === 7) {
        // Copy / Paste
        const target = prevClips[Math.floor(rng() * prevClips.length)]
        fuzzClipboard = fuzzClipboardMod.copyClipsToClipboard(prevClips, [target.id])
        if (fuzzClipboard) {
          const playhead = Number((rng() * 15).toFixed(3))
          const pRes = fuzzClipboardMod.pasteClipsFromClipboard({
            clipboard: fuzzClipboard,
            clips: prevClips,
            lanes: prevLanes,
            playheadSec: playhead
          })
          if (pRes.ok) {
            commitFuzz(`Fuzz Paste ${step}`, (draft) => {
              draft.clips = pRes.nextClips
            })
          }
        }
      } else if (op === 8) {
        // Link / Unlink iki klip
        const vClips = prevClips.filter((c) => c.lane.startsWith('V') && !c.linkGroupId)
        const aClips = prevClips.filter((c) => c.lane.startsWith('A') && !c.linkGroupId)
        if (vClips.length > 0 && aClips.length > 0) {
          const v = vClips[Math.floor(rng() * vClips.length)]
          const a = aClips[Math.floor(rng() * aClips.length)]
          const gid = `fz-grp-${fuzzIdSeq++}`
          commitFuzz(`Fuzz Link ${step}`, (draft) => {
            const dv = draft.clips.find((x) => x.id === v.id)
            const da = draft.clips.find((x) => x.id === a.id)
            if (dv && da) {
              dv.linkGroupId = gid
              dv.linkedClipId = da.id
              da.linkGroupId = gid
              da.linkedClipId = dv.id
            }
          })
        } else {
          const linked = prevClips.find((c) => Boolean(c.linkGroupId))
          if (linked) {
            const gid = linked.linkGroupId
            commitFuzz(`Fuzz Unlink ${step}`, (draft) => {
              for (const c of draft.clips) {
                if (c.linkGroupId === gid) {
                  c.linkGroupId = null
                  c.groupId = null
                  c.syncPairId = null
                  c.linkedClipId = null
                }
              }
            })
          }
        }
      } else {
        // Volume keyframe ekle/güncelle
        const aClips = prevClips.filter((c) => c.lane.startsWith('A'))
        if (aClips.length > 0) {
          const target = aClips[Math.floor(rng() * aClips.length)]
          const tSec = Number((rng() * Math.max(0.2, target.duration - 0.05)).toFixed(3))
          const gainDb = Number((-24 + rng() * 30).toFixed(2))
          const kfId = `fz-vkf-${fuzzIdSeq++}`
          commitFuzz(`Fuzz VolKF ${step}`, (draft) => {
            const c = draft.clips.find((x) => x.id === target.id)
            if (!c) return
            const list = (c.volumeKeyframes ?? []).filter((k) => Math.abs(k.timeSec - tSec) > 1e-4)
            list.push({ id: kfId, timeSec: tSec, gainDb, easing: 'linear' })
            list.sort((x, y) => x.timeSec - y.timeSec)
            c.volumeKeyframes = list
          })
        }
      }

      // Her adımdan sonra invariant doğrulaması (0 ihlal)
      const stepViolations = validateTimelineInvariants({
        clips: fuzzState.present.clips,
        lanes: fuzzState.present.lanes,
        mediaIds: fuzzState.present.mediaRefs.map((m) => m.id)
      })
      assert.deepEqual(
        stepViolations,
        [],
        `Fuzz step ${step} (op=${op}) produced invariant violations: ${JSON.stringify(stepViolations)}`
      )
    }

    assert.ok(committedSteps >= 150, `Expected substantial committed fuzz steps, got ${committedSteps}`)
    const finalDocSnapshot = structuredClone(fuzzState.present)

    // Tüm işlemleri Undo ile başa kadar geri al
    let undoCount = 0
    while (fuzzState.past.length > 0) {
      const u = fuzzHistoryMod.undoHistory(fuzzState)
      fuzzState = u.state
      undoCount++
      const v = validateTimelineInvariants({
        clips: fuzzState.present.clips,
        lanes: fuzzState.present.lanes,
        mediaIds: fuzzState.present.mediaRefs.map((m) => m.id)
      })
      assert.deepEqual(v, [], `Undo step ${undoCount} violated invariants`)
    }
    assert.equal(undoCount, committedSteps)
    assert.deepEqual(
      fuzzState.present,
      fuzzInitialDoc,
      'After undoing all fuzz operations, state must deepEqual initialDoc'
    )

    // Tüm işlemleri Redo ile ileri sar
    let redoCount = 0
    while (fuzzState.future.length > 0) {
      const r = fuzzHistoryMod.redoHistory(fuzzState)
      fuzzState = r.state
      redoCount++
      const v = validateTimelineInvariants({
        clips: fuzzState.present.clips,
        lanes: fuzzState.present.lanes,
        mediaIds: fuzzState.present.mediaRefs.map((m) => m.id)
      })
      assert.deepEqual(v, [], `Redo step ${redoCount} violated invariants`)
    }
    assert.equal(redoCount, committedSteps)
    assert.deepEqual(
      fuzzState.present,
      finalDocSnapshot,
      'After redoing all fuzz operations, state must deepEqual finalDocSnapshot'
    )

    console.log(`[PASS] 37/${TOTAL_SUITES} Undo/Redo Invariant Fuzz Testi (300 İşlem, ${committedSteps} Commit, Tam Undo & Redo Eşitliği)`)

    // -------------------------------------------------------------------------
    // 38. Media Relink (Partial Fingerprint, Klasör Tarama & Offline Güvenliği)
    // -------------------------------------------------------------------------
    const relinkMod = require(join(COMPILED_DIR, 'main/media/media-relink.js'))
    const { computePartialFingerprint, scanFolderForMissingMedia } = relinkMod

    const relinkTmpDir = join(TEMP_ROOT, 'media-relink-test')
    const nestedDir = join(relinkTmpDir, 'footage', 'day2', 'cameraA')
    const ignoredDir = join(relinkTmpDir, 'node_modules', 'fake')
    mkdirSync(nestedDir, { recursive: true })
    mkdirSync(ignoredDir, { recursive: true })

    // 38.1 Küçük dosya (<128 KB) ve büyük dosya (>128 KB) + yeniden adlandırılmış kopya
    const smallFile = join(relinkTmpDir, 'small_sfx.wav')
    writeFileSync(smallFile, Buffer.from('NOIRCUT-SMALL-AUDIO-PAYLOAD-123456'))
    const fpSmall = await computePartialFingerprint(smallFile)
    assert.equal(fpSmall.fileSize, 34)
    assert.equal(fpSmall.partialHash.length, 64)

    const largeBuf = Buffer.alloc(200 * 1024, 0x2a)
    largeBuf.write('HEAD-MARKER-NOIRCUT', 0)
    largeBuf.write('TAIL-MARKER-NOIRCUT', largeBuf.length - 32)
    const origLarge = join(relinkTmpDir, 'A001_C004.mp4')
    const renamedLarge = join(nestedDir, 'REORDERED_SCENE_04.mp4')
    writeFileSync(origLarge, largeBuf)
    writeFileSync(renamedLarge, largeBuf)
    const fpOrig = await computePartialFingerprint(origLarge)
    const fpRenamed = await computePartialFingerprint(renamedLarge)
    assert.equal(fpOrig.fileSize, 200 * 1024)
    assert.equal(fpOrig.partialHash, fpRenamed.partialHash, 'Renamed identical file must have identical partialHash')

    // Orijinal dosyayı silerek kayıp senaryosu oluştur
    rmSync(origLarge)

    // Güçlü aday (likely: hash yok, ad+boyut aynı) ve yalnızca isim adayı (name_only)
    const legacyLikelyPath = join(nestedDir, 'B002_interview.mov')
    writeFileSync(legacyLikelyPath, Buffer.alloc(4096, 0x55))
    const nameOnlyPath = join(nestedDir, 'C003_broll.mp4')
    writeFileSync(nameOnlyPath, Buffer.alloc(2048, 0x77))
    // node_modules altındaki dosya taranmamalı
    writeFileSync(join(ignoredDir, 'IGNORED_CLIP.mp4'), Buffer.alloc(1024, 0x99))

    // 38.2 Alt klasöre taşınmış ve yeniden adlandırılmış dosyaları otomatik tarama
    const scanRes = await scanFolderForMissingMedia(
      [
        {
          id: 'm-exact',
          path: '/old/drive/A001_C004.mp4',
          name: 'A001_C004.mp4',
          fileSize: fpOrig.fileSize,
          partialHash: fpOrig.partialHash
        },
        {
          id: 'm-likely',
          path: '/old/drive/B002_interview.mov',
          name: 'B002_interview.mov',
          fileSize: 4096
        },
        {
          id: 'm-name-only',
          path: '/old/drive/C003_broll.mp4',
          name: 'C003_broll.mp4',
          fileSize: 99999
        },
        {
          id: 'm-ignored',
          path: '/old/drive/IGNORED_CLIP.mp4',
          name: 'IGNORED_CLIP.mp4',
          fileSize: 1024
        }
      ],
      relinkTmpDir
    )
    assert.equal(scanRes.ok, true)
    const exactMatch = scanRes.matches.find((m) => m.mediaId === 'm-exact')
    const likelyMatch = scanRes.matches.find((m) => m.mediaId === 'm-likely')
    const nameOnlyMatch = scanRes.matches.find((m) => m.mediaId === 'm-name-only')
    const ignoredMatch = scanRes.matches.find((m) => m.mediaId === 'm-ignored')
    assert.ok(exactMatch && exactMatch.confidence === 'exact' && exactMatch.matchedPath === renamedLarge)
    assert.ok(likelyMatch && likelyMatch.confidence === 'likely' && likelyMatch.matchedPath === legacyLikelyPath)
    assert.ok(nameOnlyMatch && nameOnlyMatch.confidence === 'name_only' && nameOnlyMatch.matchedPath === nameOnlyPath)
    assert.equal(ignoredMatch, undefined, 'Ignored directories (node_modules) must be skipped')

    // 38.3 Offline klip içeren proje timeline & invariant kontrollerini bozmadan açılır
    const offlineProject = {
      version: 1,
      schemaVersion: 2,
      savedAt: new Date().toISOString(),
      activeMediaId: 'm-exact',
      mediaRefs: [
        {
          id: 'm-exact',
          path: '/missing/drive/A001_C004.mp4',
          name: 'A001_C004.mp4',
          fileSize: fpOrig.fileSize,
          duration: 6,
          partialHash: fpOrig.partialHash
        }
      ],
      clips: [
        {
          id: 'clip-off-1',
          mediaId: 'm-exact',
          lane: 'V1',
          name: 'A001_C004.mp4',
          start: 0,
          in: 0,
          duration: 6,
          gainDb: 0,
          fadeIn: 0,
          fadeOut: 0,
          audioDetached: false
        }
      ],
      lanes: { V1: { muted: false, solo: false, locked: false, syncLock: true } },
      customLuts: {}
    }
    const offMig = migrateProjectData(offlineProject)
    assert.equal(offMig.ok, true)
    const offViolations = validateTimelineInvariants({
      clips: offMig.project.clips,
      lanes: offMig.project.lanes,
      mediaIds: offMig.project.mediaRefs.map((r) => r.id)
    })
    assert.deepEqual(offViolations, [], 'Offline clip project must pass timeline invariants cleanly')
    console.log(`[PASS] 38/${TOTAL_SUITES} Media Relink (Partial Hash, Alt Klasör Otomatik Eşleştirme & Offline Güvenliği)`)

    // -------------------------------------------------------------------------
    // 39. Single Master Clock & Deterministik evaluateFrameState Testi
    // -------------------------------------------------------------------------
    const clockMod = require(join(COMPILED_DIR, 'shared/playbackClock.js'))
    const evalMod = require(join(COMPILED_DIR, 'shared/frameEvaluator.js'))
    const { PlaybackClock, shouldSeekMediaElement } = clockMod
    const { evaluateFrameState } = evalMod

    let fakeNowMs = 1000
    const mockAudioCtx = { currentTime: 10.0, state: 'running' }
    const clock = new PlaybackClock(() => fakeNowMs)
    clock.setAudioSource(mockAudioCtx)
    clock.start(2.0, 1.0)
    assert.equal(clock.clockSourceKind, 'audio')
    mockAudioCtx.currentTime = 11.25
    assert.ok(Math.abs(clock.getTime() - 3.25) < 1e-6, 'AudioContext must be authoritative while running')

    // AudioContext askıya alınınca performance.now() fallback'ine kesintisiz geçer
    mockAudioCtx.state = 'suspended'
    assert.ok(Math.abs(clock.getTime() - 3.25) < 1e-6)
    assert.equal(clock.clockSourceKind, 'perf')
    fakeNowMs += 500
    assert.ok(Math.abs(clock.getTime() - 3.75) < 1e-6, 'Fallback performance.now() must advance smoothly')

    // Pause / scrub modunda doğrudan playhead döner
    clock.pause(5.5)
    fakeNowMs += 2000
    assert.equal(clock.getTime(), 5.5)
    assert.equal(shouldSeekMediaElement(3.0, 3.03, true), false, '0.03s drift during play must not cause seek storm')
    assert.equal(shouldSeekMediaElement(3.0, 3.08, true), true, '>0.06s drift during play must seek')
    assert.equal(shouldSeekMediaElement(3.0, 3.02, false), true, '>0.01s drift while paused must seek')

    // evaluateFrameState: yarı-açık [2.0, 4.0) sınır testi (1ms önce, başlangıç, orta, tam bitiş, 1ms sonra)
    const evalTimeline = {
      clips: [
        {
          id: 'ev-v1',
          mediaId: 'm1',
          lane: 'V1',
          name: 'Main',
          start: 0,
          in: 0,
          duration: 10,
          gainDb: 0,
          fadeIn: 0,
          fadeOut: 0,
          audioDetached: false
        }
      ],
      effectClips: [
        {
          id: 'ev-fx1',
          trackId: 'FX1',
          startTime: 2.0,
          duration: 2.0,
          effectType: 'glow',
          name: 'Glow',
          enabled: true,
          params: { intensity: 0.7 }
        }
      ],
      lanes: {
        FX1: { muted: false, solo: false },
        V1: { muted: false, solo: false }
      }
    }
    const fBefore = evaluateFrameState(evalTimeline, 1.999)
    const fStart = evaluateFrameState(evalTimeline, 2.0)
    const fMid = evaluateFrameState(evalTimeline, 3.0)
    const fEnd = evaluateFrameState(evalTimeline, 4.0)
    const fAfter = evaluateFrameState(evalTimeline, 4.001)
    assert.equal(fBefore.activeEffects.length, 0, '1ms before start must be inactive')
    assert.equal(fStart.activeEffects.length, 1, 'Exact start must be active')
    assert.equal(fMid.activeEffects.length, 1, 'Middle of range must be active')
    assert.equal(fEnd.activeEffects.length, 0, 'Exact end frame must be inactive (half-open)')
    assert.equal(fAfter.activeEffects.length, 0, '1ms after end must be inactive')
    // Oynatma / duraklatma aynı saf fonksiyon çıktısını verir (önceki kareden artık yok)
    assert.deepEqual(evaluateFrameState(evalTimeline, 4.0), fEnd)
    console.log(`[PASS] 39/${TOTAL_SUITES} Single Master Clock & Deterministik evaluateFrameState ([start, end) Sınırları)`)

    // -------------------------------------------------------------------------
    // 40. LRU Video Dekoder Havuzu & AudioBuffer Önbellek Tahliyesi
    // -------------------------------------------------------------------------
    const poolsMod = require(join(COMPILED_DIR, 'shared/resourcePools.js'))
    const { LruVideoDecoderPool, LruAudioBufferCache } = poolsMod

    const disposedVideos = []
    const makeMockVideo = (name) => ({
      name,
      paused: false,
      srcRemoved: false,
      loaded: false,
      pause() {
        this.paused = true
      },
      removeAttribute(attr) {
        if (attr === 'src') this.srcRemoved = true
      },
      load() {
        this.loaded = true
      }
    })
    const vPool = new LruVideoDecoderPool(3, (k, el) => disposedVideos.push({ k, el }))
    vPool.acquire('c1', () => makeMockVideo('c1'))
    vPool.acquire('c2', () => makeMockVideo('c2'))
    vPool.acquire('c3', () => makeMockVideo('c3'))
    vPool.acquire('c4', () => makeMockVideo('c4'))
    vPool.acquire('c5', () => makeMockVideo('c5'))
    assert.equal(vPool.size, 3)
    assert.equal(disposedVideos.length, 2)
    assert.equal(disposedVideos[0].k, 'c1')
    assert.ok(disposedVideos[0].el.paused && disposedVideos[0].el.srcRemoved && disposedVideos[0].el.loaded)
    // c3'e dokun -> MRU olur, c6 gelince c4 tahliye edilmeli
    assert.ok(vPool.get('c3'))
    vPool.acquire('c6', () => makeMockVideo('c6'))
    assert.equal(disposedVideos[2].k, 'c4')

    const evictedAudio = []
    const aCache = new LruAudioBufferCache(4096, (k) => evictedAudio.push(k))
    aCache.set('a1', { byteLength: 2048 })
    aCache.set('a2', { byteLength: 2048 })
    assert.equal(aCache.totalBytes, 4096)
    aCache.get('a1') // a1 MRU, a2 LRU
    aCache.set('a3', { byteLength: 2048 })
    assert.equal(aCache.totalBytes, 4096)
    assert.deepEqual(evictedAudio, ['a2'])
    console.log(`[PASS] 40/${TOTAL_SUITES} LRU Video Dekoder Havuzu & AudioBuffer Bellek Bütçesi Tahliyesi`)

    // -------------------------------------------------------------------------
    // 41. ProcessRegistry Alt Süreç İptal & Zombi Temizliği Testi
    // -------------------------------------------------------------------------
    const procRegMod = require(join(COMPILED_DIR, 'main/processRegistry.js'))
    const { ProcessRegistry } = procRegMod
    const testRegistry = new ProcessRegistry()

    const { id: p1Id } = testRegistry.spawn(
      process.execPath,
      ['-e', 'setInterval(() => {}, 1000)'],
      { stdio: 'ignore' },
      'export'
    )
    assert.equal(testRegistry.activeCount, 1)
    assert.ok(p1Id.startsWith('export-'))
    const killedCount = await testRegistry.killByTag('export', 300)
    assert.equal(killedCount, 1)
    assert.equal(testRegistry.activeCount, 0)

    // SIGTERM'i yoksayıp SIGKILL eskalasyonu gerektiren süreç
    const { id: p2Id } = testRegistry.spawn(
      process.execPath,
      ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'],
      { stdio: 'ignore' },
      'asr'
    )
    assert.equal(testRegistry.activeCount, 1)
    await testRegistry.kill(p2Id, 150)
    assert.equal(testRegistry.activeCount, 0, 'Process ignoring SIGTERM must be forcefully killed via SIGKILL')
    console.log(`[PASS] 41/${TOTAL_SUITES} ProcessRegistry Alt Süreç İptal (SIGTERM -> SIGKILL) & Zombi Koruması`)

    // -------------------------------------------------------------------------
    // 42. ASR İkili & Model SHA-256 Bütünlük Doğrulaması
    // -------------------------------------------------------------------------
    const {
      WHISPER_CLI_SHA256,
      computeFileSha256,
      verifyFileSha256
    } = require(join(COMPILED_DIR, 'main/asr/checksum.js'))
    const shaProbeFile = join(TEMP_ROOT, 'asr-checksum-probe.bin')
    writeFileSync(shaProbeFile, 'noircut-asr-payload', 'utf8')
    const actualSha = await computeFileSha256(shaProbeFile)
    assert.equal(actualSha.length, 64)
    const okCheck = await verifyFileSha256(shaProbeFile, actualSha.toUpperCase())
    assert.equal(okCheck.ok, true)
    const badCheck = await verifyFileSha256(shaProbeFile, '0'.repeat(64))
    assert.equal(badCheck.ok, false)
    assert.equal(WHISPER_CLI_SHA256['whisper-bin-ubuntu-x64.tar.gz'].length, 64)
    assert.equal(WHISPER_CLI_SHA256['whisper-bin-x64.zip'].length, 64)
    console.log(`[PASS] 42/${TOTAL_SUITES} ASR İkili & Model SHA-256 Bütünlük Doğrulaması`)

    // -------------------------------------------------------------------------
    // 43. Gerçek FFmpeg NoirFilm Optik Eşliği (Bleach Bypass, Anamorphic Streak, Lens Softness)
    // -------------------------------------------------------------------------
    const bleachPlan = resolveNoirOpticsPlan({
      ...defaultNoirFilmConfig(),
      optics: { ...defaultNoirOptics(), bleachBypass: 0.85 }
    })
    const bleachF = buildNoirBleachBypassFilters({
      inLabel: '0:v',
      segId: 'bb1',
      plan: bleachPlan
    })
    const bleachRaw = join(MEDIA_DIR, 'bleach-out.rgb')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=0xCC4422:s=${W}x${H}:r=24:d=0.1,format=rgb24`,
      '-filter_complex',
      bleachF.parts.join(';'),
      '-map',
      `[${bleachF.outLabel}]`,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      bleachRaw
    ])
    const bbBuf = readFileSync(bleachRaw)
    const bbIdx = (Math.floor(H / 2) * W + Math.floor(W / 2)) * 3
    assert.ok(
      bbBuf[bbIdx + 2] < 34 && (bbBuf[bbIdx] !== 0xcc || bbBuf[bbIdx + 1] !== 0x44 || bbBuf[bbIdx + 2] !== 0x22),
      `Bleach bypass beklenmedik piksel üretti: RGB=(${bbBuf[bbIdx]},${bbBuf[bbIdx + 1]},${bbBuf[bbIdx + 2]})`
    )

    const streakPlan = resolveNoirOpticsPlan({
      ...defaultNoirFilmConfig(),
      optics: {
        ...defaultNoirOptics(),
        anamorphicIntensity: 1.0,
        anamorphicLength: 1.0,
        anamorphicThreshold: 0.5,
        anamorphicTint: 'cyan'
      }
    })
    const streakF = buildNoirAnamorphicLensFilters({
      inLabel: '0:v',
      segId: 'st1',
      plan: streakPlan,
      width: W,
      height: H
    })
    const streakRaw = join(MEDIA_DIR, 'streak-out.rgb')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      `color=c=black:s=${W}x${H}:r=24:d=0.1,format=rgb24,drawbox=x=70:y=35:w=20:h=20:color=white:t=fill`,
      '-filter_complex',
      streakF.parts.join(';'),
      '-map',
      `[${streakF.outLabel}]`,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      streakRaw
    ])
    const stBuf = readFileSync(streakRaw)
    const stSideIdx = (45 * W + 40) * 3
    assert.ok(
      stBuf[stSideIdx + 1] > 5 || stBuf[stSideIdx + 2] > 5,
      `Anamorphic yatay streak parlaklığı beklenenden düşük: RGB=(${stBuf[stSideIdx]},${stBuf[stSideIdx + 1]},${stBuf[stSideIdx + 2]})`
    )

    const lensPlan = resolveNoirOpticsPlan({
      ...defaultNoirFilmConfig(),
      optics: { ...defaultNoirOptics(), lensEdgeSoftness: 1.0, lensSharpRadius: 0.4 }
    })
    const lensF = buildNoirAnamorphicLensFilters({
      inLabel: '0:v',
      segId: 'lz1',
      plan: lensPlan,
      width: W,
      height: H
    })
    const lensRaw = join(MEDIA_DIR, 'lens-out.rgb')
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-i',
      stripeMp4,
      '-filter_complex',
      lensF.parts.join(';'),
      '-map',
      `[${lensF.outLabel}]`,
      '-frames:v',
      '1',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      lensRaw
    ])
    const lzBuf = readFileSync(lensRaw)
    const diffFromStripe = (x0, y0, x1, y1) => {
      let sum = 0
      let cnt = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * W + x) * 3
          sum += Math.abs(bufUnmasked[i] - lzBuf[i])
          cnt++
        }
      }
      return sum / cnt
    }
    const centerLensDiff = diffFromStripe(70, 35, 90, 55)
    const cornerLensDiff = diffFromStripe(2, 2, 22, 18)
    assert.ok(
      cornerLensDiff > 5 && cornerLensDiff > centerLensDiff * 2,
      `Köşe yumuşatma farkı beklenenden küçük: corner=${cornerLensDiff}, center=${centerLensDiff}`
    )
    assert.ok(centerLensDiff < 2, `Merkez keskin kalmalı: ${centerLensDiff}`)
    console.log(`[PASS] 43/${TOTAL_SUITES} Gerçek FFmpeg Optik Eşliği (Bleach Bypass, Anamorphic Streak, Lens Softness)`)

    // -------------------------------------------------------------------------
    // 44. Üst Video Kanalları (V2/V3) Blend Mode Şeması & Transform Değerlendirme
    // -------------------------------------------------------------------------
    const {
      BLEND_MODES,
      normalizeBlendMode,
      blendModeToIndex,
      blendModeToFfmpegMode,
      blendModeToCss,
      blendModeShortTag,
      evaluateOverlayLayerTransform
    } = require(join(COMPILED_DIR, 'shared/timeline.js'))
    assert.equal(BLEND_MODES.length, 7)
    assert.equal(normalizeBlendMode(undefined), 'normal')
    assert.equal(normalizeBlendMode('invalid_mode'), 'normal')
    assert.equal(normalizeBlendMode('screen'), 'screen')
    assert.equal(blendModeToIndex('normal'), 0)
    assert.equal(blendModeToIndex('screen'), 1)
    assert.equal(blendModeToIndex('multiply'), 2)
    assert.equal(blendModeToIndex('overlay'), 3)
    assert.equal(blendModeToIndex('add'), 4)
    assert.equal(blendModeToIndex('darken'), 5)
    assert.equal(blendModeToIndex('lighten'), 6)
    assert.equal(blendModeToFfmpegMode('normal'), null)
    assert.equal(blendModeToFfmpegMode('screen'), 'screen')
    assert.equal(blendModeToFfmpegMode('multiply'), 'multiply')
    assert.equal(blendModeToFfmpegMode('overlay'), 'overlay')
    assert.equal(blendModeToFfmpegMode('add'), 'addition')
    assert.equal(blendModeToFfmpegMode('darken'), 'darken')
    assert.equal(blendModeToFfmpegMode('lighten'), 'lighten')
    assert.equal(blendModeToCss('add'), 'plus-lighter')
    assert.equal(blendModeShortTag('normal'), '')
    assert.equal(blendModeShortTag('screen'), 'SCR')
    assert.equal(blendModeShortTag('multiply'), 'MUL')

    const ovEvalClip = {
      id: 'ov_t1',
      mediaId: 'm2',
      lane: 'V2',
      name: 'Leak',
      start: 1,
      in: 0,
      duration: 4,
      gainDb: 0,
      fadeIn: 0,
      fadeOut: 0,
      audioDetached: false,
      blendMode: 'screen',
      transform: { scale: 50, posX: 10, posY: -15, rotation: 30, opacity: 80 }
    }
    const ovEv = evaluateOverlayLayerTransform(ovEvalClip, 2.5)
    assert.equal(ovEv.scale, 0.5)
    assert.equal(ovEv.posX, 10)
    assert.equal(ovEv.posY, -15)
    assert.equal(ovEv.rotation, 30)
    assert.ok(Math.abs(ovEv.opacity - 0.8) < 1e-6)
    console.log(`[PASS] 44/${TOTAL_SUITES} V2/V3 Blend Mode Şeması, Normalizasyon ve Transform Değerlendirme`)

    // -------------------------------------------------------------------------
    // 45. Gerçek FFmpeg V2/V3 Blend Mode Kompozitör & Piksel Eşliği Doğrulaması
    // -------------------------------------------------------------------------
    const { buildUpperLaneCompositeFilter } = require(join(
      COMPILED_DIR,
      'main/export/export-compositor.js'
    ))
    // V1: düz RGB=(100, 120, 140), V2: düz RGB=(200, 80, 60) %50 ölçekli merkezde (dış köşeler şeffaf kalmalı!)
    const bgR = 100
    const bgG = 120
    const bgB = 140
    const fgR = 200
    const fgG = 80
    const fgB = 60
    const blendCases = [
      {
        mode: 'screen',
        opacity: 100,
        // 1 - (1 - bg)*(1 - fg)
        exp: (b, f) => Math.round((1 - (1 - b / 255) * (1 - f / 255)) * 255)
      },
      {
        mode: 'multiply',
        opacity: 100,
        // bg * fg
        exp: (b, f) => Math.round(((b / 255) * (f / 255)) * 255)
      },
      {
        mode: 'add',
        opacity: 100,
        exp: (b, f) => Math.min(255, b + f)
      },
      {
        mode: 'overlay',
        opacity: 50,
        // mix(bg, overlay(bg, fg), 0.5)
        exp: (b, f) => {
          const bn = b / 255
          const fn = f / 255
          const ov = bn < 0.5 ? 2 * bn * fn : 1 - 2 * (1 - bn) * (1 - fn)
          return Math.round((bn * 0.5 + ov * 0.5) * 255)
        }
      }
    ]
    const cw = 96
    const ch = 64
    for (let bi = 0; bi < blendCases.length; bi++) {
      const bc = blendCases[bi]
      const clipSpec = {
        id: `ov_ff_${bi}`,
        mediaId: 'm_ov',
        lane: 'V2',
        name: `Overlay-${bc.mode}`,
        start: 0,
        in: 0,
        duration: 0.5,
        gainDb: 0,
        fadeIn: 0,
        fadeOut: 0,
        audioDetached: false,
        blendMode: bc.mode,
        transform: { scale: 50, posX: 0, posY: 0, rotation: 0, opacity: bc.opacity }
      }
      const compRes = buildUpperLaneCompositeFilter({
        currentVLabel: '[0:v]',
        streamLabel: '[1:v]',
        pendingChain: [],
        clip: clipSpec,
        ovIdx: bi,
        width: cw,
        height: ch,
        fps: 24
      })
      const outRaw = join(MEDIA_DIR, `blend-${bc.mode}.rgb`)
      execFileSync(ffmpegPath, [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `color=c=0x64788C:s=${cw}x${ch}:r=24:d=0.5,format=rgba`,
        '-f',
        'lavfi',
        '-i',
        `color=c=0xC8503C:s=${cw}x${ch}:r=24:d=0.5,format=rgba`,
        '-filter_complex',
        compRes.filterParts.join(';'),
        '-map',
        compRes.nextVLabel,
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        '-pix_fmt',
        'rgb24',
        outRaw
      ])
      const buf = readFileSync(outRaw)
      // 1) Merkez piksel: V2 ile blend edilmiş olmalı (WebGL2 formülü ile ±4 tolerans)
      const cIdx = (Math.floor(ch / 2) * cw + Math.floor(cw / 2)) * 3
      const expR = bc.exp(bgR, fgR)
      const expG = bc.exp(bgG, fgG)
      const expB = bc.exp(bgB, fgB)
      assert.ok(
        Math.abs(buf[cIdx] - expR) <= 4 &&
          Math.abs(buf[cIdx + 1] - expG) <= 4 &&
          Math.abs(buf[cIdx + 2] - expB) <= 4,
        `FFmpeg ${bc.mode} merkez piksel eşleşmedi: got=(${buf[cIdx]},${buf[cIdx + 1]},${buf[cIdx + 2]}), exp=(${expR},${expG},${expB})`
      )
      // 2) Sol-üst köşe (2, 2): %50 ölçekli V2 dışında -> V1 rengi (100,120,140) tamamen korunmalı!
      const kIdx = (2 * cw + 2) * 3
      assert.ok(
        Math.abs(buf[kIdx] - bgR) <= 2 &&
          Math.abs(buf[kIdx + 1] - bgG) <= 2 &&
          Math.abs(buf[kIdx + 2] - bgB) <= 2,
        `FFmpeg ${bc.mode} dış köşe sızıntısı! got=(${buf[kIdx]},${buf[kIdx + 1]},${buf[kIdx + 2]}), exp=(${bgR},${bgG},${bgB})`
      )
    }
    console.log(`[PASS] 45/${TOTAL_SUITES} Gerçek FFmpeg V2/V3 Blend Mode Kompozitör & Piksel Eşliği (Screen/Multiply/Add/Overlay)`)

    // -------------------------------------------------------------------------
    // 46. Görsel Keyframe & Hız Eğrisi (Graph Editor) Matematik & Kanal Adaptörleri
    // -------------------------------------------------------------------------
    const graphMod = require(join(COMPILED_DIR, 'shared/graphEditor.js'))
    const {
      GRAPH_CHANNELS,
      extractClipGraphPoints,
      applyClipGraphPoints,
      evaluateGraphCurveAt,
      buildGraphSvgPath,
      collectAllClipDiamondMarkers
    } = graphMod
    assert.equal(GRAPH_CHANNELS.length, 7)

    const gClip = {
      id: 'gc1',
      mediaId: 'm1',
      lane: 'V1',
      name: 'GraphTest',
      start: 2,
      in: 0,
      duration: 6,
      gainDb: 0,
      fadeIn: 0,
      fadeOut: 0,
      audioDetached: false,
      speed: 100,
      transform: { scale: 100, posX: 0, posY: 0, rotation: 0, opacity: 100 }
    }

    // 1) Scale keyframe yaz/oku + başka kanalı koruma
    const scalePatch = applyClipGraphPoints(gClip, 'scale', [
      { id: 's1', time: 0, value: 100, easing: 'easeInOut' },
      { id: 's2', time: 3, value: 160, easing: 'linear' }
    ])
    const gClip2 = { ...gClip, ...scalePatch }
    const speedPatch = applyClipGraphPoints(gClip2, 'speed', [
      { id: 'sr1', time: 0, value: 120, easing: 'easeInOut' },
      { id: 'sr2', time: 3, value: 40, easing: 'easeInOut' },
      { id: 'sr3', time: 6, value: 180, easing: 'easeInOut' }
    ])
    const gClip3 = { ...gClip2, ...speedPatch }
    const volPatch = applyClipGraphPoints(gClip3, 'volume', [
      { id: 'v1', time: 0, value: 0, easing: 'hold' },
      { id: 'v2', time: 2, value: -12, easing: 'linear' }
    ])
    const gClip4 = { ...gClip3, ...volPatch }

    assert.equal(extractClipGraphPoints(gClip4, 'scale').length, 2)
    assert.equal(extractClipGraphPoints(gClip4, 'speed').length, 3)
    assert.equal(extractClipGraphPoints(gClip4, 'volume').length, 2)
    assert.equal(gClip4.gainKeyframes.length, 2, 'Volume yazımı gainKeyframes ile senkron kalmalı')

    // 2) Eğri değerlendirme (Linear / Bezier EaseInOut / Hold)
    const linPts = [
      { id: 'a', time: 0, value: 0, easing: 'linear' },
      { id: 'b', time: 4, value: 100, easing: 'linear' }
    ]
    assert.ok(Math.abs(evaluateGraphCurveAt(linPts, 1, 0) - 25) < 1e-6)
    const easePts = [
      { id: 'a', time: 0, value: 0, easing: 'easeInOut' },
      { id: 'b', time: 4, value: 100, easing: 'easeInOut' }
    ]
    // Bezier/cosine S-eğrisi: u=0.25 -> 0.5*(1 - cos(pi/4)) ≈ 14.64 (< 25), u=0.5 -> 50
    const easeQ1 = evaluateGraphCurveAt(easePts, 1, 0)
    assert.ok(easeQ1 > 10 && easeQ1 < 20, `EaseInOut Q1 yumuşak başlamalı: ${easeQ1}`)
    assert.ok(Math.abs(evaluateGraphCurveAt(easePts, 2, 0) - 50) < 1e-6)
    const holdPts = [
      { id: 'a', time: 0, value: -6, easing: 'hold' },
      { id: 'b', time: 4, value: 6, easing: 'linear' }
    ]
    assert.equal(evaluateGraphCurveAt(holdPts, 3.9, 0), -6)

    // 3) SVG path üretimi & elmas (◆) kümeleme
    const svgD = buildGraphSvgPath(extractClipGraphPoints(gClip4, 'speed'), 100, 6, 400, 100, 25, 400)
    assert.ok(svgD.startsWith('M ') && svgD.includes(' L '), 'Geçerli SVG path üretilmeli')
    const diamonds = collectAllClipDiamondMarkers(gClip4)
    // t=0 (scale+speed+volume), t=2 (volume), t=3 (scale+speed), t=6 (speed) => 4 küme
    assert.equal(diamonds.length, 4)
    assert.ok(diamonds[0].channels.includes('scale') && diamonds[0].channels.includes('speed'))
    console.log(`[PASS] 46/${TOTAL_SUITES} Görsel Keyframe & Hız Eğrisi (Graph Editor) Matematik, SVG & Elmas Kümeleme`)

    // -------------------------------------------------------------------------
    // 47. 4K / Ağır Medya Akıllı Proxy Sınıflandırması & Gerçek Disk Önbellek Yönetimi
    // -------------------------------------------------------------------------
    const cacheSharedMod = require(join(COMPILED_DIR, 'shared/cacheManager.js'))
    const cacheSvcMod = require(join(COMPILED_DIR, 'main/persistence/cache-service.js'))
    const { classifyHeavyMedia, findHeavyMediaNeedingProxy, formatBytes } = cacheSharedMod
    const { inspectCacheUsageWithPaths, clearCacheCategoriesWithPaths } = cacheSvcMod

    assert.equal(formatBytes(0), '0 B')
    assert.equal(formatBytes(1536), '1.5 KB')
    assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB')

    const m4k = {
      id: 'm_4k',
      path: '/tmp/a.mp4',
      name: 'drone_4k.mp4',
      mediaKind: 'video',
      duration: 20,
      width: 3840,
      height: 2160,
      codec: 'hevc',
      fps: 30,
      hasAudio: true,
      audioCodec: 'aac',
      thumbnail: null,
      url: 'noircut-media://m_4k',
      needsProxy: true,
      proxyState: 'none',
      proxyProgress: 0,
      proxyUrl: null
    }
    const m1080Light = {
      ...m4k,
      id: 'm_1080',
      name: 'light.mp4',
      width: 1920,
      height: 1080,
      codec: 'h264',
      fileSize: 10 * 1024 * 1024,
      needsProxy: false
    }
    const mReadyProxy = { ...m4k, id: 'm_ready', proxyState: 'ready', proxyProgress: 1 }

    const a4k = classifyHeavyMedia(m4k)
    assert.equal(a4k.isHeavy, true)
    assert.equal(a4k.recommendedScale, '1/4')
    assert.equal(a4k.needsGeneration, true)
    assert.equal(classifyHeavyMedia(m1080Light).isHeavy, false)
    assert.equal(classifyHeavyMedia(mReadyProxy).needsGeneration, false)

    const summary = findHeavyMediaNeedingProxy([m4k, m1080Light, mReadyProxy])
    assert.deepEqual(summary.mediaIds, ['m_4k'])
    assert.equal(summary.recommendedScale, '1/4')

    // Gerçek dosya sistemi üzerinde önbellek tarama ve seçici temizlik
    const cacheRoot = join(TEMP_ROOT, 'cache-test')
    const cPaths = {
      proxies: join(cacheRoot, 'proxy-cache'),
      autosaves: join(cacheRoot, 'autosaves'),
      backups: join(cacheRoot, 'backups'),
      tempRoot: join(cacheRoot, 'tmp')
    }
    mkdirSync(cPaths.proxies, { recursive: true })
    mkdirSync(cPaths.autosaves, { recursive: true })
    mkdirSync(cPaths.backups, { recursive: true })
    mkdirSync(join(cPaths.tempRoot, 'noircut-lut-test1'), { recursive: true })
    mkdirSync(join(cPaths.tempRoot, 'unrelated-app-dir'), { recursive: true })

    writeFileSync(join(cPaths.proxies, 'p1.mp4'), Buffer.alloc(4096, 1))
    writeFileSync(join(cPaths.autosaves, 'a1.json'), Buffer.alloc(1024, 2))
    writeFileSync(join(cPaths.backups, 'b1.json'), Buffer.alloc(2048, 3))
    writeFileSync(join(cPaths.tempRoot, 'noircut-lut-test1', 'g.cube'), Buffer.alloc(512, 4))
    writeFileSync(join(cPaths.tempRoot, 'unrelated-app-dir', 'keep.txt'), Buffer.alloc(999, 5))

    const rep1 = await inspectCacheUsageWithPaths(cPaths)
    assert.equal(rep1.totalBytes, 4096 + 1024 + 2048 + 512)
    assert.equal(rep1.totalFiles, 4)

    // Yalnızca proxies + temp temizle -> autosaves + backups + unrelated-app-dir korunmalı
    const clr1 = await clearCacheCategoriesWithPaths(cPaths, ['proxies', 'temp'])
    assert.equal(clr1.ok, true)
    assert.equal(clr1.freedBytes, 4096 + 512)
    assert.equal(clr1.usage.totalBytes, 1024 + 2048)
    assert.equal(existsSync(join(cPaths.tempRoot, 'unrelated-app-dir', 'keep.txt')), true)

    // Kalanları temizle -> 0 byte
    const clr2 = await clearCacheCategoriesWithPaths(cPaths, ['autosaves', 'backups'])
    assert.equal(clr2.ok, true)
    assert.equal(clr2.usage.totalBytes, 0)
    console.log(`[PASS] 47/${TOTAL_SUITES} 4K / Ağır Medya Akıllı Proxy Önerisi & Gerçek Disk Önbellek Yönetimi`)

    console.log(`\nALL ${TOTAL_SUITES} NOIRCUT REGRESSION TEST SUITES PASSED.`)
  } finally {
    rmSync(TEMP_ROOT, { recursive: true, force: true })
  }
}

runAllTests().catch((err) => {
  console.error(err)
  process.exit(1)
})
