/**
 * NoirCut Faz 3 — WebGL2 Önizleme vs. FFmpeg Dışa Aktarım Altın Kare (Golden Frame)
 * Regresyon Testi (`npm run test:parity`).
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateParityFixture } from './generateFixture.mjs'

const require = createRequire(import.meta.url)
const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '../..')

const ffmpegPath = join(ROOT, 'node_modules/ffmpeg-static/ffmpeg')
const electronBin = join(ROOT, 'node_modules/.bin/electron')
const tscBin = join(ROOT, 'node_modules/.bin/tsc')

const WIDTH = 1280
const HEIGHT = 720
const TEST_TIMESTAMPS = [
  { key: 'neutral', t: 0.5, frameIdx: 15, label: 't=0.5s (Nötr / Ham Kare)' },
  { key: 'gradedEffect', t: 1.2, frameIdx: 36, label: 't=1.2s (LGG + Halation + FX1 + Metin)' },
  { key: 'postEffect', t: 2.5, frameIdx: 75, label: 't=2.5s (Efekt Sonrası Nötr Kare)' }
]

function decodePngToRgb24(pngPath) {
  return execFileSync(
    ffmpegPath,
    ['-v', 'error', '-i', pngPath, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
    { maxBuffer: WIDTH * HEIGHT * 3 + 4096 }
  )
}

function writeRgb24ToPng(rgbBuf, outPngPath) {
  execFileSync(
    ffmpegPath,
    [
      '-y',
      '-v',
      'error',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-s',
      `${WIDTH}x${HEIGHT}`,
      '-i',
      'pipe:0',
      outPngPath
    ],
    { input: rgbBuf }
  )
}

function computeMeanRgb(rgbBuf) {
  const n = rgbBuf.length / 3
  let r = 0
  let g = 0
  let b = 0
  for (let i = 0; i < rgbBuf.length; i += 3) {
    r += rgbBuf[i]
    g += rgbBuf[i + 1]
    b += rgbBuf[i + 2]
  }
  const meanR = r / n
  const meanG = g / n
  const meanB = b / n
  return { meanR, meanG, meanB, mean: (meanR + meanG + meanB) / 3 }
}

function computeFrameMetrics(previewRgb, exportRgb) {
  const pixelCount = WIDTH * HEIGHT
  assert.equal(previewRgb.length, pixelCount * 3)
  assert.equal(exportRgb.length, pixelCount * 3)

  let sumAbsR = 0
  let sumAbsG = 0
  let sumAbsB = 0
  let sumSq = 0
  const diffRgb = Buffer.allocUnsafe(pixelCount * 3)

  for (let i = 0; i < pixelCount * 3; i += 3) {
    const dr = Math.abs(previewRgb[i] - exportRgb[i])
    const dg = Math.abs(previewRgb[i + 1] - exportRgb[i + 1])
    const db = Math.abs(previewRgb[i + 2] - exportRgb[i + 2])
    sumAbsR += dr
    sumAbsG += dg
    sumAbsB += db
    sumSq += dr * dr + dg * dg + db * db
    diffRgb[i] = Math.min(255, dr * 5)
    diffRgb[i + 1] = Math.min(255, dg * 5)
    diffRgb[i + 2] = Math.min(255, db * 5)
  }

  const maeR = sumAbsR / pixelCount
  const maeG = sumAbsG / pixelCount
  const maeB = sumAbsB / pixelCount
  const mae = (maeR + maeG + maeB) / 3
  const mse = sumSq / (pixelCount * 3)
  const psnrDb = mse === 0 ? 99.99 : 10 * Math.log10((255 * 255) / mse)

  return { mae, maeR, maeG, maeB, psnrDb, diffRgb }
}

async function run() {
  const workDir = mkdtempSync(join(tmpdir(), 'noircut-parity-'))
  const compiledDir = join(workDir, 'compiled')
  mkdirSync(compiledDir, { recursive: true })

  try {
    // 1. Sentetik BT.709 referans videosu + test projesi üret
    const { videoPath, project } = generateParityFixture({
      outDir: join(workDir, 'fixture'),
      ffmpegPath
    })

    // 2. Paylaşılan TS modüllerini derle
    execFileSync(
      tscBin,
      [
        '--ignoreConfig',
        join(ROOT, 'src/shared/renderPipelineSpec.ts'),
        join(ROOT, 'src/shared/color.ts'),
        join(ROOT, 'src/shared/lut.ts'),
        join(ROOT, 'src/shared/cubeLutParser.ts'),
        join(ROOT, 'src/shared/noirfilm.ts'),
        join(ROOT, 'src/shared/effects.ts'),
        join(ROOT, 'src/shared/timeline.ts'),
        join(ROOT, 'src/shared/credits.ts'),
        join(ROOT, 'src/shared/frameEvaluator.ts'),
        join(ROOT, 'src/main/export/bakeGradeLut.ts'),
        join(ROOT, 'src/main/export/export-filters.ts'),
        join(ROOT, 'src/main/export/export-effects.ts'),
        join(ROOT, 'src/renderer/src/lib/webgl-grade.ts'),
        '--outDir',
        compiledDir,
        '--module',
        'commonjs',
        '--types',
        'node',
        '--lib',
        'es2022,dom',
        '--target',
        'es2022',
        '--esModuleInterop',
        '--skipLibCheck'
      ],
      { stdio: 'pipe' }
    )

    const { PARITY_THRESHOLDS, REC709_FFMPEG_COLOR_ARGS } = require(
      join(compiledDir, 'shared/renderPipelineSpec.js')
    )
    const { defaultColorGrade } = require(join(compiledDir, 'shared/color.js'))
    const { bakeGradeLut } = require(join(compiledDir, 'main/export/bakeGradeLut.js'))
    const { buildAnalogFilmFilters } = require(join(compiledDir, 'main/export/export-filters.js'))
    const { buildTimelineEffectClipsFilters } = require(
      join(compiledDir, 'main/export/export-effects.js')
    )

    // 3. Kaynak videodan 3 kontrol karesini çıkar (WebGL2 önizleme girdisi için)
    const sourceFrames = {}
    for (const ts of TEST_TIMESTAMPS) {
      const png = join(workDir, `source_${ts.key}.png`)
      execFileSync(ffmpegPath, [
        '-y',
        '-v',
        'error',
        '-i',
        videoPath,
        '-vf',
        `select=eq(n\\,${ts.frameIdx}),scale=in_color_matrix=bt709:in_range=tv,format=rgb24,setparams=color_primaries=unknown:color_trc=unknown:colorspace=unknown`,
        '-vframes',
        '1',
        png
      ])
      sourceFrames[ts.key] = png
    }

    // 4. Headless Electron ile WebGL2 önizleme karelerini + serbest metin PNG'sini üret
    const textOverlayPngPath = join(workDir, 'text_overlay_1280x720.png')
    const harnessHtmlPath = join(workDir, 'harness.html')
    writeFileSync(
      harnessHtmlPath,
      `<!doctype html>
<html>
<body style="margin:0;background:#000">
<canvas id="glc" width="${WIDTH}" height="${HEIGHT}"></canvas>
<canvas id="comp" width="${WIDTH}" height="${HEIGHT}"></canvas>
<script>
const { ipcRenderer } = require('electron')
const { writeFileSync } = require('fs')
const { join } = require('path')

function loadImg(filePath) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Image load failed: ' + filePath))
    img.src = 'file://' + filePath
  })
}

function renderTextCanvas(credit) {
  const c = document.createElement('canvas')
  c.width = ${WIDTH}
  c.height = ${HEIGHT}
  const ctx = c.getContext('2d')
  ctx.clearRect(0, 0, c.width, c.height)
  const px = Math.round((credit.x ?? 0.5) * c.width)
  const py = Math.round((credit.y ?? 0.5) * c.height)
  ctx.font = 'bold ' + (credit.fontSize || 36) + 'px sans-serif'
  ctx.textAlign = credit.textAlign || 'center'
  ctx.textBaseline = 'middle'
  ctx.fillStyle = credit.color || '#FFFFFF'
  ctx.fillText(credit.title || '', px, py)
  return c
}

ipcRenderer.on('parity:run', async (_e, cfg) => {
  try {
    const { WebGLColorEngine } = require(join(cfg.compiledDir, 'renderer/src/lib/webgl-grade.js'))
    const { defaultColorGrade } = require(join(cfg.compiledDir, 'shared/color.js'))
    const { resolveActiveEffectClipsAt } = require(join(cfg.compiledDir, 'shared/effects.js'))
    const { evaluateFrameState } = require(join(cfg.compiledDir, 'shared/frameEvaluator.js'))
    const glCanvas = document.getElementById('glc')
    const compCanvas = document.getElementById('comp')
    const compCtx = compCanvas.getContext('2d')
    const engine = new WebGLColorEngine(glCanvas)

    const textClip = cfg.project.clips.find((c) => c.credit)
    let textCanvas = null
    if (textClip && textClip.credit) {
      textCanvas = renderTextCanvas(textClip.credit)
      const txtB64 = textCanvas.toDataURL('image/png').replace(/^data:image\\/png;base64,/, '')
      writeFileSync(cfg.textOverlayPngPath, Buffer.from(txtB64, 'base64'))
    }

    const frames = []
    for (const item of cfg.items) {
      const img = await loadImg(item.sourcePng)
      const frameState = evaluateFrameState(cfg.project, item.t)
      const grade = { ...defaultColorGrade(), ...(frameState.grade || {}) }
      const resolvedFx = resolveActiveEffectClipsAt(cfg.project.effectClips, cfg.project.lanes, item.t)
      const ok = engine.render(
        img,
        grade,
        null,
        false,
        100,
        false,
        'none',
        false,
        1,
        true,
        resolvedFx,
        item.t,
        ${WIDTH},
        ${HEIGHT}
      )
      if (!ok) throw new Error('WebGL render returned false for ' + item.key)

      compCtx.clearRect(0, 0, ${WIDTH}, ${HEIGHT})
      compCtx.drawImage(glCanvas, 0, 0, ${WIDTH}, ${HEIGHT})
      if (frameState.creditLayers.length > 0 && textCanvas) {
        compCtx.drawImage(textCanvas, 0, 0, ${WIDTH}, ${HEIGHT})
      }
      frames.push({ key: item.key, outPath: item.outPath, dataUrl: compCanvas.toDataURL('image/png') })
    }
    engine.dispose()
    ipcRenderer.send('parity:done', { ok: true, frames })
  } catch (err) {
    ipcRenderer.send('parity:done', { ok: false, error: String(err && err.stack || err) })
  }
})
</script>
</body>
</html>`,
      'utf8'
    )

    const previewPaths = {}
    const captureItems = TEST_TIMESTAMPS.map((ts) => {
      const outPath = join(workDir, `preview_${ts.key}.png`)
      previewPaths[ts.key] = outPath
      return { key: ts.key, t: ts.t, sourcePng: sourceFrames[ts.key], outPath }
    })

    const electronCfgPath = join(workDir, 'electron-cfg.json')
    writeFileSync(
      electronCfgPath,
      JSON.stringify({
        width: WIDTH,
        height: HEIGHT,
        compiledDir,
        htmlPath: harnessHtmlPath,
        textOverlayPngPath,
        project,
        items: captureItems
      }),
      'utf8'
    )

    execFileSync(electronBin, [join(__dirname, 'electronWebglCapture.cjs'), electronCfgPath], {
      stdio: 'inherit',
      env: { ...process.env, ELECTRON_ENABLE_LOGGING: '0' }
    })

    // 6. FFmpeg Export Yolu (NoirCut'ın gerçek baked 3D LUT + FX1 + metin overlay + BT.709 hattı)
    const gradedClip = project.clips.find((c) => c.id === 'parity-c2-graded')
    const mergedGrade = { ...defaultColorGrade(), ...(gradedClip.grade || {}) }
    const baked = bakeGradeLut({
      grade: mergedGrade,
      lut: null,
      outDir: workDir,
      fileName: 'grade-c2.cube'
    })
    const lutStep = baked.filterStr ? `,${baked.filterStr}` : ''

    const filterParts = [
      `[0:v]split=3[in0][in1][in2]`,
      `[in0]trim=start=0.0000:duration=1.0000,setpts=PTS-STARTPTS,fps=30,format=yuv420p[vseg0]`,
      `[in1]trim=start=1.0000:duration=1.0000,setpts=PTS-STARTPTS,fps=30,scale=in_color_matrix=bt709:in_range=tv,format=gbrpf32le${lutStep}[vseg1_lut]`
    ]
    let vseg1Label = 'vseg1_lut'
    if (mergedGrade.analogFilm?.enabled) {
      const af = buildAnalogFilmFilters({
        inLabel: vseg1Label,
        segId: 1,
        analog: mergedGrade.analogFilm,
        width: WIDTH,
        height: HEIGHT,
        fps: 30,
        duration: 1.0
      })
      if (af.parts.length > 0) {
        filterParts.push(...af.parts)
        vseg1Label = af.outLabel
      }
    }
    filterParts.push(
      `[${vseg1Label}]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[vseg1]`,
      `[in2]trim=start=2.0000:duration=1.0000,setpts=PTS-STARTPTS,fps=30,format=yuv420p[vseg2]`,
      `[vseg0][vseg1][vseg2]concat=n=3:v=1:a=0[vbase]`
    )

    let currentLabel = 'vbase'
    const fxBuilt = buildTimelineEffectClipsFilters({
      inLabel: currentLabel,
      effectClips: project.effectClips,
      lanes: project.lanes,
      width: WIDTH,
      height: HEIGHT
    })
    if (fxBuilt.parts.length > 0) {
      filterParts.push(...fxBuilt.parts)
      currentLabel = fxBuilt.outLabel
    }

    // Serbest konumlu metin overlay'i [1.0s, 2.0s) aralığında uygula
    filterParts.push(
      `[${currentLabel}][1:v]overlay=x=0:y=0:enable='gte(t,1.0000)*lt(t,2.0000)':shortest=0,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[vout]`
    )

    const filterScriptPath = join(workDir, 'export_filter.txt')
    writeFileSync(filterScriptPath, filterParts.join(';'), 'utf8')
    const exportedMp4 = join(workDir, 'exported_parity.mp4')

    execFileSync(
      ffmpegPath,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        videoPath,
        '-framerate',
        '30',
        '-loop',
        '1',
        '-t',
        '3',
        '-i',
        textOverlayPngPath,
        '-filter_complex_script',
        filterScriptPath,
        '-map',
        '[vout]',
        '-t',
        '3.0000',
        '-c:v',
        'libx264',
        '-crf',
        '10',
        '-preset',
        'fast',
        '-pix_fmt',
        'yuv420p',
        ...REC709_FFMPEG_COLOR_ARGS,
        exportedMp4
      ],
      { stdio: 'inherit' }
    )

    // 7. Export çıktısından aynı 3 kareyi çıkar ve WebGL2 kareleriyle piksel piksel karşılaştır
    // Ayrıca t=0.5s (nötr) ile t=1.2s (grade+halation+efekt+metin) karelerinin gerçekten farklı olduğunu doğrula
    const sanityDiff = computeFrameMetrics(
      decodePngToRgb24(previewPaths.neutral),
      decodePngToRgb24(previewPaths.gradedEffect)
    )
    assert.ok(
      sanityDiff.mae > 10.0,
      `Sanity check failed: t=1.2s frame should differ clearly from neutral t=0.5s (MAE=${sanityDiff.mae.toFixed(2)})`
    )

    let failed = false
    console.log('\n=== NoirCut Golden Frame Parity Report (WebGL2 Preview vs. FFmpeg Export) ===')
    for (const ts of TEST_TIMESTAMPS) {
      const exportPng = join(workDir, `export_${ts.key}.png`)
      execFileSync(ffmpegPath, [
        '-y',
        '-v',
        'error',
        '-i',
        exportedMp4,
        '-vf',
        `select=eq(n\\,${ts.frameIdx}),scale=in_color_matrix=bt709:in_range=tv,format=rgb24,setparams=color_primaries=unknown:color_trc=unknown:colorspace=unknown`,
        '-vframes',
        '1',
        exportPng
      ])

      const previewRgb = decodePngToRgb24(previewPaths[ts.key])
      const exportRgb = decodePngToRgb24(exportPng)
      const pMean = computeMeanRgb(previewRgb)
      const eMean = computeMeanRgb(exportRgb)

      const inspectDir = join(ROOT, 'test-artifacts', 'parity-inspect')
      mkdirSync(inspectDir, { recursive: true })
      copyFileSync(previewPaths[ts.key], join(inspectDir, `preview_${ts.t}s_${ts.key}.png`))
      copyFileSync(exportPng, join(inspectDir, `export_${ts.t}s_${ts.key}.png`))

      // Siyah kare güvenlik kilidi (t=1.2s ortalama parlaklık < 20 ise sahte PASS engellenir)
      if (ts.key === 'gradedEffect' && (pMean.mean < 20 || eMean.mean < 20)) {
        failed = true
        console.error(
          `[FAIL] ${ts.label} | Siyah kare güvenlik kilidi tetiklendi! preview meanRGB=${pMean.mean.toFixed(1)}, export meanRGB=${eMean.mean.toFixed(1)} (limit>=20)`
        )
      }

      const metrics = computeFrameMetrics(previewRgb, exportRgb)
      const th = PARITY_THRESHOLDS[ts.key]
      const pass =
        metrics.mae <= th.maxMae &&
        metrics.psnrDb >= th.minPsnrDb &&
        !(ts.key === 'gradedEffect' && (pMean.mean < 20 || eMean.mean < 20))

      console.log(
        `[${pass ? 'PASS' : 'FAIL'}] ${ts.label} | meanRGB(prev:${pMean.meanR.toFixed(1)}/${pMean.meanG.toFixed(1)}/${pMean.meanB.toFixed(1)}, exp:${eMean.meanR.toFixed(1)}/${eMean.meanG.toFixed(1)}/${eMean.meanB.toFixed(1)}) | MAE=${metrics.mae.toFixed(2)} (R:${metrics.maeR.toFixed(2)} G:${metrics.maeG.toFixed(2)} B:${metrics.maeB.toFixed(2)}, limit<=${th.maxMae}) | PSNR=${metrics.psnrDb.toFixed(2)} dB (limit>=${th.minPsnrDb} dB)`
      )

      if (!pass) {
        failed = true
        const artifactDir = join(ROOT, 'test-artifacts', 'parity', ts.key)
        mkdirSync(artifactDir, { recursive: true })
        copyFileSync(previewPaths[ts.key], join(artifactDir, 'preview.png'))
        copyFileSync(exportPng, join(artifactDir, 'export.png'))
        writeRgb24ToPng(metrics.diffRgb, join(artifactDir, 'diff.png'))
        console.error(`  -> Görsel fark raporu kaydedildi: ${artifactDir}`)
      }
    }

    if (failed) {
      process.exitCode = 1
      throw new Error('Golden Frame Parity eşiği aşıldı!')
    }
    console.log('=== ALL GOLDEN FRAME PARITY CHECKS PASSED ===\n')
  } finally {
    if (existsSync(workDir)) {
      rmSync(workDir, { recursive: true, force: true })
    }
  }
}

run().catch((err) => {
  console.error('[Parity Test Failed]', err)
  process.exit(1)
})
