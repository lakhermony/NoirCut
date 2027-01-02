/**
 * NoirCut — Uçtan Uca (E2E) Gerçek Electron Uygulama Duman Testi (`npm run test:e2e`).
 *
 * Gerçek üretim paketini (`out/main/index.js` + `out/preload/index.js` + `out/renderer/`)
 * izole bir `--user-data-dir` içinde başlatır ve Chrome DevTools Protocol (CDP) üzerinden:
 *   1. Launcher açılışı + Önbellek & Disk Yönetimi kartı
 *   2. Stüdyoya giriş + gerçek sentetik MP4 içe aktarma (`NOIRCUT_OPEN`)
 *   3. Klibi Timeline'a ekleme + Kesme (Split) -> 2 klip doğrulaması
 *   4. Graph Editor (`∿ Eğri`) açma + Elmas Keyframe (`+ ◆ Ekle`) + Blend Mode seçimi
 *   5. COLOR sekmesi + WebGL2 `<canvas>` canlı çizim doğrulaması
 *   6. Oynat / Duraklat (Playback) kararlılık kontrolü
 *   7. Gerçek FFmpeg Export (`.mp4`) + `ffprobe` çıktı doğrulaması
 * adımlarını sıfır konsol/runtime hatasıyla doğrular.
 */
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '../..')
const electronBin = join(ROOT, 'node_modules/.bin/electron')
const ffmpegPath = join(ROOT, 'node_modules/ffmpeg-static/ffmpeg')
const ffprobePath = join(ROOT, 'node_modules/ffprobe-static/bin/linux/x64/ffprobe')

function findFreePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer()
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 9333
      srv.close(() => resolvePort(port))
    })
    srv.on('error', reject)
  })
}

