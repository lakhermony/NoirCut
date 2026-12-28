/**
 * Headless Electron WebGL2 Capture Runner (Faz 3 — Golden Frame Parity).
 * NoirCut'ın gerçek WebGLColorEngine pipeline'ını 1280x720 çözünürlükte çalıştırır
 * ve belirtilen zaman damgalarındaki kareleri lossless PNG olarak diske yazar.
 */
const { app, BrowserWindow, ipcMain } = require('electron')
const { readFileSync, writeFileSync } = require('fs')

const configPath = process.argv[process.argv.length - 1]
const cfg = JSON.parse(readFileSync(configPath, 'utf8'))

app.disableHardwareAcceleration = () => {}
app.commandLine.appendSwitch('use-gl', 'angle')
if (process.env.CI === 'true') {
  app.commandLine.appendSwitch('no-sandbox')
  app.commandLine.appendSwitch('use-angle', 'swiftshader')
  app.commandLine.appendSwitch('enable-unsafe-swiftshader')
}
app.commandLine.appendSwitch('enable-webgl')
app.commandLine.appendSwitch('ignore-gpu-blocklist')

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: cfg.width,
    height: cfg.height,
    webPreferences: {
      offscreen: true,
      nodeIntegration: true,
      contextIsolation: false,
      webSecurity: false
    }
  })

  ipcMain.once('parity:done', (_e, result) => {
    if (!result.ok) {
      console.error('[Parity WebGL Capture Error]', result.error)
      app.exit(1)
      return
    }
    for (const f of result.frames) {
      const base64 = f.dataUrl.replace(/^data:image\/png;base64,/, '')
      writeFileSync(f.outPath, Buffer.from(base64, 'base64'))
    }
    app.exit(0)
  })

  await win.loadFile(cfg.htmlPath)
  win.webContents.send('parity:run', cfg)
})
