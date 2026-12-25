import type { ColorGrade } from '../../../shared/color'
import { BUILTIN_LUTS } from '../../../shared/lut'
import {
  defaultLanes,
  type ExportSettings,
  type LaneMap,
  type SubtitleStyleConfig
} from '../../../shared/timeline'
import type { ProjectTemplateId } from '../components/NoirLauncher'

export interface ProjectTemplatePreset {
  lanes: LaneMap
  exportPatch: Partial<ExportSettings>
  subtitleAnimation?: SubtitleStyleConfig['animation']
  gradePatch?: Partial<ColorGrade>
  autoDucking: boolean
  toastMessage: string
}

export function buildProjectTemplatePreset(templateId: ProjectTemplateId): ProjectTemplatePreset {
  const lanes: LaneMap = {
    ...defaultLanes(),
    V2: { muted: false, solo: false },
    FX1: { muted: false, solo: false },
    A2: { muted: false, solo: false }
  }

  if (templateId === 'reels-9-16') {
    return {
      lanes,
      exportPatch: {
        resolution: 'vertical',
        fps: 30,
        aspectMaskBurnIn: '9:16',
        loudnessPreset: 'youtube'
      },
      subtitleAnimation: 'hormozi',
      autoDucking: true,
      toastMessage: 'Reels / Shorts (9:16 · V1/V2/FX1/A1/A2 · Hormozi) şablonu hazırlandı'
    }
  }

  if (templateId === 'cinema-239') {
    return {
      lanes,
      exportPatch: {
        resolution: '1080p',
        fps: 24,
        aspectMaskBurnIn: '2.39:1',
        loudnessPreset: 'cinema'
      },
      gradePatch: {
        lutId: BUILTIN_LUTS[0]?.id ?? null,
        lutIntensity: 65,
        contrast: 8
      },
      autoDucking: false,
      toastMessage: 'Sinema Scope (2.39:1 · 24 FPS · -24 LUFS + Sinema LUT) şablonu hazırlandı'
    }
  }

  return {
    lanes,
    exportPatch: {
      resolution: '1080p',
      fps: 60,
      aspectMaskBurnIn: 'none',
      loudnessPreset: 'youtube'
    },
    autoDucking: true,
    toastMessage: 'YouTube Kurgu (1080p60 · V1/V2/A1/A2 · Auto-Ducking) şablonu hazırlandı'
  }
}