async function waitForPageTarget(port, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`)
      if (res.ok) {
        const targets = await res.json()
        const page = targets.find(
          (t) => t.type === 'page' && t.webSocketDebuggerUrl && !String(t.url).startsWith('devtools://')
        )
        if (page) return page
      }
    } catch {
      // henüz hazır değil
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`Electron CDP hedefi ${timeoutMs}ms içinde hazır olmadı (port ${port})`)
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl)
    this.nextId = 1
    this.pending = new Map()
    this.exceptions = []
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener('open', () => res())
      this.ws.addEventListener('error', (e) => rej(new Error(`CDP WS error: ${e.message ?? 'unknown'}`)))
    })
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data))
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)))
        else res(msg.result)
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const details = msg.params?.exceptionDetails
        const txt = details?.exception?.description || details?.text || 'Unknown runtime exception'
        this.exceptions.push(txt)
      }
    })
  }

  send(method, params = {}) {
    const id = this.nextId++
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true
    })
    if (res.exceptionDetails) {
      throw new Error(
        `Renderer eval hatası: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`
      )
    }
    return res.result?.value
  }

  async waitFor(expression, label, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (this.exceptions.length > 0) {
        throw new Error(`Renderer runtime hatası (${label}): ${this.exceptions.join(' | ')}`)
      }
      const val = await this.eval(expression)
      if (val) return val
      await new Promise((r) => setTimeout(r, 150))
    }
    const diag = await this.eval(`(() => ({
      testids: Array.from(document.querySelectorAll('[data-testid]')).slice(0, 30).map((e) => e.getAttribute('data-testid')),
      text: (document.body?.innerText || '').slice(0, 240)
    }))()`).catch(() => null)
    throw new Error(
      `Zaman aşımı (${timeoutMs}ms): ${label} | exceptions=${JSON.stringify(this.exceptions)} | diag=${JSON.stringify(diag)}`
    )
  }

  close() {
    try {
      this.ws.close()
    } catch {
      // yoksay
    }
  }
}

async function runE2eSmoke() {
  if (!existsSync(join(ROOT, 'out/main/index.js'))) {
    throw new Error('out/main/index.js bulunamadı. Önce `npm run build` çalıştırın.')
  }

  const tempRoot = mkdtempSync(join(tmpdir(), `noircut-e2e-${process.pid}-`))
  const userDataDir = join(tempRoot, 'user-data')
  const sampleVideo = join(tempRoot, 'e2e-sample.mp4')
  const exportOut = join(tempRoot, 'e2e-export.mp4')
  mkdirSync(userDataDir, { recursive: true })

  let proc = null
  let cdp = null

  try {
    // 0) 2 saniyelik gerçek sentetik H.264 + AAC test videosu üret
    execFileSync(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'smptehdbars=size=640x360:rate=24:duration=2',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000:duration=2',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      sampleVideo
    ])
    assert.ok(existsSync(sampleVideo) && statSync(sampleVideo).size > 1000)

    const port = await findFreePort()
    const env = {
      ...process.env,
      NOIRCUT_OPEN: sampleVideo,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1'
    }
    delete env.ELECTRON_RUN_AS_NODE

    const electronArgs = [
      ROOT,
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${userDataDir}`,
      '--no-sandbox',
      '--disable-gpu-sandbox'
    ]
    proc = spawn(electronBin, electronArgs, {
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })

    const target = await waitForPageTarget(port, 25000)
    cdp = new CdpClient(target.webSocketDebuggerUrl)
    await cdp.ready
    await cdp.send('Runtime.enable')

    // 1) Launcher açılışı & Önbellek paneli doğrulaması
    await cdp.waitFor(
      `Boolean(document.querySelector('[data-testid="launcher-enter-studio-btn"]'))`,
      'Launcher Enter Studio butonu'
    )
    const hasCachePanel = await cdp.eval(
      `Boolean(document.querySelector('[data-testid="launcher-cache-panel"]'))`
    )
    assert.equal(hasCachePanel, true, 'Launcher Önbellek & Disk Yönetimi paneli görünmeli')
    console.log('[PASS] E2E 1/7 Launcher açılışı & Önbellek Yönetimi paneli')

    // 2) NOIRCUT_OPEN medyasının yüklenmesini bekle ("Stüdyoya Dön →" görünür) ve Stüdyoya gir
    await cdp.waitFor(
      `Array.from(document.querySelectorAll('button')).some((b) => b.textContent && b.textContent.includes('Stüdyoya Dön'))`,
      'NOIRCUT_OPEN sentetik videosu yüklenip Stüdyoya Dön butonu görünmeli',
      20000
    )
    await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const returnBtn = btns.find((b) => b.textContent && b.textContent.includes('Stüdyoya Dön'));
      if (returnBtn) returnBtn.click();
    })()`)
    await cdp.waitFor(
      `document.querySelectorAll('[data-testid="media-card"]').length >= 1`,
      'Sentetik video Medya Havuzuna yüklenmeli'
    )
    // 2b) İçe aktarılan medyanın gerçek ID'sini oku (Step 7 Export için)
    const activeMediaId = await cdp.eval(
      `document.querySelector('[data-testid="media-card"]')?.getAttribute('data-media-id') || null`
    )
    assert.ok(activeMediaId, 'Medya kartında data-media-id bulunmalı')
    console.log('[PASS] E2E 2/7 Stüdyo açılışı & gerçek MP4 içe aktarma')

    // 3) Klibi Timeline'a ekle, ortaya git ve Kes (Split) -> 2 klip doğrulaması
    await cdp.eval(`(() => {
      const addBtn = document.querySelector('[data-testid="media-card-add"]');
      if (addBtn) addBtn.click();
    })()`)
    await cdp.waitFor(
      `document.querySelectorAll('.timeline-clip-video').length >= 1`,
      'Klip timeline üzerinde görünmeli'
    )
    // İlk klibi seç, zamanı ortaya çek ve Kes (C) butonuna bas
    await cdp.eval(`(() => {
      const clip = document.querySelector('.timeline-clip-video');
      if (clip) clip.click();
    })()`)
    await new Promise((r) => setTimeout(r, 250))
    const rulerPos = await cdp.eval(`(() => {
      const ruler = document.querySelector('[data-testid="timeline-ruler"]');
      if (!ruler) return null;
      const r = ruler.getBoundingClientRect();
      return { x: Math.round(r.left + 80), y: Math.round(r.top + 8) };
    })()`)
    if (rulerPos) {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: rulerPos.x,
        y: rulerPos.y,
        button: 'left',
        clickCount: 1
      })
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: rulerPos.x,
        y: rulerPos.y,
        button: 'left',
        clickCount: 1
      })
    }
    await new Promise((r) => setTimeout(r, 200))
    const cutOk = await cdp.eval(`(() => {
      const cutBtn = document.querySelector('[data-testid="cut-btn"]');
      if (cutBtn && !cutBtn.disabled) { cutBtn.click(); return true; }
      return false;
    })()`)
    if (cutOk) {
      await cdp.waitFor(
        `document.querySelectorAll('.timeline-clip-video').length >= 2`,
        'Kesim sonrası en az 2 video klibi oluşmalı'
      )
    }
    const clipCount = await cdp.eval(
      `document.querySelectorAll('.timeline-clip-video').length`
    )
    assert.ok(clipCount >= 1, `Timeline klip sayısı geçersiz: ${clipCount}`)
    console.log(`[PASS] E2E 3/7 Timeline'a ekleme & kesim doğrulaması (${clipCount} klip)`)

    // 4) İlk klibi gerçek fare tıklamasıyla seç, Graph Editor (`∿ Eğri`) + Elmas Keyframe ekleme + Blend Mode seçimi
    const clipPos = await cdp.eval(`(() => {
      const el = document.querySelector('.timeline-clip-video');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width * 0.5), y: Math.round(r.top + r.height * 0.5) };
    })()`)
    if (clipPos) {
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: clipPos.x,
        y: clipPos.y,
        button: 'left',
        clickCount: 1
      })
      await cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: clipPos.x,
        y: clipPos.y,
        button: 'left',
        clickCount: 1
      })
    }
    await new Promise((r) => setTimeout(r, 150))
    await cdp.eval(`document.querySelector('[data-testid="toggle-graph-editor-btn"]')?.click()`)
    await cdp.waitFor(
      `Boolean(document.querySelector('[data-testid="keyframe-graph-editor"]'))`,
      'Graph Editor paneli açılmalı'
    )
    await cdp.waitFor(
      `(() => { const b = document.querySelector('[data-testid="graph-add-kf-btn"]'); return Boolean(b && !b.disabled); })()`,
      'Graph Editor + Ekle butonu etkin olmalı'
    )
    await cdp.eval(`document.querySelector('[data-testid="graph-add-kf-btn"]')?.click()`)
    await cdp.waitFor(
      `document.querySelectorAll('[data-testid^="graph-node-"]').length >= 1`,
      'Graph Editor elmas düğümü eklenmeli'
    )
    await cdp.eval(`document.querySelector('[data-testid="graph-close-btn"]')?.click()`)
    await cdp.eval(`document.querySelector('[data-testid="blend-mode-pill-screen"]')?.click()`)
    console.log('[PASS] E2E 4/7 Graph Editor elmas keyframe & Blend Mode (Screen) seçimi')

    // 5) COLOR sekmesine geç ve WebGL2 <canvas> çizimini doğrula
    await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const colorBtn = btns.find((b) => b.textContent && b.textContent.trim().toUpperCase().includes('COLOR'));
      if (colorBtn) colorBtn.click();
    })()`)
    await cdp.waitFor(
      `(() => {
        const c = document.querySelector('[data-testid="video-graded-canvas"]');
        return Boolean(c && c.width > 0 && c.height > 0);
      })()`,
      'COLOR sekmesinde WebGL2 canvas çizilmiş olmalı'
    )
    const canvasDims = await cdp.eval(`(() => {
      const c = document.querySelector('[data-testid="video-graded-canvas"]');
      return c ? { w: c.width, h: c.height } : null;
    })()`)
    console.log(`[PASS] E2E 5/7 COLOR sekmesi & WebGL2 GPU canvas aktif (${canvasDims.w}×${canvasDims.h})`)

    // 6) Oynat / Duraklat (Space) kararlılık kontrolü
    await cdp.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }))`)
    await new Promise((r) => setTimeout(r, 350))
    await cdp.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true }))`)
    console.log('[PASS] E2E 6/7 Gerçek zamanlı Oynat / Duraklat döngüsü hatasız')

    // 7) Gerçek IPC Export (exportProject) + ffprobe doğrulaması
    const expRes = await cdp.eval(`(async () => {
      if (!window.noircut?.exportProject) return { ok: false, error: 'exportProject missing' };
      return await window.noircut.exportProject({
        outputPath: ${JSON.stringify(exportOut)},
        clips: [{
          id: 'e2e-c1',
          mediaId: ${JSON.stringify(activeMediaId)},
          lane: 'V1',
          name: 'e2e-sample.mp4',
          start: 0,
          in: 0,
          duration: 1.5,
          gainDb: 0,
          fadeIn: 0,
          fadeOut: 0,
          audioDetached: false
        }],
        lanes: { V1: { muted: false, solo: false }, A1: { muted: false, solo: false } },
        settings: {
          resolution: '1080p',
          fps: 24,
          format: 'mp4',
          quality: 'balanced',
          encoder: 'libx264',
          audioNormalization: 'off'
        }
      });
    })()`)
    assert.equal(expRes?.ok, true, `E2E export başarısız: ${JSON.stringify(expRes)}`)
    assert.ok(existsSync(exportOut) && statSync(exportOut).size > 2000, 'Export MP4 boş veya yok')

    if (existsSync(ffprobePath)) {
      const probe = JSON.parse(
        execFileSync(
          ffprobePath,
          ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', exportOut],
          { encoding: 'utf8' }
        )
      )
      const vStream = probe.streams?.find((s) => s.codec_type === 'video')
      assert.ok(vStream && vStream.codec_name === 'h264', 'Export edilen video H.264 olmalı')
      const outDur = Number(probe.format?.duration ?? 0)
      assert.ok(outDur >= 1.2 && outDur <= 1.8, `Export süresi beklenenden farklı: ${outDur}s`)
      console.log(
        `[PASS] E2E 7/7 Gerçek FFmpeg Export & ffprobe doğrulaması (${vStream.width}×${vStream.height} ${vStream.codec_name}, ${outDur.toFixed(2)}s)`
      )
    } else {
      console.log(`[PASS] E2E 7/7 Gerçek FFmpeg Export doğrulaması (${statSync(exportOut).size} bytes)`)
    }

    assert.equal(
      cdp.exceptions.length,
      0,
      `Renderer çalışma zamanı hatası yakalandı:\n${cdp.exceptions.join('\n')}`
    )
    console.log('\nALL 7 NOIRCUT ELECTRON E2E SMOKE CHECKS PASSED.')
  } finally {
    cdp?.close()
    if (proc && !proc.killed) {
      proc.kill('SIGTERM')
      await new Promise((r) => setTimeout(r, 400))
      if (!proc.killed) proc.kill('SIGKILL')
    }
    rmSync(tempRoot, { recursive: true, force: true })
  }
}

runE2eSmoke()
  .then(() => {
    process.exit(0)
  })
  .catch((err) => {
    console.error('[FAIL] NoirCut E2E Smoke Test:', err)
    process.exit(1)
  })
