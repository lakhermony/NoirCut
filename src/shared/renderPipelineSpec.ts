/**
 * Ortak Render Pipeline Sözleşmesi (Single Source of Truth):
 * WebGL2 önizleme hattı (`webgl-grade.ts`) ile FFmpeg dışa aktarım hattı
 * (`export-service.ts`, `bakeGradeLut.ts`, `export-effects.ts`) arasındaki
 * deterministik işlem sırasını, Rec.709 renk uzayı etiketlerini ve
 * Golden Frame (Altın Kare) regresyon eşiklerini tanımlar.
 */

export const RENDER_PIPELINE_STAGES = [
  'rec709_input',
  'primary_grade_lgg',
  'lut_3d',
  'optical_film',
  'effects_and_text'
] as const

export type RenderPipelineStage = (typeof RENDER_PIPELINE_STAGES)[number]

export const REC709_COLOR_SPACE = {
  primaries: 'bt709',
  trc: 'bt709',
  colorspace: 'bt709',
  range: 'tv'
} as const

export const REC709_FFMPEG_COLOR_ARGS = [
  '-color_primaries',
  REC709_COLOR_SPACE.primaries,
  '-color_trc',
  REC709_COLOR_SPACE.trc,
  '-colorspace',
  REC709_COLOR_SPACE.colorspace,
  '-color_range',
  REC709_COLOR_SPACE.range
] as const

export interface ParityThreshold {
  maxMae: number
  minPsnrDb: number
  description: string
}

/**
 * WebGL2 (RGB float) vs. FFmpeg (YUV420p BT.709 + H.264) arasındaki gerçekçi
 * altın kare regresyon eşikleri.
 */
export const PARITY_THRESHOLDS: Record<'neutral' | 'gradedEffect' | 'postEffect', ParityThreshold> = {
  neutral: {
    maxMae: 2.0,
    minPsnrDb: 40.0,
    description: 'Nötr / ham kare (t=0.5s): renk/gama/aralık sapması olmamalı'
  },
  gradedEffect: {
    maxMae: 6.0,
    minPsnrDb: 30.0,
    description: 'Lift/Gamma/Gain + halation + aktif efekt + metin (t=1.2s)'
  },
  postEffect: {
    maxMae: 2.5,
    minPsnrDb: 38.0,
    description: 'Efekt bloğu bitimi sonrası kare (t=2.5s): efekt sızıntısı olmamalı'
  }
}
