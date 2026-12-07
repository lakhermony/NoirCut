/**
 * NoirCut EFFECTS Workspace — Paylaşılan 5 Kategorili Efekt Kataloğu, Geçişler ve Keyframe Hesaplayıcı.
 *
 * Saf TypeScript (DOM / Node bağımsız); hem WebGL2 önizleme motoru hem de
 * FFmpeg export boru hattı birebir aynı efekt parametre ve keyframe matematiğini kullanır.
 */

export type EffectEasing = 'linear' | 'ease-in-out'

export type EffectType =
  // Glitch & Distortion
  | 'rgb-split'
  | 'digital-glitch'
  | 'vhs-scanlines'
  | 'wave-distortion'
  | 'signal-interference'
  | 'lens-distortion'
  // Blur & Focus
  | 'gaussian-blur'
  | 'directional-blur'
  | 'radial-blur'
  | 'zoom-blur'
  | 'lens-blur'
  | 'motion-blur'
  // Light Effects
  | 'glow-bloom'
  | 'light-rays'
  | 'lens-flare'
  | 'light-leak'
  | 'flash'
  | 'flicker'
  // Film & Texture
  | 'film-noise'
  | 'dust-scratches'
  | 'vintage-film'
  | 'old-movie'
  | 'film-burn'
  // Stylize & Motion
  | 'black-white'
  | 'posterize'
  | 'invert'
  | 'emboss'
  | 'mosaic'
  | 'mirror'
  | 'edge-detection'
  | 'camera-shake'

export type EffectCategory = 'glitch' | 'blur' | 'light' | 'film' | 'stylize'

export interface EffectParamMeta {
  key: string
  label: string
  min: number
  max: number
  step: number
  defaultValue: number
  unit?: string
  presets?: Array<{ label: string; value: number }>
}

export interface EffectCatalogEntry {
  type: EffectType
  name: string
  category: EffectCategory
  badge: string
  description: string
  params: EffectParamMeta[]
}

export interface EffectKeyframe {
  id: string
  /** Klibin başlangıcından itibaren yerel zaman (saniye, 0 <= time <= clip.duration) */
  time: number
  /** Parametre anahtarı */
  param: string
  value: number
  easing?: EffectEasing
}

export interface EffectInstance {
  id: string
  effectType: EffectType
  name: string
  enabled: boolean
  order: number
  params: Record<string, number>
  keyframes?: EffectKeyframe[]
}

/**
 * Timeline FX / Video kanalında bağımsız, taşınabilir ve süre ayarlı Efekt Klibi (Adjustment / FX Block).
 */
export interface EffectClip {
  id: string
  trackId: string
  startTime: number
  duration: number
  effectType: EffectType
  name: string
  enabled: boolean
  params: Record<string, number>
  keyframes?: EffectKeyframe[]
  easing?: EffectEasing
}

export const EFFECT_CATEGORIES: Array<{ id: 'all' | EffectCategory; label: string }> = [
  { id: 'all', label: 'Tümü' },
  { id: 'glitch', label: 'Glitch & Distortion' },
  { id: 'blur', label: 'Blur & Focus' },
  { id: 'light', label: 'Light Effects' },
  { id: 'film', label: 'Film & Texture' },
  { id: 'stylize', label: 'Stylize & Motion' }
]

