import { contextBridge, ipcRenderer } from 'electron'
import type {
  AsrProgress,
  MediaItem,
  NoirCutApi,
  ProxyUpdate,
  TranscribeProgress,
  UpdateStatus
} from '../shared/types'

const api: NoirCutApi = {
  getEngineInfo: () => ipcRenderer.invoke('engine:info'),
  importMedia: () => ipcRenderer.invoke('media:import'),
  onMediaOpened: (cb) => {
    const handler = (_e: unknown, items: MediaItem[]) => cb(items)
    ipcRenderer.on('media:opened', handler)
    return () => ipcRenderer.removeListener('media:opened', handler)
  },
  onProxyUpdate: (cb) => {
    const handler = (_e: unknown, u: ProxyUpdate) => cb(u)
    ipcRenderer.on('media:proxy-update', handler)
    return () => ipcRenderer.removeListener('media:proxy-update', handler)
  },
  getPeaks: (mediaId) => ipcRenderer.invoke('media:peaks', mediaId),
  exportProject: (req) => ipcRenderer.invoke('export:run', req),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),
  onExportProgress: (cb) => {
    const handler = (_e: unknown, percent: number) => cb(percent)
    ipcRenderer.on('export:progress', handler)
    return () => ipcRenderer.removeListener('export:progress', handler)
  },
  importLut: () => ipcRenderer.invoke('lut:import'),
  revealInFolder: (filePath) => ipcRenderer.invoke('shell:reveal', filePath),
  saveProject: (project) => ipcRenderer.invoke('project:save', project),
  loadProject: () => ipcRenderer.invoke('project:load'),
  generateSoundscape: (presetId) => ipcRenderer.invoke('soundscape:generate', presetId),
  saveTextFile: (defaultName, content, filterName, extension) =>
    ipcRenderer.invoke('file:saveText', { defaultName, content, filterName, extension }),
  openLookFile: () => ipcRenderer.invoke('noirfilm:openLook'),
  loadProjectByPath: (filePath) => ipcRenderer.invoke('project:load-path', filePath),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  quitAndInstallUpdate: () => ipcRenderer.invoke('updater:quit-and-install'),
  onUpdateStatus: (cb) => {
    const handler = (_e: unknown, status: UpdateStatus) => cb(status)
    ipcRenderer.on('updater:status', handler)
    return () => ipcRenderer.removeListener('updater:status', handler)
  },
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  selectExportPath: (format, defaultName) =>
    ipcRenderer.invoke('export:select-path', { format, defaultName }),
  writeAutosave: (project, label) => ipcRenderer.invoke('autosave:write', { project, label }),
  getAutosaveStatus: () => ipcRenderer.invoke('autosave:status'),
  restoreAutosave: (snapshotId) => ipcRenderer.invoke('autosave:restore', snapshotId),
  dismissAutosave: () => ipcRenderer.invoke('autosave:dismiss'),
  getProxyConfig: () => ipcRenderer.invoke('proxy:get-config'),
  setProxyConfig: (patch) => ipcRenderer.invoke('proxy:set-config', patch),
  selectProxyDir: () => ipcRenderer.invoke('proxy:select-dir'),
  generateBatchProxies: (mediaIds, scale) =>
    ipcRenderer.invoke('proxy:batch-generate', { mediaIds, scale }),
  reconnectMedia: (mediaId) => ipcRenderer.invoke('media:reconnect', mediaId),
  pauseExport: () => ipcRenderer.invoke('export:pause'),
  resumeExport: () => ipcRenderer.invoke('export:resume'),
  transcribeMedia: (mediaId, language) =>
    ipcRenderer.invoke('media:transcribe', { mediaId, language }),
  cancelTranscribe: () => ipcRenderer.invoke('media:transcribe-cancel'),
  onTranscribeProgress: (cb) => {
    const handler = (_e: unknown, p: TranscribeProgress) => cb(p)
    ipcRenderer.on('media:transcribe-progress', handler)
    return () => ipcRenderer.removeListener('media:transcribe-progress', handler)
  },
  archiveProject: (project) => ipcRenderer.invoke('project:archive', project),
  saveSnapshot: (dataUrl, defaultName) =>
    ipcRenderer.invoke('snapshot:save', { dataUrl, defaultName }),
  getLicenseInfo: () => ipcRenderer.invoke('app:licenses'),
  extractClipsMetadata: (mediaIds) => ipcRenderer.invoke('media:extract-metadata', mediaIds),
  detectSceneCuts: (mediaId, threshold) =>
    ipcRenderer.invoke('media:detect-scenes', { mediaId, threshold }),
  detectAudioTransients: (mediaId, sensitivity) =>
    ipcRenderer.invoke('media:detect-transients', { mediaId, sensitivity }),
  getHwEncoders: () => ipcRenderer.invoke('export:get-hw-encoders'),
  asrGetModelsStatus: () => ipcRenderer.invoke('asr:getModelsStatus'),
  asrDownloadModel: (modelId) => ipcRenderer.invoke('asr:downloadModel', modelId),
  asrGenerateSubtitles: (req) => ipcRenderer.invoke('asr:generateSubtitles', req),
  asrCancel: () => ipcRenderer.invoke('asr:cancel'),
  asrOnProgress: (cb) => {
    const handler = (_e: unknown, p: AsrProgress) => cb(p)
    ipcRenderer.on('asr:progress', handler)
    return () => ipcRenderer.removeListener('asr:progress', handler)
  },
  recoveryInitSession: (req) => ipcRenderer.invoke('recovery:initSession', req),
  recoveryAppendPatch: (req) => ipcRenderer.invoke('recovery:appendPatch', req),
  recoveryWriteSnapshot: (req) => ipcRenderer.invoke('recovery:writeSnapshot', req),
  recoveryClearSession: (projectId) => ipcRenderer.invoke('recovery:clearSession', projectId),
  recoveryCheckPending: () => ipcRenderer.invoke('recovery:checkPending'),
  recoveryLoadRecovery: (projectId) => ipcRenderer.invoke('recovery:loadRecovery', projectId),
  projectHydrateDocument: (doc, filePath) =>
    ipcRenderer.invoke('project:hydrate-document', { doc, filePath }),
  projectSetDirty: (dirty) => ipcRenderer.send('project:set-dirty', dirty),
  onAppRequestSaveBeforeQuit: (cb) => {
    const handler = () => cb()
    ipcRenderer.on('app:request-save-before-quit', handler)
    return () => ipcRenderer.removeListener('app:request-save-before-quit', handler)
  },
  projectConfirmQuitSaved: () => ipcRenderer.send('project:confirm-quit-saved'),
  audioReadIrWav: (preset) => ipcRenderer.invoke('audio:read-ir', preset),
  gradeImportCubeLut: () => ipcRenderer.invoke('grade:importCubeLut'),
  gradeListSavedLuts: () => ipcRenderer.invoke('grade:listSavedLuts'),
  gradeReadCubeLut: (storedPath) => ipcRenderer.invoke('grade:readCubeLut', storedPath),
  listProjectBackups: (projectPath) => ipcRenderer.invoke('project:list-backups', projectPath),
  restoreProjectBackup: (backupPath) => ipcRenderer.invoke('project:restore-backup', backupPath),
  relinkSelectFolder: () => ipcRenderer.invoke('relink:selectFolder'),
  relinkScanFolder: (missingMediaList, rootFolderPath) =>
    ipcRenderer.invoke('relink:scanFolder', { missingMediaList, rootFolderPath }),
  relinkSelectFile: (defaultName) => ipcRenderer.invoke('relink:selectFile', defaultName),
  relinkApply: (entries) => ipcRenderer.invoke('relink:apply', entries),
  inspectCacheUsage: () => ipcRenderer.invoke('cache:inspect'),
  clearCacheCategories: (categories) => ipcRenderer.invoke('cache:clear', categories)
}

contextBridge.exposeInMainWorld('noircut', api)