export const EFFECT_CATALOG: EffectCatalogEntry[] = [
  // 1. Glitch & Distortion
  {
    type: 'rgb-split',
    name: 'RGB Split / Chromatic Aberration',
    category: 'glitch',
    badge: 'RGB',
    description: 'Kenar veya tam ekran modunda kromatik kanal ayrıştırma.',
    params: [
      { key: 'distance', label: 'Kayma Mesafesi', min: 0, max: 100, step: 1, defaultValue: 32, unit: '%' },
      { key: 'angle', label: 'Açı', min: 0, max: 360, step: 1, defaultValue: 0, unit: '°' },
      {
        key: 'edgeOnly',
        label: 'Mod',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: 0,
        presets: [
          { label: 'Tam Ekran', value: 0 },
          { label: 'Kenar', value: 1 }
        ]
      }
    ]
  },
  {
    type: 'digital-glitch',
    name: 'Digital Glitch',
    category: 'glitch',
    badge: 'GLITCH',
    description: 'Zamana bağlı blok kayması ve dijital sinyal bozulması.',
    params: [
      { key: 'blockShift', label: 'Blok Kayması', min: 0, max: 100, step: 1, defaultValue: 42, unit: '%' },
      { key: 'intensity', label: 'Şiddet', min: 0, max: 100, step: 1, defaultValue: 48, unit: '%' },
      { key: 'seed', label: 'Zaman Seed', min: 1, max: 100, step: 1, defaultValue: 16 }
    ]
  },
  {
    type: 'vhs-scanlines',
    name: 'VHS / Analog Tape',
    category: 'glitch',
    badge: 'VHS',
    description: 'Tarama çizgileri, tracking kayması, kroma sapması ve parazit.',
    params: [
      { key: 'lineDensity', label: 'Scanlines', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'colorShift', label: 'Renk Kayması', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
      { key: 'tracking', label: 'Tracking', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
      { key: 'noise', label: 'Parazit', min: 0, max: 100, step: 1, defaultValue: 32, unit: '%' }
    ]
  },
  {
    type: 'wave-distortion',
    name: 'Wave Distortion',
    category: 'glitch',
    badge: 'WAVE',
    description: 'Sinüsoidal su / ısı dalgası bükülme efekti.',
    params: [
      { key: 'amplitude', label: 'Genlik', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' },
      { key: 'frequency', label: 'Frekans', min: 1, max: 100, step: 1, defaultValue: 35, unit: '%' },
      { key: 'speed', label: 'Hız', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' }
    ]
  },
  {
    type: 'signal-interference',
    name: 'Signal Interference',
    category: 'glitch',
    badge: 'SIGNAL',
    description: 'Yayın paraziti, yatay tarama bantları ve statik karıncalanma.',
    params: [
      { key: 'intensity', label: 'Şiddet', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
      { key: 'bandFreq', label: 'Bant Sıklığı', min: 1, max: 100, step: 1, defaultValue: 40, unit: '%' },
      { key: 'noise', label: 'Statik Parazit', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }
    ]
  },
  {
    type: 'lens-distortion',
    name: 'Lens Distortion',
    category: 'glitch',
    badge: 'LENS',
    description: 'Geniş açı (fıçı) veya telefoto (yastık) optik lens bükülmesi.',
    params: [
      { key: 'amount', label: 'Bükülme Miktarı', min: -100, max: 100, step: 1, defaultValue: -32, unit: '%' }
    ]
  },

  // 2. Blur & Focus
  {
    type: 'gaussian-blur',
    name: 'Gaussian Blur',
    category: 'blur',
    badge: 'GAUSS',
    description: 'Yumuşak izotropik Gauss bulanıklığı.',
    params: [
      { key: 'amount', label: 'Miktar', min: 0, max: 100, step: 1, defaultValue: 28, unit: '%' }
    ]
  },
  {
    type: 'directional-blur',
    name: 'Directional Blur',
    category: 'blur',
    badge: 'DIR',
    description: 'Belirli açı boyunca doğrusal yönlü bulanıklık.',
    params: [
      { key: 'amount', label: 'Miktar', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
      { key: 'angle', label: 'Açı', min: 0, max: 360, step: 1, defaultValue: 0, unit: '°' }
    ]
  },
  {
    type: 'radial-blur',
    name: 'Radial Blur',
    category: 'blur',
    badge: 'RADIAL',
    description: 'Merkez noktası etrafında dairesel dönüş bulanıklığı.',
    params: [
      { key: 'intensity', label: 'Şiddet', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
      { key: 'centerX', label: 'Merkez X', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'centerY', label: 'Merkez Y', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }
    ]
  },
  {
    type: 'zoom-blur',
    name: 'Zoom Blur',
    category: 'blur',
    badge: 'ZOOM',
    description: 'Belirlenen merkez noktaya doğru optik zoom hız bulanıklığı.',
    params: [
      { key: 'intensity', label: 'Şiddet', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
      { key: 'centerX', label: 'Merkez X', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'centerY', label: 'Merkez Y', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }
    ]
  },
  {
    type: 'lens-blur',
    name: 'Lens Blur (Bokeh)',
    category: 'blur',
    badge: 'BOKEH',
    description: 'Parlak noktaları vurgulayan sinematik alan derinliği bulanıklığı.',
    params: [
      { key: 'radius', label: 'Yarıçap', min: 0, max: 100, step: 1, defaultValue: 36, unit: '%' },
      { key: 'highlights', label: 'Bokeh Parlaklığı', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' }
    ]
  },
  {
    type: 'motion-blur',
    name: 'Motion Blur',
    category: 'blur',
    badge: 'MOTION',
    description: 'Hızlı kamera/nesne hareketi simülasyonu.',
    params: [
      { key: 'amount', label: 'Şiddet', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
      { key: 'angle', label: 'Açı', min: 0, max: 360, step: 1, defaultValue: 0, unit: '°' }
    ]
  },

  // 3. Light Effects
  {
    type: 'glow-bloom',
    name: 'Glow / Bloom',
    category: 'light',
    badge: 'GLOW',
    description: 'Parlak alanlardan taşan sinematik ışık halesi ve parıltı.',
    params: [
      { key: 'threshold', label: 'Eşik', min: 0, max: 100, step: 1, defaultValue: 62, unit: '%' },
      { key: 'radius', label: 'Yarıçap', min: 1, max: 100, step: 1, defaultValue: 45, unit: 'px' },
      { key: 'intensity', label: 'Yoğunluk', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' }
    ]
  },
  {
    type: 'light-rays',
    name: 'Light Rays',
    category: 'light',
    badge: 'RAYS',
    description: 'Parlak bölgelerden yayılan hacimsel tanrı ışınları (God Rays).',
    params: [
      { key: 'intensity', label: 'Yoğunluk', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'centerX', label: 'Kaynak X', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' },
      { key: 'centerY', label: 'Kaynak Y', min: 0, max: 100, step: 1, defaultValue: 25, unit: '%' },
      { key: 'decay', label: 'Yayılım', min: 10, max: 100, step: 1, defaultValue: 72, unit: '%' }
    ]
  },
  {
    type: 'lens-flare',
    name: 'Lens Flare',
    category: 'light',
    badge: 'FLARE',
    description: 'Anamorfik lens parlaması ve optik ışık halkaları.',
    params: [
      { key: 'intensity', label: 'Yoğunluk', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
      { key: 'centerX', label: 'Konum X', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
      { key: 'centerY', label: 'Konum Y', min: 0, max: 100, step: 1, defaultValue: 30, unit: '%' }
    ]
  },
  {
    type: 'light-leak',
    name: 'Light Leak',
    category: 'light',
    badge: 'LEAK',
    description: 'Analog film kenarından sızan sıcak ışık sızıntısı.',
    params: [
      { key: 'intensity', label: 'Yoğunluk', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'warmth', label: 'Sıcaklık', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
      { key: 'position', label: 'Konum', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' }
    ]
  },
  {
    type: 'flash',
    name: 'Flash',
    category: 'light',
    badge: 'FLASH',
    description: 'Vurgulu flaş patlaması ve yüksek pozlama parıltısı.',
    params: [
      { key: 'intensity', label: 'Şiddet', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
      { key: 'decay', label: 'Sönümleme', min: 10, max: 100, step: 1, defaultValue: 50, unit: '%' }
    ]
  },
  {
    type: 'flicker',
    name: 'Flicker',
    category: 'light',
    badge: 'FLICKER',
    description: 'Floresan veya eski projektör ışık titreşimi.',
    params: [
      { key: 'speed', label: 'Hız', min: 1, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'intensity', label: 'Şiddet', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' }
    ]
  },

  // 4. Film & Texture
  {
    type: 'film-noise',
    name: 'Noise',
    category: 'film',
    badge: 'NOISE',
    description: 'Doğal organik sensör / film gürültüsü dokusu.',
    params: [
      { key: 'amount', label: 'Miktar', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
      { key: 'size', label: 'Tane Boyutu', min: 1, max: 100, step: 1, defaultValue: 25, unit: '%' }
    ]
  },
  {
    type: 'dust-scratches',
    name: 'Dust & Scratches',
    category: 'film',
    badge: 'DUST',
    description: 'Selüloit toz zerrecikleri ve dikey film çizikleri.',
    params: [
      { key: 'density', label: 'Yoğunluk', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
      { key: 'intensity', label: 'Belirginlik', min: 0, max: 100, step: 1, defaultValue: 50, unit: '%' }
    ]
  },
  {
    type: 'vintage-film',
    name: 'Vintage Film',
    category: 'film',
    badge: 'VINTAGE',
    description: 'Soluk siyahlar, sıcak nostaljik ton ve doğal vinyet.',
    params: [
      { key: 'fade', label: 'Solukluk', min: 0, max: 100, step: 1, defaultValue: 40, unit: '%' },
      { key: 'warmth', label: 'Sıcak Ton', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'vignette', label: 'Vinyet', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' }
    ]
  },
  {
    type: 'old-movie',
    name: 'Old Movie',
    category: 'film',
    badge: '16MM',
    description: 'Sepya monokrom, çizikler ve projektör titreşimi.',
    params: [
      { key: 'sepia', label: 'Sepya', min: 0, max: 100, step: 1, defaultValue: 75, unit: '%' },
      { key: 'scratches', label: 'Çizikler', min: 0, max: 100, step: 1, defaultValue: 45, unit: '%' },
      { key: 'flicker', label: 'Titreşim', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' }
    ]
  },
  {
    type: 'film-burn',
    name: 'Film Burn',
    category: 'film',
    badge: 'BURN',
    description: 'Yanık negatif parlaması ve organik turuncu/amber taşma.',
    params: [
      { key: 'intensity', label: 'Şiddet', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'exposure', label: 'Pozlama', min: 0, max: 100, step: 1, defaultValue: 60, unit: '%' },
      { key: 'warmth', label: 'Sıcaklık', min: 0, max: 100, step: 1, defaultValue: 80, unit: '%' }
    ]
  },

  // 5. Stylize & Motion
  {
    type: 'black-white',
    name: 'Black & White',
    category: 'stylize',
    badge: 'B&W',
    description: 'Yüksek kontrastlı sinematik siyah-beyaz dönüştürme.',
    params: [
      { key: 'contrast', label: 'Kontrast', min: 0, max: 100, step: 1, defaultValue: 35, unit: '%' },
      { key: 'tint', label: 'Soğuk/Sıcak Ton', min: -100, max: 100, step: 1, defaultValue: 0 }
    ]
  },
  {
    type: 'posterize',
    name: 'Posterize',
    category: 'stylize',
    badge: 'POSTER',
    description: 'Renk seviyelerini basamaklayarak grafik baskı görünümü verir.',
    params: [
      { key: 'levels', label: 'Renk Seviyesi', min: 2, max: 24, step: 1, defaultValue: 6 }
    ]
  },
  {
    type: 'invert',
    name: 'Invert',
    category: 'stylize',
    badge: 'INVERT',
    description: 'Negatif film / ters renk paleti dönüşümü.',
    params: [
      { key: 'mix', label: 'Karışım', min: 0, max: 100, step: 1, defaultValue: 100, unit: '%' }
    ]
  },
  {
    type: 'emboss',
    name: 'Emboss',
    category: 'stylize',
    badge: 'EMBOSS',
    description: 'Yüzey hatlarını kabartma rölyef olarak çıkarır.',
    params: [
      { key: 'strength', label: 'Kabartma Gücü', min: 0, max: 100, step: 1, defaultValue: 55, unit: '%' },
      { key: 'angle', label: 'Işık Açısı', min: 0, max: 360, step: 1, defaultValue: 45, unit: '°' }
    ]
  },
  {
    type: 'mosaic',
    name: 'Mosaic',
    category: 'stylize',
    badge: 'MOSAIC',
    description: 'Görüntüyü piksel bloklarına böler.',
    params: [
      { key: 'blockSize', label: 'Blok Boyutu', min: 2, max: 100, step: 1, defaultValue: 24, unit: 'px' }
    ]
  },
  {
    type: 'mirror',
    name: 'Mirror',
    category: 'stylize',
    badge: 'MIRROR',
    description: 'Yatay, dikey veya dörtlü kaleydoskopik aynalama.',
    params: [
      {
        key: 'mode',
        label: 'Aynalama Modu',
        min: 0,
        max: 2,
        step: 1,
        defaultValue: 0,
        presets: [
          { label: 'Yatay', value: 0 },
          { label: 'Dikey', value: 1 },
          { label: '4’lü', value: 2 }
        ]
      }
    ]
  },
  {
    type: 'edge-detection',
    name: 'Edge Detection',
    category: 'stylize',
    badge: 'EDGE',
    description: 'Sobel kenar algılama ile çizgisel teknik/neon kontur çıkarır.',
    params: [
      { key: 'strength', label: 'Keskinlik', min: 0, max: 100, step: 1, defaultValue: 65, unit: '%' },
      { key: 'threshold', label: 'Eşik', min: 0, max: 100, step: 1, defaultValue: 20, unit: '%' }
    ]
  },
  {
    type: 'camera-shake',
    name: 'Camera Shake',
    category: 'stylize',
    badge: 'SHAKE',
    description: 'Handheld ve Action presetli prosedürel kamera sarsıntısı.',
    params: [
      {
        key: 'preset',
        label: 'Preset',
        min: 0,
        max: 1,
        step: 1,
        defaultValue: 0,
        presets: [
          { label: 'Handheld', value: 0 },
          { label: 'Action', value: 1 }
        ]
      },
      { key: 'speed', label: 'Hız', min: 0, max: 100, step: 1, defaultValue: 38, unit: '%' },
      { key: 'ampX', label: 'Genlik X', min: 0, max: 100, step: 1, defaultValue: 22, unit: '%' },
      { key: 'ampY', label: 'Genlik Y', min: 0, max: 100, step: 1, defaultValue: 22, unit: '%' },
      { key: 'rotation', label: 'Rotasyon', min: 0, max: 100, step: 1, defaultValue: 15, unit: '%' }
    ]
  }
]

export type TimelineTransitionKind =
  | 'cross-dissolve'
  | 'whip-pan'
  | 'zoom-transition'
  | 'glitch-transition'
  | 'film-burn'
  | 'flash-transition'

export interface TransitionCatalogEntry {
  type: TimelineTransitionKind
  name: string
  badge: string
  description: string
  defaultDuration: number
}

export const TRANSITION_CATALOG: TransitionCatalogEntry[] = [
  {
    type: 'cross-dissolve',
    name: 'Cross Dissolve',
    badge: 'MIX',
    description: 'İki klip arasında yumuşak sinematik erime geçişi.',
    defaultDuration: 0.5
  },
  {
    type: 'whip-pan',
    name: 'Whip Pan',
    badge: 'WHIP',
    description: 'Hızlı yatay kamera savurma ve hareket bulanıklığı geçişi.',
    defaultDuration: 0.5
  },
  {
    type: 'zoom-transition',
    name: 'Zoom Transition',
    badge: 'ZOOM',
    description: 'Merkeze doğru dinamik yakınlaştırmalı geçiş.',
    defaultDuration: 0.5
  },
  {
    type: 'glitch-transition',
    name: 'Glitch Transition',
    badge: 'GLITCH',
    description: 'RGB ayrışmalı ve blok kaymalı dijital kesme geçişi.',
    defaultDuration: 0.5
  },
  {
    type: 'film-burn',
    name: 'Film Burn',
    badge: 'BURN',
    description: 'Sıcak film yanığı ve pozlama parlamalı geçiş.',
    defaultDuration: 0.5
  },
  {
    type: 'flash-transition',
    name: 'Flash Transition',
    badge: 'FLASH',
    description: 'Kısa parlak beyaz flaş patlamalı ritmik geçiş.',
    defaultDuration: 0.5
  }
]

const CATALOG_MAP = new Map<EffectType, EffectCatalogEntry>(
  EFFECT_CATALOG.map((e) => [e.type, e])
)

export function getEffectCatalogEntry(effectType: EffectType): EffectCatalogEntry {
  return CATALOG_MAP.get(effectType) ?? EFFECT_CATALOG[0]
}

export function createEffectInstance(
  effectType: EffectType,
  id: string,
  order: number
): EffectInstance {
  const entry = getEffectCatalogEntry(effectType)
  const params: Record<string, number> = {}
  for (const p of entry.params) {
    params[p.key] = p.defaultValue
  }
  return {
    id,
    effectType,
    name: entry.name,
    enabled: true,
    order,
    params
  }
}

export function cloneEffects(
  effects: EffectInstance[] | undefined
): EffectInstance[] | undefined {
  if (!effects) return undefined
  return effects.map((ef) => ({
    ...ef,
    params: { ...ef.params },
    keyframes: ef.keyframes ? ef.keyframes.map((k) => ({ ...k })) : undefined
  }))
}

export function createEffectClip(
  effectType: EffectType,
  id: string,
  trackId: string,
  startTime: number,
  duration = 2.0
): EffectClip {
  const entry = getEffectCatalogEntry(effectType)
  const params: Record<string, number> = {}
  for (const p of entry.params) {
    params[p.key] = p.defaultValue
  }
  return {
    id,
    trackId,
    startTime: Math.max(0, Number(startTime.toFixed(3))),
    duration: Math.max(0.2, Number(duration.toFixed(3))),
    effectType,
    name: entry.name,
    enabled: true,
    params
  }
}

export function cloneEffectClips(
  effectClips: EffectClip[] | undefined
): EffectClip[] | undefined {
  if (!effectClips) return undefined
  return effectClips.map((ec) => ({
    ...ec,
    params: { ...ec.params },
    keyframes: ec.keyframes ? ec.keyframes.map((k) => ({ ...k })) : undefined
  }))
}

function fxTrackSortRank(trackId: string): number {
  const up = trackId.toUpperCase()
  const n = parseInt(up.replace(/^[A-Z]+/, ''), 10) || 1
  // V1..Vn önce (alttan üste), ardından FX1..FXn (alttan üste)
  return up.startsWith('FX') ? 1000 + n : n
}

export function resolveActiveEffectClipsAt(
  effectClips: readonly EffectClip[] | undefined,
  lanes: Record<string, { muted?: boolean; hidden?: boolean }> | undefined,
  globalTime: number
): ResolvedEffectStep[] {
  if (!effectClips || effectClips.length === 0) return []
  const active = effectClips
    .filter((ec) => {
      if (!ec.enabled) return false
      const laneSt = lanes?.[ec.trackId]
      if (laneSt?.hidden || laneSt?.muted) return false
      if (!Number.isFinite(ec.startTime) || !Number.isFinite(ec.duration) || ec.duration <= 0) {
        return false
      }
      const endTime = ec.startTime + ec.duration
      return globalTime >= ec.startTime && globalTime < endTime
    })
    .slice()
    .sort((a, b) => fxTrackSortRank(a.trackId) - fxTrackSortRank(b.trackId))

  return active.map((ec, idx) => {
    const localTime = Math.max(0, globalTime - ec.startTime)
    const entry = getEffectCatalogEntry(ec.effectType)
    const resolvedParams: Record<string, number> = {}
    const asInst: EffectInstance = {
      id: ec.id,
      effectType: ec.effectType,
      name: ec.name,
      enabled: ec.enabled,
      order: idx,
      params: ec.params,
      keyframes: ec.keyframes
    }
    for (const meta of entry.params) {
      resolvedParams[meta.key] = evaluateEffectParamAt(
        asInst,
        meta.key,
        localTime,
        ec.easing ?? 'ease-in-out'
      )
    }
    return {
      id: ec.id,
      effectType: ec.effectType,
      order: idx,
      params: resolvedParams
    }
  })
}

export function sortEffectsByOrder(
  effects: readonly EffectInstance[] | undefined
): EffectInstance[] {
  if (!effects || effects.length === 0) return []
  return [...effects].sort((a, b) => a.order - b.order)
}

export function getEffectParamKeyframes(
  effect: Pick<EffectInstance, 'keyframes'>,
  param: string
): EffectKeyframe[] {
  if (!effect.keyframes || effect.keyframes.length === 0) return []
  return effect.keyframes
    .filter((k) => k.param === param)
    .slice()
    .sort((a, b) => a.time - b.time)
}

export function findEffectKeyframeAt(
  effect: Pick<EffectInstance, 'keyframes'>,
  param: string,
  localTime: number,
  tolerance = 0.045
): EffectKeyframe | undefined {
  if (!effect.keyframes) return undefined
  return effect.keyframes.find(
    (k) => k.param === param && Math.abs(k.time - localTime) <= tolerance
  )
}

/**
 * Bir efekt parametresinin klibin yerel zamanındaki değerini (Linear / Ease-In-Out) hesaplar.
 * Hem WebGL2 uniformları hem FFmpeg export aynı fonksiyonu kullanır.
 */
export function evaluateEffectParamAt(
  effect: EffectInstance,
  param: string,
  localTime: number,
  defaultEasing: EffectEasing = 'ease-in-out'
): number {
  const base = effect.params[param] ?? 0
  const kfs = getEffectParamKeyframes(effect, param)
  if (kfs.length === 0) return base
  if (kfs.length === 1) return kfs[0].value
  if (localTime <= kfs[0].time) return kfs[0].value
  const last = kfs[kfs.length - 1]
  if (localTime >= last.time) return last.value

  for (let i = 0; i < kfs.length - 1; i++) {
    const a = kfs[i]
    const b = kfs[i + 1]
    if (localTime >= a.time && localTime <= b.time) {
      const dt = Math.max(1e-6, b.time - a.time)
      const u = Math.max(0, Math.min(1, (localTime - a.time) / dt))
      const mode: EffectEasing = a.easing ?? defaultEasing
      const eased = mode === 'ease-in-out' ? u * u * (3 - 2 * u) : u
      return a.value + (b.value - a.value) * eased
    }
  }
  return last.value
}

export interface ResolvedEffectStep {
  id: string
  effectType: EffectType
  order: number
  params: Record<string, number>
}

export function resolveActiveClipEffectsAt(
  effects: readonly EffectInstance[] | undefined,
  localTime: number,
  defaultEasing: EffectEasing = 'ease-in-out'
): ResolvedEffectStep[] {
  const ordered = sortEffectsByOrder(effects).filter((e) => e.enabled)
  return ordered.map((ef) => {
    const entry = getEffectCatalogEntry(ef.effectType)
    const resolvedParams: Record<string, number> = {}
    for (const meta of entry.params) {
      resolvedParams[meta.key] = evaluateEffectParamAt(ef, meta.key, localTime, defaultEasing)
    }
    return {
      id: ef.id,
      effectType: ef.effectType,
      order: ef.order,
      params: resolvedParams
    }
  })
}
