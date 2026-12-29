/**
 * WebGL2 gerçek zamanlı renk düzenleme motoru.
 * Video karesini GPU dokusuna yükler; Lift/Gamma/Gain/Offset, Exposure, Contrast,
 * Highlights/Shadows, Temperature/Tint, Custom RGB & Luma Curves, Hue vs Sat / Hue vs Hue,
 * Vibrance, Saturation, 3D LUT (trilineer), Vignette, Film Grain ve Split-Screen Wipe uygular.
 */
import {
  areCurvesNeutral,
  areHueBandsNeutral,
  buildCurveLut256,
  cameraProfileIndex,
  defaultHueBands,
  neutralWheel,
  wheelToRgbOffset,
  type ColorGrade
} from '../../../shared/color'
import type { Lut3D } from '../../../shared/lut'
import type { EffectType, ResolvedEffectStep } from '../../../shared/effects'
import { hexToRgb01, resolveNoirOpticsPlan, type ChromaKeyConfig } from '../../../shared/noirfilm'
import { blendModeToIndex, type BlendMode } from '../../../shared/timeline'
import {
  HALATION_GAIN,
  HALATION_TINT,
  analogGrainParams,
  analogHalationParams,
  defaultAnalogFilm,
  isAnalogFilmActive,
  isAnalogGrainActive,
  isAnalogHalationActive
} from '../../../shared/analog-film'

const VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 1.0 - (a_pos.y * 0.5 + 0.5));
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

const FRAG_SRC = `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_video;
uniform sampler3D u_lut;
uniform sampler2D u_curves;

uniform float u_exposure;
uniform float u_contrast;
uniform float u_highlights;
uniform float u_shadows;
uniform float u_temperature;
uniform float u_tint;
uniform float u_vibrance;
uniform float u_saturation;
uniform float u_vignette;
uniform float u_filmGrain;
uniform float u_time;
uniform vec3 u_lift;
uniform vec3 u_gamma;
uniform vec3 u_gain;
uniform vec3 u_offset;
uniform float u_hasCurves;
uniform float u_hasHueVs;
uniform float u_hueVsSat[6];
uniform float u_hueVsHue[6];
uniform float u_hasLut;
uniform float u_lutIntensity;
uniform float u_lutSize;
uniform vec3 u_domainMin;
uniform vec3 u_domainMax;
uniform float u_split;
uniform float u_wipe;
uniform float u_profile;
uniform float u_halation;
uniform float u_mist;
uniform float u_falseColor;
uniform vec2 u_texel;

// NoirFilm uniforms
uniform float u_nfIntensity;
uniform float u_nfEmuEnabled;
uniform float u_nfEmuFormat;
uniform vec4 u_nfEmu1;
uniform vec4 u_nfEmu2;
uniform vec3 u_nfEmuHiTint;
uniform vec3 u_nfEmuShTint;
uniform vec4 u_nfHalation;
uniform vec3 u_nfHalationColor;
uniform float u_nfHalationBlend;
uniform vec4 u_nfBloom;
uniform float u_nfBloomHi;
uniform vec4 u_nfDiffusion;
uniform vec4 u_nfMist;
uniform vec4 u_nfGrain1;
uniform vec4 u_nfGrain2;
uniform vec2 u_bleach; // x: amount (lookIntensity uygulanmış), y: contrast
uniform float u_optHandoff; // 1: grain + kenar yumuşaklığı optik pasında uygulanır (raw bölgeler alpha=0 ile işaretlenir)
uniform float u_finalDither; // 1: doğrudan 8-bit ekrana çizilirken karanlık şeritlenmeyi kıran mikro dither uygula
uniform float u_compareMode;
uniform vec4 u_ckParams; // x: enabled, y: tolerance, z: edgeSoftness, w: spillSuppression
uniform vec3 u_ckColor;
uniform vec3 u_ckBgColor;
uniform vec2 u_ckModes; // x: mattePreview, y: opacity01

float logLinear(float x, int p) {
  if (p == 1) {
    return x >= 0.100537775
      ? (pow(10.0, (x - 0.790453) / 0.344676) - 0.009468) / 0.555556
      : (x - 0.092864) / 8.735631;
  }
  if (p == 2) {
    return x >= 0.100686685
      ? (pow(10.0, (x - 0.384316) / 0.245281) - 0.064829) / 5.555556
      : (x - 0.092864) / 8.799461;
  }
  if (p == 3) {
    return x >= 171.2102946929 / 1023.0
      ? pow(10.0, (x * 1023.0 - 420.0) / 261.5) * 0.19 - 0.01
      : ((x * 1023.0 - 95.0) * 0.01125) / (171.2102946929 - 95.0);
  }
  if (p == 4) {
    return x > 0.14
      ? (pow(10.0, 3.89616 * x - 2.27752) - 0.0929) / 0.9892
      : (x - 0.0929) / 6.025;
  }
  return x;
}

float rec709Oetf(float l) {
  float v = clamp(l, 0.0, 1.0);
  return v < 0.018 ? 4.5 * v : 1.099 * pow(v, 0.45) - 0.099;
}

vec3 applyProfile(vec3 c) {
  int p = int(u_profile + 0.5);
  if (p == 0) return c;
  return vec3(
    rec709Oetf(logLinear(c.r, p)),
    rec709Oetf(logLinear(c.g, p)),
    rec709Oetf(logLinear(c.b, p))
  );
}

// Parlak bölgeleri toplayan disk örnekleyici (Halation: kırmızı ton, Mist: nötr)
void gatherGlow(vec2 uv, float radiusPx, out vec3 hal, out vec3 mist) {
  hal = vec3(0.0);
  mist = vec3(0.0);
  float wsum = 0.0;
  for (int ring = 1; ring <= 3; ring++) {
    float rr = radiusPx * float(ring) / 3.0;
    for (int i = 0; i < 8; i++) {
      float a = 6.2831853 * (float(i) + 0.5 * float(ring)) / 8.0;
      vec2 off = vec2(cos(a), sin(a)) * rr * u_texel;
      vec3 s = applyProfile(texture(u_video, uv + off).rgb);
      float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
      float w = 1.0 / float(ring);
      hal += s * smoothstep(0.62, 0.95, l) * w;
      mist += s * smoothstep(0.50, 0.92, l) * w;
      wsum += w;
    }
  }
  hal /= wsum;
  mist /= wsum;
}

vec3 falseColorMap(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  vec3 g = vec3(l * 0.85 + 0.05);
  if (l < 0.04) return vec3(0.42, 0.12, 0.78);
  if (l < 0.10) return mix(vec3(0.42, 0.12, 0.78), vec3(0.15, 0.35, 0.90), (l - 0.04) / 0.06);
  if (l >= 0.40 && l < 0.44) return vec3(0.13, 0.78, 0.35);
  if (l >= 0.52 && l < 0.68) return vec3(0.96, 0.45, 0.70);
  if (l >= 0.94 && l < 0.98) return vec3(0.98, 0.80, 0.10);
  if (l >= 0.98) return vec3(0.93, 0.15, 0.12);
  return g;
}

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)) * 360.0, d / (q.x + e), q.x);
}

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(vec3(c.x / 360.0) + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

vec3 applyFilmEmulation(vec3 cIn) {
  if (u_nfEmuEnabled < 0.5 || u_nfIntensity <= 0.001) return cIn;
  vec3 c = cIn;
  float fmt = u_nfEmuFormat;
  float fmtContrast = fmt > 1.5 ? 0.14 : (fmt > 0.5 ? 0.08 : 0.04);
  float fmtRoll = fmt > 1.5 ? 0.22 : (fmt > 0.5 ? 0.18 : 0.12);

  float temp = u_nfEmu2.y * 0.14;
  c.r = clamp(c.r + temp, 0.0, 1.0);
  c.b = clamp(c.b - temp, 0.0, 1.0);

  float sh = u_nfEmu1.z;
  float resp = u_nfEmu2.z;
  vec3 toe = sh * 0.12 * (1.0 - c) * (1.0 - c);
  vec3 mid = resp * 0.14 * c * (1.0 - c) * (c - 0.5) * -4.0;
  c = clamp(c + toe + mid, 0.0, 1.0);

  float k = 1.0 + u_nfEmu1.x * 0.7 + fmtContrast;
  c = clamp((c - 0.5) * k + 0.5, 0.0, 1.0);

  float roll = clamp(u_nfEmu1.y + fmtRoll, 0.0, 1.0);
  if (roll > 0.001) {
    float knee = 0.62 - roll * 0.18;
    float denom = max(0.001, 1.0 - knee);
    float eDenom = 1.0 - exp(-(1.0 + roll * 1.4));
    vec3 over = max(vec3(0.0), c - knee);
    vec3 t = over / denom;
    vec3 comp = knee + denom * (1.0 - exp(-t * (1.0 + roll * 1.4))) / eDenom;
    vec3 mask = step(vec3(knee), c);
    c = clamp(mix(c, mix(c, comp, roll), mask), 0.0, 1.0);
  }

  float density = u_nfEmu2.x;
  if (abs(density) > 0.001) {
    float maxC = max(c.r, max(c.g, c.b));
    float minC = min(c.r, min(c.g, c.b));
    float chroma = maxC - minC;
    c = clamp(c * (1.0 - density * 0.24 * chroma), 0.0, 1.0);
  }
  float luma2 = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float effSat = max(0.0, u_nfEmu1.w * (1.0 + density * 0.22));
  c = clamp(mix(vec3(luma2), c, effSat), 0.0, 1.0);

  float hiW = pow(clamp(luma2, 0.0, 1.0), 1.6) * 0.22;
  float shW = pow(clamp(1.0 - luma2, 0.0, 1.0), 1.8) * 0.24;
  c = clamp(c + (u_nfEmuHiTint - 0.95) * hiW + (u_nfEmuShTint - 0.08) * shW, 0.0, 1.0);

  return mix(cIn, c, u_nfIntensity);
}

vec3 sampleGlowAt(vec2 uv, float radiusPx, float threshold) {
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  for (int ring = 1; ring <= 3; ring++) {
    float rr = radiusPx * float(ring) / 3.0;
    for (int i = 0; i < 8; i++) {
      float a = 6.2831853 * (float(i) + 0.5 * float(ring)) / 8.0;
      vec2 off = vec2(cos(a), sin(a)) * rr * u_texel;
      vec3 s = applyProfile(texture(u_video, clamp(uv + off, 0.001, 0.999)).rgb);
      float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
      float w = 1.0 / float(ring);
      acc += s * smoothstep(threshold - 0.15, min(0.99, threshold + 0.28), l) * w;
      wsum += w;
    }
  }
  return acc / max(0.001, wsum);
}

void main() {
  vec2 sampleUv = v_uv;
  if (u_compareMode > 2.5 && u_compareMode < 3.5) {
    sampleUv.x = fract(v_uv.x * 2.0);
  }
  vec4 texel = texture(u_video, sampleUv);
  vec3 raw = texel.rgb;

  if (u_ckParams.x > 0.5) {
    float dist = distance(raw, u_ckColor);
    float tol = max(0.01, u_ckParams.y);
    float soft = max(0.005, u_ckParams.z);
    float mask = smoothstep(tol, tol + soft, dist);
    if (u_ckModes.x > 0.5) {
      outColor = vec4(vec3(mask), 1.0);
      return;
    }
    float spill = u_ckParams.w;
    if (spill > 0.001) {
      float avgRB = 0.5 * (raw.r + raw.b);
      float avgRG = 0.5 * (raw.r + raw.g);
      if (u_ckColor.g > u_ckColor.b && raw.g > avgRB) {
        raw.g = mix(raw.g, avgRB, spill * (1.0 - mask * 0.5));
      } else if (u_ckColor.b > u_ckColor.g && raw.b > avgRG) {
        raw.b = mix(raw.b, avgRG, spill * (1.0 - mask * 0.5));
      }
    }
    raw = mix(u_ckBgColor, raw, mask * u_ckModes.y);
  }

  if (u_compareMode > 3.5) {
    outColor = vec4(raw, u_optHandoff > 0.5 ? 0.0 : 1.0);
    return;
  }
  if (u_compareMode > 2.5 && v_uv.x < 0.5) {
    outColor = vec4(raw, u_optHandoff > 0.5 ? 0.0 : 1.0);
    return;
  }
  if ((u_compareMode > 0.5 && u_compareMode < 1.5 && v_uv.x < u_wipe) ||
      (u_compareMode > 1.5 && u_compareMode < 2.5 && v_uv.y < u_wipe) ||
      (u_split > 0.5 && v_uv.x < u_wipe)) {
    outColor = vec4(raw, u_optHandoff > 0.5 ? 0.0 : 1.0);
    return;
  }

  vec3 c = applyProfile(raw);

  // 1) Exposure
  c *= exp2(u_exposure);

  // 2) Temperature & Tint
  c.r += u_temperature * 0.12 + u_tint * 0.05;
  c.g -= u_tint * 0.10;
  c.b += -u_temperature * 0.12 + u_tint * 0.05;

  // 3) Contrast
  float contrast = 1.0 + u_contrast * 0.65;
  c = (c - 0.5) * contrast + 0.5;

  // 3b) Shadows & Highlights
  if (abs(u_shadows) > 0.001 || abs(u_highlights) > 0.001) {
    float l = clamp(dot(c, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    float sMask = pow(1.0 - l, 1.6);
    float hMask = pow(l, 1.6);
    c += vec3(u_shadows * 0.28 * sMask + u_highlights * 0.28 * hMask);
  }

  // 4) Lift / Gain / Gamma / Offset
  c = clamp(c, 0.0, 1.0);
  c = c + u_lift * (1.0 - c);
  c = clamp(c * (1.0 + u_gain), 0.0, 1.0);
  c = pow(c, 1.0 / max(vec3(0.2), 1.0 + u_gamma));
  c = clamp(c + u_offset, 0.0, 1.0);

  // 4b) Custom RGB & Luma Curves (256x1 RGBA LUT)
  if (u_hasCurves > 0.5) {
    float rC = texture(u_curves, vec2(c.r, 0.5)).r;
    float gC = texture(u_curves, vec2(c.g, 0.5)).g;
    float bC = texture(u_curves, vec2(c.b, 0.5)).b;
    c.r = texture(u_curves, vec2(rC, 0.5)).a;
    c.g = texture(u_curves, vec2(gC, 0.5)).a;
    c.b = texture(u_curves, vec2(bC, 0.5)).a;
  }

  // 4c) Selective Color Curves (Hue vs Sat & Hue vs Hue)
  if (u_hasHueVs > 0.5) {
    vec3 hsv = rgb2hsv(c);
    if (hsv.y > 0.02 && hsv.z > 0.02) {
      float centers[6] = float[6](0.0, 30.0, 60.0, 120.0, 180.0, 240.0);
      float widths[6]  = float[6](38.0, 32.0, 42.0, 65.0, 65.0, 75.0);
      float satDelta = 0.0;
      float hueDelta = 0.0;
      for (int i = 0; i < 6; i++) {
        float diff = abs(hsv.x - centers[i]);
        if (diff > 180.0) diff = 360.0 - diff;
        if (diff < widths[i]) {
          float w = 0.5 * (1.0 + cos(3.14159265 * (diff / widths[i])));
          satDelta += w * u_hueVsSat[i];
          hueDelta += w * u_hueVsHue[i] * 45.0;
        }
      }
      hsv.x = mod(hsv.x + hueDelta + 360.0, 360.0);
      hsv.y = clamp(hsv.y * max(0.0, 1.0 + satDelta), 0.0, 1.0);
      c = hsv2rgb(hsv);
    }
  }

  // 5) Vibrance (Skin-Tone Protected) + Saturation
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float effSat = u_saturation;
  if (abs(u_vibrance) > 0.001) {
    float maxC = max(c.r, max(c.g, c.b));
    float minC = min(c.r, min(c.g, c.b));
    float chroma = maxC - minC;
    float skinProtect = 1.0;
    if (u_vibrance > 0.0 && c.r > c.g && c.g > c.b && maxC > 0.08) {
      vec3 hsv = rgb2hsv(c);
      float dist = abs(hsv.x - 26.0);
      if (dist < 28.0) {
        skinProtect = 1.0 - 0.55 * (1.0 - dist / 28.0);
      }
    }
    float vibFactor = 1.0 + u_vibrance * (1.0 - chroma * chroma) * skinProtect;
    effSat *= max(0.0, vibFactor);
  }
  c = clamp(mix(vec3(luma), c, effSat), 0.0, 1.0);

  // 6) 3D LUT + Half-Texel Düzeltmesi + Intensity
  if (u_hasLut > 0.5 && u_lutIntensity > 0.001) {
    vec3 domainScaled = clamp((c - u_domainMin) / max(u_domainMax - u_domainMin, vec3(1e-5)), 0.0, 1.0);
    float lSize = max(u_lutSize, 2.0);
    vec3 lutCoord = (domainScaled * (lSize - 1.0) + 0.5) / lSize;
    vec3 lutColor = texture(u_lut, lutCoord).rgb;
    c = mix(c, lutColor, u_lutIntensity);
  }

  // 6a) NoirFilm Dijital Film Emülasyonu
  c = applyFilmEmulation(c);

  // 6a-2) Bleach Bypass (Gümüş Tutma): Rec.709 luma'dan kontrastlı gümüş katmanı, Overlay ile renk üzerine karıştırılır.
  if (u_bleach.x > 0.001) {
    float bl = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float bk = 1.0 + u_bleach.y * 1.6;
    vec3 silver = vec3(clamp((bl - 0.5) * bk + 0.5, 0.0, 1.0));
    vec3 ovLo = 2.0 * c * silver;
    vec3 ovHi = 1.0 - 2.0 * (1.0 - c) * (1.0 - silver);
    vec3 overlaid = clamp(mix(ovLo, ovHi, step(vec3(0.5), c)), 0.0, 1.0);
    c = mix(c, overlaid, clamp(u_bleach.x, 0.0, 1.0));
  }

  // 6b) Sinema Lens Fiziği: Klasik + NoirFilm Işık Efektleri
  float sizeScale = max(1.0, 1.0 / (u_texel.y * 1080.0));
  if (u_halation > 0.001 || u_mist > 0.001) {
    float rad = (6.0 + 22.0 * max(u_halation, u_mist)) * sizeScale;
    vec3 hal;
    vec3 mst;
    gatherGlow(sampleUv, rad, hal, mst);
    vec3 halTint = vec3(1.0, 0.30, 0.05) * dot(hal, vec3(0.2126, 0.7152, 0.0722)) * 2.0;
    c = 1.0 - (1.0 - c) * (1.0 - clamp(halTint * u_halation, 0.0, 1.0));
    c = 1.0 - (1.0 - c) * (1.0 - clamp(mst * u_mist * 0.55, 0.0, 1.0));
  }

  if (u_nfIntensity > 0.001) {
    if (u_nfHalation.x > 0.001) {
      float rad = (5.0 + 28.0 * u_nfHalation.z + 12.0 * u_nfHalation.w) * sizeScale;
      vec3 g = sampleGlowAt(sampleUv, rad, u_nfHalation.y);
      float gl = dot(g, vec3(0.2126, 0.7152, 0.0722));
      vec3 halCol = u_nfHalationColor * gl * (1.6 + u_nfHalation.w * 1.4);
      vec3 screened = 1.0 - (1.0 - c) * (1.0 - clamp(halCol * u_nfHalation.x * u_nfIntensity, 0.0, 1.0));
      c = mix(c, screened, u_nfHalationBlend);
    }
    if (u_nfBloom.x > 0.001) {
      float rad = (4.0 + 26.0 * u_nfBloom.z) * sizeScale;
      vec3 g = sampleGlowAt(sampleUv, rad, u_nfBloom.y);
      vec3 bloomAdd = g * (0.7 + u_nfBloomHi * 1.4) * (0.6 + u_nfBloom.w * 0.5);
      c = 1.0 - (1.0 - c) * (1.0 - clamp(bloomAdd * u_nfBloom.x * u_nfIntensity, 0.0, 1.0));
    }
    if (u_nfDiffusion.x > 0.001) {
      float rad = (3.0 + 16.0 * u_nfDiffusion.z) * sizeScale;
      vec3 g = sampleGlowAt(sampleUv, rad, 0.55 - u_nfDiffusion.y * 0.15);
      vec3 diffused = mix(c, max(c, g * (0.7 + u_nfDiffusion.y * 0.6)), u_nfDiffusion.x * 0.55 * u_nfIntensity);
      c = mix(diffused, mix(diffused, c, 0.35 * u_nfDiffusion.w), 0.35);
    }
    if (u_nfMist.x > 0.001) {
      float rad = (6.0 + 24.0 * u_nfMist.y) * sizeScale;
      vec3 g = sampleGlowAt(sampleUv, rad, 0.48);
      c = 1.0 - (1.0 - c) * (1.0 - clamp(g * u_nfMist.x * (0.50 + u_nfMist.z * 0.35) * u_nfIntensity, 0.0, 1.0));
      c = mix(c, c * (1.0 - 0.12 * u_nfMist.w) + 0.06 * u_nfMist.w, u_nfMist.x * 0.45 * u_nfIntensity);
    }
  }

  // 7) Optical Vignette
  if (u_vignette > 0.001) {
    vec2 d = (sampleUv - 0.5) * vec2(1.35, 1.0);
    float distSq = dot(d, d);
    float vig = 1.0 - smoothstep(0.12, 0.68, distSq) * (u_vignette * 0.88);
    c *= vig;
  }

  // 8) Organic 35mm Film Grain + NoirFilm Texture (gerçek piksel çözünürlüğünde; optik pas aktifse lens yumuşaklığından SONRA uygulanır)
  vec2 canvasRes = 1.0 / max(u_texel, vec2(1e-5));
  if (u_filmGrain > 0.001 && u_optHandoff < 0.5) {
    float n = hash12(floor(sampleUv * canvasRes) + vec2(u_time * 37.0, u_time * 19.0)) - 0.5;
    float midWeight = 1.0 - abs(dot(c, vec3(0.333)) - 0.5) * 1.4;
    c += n * u_filmGrain * 0.14 * max(0.25, midWeight);
  }
  if (u_optHandoff < 0.5 && u_nfGrain1.x > 0.5 && u_nfGrain1.y > 0.001 && u_nfIntensity > 0.001) {
    float grainPx = mix(1.0, 2.4, u_nfGrain1.z) * max(1.0, canvasRes.y / 1080.0);
    vec2 gCoord = floor((sampleUv * canvasRes) / grainPx);
    float nLuma = hash12(gCoord + vec2(u_time * 43.0, u_time * 23.0)) - 0.5;
    float nR = hash12(gCoord + vec2(u_time * 31.0 + 17.0, u_time * 13.0)) - 0.5;
    float nG = hash12(gCoord + vec2(u_time * 29.0, u_time * 41.0 + 11.0)) - 0.5;
    float nB = hash12(gCoord + vec2(u_time * 53.0 + 7.0, u_time * 19.0)) - 0.5;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float toneWeight = max(0.22, 1.0 - abs(l - u_nfGrain2.y) * 1.45);
    float amp = u_nfGrain1.y * (0.07 + u_nfGrain1.w * 0.12) * (1.0 - u_nfGrain2.x * 0.35) * u_nfIntensity;
    vec3 grainVec = vec3(nLuma) * u_nfGrain2.z + vec3(nR, nG, nB) * (u_nfGrain2.w * 0.65);
    c += grainVec * amp * toneWeight;
  }

  if (u_falseColor > 0.5) {
    outColor = vec4(falseColorMap(clamp(c, 0.0, 1.0)), 1.0);
    return;
  }

  if (u_finalDither > 0.5) {
    float fd0 = hash12(gl_FragCoord.xy + vec2(fract(u_time) * 17.0, fract(u_time) * 31.0));
    float fd1 = hash12(gl_FragCoord.xy * 1.37 - vec2(fract(u_time) * 11.0, fract(u_time) * 23.0));
    c += (fd0 + fd1 - 1.0) * (0.5 / 255.0);
  }

  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`

const FBO_VERT_SRC = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`

const BLUR_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_tex;
uniform vec2 u_texelDir;
uniform float u_extract;
uniform float u_threshold;

vec3 sampleSrc(vec2 uv) {
  vec3 c = texture(u_tex, clamp(uv, 0.0, 1.0)).rgb;
  if (u_extract > 0.5) {
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float hi = max(luma - u_threshold, 0.0) / max(0.02, 1.0 - u_threshold);
    return c * hi;
  }
  return c;
}

void main() {
  float w[5] = float[5](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
  vec3 sum = sampleSrc(v_uv) * w[0];
  for (int i = 1; i < 5; i++) {
    vec2 off = u_texelDir * float(i);
    sum += sampleSrc(v_uv + off) * w[i];
    sum += sampleSrc(v_uv - off) * w[i];
  }
  outColor = vec4(sum, 1.0);
}`

// NoirFilm Optik Pası: Anamorphic Streak (screen) -> Vintage Lens Edge Softness (radyal çok-örnekli blur + kromatik dağılım) -> Film Grain.
// Grain bilinçli olarak EN SON uygulanır: 35mm gren, yumuşatılmış lens köşelerinde de keskin kalır.
const OPTICS_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_src;
uniform sampler2D u_streak;
uniform vec2 u_res;
uniform float u_time;
uniform float u_anaOn;
uniform float u_anaIntensity;
uniform vec3 u_anaTint;
uniform float u_lensSoft;
uniform float u_lensRadius;
uniform float u_filmGrain;
uniform float u_nfIntensity;
uniform vec4 u_nfGrain1;
uniform vec4 u_nfGrain2;

const float ANA_GAIN = 1.8;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 composeAt(vec2 uv) {
  vec3 c = texture(u_src, clamp(uv, 0.0, 1.0)).rgb;
  if (u_anaOn > 0.5) {
    vec3 st = clamp(texture(u_streak, clamp(uv, 0.0, 1.0)).rgb * u_anaTint * ANA_GAIN, 0.0, 1.0);
    vec3 screened = 1.0 - (1.0 - c) * (1.0 - st);
    c = mix(c, screened, clamp(u_anaIntensity, 0.0, 1.0));
  }
  return c;
}

void main() {
  vec4 s = texture(u_src, v_uv);
  // alpha = 0: karşılaştırma (before/original) bölgesi, optik işlem uygulanmaz
  if (s.a < 0.5) {
    outColor = vec4(s.rgb, 1.0);
    return;
  }

  vec3 c = composeAt(v_uv);

  if (u_lensSoft > 0.001) {
    float asp = u_res.x / max(1.0, u_res.y);
    vec2 p = (v_uv - 0.5) * vec2(asp, 1.0);
    float r = length(p) / length(vec2(asp, 1.0) * 0.5);
    float t = clamp((r - u_lensRadius) / max(0.001, 1.0 - u_lensRadius), 0.0, 1.0);
    float m = t * t * (3.0 - 2.0 * t);
    float radiusPx = m * u_lensSoft * 0.014 * u_res.y;
    if (radiusPx > 0.4) {
      float disp = smoothstep(0.55, 1.0, u_lensSoft) * 0.3 * m;
      vec3 acc = c;
      float ws = 1.0;
      for (int i = 0; i < 16; i++) {
        float a = float(i) * 2.39996323;
        float rr = sqrt((float(i) + 0.5) / 16.0);
        vec2 off = vec2(cos(a), sin(a)) * rr * radiusPx / u_res;
        vec3 tap = composeAt(v_uv + off);
        if (disp > 0.001) {
          tap.r = composeAt(v_uv + off * (1.0 + disp)).r;
          tap.b = composeAt(v_uv + off * (1.0 - disp)).b;
        }
        acc += tap;
        ws += 1.0;
      }
      c = acc / ws;
    }
  }

  if (u_filmGrain > 0.001) {
    float n = hash12(floor(v_uv * u_res) + vec2(u_time * 37.0, u_time * 19.0)) - 0.5;
    float midWeight = 1.0 - abs(dot(c, vec3(0.333)) - 0.5) * 1.4;
    c += n * u_filmGrain * 0.14 * max(0.25, midWeight);
  }
  if (u_nfGrain1.x > 0.5 && u_nfGrain1.y > 0.001 && u_nfIntensity > 0.001) {
    float grainPx = mix(1.0, 2.4, u_nfGrain1.z) * max(1.0, u_res.y / 1080.0);
    vec2 gCoord = floor((v_uv * u_res) / grainPx);
    float nLuma = hash12(gCoord + vec2(u_time * 43.0, u_time * 23.0)) - 0.5;
    float nR = hash12(gCoord + vec2(u_time * 31.0 + 17.0, u_time * 13.0)) - 0.5;
    float nG = hash12(gCoord + vec2(u_time * 29.0, u_time * 41.0 + 11.0)) - 0.5;
    float nB = hash12(gCoord + vec2(u_time * 53.0 + 7.0, u_time * 19.0)) - 0.5;
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float toneWeight = max(0.22, 1.0 - abs(l - u_nfGrain2.y) * 1.45);
    float amp = u_nfGrain1.y * (0.07 + u_nfGrain1.w * 0.12) * (1.0 - u_nfGrain2.x * 0.35) * u_nfIntensity;
    vec3 grainVec = vec3(nLuma) * u_nfGrain2.z + vec3(nR, nG, nB) * (u_nfGrain2.w * 0.65);
    c += grainVec * amp * toneWeight;
  }

  // Sadece son 8-bit sunum çıkışında karanlık alanlardaki şeritlenmeyi kıran üçgensel mikro dither (±0.5/255)
  float d0 = hash12(gl_FragCoord.xy + vec2(fract(u_time) * 17.0, fract(u_time) * 31.0));
  float d1 = hash12(gl_FragCoord.xy * 1.37 - vec2(fract(u_time) * 11.0, fract(u_time) * 23.0));
  c += (d0 + d1 - 1.0) * (0.5 / 255.0);

  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`

const POST_FRAG_SRC = `#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 outColor;
uniform sampler2D u_gradeTex;
uniform sampler2D u_halTex;
uniform sampler2D u_stillTex;
uniform float u_halActive;
uniform float u_halIntensity;
uniform vec3 u_halTint;
uniform float u_grainActive;
uniform float u_grainAmp;
uniform float u_grainCell;
uniform float u_grainRoughness;
uniform vec2 u_res;
uniform float u_time;
uniform float u_hasStill;
uniform float u_compareMode;
uniform float u_wipe;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  // Referans kare (FBO_Still) ile bölünmüş ekran karşılaştırması
  if (u_hasStill > 0.5) {
    float yTopDown = 1.0 - v_uv.y;
    if (u_compareMode > 2.5 && u_compareMode < 3.5 && v_uv.x < 0.5) {
      outColor = texture(u_stillTex, vec2(v_uv.x * 2.0, v_uv.y));
      return;
    }
    if ((u_compareMode > 0.5 && u_compareMode < 1.5 && v_uv.x < u_wipe) ||
        (u_compareMode > 1.5 && u_compareMode < 2.5 && yTopDown < u_wipe)) {
      outColor = texture(u_stillTex, v_uv);
      return;
    }
  }

  vec3 c = texture(u_gradeTex, v_uv).rgb;

  // 1) Fiziksel Halation (ayrılabilir Gauss blur + kırmızı-turuncu tint + screen blend)
  if (u_halActive > 0.5) {
    vec3 hal = texture(u_halTex, v_uv).rgb * u_halTint;
    vec3 screened = 1.0 - (1.0 - c) * (1.0 - clamp(hal * u_halIntensity, 0.0, 1.0));
    c = clamp(screened, 0.0, 1.0);
  }

  // 2) Parlaklığa duyarlı prosedürel film greni (gölge/orta ton güçlü, highlight zayıf)
  if (u_grainActive > 0.5 && u_grainAmp > 0.0005) {
    vec2 cellPx = floor((v_uv * u_res) / max(1.0, u_grainCell));
    float seed = floor(u_time * 24.0);
    float n0 = hash12(cellPx + vec2(seed * 17.3, seed * 31.7)) - 0.5;
    float n1 = hash12(cellPx * 1.7 + vec2(seed * 9.1, seed * 47.2)) - 0.5;
    float n = mix(n1 * 0.65, n0, 0.35 + 0.65 * u_grainRoughness) * 2.0;
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float toneWeight = max(0.08, 1.0 - 0.92 * luma * luma);
    c = clamp(c + vec3(n * u_grainAmp * toneWeight), 0.0, 1.0);
  }

  // Sadece son 8-bit sunum çıkışında üçgensel mikro dither (±0.5/255)
  float pd0 = hash12(gl_FragCoord.xy + vec2(fract(u_time) * 19.0, fract(u_time) * 29.0));
  float pd1 = hash12(gl_FragCoord.xy * 1.41 - vec2(fract(u_time) * 13.0, fract(u_time) * 37.0));
  c = clamp(c + vec3((pd0 + pd1 - 1.0) * (0.5 / 255.0)), 0.0, 1.0);

  outColor = vec4(c, 1.0);
}`

const FX_FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform vec2 u_texel;
uniform vec2 u_res;
uniform float u_time;
uniform int u_fxType;
uniform float u_p0;
uniform float u_p1;
uniform float u_p2;
uniform float u_p3;

float fxHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec4 sampleClamp(vec2 uv) {
  return texture(u_tex, clamp(uv, vec2(0.001), vec2(0.999)));
}

void main() {
  vec2 uv = v_uv;

  // 0: Gaussian & Directional Blur (p0 = amount 0..1, p1 = angleRad)
  if (u_fxType == 0) {
    float amt = u_p0 * 24.0;
    if (amt < 0.05) {
      outColor = sampleClamp(uv);
      return;
    }
    vec2 dir = vec2(cos(u_p1), sin(u_p1));
    vec2 ortho = vec2(-dir.y, dir.x);
    float weights[5] = float[](0.227027, 0.1945946, 0.1216216, 0.054054, 0.016216);
    vec3 acc = sampleClamp(uv).rgb * weights[0];
    for (int i = 1; i < 5; i++) {
      float fi = float(i);
      vec2 offMain = dir * u_texel * amt * (fi * 0.45);
      vec2 offOrtho = ortho * u_texel * amt * (fi * 0.18);
      acc += (sampleClamp(uv + offMain).rgb + sampleClamp(uv - offMain).rgb) * weights[i] * 0.72;
      acc += (sampleClamp(uv + offOrtho).rgb + sampleClamp(uv - offOrtho).rgb) * weights[i] * 0.28;
    }
    outColor = vec4(acc, 1.0);
    return;
  }

  // 1: Radial / Zoom Blur (p0 = intensity 0..1, p1 = centerX 0..1, p2 = centerY 0..1)
  if (u_fxType == 1) {
    vec2 center = vec2(u_p1, u_p2);
    vec2 delta = uv - center;
    float strength = u_p0 * 0.22;
    vec3 acc = vec3(0.0);
    for (int i = 0; i < 12; i++) {
      float t = float(i) / 11.0;
      vec2 suv = center + delta * (1.0 - t * strength);
      acc += sampleClamp(suv).rgb;
    }
    outColor = vec4(acc / 12.0, 1.0);
    return;
  }

  // 2: Glow / Bloom (p0 = threshold 0..1, p1 = radius 0..1, p2 = intensity 0..1)
  if (u_fxType == 2) {
    vec3 base = sampleClamp(uv).rgb;
    float rad = 2.0 + u_p1 * 26.0;
    vec3 bloom = vec3(0.0);
    float totalW = 0.0;
    for (int i = 0; i < 12; i++) {
      float ang = float(i) * 0.5235988;
      vec2 dir = vec2(cos(ang), sin(ang)) * u_texel * rad;
      for (int r = 1; r <= 2; r++) {
        vec3 s = sampleClamp(uv + dir * (float(r) * 0.5)).rgb;
        float luma = dot(s, vec3(0.2126, 0.7152, 0.0722));
        float hi = smoothstep(u_p0 * 0.85, min(1.0, u_p0 * 0.85 + 0.22), luma);
        float w = (r == 1 ? 0.65 : 0.35);
        bloom += s * hi * w;
        totalW += w;
      }
    }
    bloom /= max(1.0, totalW);
    vec3 glow = bloom * (u_p2 * 2.2);
    vec3 screened = 1.0 - (1.0 - base) * (1.0 - clamp(glow, 0.0, 1.0));
    outColor = vec4(screened, 1.0);
    return;
  }

  // 3: Lens Distortion (p0 = amount -1..1)
  if (u_fxType == 3) {
    vec2 p = uv * 2.0 - 1.0;
    float r2 = dot(p, p);
    float k = u_p0 * 0.45;
    vec2 warped = p * (1.0 + k * r2 + (k * 0.35) * r2 * r2);
    vec2 wuv = warped * 0.5 + 0.5;
    if (wuv.x < 0.0 || wuv.x > 1.0 || wuv.y < 0.0 || wuv.y > 1.0) {
      outColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }
    outColor = texture(u_tex, wuv);
    return;
  }

  // 4: Camera Shake (p0 = speed 0..1, p1 = ampX 0..1, p2 = ampY 0..1, p3 = rotation 0..1)
  if (u_fxType == 4) {
    float spd = 1.0 + u_p0 * 24.0;
    float t = u_time * spd;
    float ox = (sin(t * 1.13) + 0.45 * sin(t * 2.71 + 1.3)) * (u_p1 * 0.045);
    float oy = (cos(t * 0.97 + 0.7) + 0.45 * cos(t * 2.39)) * (u_p2 * 0.045);
    float ang = (sin(t * 0.83 + 2.1) + 0.35 * cos(t * 1.91)) * (u_p3 * 0.09);
    float zoom = 1.0 - min(0.18, max(u_p1, u_p2) * 0.12 + u_p3 * 0.06);
    vec2 c = (uv - 0.5) * zoom;
    float cs = cos(ang);
    float sn = sin(ang);
    vec2 rotUv = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) + 0.5 + vec2(ox, oy);
    outColor = sampleClamp(rotUv);
    return;
  }

  // 5: RGB Split / Chromatic Aberration (p0 = distance 0..1, p1 = angleRad, p2 = edgeOnly 0/1)
  if (u_fxType == 5) {
    float edgeMask = u_p2 > 0.5 ? smoothstep(0.15, 0.85, length(uv - 0.5) * 1.414) : 1.0;
    vec2 off = vec2(cos(u_p1), sin(u_p1)) * (u_p0 * 0.032 * edgeMask);
    float r = sampleClamp(uv + off).r;
    float g = sampleClamp(uv).g;
    float b = sampleClamp(uv - off).b;
    outColor = vec4(r, g, b, 1.0);
    return;
  }

  // 6: VHS / Analog Tape (p0 = lineDensity, p1 = colorShift, p2 = noise, p3 = tracking)
  if (u_fxType == 6) {
    float trackY = fract(u_time * 0.35);
    float trackBand = exp(-pow((uv.y - trackY) * 14.0, 2.0)) * u_p3;
    float wobble = sin(uv.y * 42.0 + u_time * 9.0) * (0.0025 * u_p1) + trackBand * 0.025;
    vec2 wuv = vec2(uv.x + wobble, uv.y);
    float shift = u_p1 * 0.018 + trackBand * 0.01;
    float r = sampleClamp(wuv + vec2(shift, 0.0)).r;
    float g = sampleClamp(wuv).g;
    float b = sampleClamp(wuv - vec2(shift, 0.0)).b;
    vec3 col = vec3(r, g, b);
    float freq = 80.0 + u_p0 * 320.0;
    float scan = 1.0 - u_p0 * 0.38 * (0.5 + 0.5 * sin(uv.y * freq * 3.14159));
    col *= scan;
    float n = (fxHash(floor(uv * u_res) + vec2(floor(u_time * 30.0) * 19.7)) - 0.5) * (u_p2 * 0.35 + trackBand * 0.18);
    outColor = vec4(clamp(col + vec3(n), 0.0, 1.0), 1.0);
    return;
  }

  // 7: Digital Glitch
  if (u_fxType == 7) {
    float frameStep = floor(u_time * 14.0 + u_p2 * 47.0);
    float bandY = floor(uv.y * (14.0 + u_p0 * 28.0));
    float bandRnd = fxHash(vec2(bandY, frameStep));
    float activeBand = step(1.0 - clamp(u_p1 * 0.65, 0.02, 0.85), bandRnd);
    float offsetX = (fxHash(vec2(bandY + 13.0, frameStep * 1.7)) - 0.5) * (u_p0 * 0.14) * activeBand;
    vec2 guv = vec2(fract(uv.x + offsetX), uv.y);
    float rgbOff = u_p1 * 0.025 * activeBand;
    vec3 gCol = vec3(
      sampleClamp(guv + vec2(rgbOff, 0.0)).r,
      sampleClamp(guv).g,
      sampleClamp(guv - vec2(rgbOff, 0.0)).b
    );
    if (activeBand > 0.5 && bandRnd > 0.92) {
      gCol = mix(gCol, vec3(gCol.b, gCol.r, gCol.g), 0.55 * u_p1);
    }
    outColor = vec4(gCol, 1.0);
    return;
  }

  // 8: Wave Distortion (p0 = amplitude, p1 = frequency, p2 = speed)
  if (u_fxType == 8) {
    float freq = 4.0 + u_p1 * 36.0;
    float spd = u_time * (1.0 + u_p2 * 10.0);
    vec2 wuv = uv + vec2(sin(uv.y * freq + spd), cos(uv.x * freq + spd)) * (u_p0 * 0.035);
    outColor = sampleClamp(wuv);
    return;
  }

  // 9: Signal Interference (p0 = intensity, p1 = bandFreq, p2 = noise)
  if (u_fxType == 9) {
    float band = 0.5 + 0.5 * sin(uv.y * (20.0 + u_p1 * 180.0) + u_time * 24.0);
    float jit = (fxHash(vec2(floor(uv.y * 90.0), floor(u_time * 24.0))) - 0.5) * 0.04 * u_p0 * band;
    vec3 col = sampleClamp(vec2(uv.x + jit, uv.y)).rgb;
    float n = (fxHash(floor(uv * u_res) + vec2(u_time * 60.0)) - 0.5) * (u_p2 * 0.45);
    col = mix(col, col * (0.75 + 0.5 * band), u_p0 * 0.7) + vec3(n);
    outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    return;
  }

  // 10: Directional Blur / Motion Blur (p0 = amount, p1 = angleRad)
  if (u_fxType == 10) {
    vec2 dir = vec2(cos(u_p1), sin(u_p1)) * u_texel * (u_p0 * 28.0);
    vec3 acc = vec3(0.0);
    for (int i = -4; i <= 4; i++) {
      acc += sampleClamp(uv + dir * (float(i) * 0.25)).rgb;
    }
    outColor = vec4(acc / 9.0, 1.0);
    return;
  }

  // 11: Radial Spin Blur (p0 = intensity, p1 = centerX, p2 = centerY)
  if (u_fxType == 11) {
    vec2 c = vec2(u_p1, u_p2);
    vec2 d = uv - c;
    float maxAng = u_p0 * 0.24;
    vec3 acc = vec3(0.0);
    for (int i = -4; i <= 4; i++) {
      float a = (float(i) / 4.0) * maxAng;
      float cs = cos(a);
      float sn = sin(a);
      vec2 ruv = c + vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs);
      acc += sampleClamp(ruv).rgb;
    }
    outColor = vec4(acc / 9.0, 1.0);
    return;
  }

  // 12: Lens Blur / Bokeh (p0 = radius, p1 = highlights)
  if (u_fxType == 12) {
    float rad = 1.0 + u_p0 * 16.0;
    vec3 acc = vec3(0.0);
    float wSum = 0.0;
    for (int i = 0; i < 12; i++) {
      float ang = float(i) * 0.5235988;
      vec2 off = vec2(cos(ang), sin(ang)) * u_texel * rad;
      vec3 s = sampleClamp(uv + off).rgb;
      float lum = dot(s, vec3(0.299, 0.587, 0.114));
      float w = 1.0 + pow(lum, 3.0) * u_p1 * 4.0;
      acc += s * w;
      wSum += w;
    }
    outColor = vec4(acc / max(1.0, wSum), 1.0);
    return;
  }

  // 13: Light Rays (p0 = intensity, p1 = centerX, p2 = centerY, p3 = decay)
  if (u_fxType == 13) {
    vec2 c = vec2(u_p1, u_p2);
    vec2 delta = (uv - c) * (0.045);
    vec2 suv = uv;
    vec3 rays = vec3(0.0);
    float illum = 1.0;
    for (int i = 0; i < 12; i++) {
      suv -= delta;
      vec3 s = sampleClamp(suv).rgb;
      float lum = dot(s, vec3(0.2126, 0.7152, 0.0722));
      rays += s * smoothstep(0.45, 0.95, lum) * illum;
      illum *= (0.72 + u_p3 * 0.24);
    }
    vec3 base = sampleClamp(uv).rgb;
    outColor = vec4(clamp(base + rays * (u_p0 * 0.18), 0.0, 1.0), 1.0);
    return;
  }

  // 14: Lens Flare (p0 = intensity, p1 = centerX, p2 = centerY)
  if (u_fxType == 14) {
    vec3 base = sampleClamp(uv).rgb;
    vec2 pos = vec2(u_p1, u_p2);
    float d = length((uv - pos) * vec2(u_res.x / max(1.0, u_res.y), 1.0));
    float core = exp(-d * 9.0);
    float streak = exp(-abs(uv.y - pos.y) * 42.0) * exp(-abs(uv.x - pos.x) * 2.5);
    vec2 ghostPos = vec2(1.0) - pos;
    float ghost = smoothstep(0.14, 0.02, length(uv - mix(pos, ghostPos, 0.65))) * 0.35;
    vec3 flareCol = vec3(1.0, 0.85, 0.65) * core + vec3(0.55, 0.8, 1.0) * (streak + ghost);
    outColor = vec4(clamp(base + flareCol * (u_p0 * 1.15), 0.0, 1.0), 1.0);
    return;
  }

  // 15: Light Leak (p0 = intensity, p1 = warmth, p2 = position)
  if (u_fxType == 15) {
    vec3 base = sampleClamp(uv).rgb;
    vec2 src = vec2(u_p2, 0.15 + 0.7 * fract(u_p2 * 1.7));
    float d = length(uv - src);
    float mask = exp(-d * 2.2);
    vec3 leak = mix(vec3(0.95, 0.35, 0.55), vec3(1.0, 0.48, 0.12), u_p1) * mask * (u_p0 * 1.2);
    outColor = vec4(1.0 - (1.0 - base) * (1.0 - clamp(leak, 0.0, 1.0)), 1.0);
    return;
  }

  // 16: Flash (p0 = intensity, p1 = decay)
  if (u_fxType == 16) {
    vec3 base = sampleClamp(uv).rgb;
    float pulse = exp(-fract(u_time * 1.2) * (1.0 + u_p1 * 6.0));
    outColor = vec4(clamp(base + vec3(pulse * u_p0 * 0.9), 0.0, 1.0), 1.0);
    return;
  }

  // 17: Flicker (p0 = speed, p1 = intensity)
  if (u_fxType == 17) {
    vec3 base = sampleClamp(uv).rgb;
    float f = 1.0 - u_p1 * 0.45 * (0.5 + 0.5 * sin(u_time * (8.0 + u_p0 * 48.0)) * fxHash(vec2(floor(u_time * 24.0), 3.1)));
    outColor = vec4(clamp(base * f, 0.0, 1.0), 1.0);
    return;
  }

  // 18: Film Noise (p0 = amount, p1 = size)
  if (u_fxType == 18) {
    vec3 base = sampleClamp(uv).rgb;
    float cell = 1.0 + u_p1 * 3.0;
    float n = (fxHash(floor((uv * u_res) / cell) + vec2(floor(u_time * 24.0) * 17.0)) - 0.5) * (u_p0 * 0.38);
    outColor = vec4(clamp(base + vec3(n), 0.0, 1.0), 1.0);
    return;
  }

  // 19: Dust & Scratches (p0 = density, p1 = intensity)
  if (u_fxType == 19) {
    vec3 base = sampleClamp(uv).rgb;
    float tStep = floor(u_time * 16.0);
    float scratchX = fxHash(vec2(floor(uv.x * 220.0), tStep * 0.5));
    float scratch = step(1.0 - u_p0 * 0.035, scratchX) * 0.55;
    float dust = step(1.0 - u_p0 * 0.015, fxHash(floor(uv * u_res * 0.35) + vec2(tStep))) * 0.7;
    vec3 outC = clamp(base + vec3((scratch + dust) * u_p1), 0.0, 1.0);
    outColor = vec4(outC, 1.0);
    return;
  }

  // 20: Vintage Film (p0 = fade, p1 = warmth, p2 = vignette)
  if (u_fxType == 20) {
    vec3 c = sampleClamp(uv).rgb;
    c = mix(c, c * vec3(1.06, 0.99, 0.88), u_p1);
    c = c * (1.0 - u_p0 * 0.25) + vec3(u_p0 * 0.12);
    float d = length(uv - 0.5) * 1.414;
    c *= 1.0 - smoothstep(0.45, 1.15, d) * (u_p2 * 0.65);
    outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    return;
  }

  // 21: Old Movie (p0 = sepia, p1 = scratches, p2 = flicker)
  if (u_fxType == 21) {
    vec3 c = sampleClamp(uv).rgb;
    float lum = dot(c, vec3(0.299, 0.587, 0.114));
    vec3 sep = vec3(lum * 1.12, lum * 0.94, lum * 0.72);
    c = mix(c, sep, u_p0);
    float tStep = floor(u_time * 18.0);
    float sc = step(1.0 - u_p1 * 0.03, fxHash(vec2(floor(uv.x * 200.0), tStep))) * 0.45;
    float flk = 1.0 - u_p2 * 0.25 * fxHash(vec2(tStep, 7.3));
    outColor = vec4(clamp(c * flk + vec3(sc * 0.3), 0.0, 1.0), 1.0);
    return;
  }

  // 22: Film Burn (p0 = intensity, p1 = exposure, p2 = warmth)
  if (u_fxType == 22) {
    vec3 base = sampleClamp(uv).rgb;
    float edge = smoothstep(0.15, 0.95, length(uv - vec2(0.5 + 0.2 * sin(u_time * 2.0), 0.5)));
    vec3 burnCol = mix(vec3(1.0, 0.25, 0.05), vec3(1.0, 0.65, 0.15), u_p2);
    vec3 res = base * (1.0 + u_p1 * 0.45 * edge) + burnCol * (edge * u_p0 * 0.85);
    outColor = vec4(clamp(res, 0.0, 1.0), 1.0);
    return;
  }

  // 23: Black & White (p0 = contrast, p1 = tint -1..1)
  if (u_fxType == 23) {
    vec3 c = sampleClamp(uv).rgb;
    float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
    lum = clamp((lum - 0.5) * (1.0 + u_p0 * 1.2) + 0.5, 0.0, 1.0);
    vec3 bw = vec3(lum) + vec3(u_p1 * 0.08, 0.0, -u_p1 * 0.08);
    outColor = vec4(clamp(bw, 0.0, 1.0), 1.0);
    return;
  }

  // 24: Posterize (p0 = levels 2..24)
  if (u_fxType == 24) {
    vec3 c = sampleClamp(uv).rgb;
    float lv = max(2.0, u_p0);
    outColor = vec4(floor(c * lv + 0.5) / lv, 1.0);
    return;
  }

  // 25: Invert (p0 = mix 0..1)
  if (u_fxType == 25) {
    vec3 c = sampleClamp(uv).rgb;
    outColor = vec4(mix(c, 1.0 - c, u_p0), 1.0);
    return;
  }

  // 26: Emboss (p0 = strength, p1 = angleRad)
  if (u_fxType == 26) {
    vec2 d = vec2(cos(u_p1), sin(u_p1)) * u_texel * 2.0;
    vec3 c0 = sampleClamp(uv - d).rgb;
    vec3 c1 = sampleClamp(uv + d).rgb;
    vec3 diff = (c1 - c0) * (1.0 + u_p0 * 3.5) + vec3(0.5);
    float lum = dot(diff, vec3(0.299, 0.587, 0.114));
    outColor = vec4(clamp(vec3(lum), 0.0, 1.0), 1.0);
    return;
  }

  // 27: Mosaic (p0 = blockSize px)
  if (u_fxType == 27) {
    float bs = max(2.0, u_p0);
    vec2 cell = floor((uv * u_res) / bs) * bs + bs * 0.5;
    outColor = sampleClamp(cell / u_res);
    return;
  }

  // 28: Mirror (p0 = mode 0:H, 1:V, 2:Quad)
  if (u_fxType == 28) {
    vec2 muv = uv;
    if (u_p0 < 0.5) {
      muv.x = uv.x > 0.5 ? 1.0 - uv.x : uv.x;
    } else if (u_p0 < 1.5) {
      muv.y = uv.y > 0.5 ? 1.0 - uv.y : uv.y;
    } else {
      muv.x = uv.x > 0.5 ? 1.0 - uv.x : uv.x;
      muv.y = uv.y > 0.5 ? 1.0 - uv.y : uv.y;
    }
    outColor = sampleClamp(muv);
    return;
  }

  // 29: Edge Detection (p0 = strength, p1 = threshold)
  vec2 tx = u_texel;
  float tl = dot(sampleClamp(uv + vec2(-tx.x, -tx.y)).rgb, vec3(0.333));
  float tr = dot(sampleClamp(uv + vec2(tx.x, -tx.y)).rgb, vec3(0.333));
  float bl = dot(sampleClamp(uv + vec2(-tx.x, tx.y)).rgb, vec3(0.333));
  float br = dot(sampleClamp(uv + vec2(tx.x, tx.y)).rgb, vec3(0.333));
  float gx = (tr + br) - (tl + bl);
  float gy = (bl + br) - (tl + tr);
  float edge = sqrt(gx * gx + gy * gy) * (1.5 + u_p0 * 5.0);
  edge = smoothstep(u_p1 * 0.5, u_p1 * 0.5 + 0.15, edge);
  outColor = vec4(vec3(clamp(edge, 0.0, 1.0)), 1.0);
}`

const EFFECT_TYPE_INDEX: Record<EffectType, number> = {
  'gaussian-blur': 0,
  'radial-blur': 11,
  'zoom-blur': 1,
  'directional-blur': 10,
  'motion-blur': 10,
  'lens-blur': 12,
  'glow-bloom': 2,
  'light-rays': 13,
  'lens-flare': 14,
  'light-leak': 15,
  flash: 16,
  flicker: 17,
  'lens-distortion': 3,
  'camera-shake': 4,
  'rgb-split': 5,
  'vhs-scanlines': 6,
  'digital-glitch': 7,
  'wave-distortion': 8,
  'signal-interference': 9,
  'film-noise': 18,
  'dust-scratches': 19,
  'vintage-film': 20,
  'old-movie': 21,
  'film-burn': 22,
  'black-white': 23,
  posterize: 24,
  invert: 25,
  emboss: 26,
  mosaic: 27,
  mirror: 28,
  'edge-detection': 29
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)
  if (!s) throw new Error('WebGL shader oluşturulamadı')
  gl.shaderSource(s, src)
  gl.compileShader(s)
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s)
    gl.deleteShader(s)
    throw new Error(`Shader derleme hatası: ${log}`)
  }
  return s
}

const COMP_FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_baseTex;
uniform sampler2D u_ovTex;
uniform vec2 u_baseRes;
uniform vec2 u_ovRes;
uniform vec2 u_pos;
uniform float u_scale;
uniform float u_rotRad;
uniform float u_opacity;
uniform int u_blendMode;
uniform vec4 u_ckParams; // (enabled, tolerance, edgeSoftness, spillSuppression)
uniform vec3 u_ckColor;
uniform float u_finalDither;

vec2 rgbToCbCr(vec3 c) {
  float cb = -0.168736 * c.r - 0.331264 * c.g + 0.500000 * c.b;
  float cr =  0.500000 * c.r - 0.418688 * c.g - 0.081312 * c.b;
  return vec2(cb, cr);
}

vec3 applyBlend(vec3 bg, vec3 fg, int mode) {
  if (mode == 1) {
    // Screen
    return 1.0 - (1.0 - bg) * (1.0 - fg);
  }
  if (mode == 2) {
    // Multiply
    return bg * fg;
  }
  if (mode == 3) {
    // Overlay
    vec3 lo = 2.0 * bg * fg;
    vec3 hi = 1.0 - 2.0 * (1.0 - bg) * (1.0 - fg);
    return mix(lo, hi, step(0.5, bg));
  }
  if (mode == 4) {
    // Add (Linear Dodge)
    return min(vec3(1.0), bg + fg);
  }
  if (mode == 5) {
    // Darken
    return min(bg, fg);
  }
  if (mode == 6) {
    // Lighten
    return max(bg, fg);
  }
  return fg;
}

float compTriDither(vec2 p) {
  vec3 h = fract(vec3(p.xyx) * 0.1031);
  h += dot(h, h.yzx + 33.33);
  float r1 = fract((h.x + h.y) * h.z);
  float r2 = fract((h.y + h.z) * h.x);
  return (r1 + r2 - 1.0) / 255.0;
}

void main() {
  vec3 bg = clamp(texture(u_baseTex, v_uv).rgb, 0.0, 1.0);

  // Ekran koordinatı (sol-üst 0,0 -> sağ-alt 1,1; CSS/FFmpeg ile birebir eşleşir)
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 rel = p - vec2(0.5) - u_pos;
  vec2 px = rel * u_baseRes;

  float c = cos(u_rotRad);
  float s = sin(u_rotRad);
  vec2 unrot = vec2(px.x * c + px.y * s, -px.x * s + px.y * c);
  vec2 unscaled = unrot / max(0.01, u_scale);

  float baseAspect = u_baseRes.x / max(1.0, u_baseRes.y);
  float ovAspect = u_ovRes.x / max(1.0, u_ovRes.y);
  vec2 fitSize = (ovAspect > baseAspect)
    ? vec2(u_baseRes.x, u_baseRes.x / max(0.001, ovAspect))
    : vec2(u_baseRes.y * ovAspect, u_baseRes.y);
  vec2 ovUv = unscaled / max(vec2(1.0), fitSize) + vec2(0.5);

  vec3 res = bg;
  if (ovUv.x >= 0.0 && ovUv.x <= 1.0 && ovUv.y >= 0.0 && ovUv.y <= 1.0) {
    vec4 ovSample = texture(u_ovTex, ovUv);
    vec3 fg = clamp(ovSample.rgb, 0.0, 1.0);
    float alpha = clamp(ovSample.a, 0.0, 1.0);

    // Üst katman Chroma Key (Green / Blue Screen) desteği
    if (u_ckParams.x > 0.5) {
      vec2 cbcr = rgbToCbCr(fg);
      vec2 keyCbCr = rgbToCbCr(u_ckColor);
      float dist = distance(cbcr, keyCbCr);
      float tol = max(0.01, u_ckParams.y * 0.45);
      float soft = max(0.005, u_ckParams.z * 0.35);
      float matte = smoothstep(tol, tol + soft, dist);
      float spill = clamp(u_ckParams.w, 0.0, 1.0);
      if (spill > 0.001) {
        if (u_ckColor.g >= u_ckColor.b && u_ckColor.g >= u_ckColor.r) {
          float avgRB = 0.5 * (fg.r + fg.b);
          float excess = max(0.0, fg.g - avgRB);
          fg.g -= excess * spill * (1.0 - matte * 0.65);
        } else if (u_ckColor.b >= u_ckColor.g && u_ckColor.b >= u_ckColor.r) {
          float avgRG = 0.5 * (fg.r + fg.g);
          float excess = max(0.0, fg.b - avgRG);
          fg.b -= excess * spill * (1.0 - matte * 0.65);
        }
      }
      alpha *= matte;
    }

    alpha *= clamp(u_opacity, 0.0, 1.0);
    if (alpha > 0.0005) {
      vec3 blended = applyBlend(bg, fg, u_blendMode);
      res = mix(bg, blended, alpha);
    }
  }

  if (u_finalDither > 0.5) {
    res = clamp(res + vec3(compTriDither(gl_FragCoord.xy)), 0.0, 1.0);
  }
  outColor = vec4(res, 1.0);
}`

export interface WebGLOverlayLayerInput {
  id: string
  source: HTMLVideoElement | HTMLImageElement
  blendMode: BlendMode
  opacity: number
  scale: number
  posX: number
  posY: number
  rotationDeg: number
  chromaKey?: ChromaKeyConfig | null
}

export type PlaybackQuality = 1 | 0.5 | 0.25

export class WebGLColorEngine {
  private gl: WebGL2RenderingContext
  private program: WebGLProgram
  private fxProg: WebGLProgram
  private blurProg: WebGLProgram
  private postProg: WebGLProgram
  private compProg!: WebGLProgram
  private videoTex: WebGLTexture
  private overlayTex: WebGLTexture
  private lutTex: WebGLTexture
  private curveTex: WebGLTexture
  private fboFxA: WebGLFramebuffer | null = null
  private texFxA: WebGLTexture | null = null
  private fboFxB: WebGLFramebuffer | null = null
  private texFxB: WebGLTexture | null = null
  private fboGrade: WebGLFramebuffer | null = null
  private texGrade: WebGLTexture | null = null
  private fboBlurH: WebGLFramebuffer | null = null
  private texBlurH: WebGLTexture | null = null
  private fboBlurV: WebGLFramebuffer | null = null
  private texBlurV: WebGLTexture | null = null
  private fboOptics: WebGLFramebuffer | null = null
  private texOptics: WebGLTexture | null = null
  private fboCompA: WebGLFramebuffer | null = null
  private texCompA: WebGLTexture | null = null
  private fboCompB: WebGLFramebuffer | null = null
  private texCompB: WebGLTexture | null = null
  private opticsProg!: WebGLProgram
  private opticsLoc: Record<string, WebGLUniformLocation | null> = {}
  private compLoc: Record<string, WebGLUniformLocation | null> = {}
  private fboW = 0
  private fboH = 0
  private stillTex: WebGLTexture | null = null
  private hasStill = false
  private vao: WebGLVertexArrayObject
  private vbo: WebGLBuffer
  private uploadedLutKey = ''
  private uploadedCurveKey = ''
  private hasUploadedFrame = false
  private hadActiveEffects = false
  private texW = 0
  private texH = 0
  private lastSourceEl: HTMLVideoElement | HTMLImageElement | null = null
  private lastUploadedVideoTime = -1
  public readonly supportsFloatFbo: boolean
  private usingFloatFbo = false

  private loc: Record<string, WebGLUniformLocation | null>
  private fxLoc: Record<string, WebGLUniformLocation | null>
  private blurLoc: Record<string, WebGLUniformLocation | null>
  private postLoc: Record<string, WebGLUniformLocation | null>

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      powerPreference: 'high-performance'
    })
    if (!gl) throw new Error('WebGL2 desteklenmiyor')
    this.gl = gl
    this.supportsFloatFbo = Boolean(gl.getExtension('EXT_color_buffer_float'))
    gl.getExtension('OES_texture_float_linear')

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC)
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC)
    const prog = gl.createProgram()!
    gl.attachShader(prog, vs)
    gl.attachShader(prog, fs)
    gl.linkProgram(prog)
    gl.deleteShader(vs)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error(`Program link hatası: ${gl.getProgramInfoLog(prog)}`)
    }
    this.program = prog

    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    this.vao = vao

    const vbo = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    )
    this.vbo = vbo

    const posLoc = gl.getAttribLocation(prog, 'a_pos')
    gl.enableVertexAttribArray(posLoc)
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

    this.videoTex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    this.overlayTex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.overlayTex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    this.lutTex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    this.curveTex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    const names = [
      'u_video',
      'u_lut',
      'u_curves',
      'u_exposure',
      'u_contrast',
      'u_highlights',
      'u_shadows',
      'u_temperature',
      'u_tint',
      'u_vibrance',
      'u_saturation',
      'u_vignette',
      'u_filmGrain',
      'u_time',
      'u_lift',
      'u_gamma',
      'u_gain',
      'u_offset',
      'u_hasCurves',
      'u_hasHueVs',
      'u_hueVsSat[0]',
      'u_hueVsHue[0]',
      'u_hasLut',
      'u_lutIntensity',
      'u_lutSize',
      'u_domainMin',
      'u_domainMax',
      'u_split',
      'u_wipe',
      'u_profile',
      'u_halation',
      'u_mist',
      'u_falseColor',
      'u_texel',
      'u_nfIntensity',
      'u_nfEmuEnabled',
      'u_nfEmuFormat',
      'u_nfEmu1',
      'u_nfEmu2',
      'u_nfEmuHiTint',
      'u_nfEmuShTint',
      'u_nfHalation',
      'u_nfHalationColor',
      'u_nfHalationBlend',
      'u_nfBloom',
      'u_nfBloomHi',
      'u_nfDiffusion',
      'u_nfMist',
      'u_nfGrain1',
      'u_nfGrain2',
      'u_bleach',
      'u_optHandoff',
      'u_finalDither',
      'u_compareMode',
      'u_ckParams',
      'u_ckColor',
      'u_ckBgColor',
      'u_ckModes'
    ]
    this.loc = {}
    for (const n of names) {
      this.loc[n] = gl.getUniformLocation(prog, n)
    }

    const linkPass = (fragSrc: string): WebGLProgram => {
      const fvs = compileShader(gl, gl.VERTEX_SHADER, FBO_VERT_SRC)
      const ffs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc)
      const p = gl.createProgram()!
      gl.attachShader(p, fvs)
      gl.attachShader(p, ffs)
      gl.linkProgram(p)
      gl.deleteShader(fvs)
      gl.deleteShader(ffs)
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(`Post shader link hatası: ${gl.getProgramInfoLog(p)}`)
      }
  const pLoc = gl.getAttribLocation(p, 'a_pos')
      if (pLoc >= 0) {
        gl.enableVertexAttribArray(pLoc)
        gl.vertexAttribPointer(pLoc, 2, gl.FLOAT, false, 0, 0)
      }
      return p
    }

    this.fxProg = linkPass(FX_FRAG_SRC)
    this.fxLoc = {
      u_tex: gl.getUniformLocation(this.fxProg, 'u_tex'),
      u_texel: gl.getUniformLocation(this.fxProg, 'u_texel'),
      u_res: gl.getUniformLocation(this.fxProg, 'u_res'),
      u_time: gl.getUniformLocation(this.fxProg, 'u_time'),
      u_fxType: gl.getUniformLocation(this.fxProg, 'u_fxType'),
      u_p0: gl.getUniformLocation(this.fxProg, 'u_p0'),
      u_p1: gl.getUniformLocation(this.fxProg, 'u_p1'),
      u_p2: gl.getUniformLocation(this.fxProg, 'u_p2'),
      u_p3: gl.getUniformLocation(this.fxProg, 'u_p3')
    }

    this.blurProg = linkPass(BLUR_FRAG_SRC)
    this.blurLoc = {
      u_tex: gl.getUniformLocation(this.blurProg, 'u_tex'),
      u_texelDir: gl.getUniformLocation(this.blurProg, 'u_texelDir'),
      u_extract: gl.getUniformLocation(this.blurProg, 'u_extract'),
      u_threshold: gl.getUniformLocation(this.blurProg, 'u_threshold')
    }

    this.postProg = linkPass(POST_FRAG_SRC)
    this.compProg = linkPass(COMP_FRAG_SRC)
    this.compLoc = {}
    for (const n of [
      'u_baseTex',
      'u_ovTex',
      'u_baseRes',
      'u_ovRes',
      'u_pos',
      'u_scale',
      'u_rotRad',
      'u_opacity',
      'u_blendMode',
      'u_ckParams',
      'u_ckColor',
      'u_finalDither'
    ]) {
      this.compLoc[n] = gl.getUniformLocation(this.compProg, n)
    }
    this.opticsProg = linkPass(OPTICS_FRAG_SRC)
    this.opticsLoc = {}
    for (const n of [
      'u_src',
      'u_streak',
      'u_res',
      'u_time',
      'u_anaOn',
      'u_anaIntensity',
      'u_anaTint',
      'u_lensSoft',
      'u_lensRadius',
      'u_filmGrain',
      'u_nfIntensity',
      'u_nfGrain1',
      'u_nfGrain2'
    ]) {
      this.opticsLoc[n] = gl.getUniformLocation(this.opticsProg, n)
    }
    this.postLoc = {
      u_gradeTex: gl.getUniformLocation(this.postProg, 'u_gradeTex'),
      u_halTex: gl.getUniformLocation(this.postProg, 'u_halTex'),
      u_stillTex: gl.getUniformLocation(this.postProg, 'u_stillTex'),
      u_halActive: gl.getUniformLocation(this.postProg, 'u_halActive'),
      u_halIntensity: gl.getUniformLocation(this.postProg, 'u_halIntensity'),
      u_halTint: gl.getUniformLocation(this.postProg, 'u_halTint'),
      u_grainActive: gl.getUniformLocation(this.postProg, 'u_grainActive'),
      u_grainAmp: gl.getUniformLocation(this.postProg, 'u_grainAmp'),
      u_grainCell: gl.getUniformLocation(this.postProg, 'u_grainCell'),
      u_grainRoughness: gl.getUniformLocation(this.postProg, 'u_grainRoughness'),
      u_res: gl.getUniformLocation(this.postProg, 'u_res'),
      u_time: gl.getUniformLocation(this.postProg, 'u_time'),
      u_hasStill: gl.getUniformLocation(this.postProg, 'u_hasStill'),
      u_compareMode: gl.getUniformLocation(this.postProg, 'u_compareMode'),
      u_wipe: gl.getUniformLocation(this.postProg, 'u_wipe')
    }
  }

  public isUsingFloatFbo(): boolean {
    return this.usingFloatFbo
  }

  private createFboPair(w: number, h: number): { fbo: WebGLFramebuffer; tex: WebGLTexture } {
    const gl = this.gl
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    const fbo = gl.createFramebuffer()!
    let floatOk = false
    if (this.supportsFloatFbo) {
      while (gl.getError() !== gl.NO_ERROR) {
        // temizle
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      floatOk =
        gl.getError() === gl.NO_ERROR &&
        gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    }

    if (!floatOk) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    }

    this.usingFloatFbo = floatOk
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return { fbo, tex }
  }

  private disposePostFbos(): void {
    const gl = this.gl
    if (this.fboFxA) gl.deleteFramebuffer(this.fboFxA)
    if (this.texFxA) gl.deleteTexture(this.texFxA)
    if (this.fboFxB) gl.deleteFramebuffer(this.fboFxB)
    if (this.texFxB) gl.deleteTexture(this.texFxB)
    if (this.fboGrade) gl.deleteFramebuffer(this.fboGrade)
    if (this.texGrade) gl.deleteTexture(this.texGrade)
    if (this.fboBlurH) gl.deleteFramebuffer(this.fboBlurH)
    if (this.texBlurH) gl.deleteTexture(this.texBlurH)
    if (this.fboBlurV) gl.deleteFramebuffer(this.fboBlurV)
    if (this.texBlurV) gl.deleteTexture(this.texBlurV)
    if (this.fboOptics) gl.deleteFramebuffer(this.fboOptics)
    if (this.texOptics) gl.deleteTexture(this.texOptics)
    if (this.fboCompA) gl.deleteFramebuffer(this.fboCompA)
    if (this.texCompA) gl.deleteTexture(this.texCompA)
    if (this.fboCompB) gl.deleteFramebuffer(this.fboCompB)
    if (this.texCompB) gl.deleteTexture(this.texCompB)
    this.fboCompA = null
    this.texCompA = null
    this.fboCompB = null
    this.texCompB = null
    this.fboOptics = null
    this.texOptics = null
    this.fboFxA = null
    this.texFxA = null
    this.fboFxB = null
    this.texFxB = null
    this.fboGrade = null
    this.texGrade = null
    this.fboBlurH = null
    this.texBlurH = null
    this.fboBlurV = null
    this.texBlurV = null
    this.fboW = 0
    this.fboH = 0
  }

  private ensurePostFbos(w: number, h: number): void {
    if (this.fboW === w && this.fboH === h && this.fboGrade) return
    this.disposePostFbos()
    const fa = this.createFboPair(w, h)
    const fb = this.createFboPair(w, h)
    const g = this.createFboPair(w, h)
    const bh = this.createFboPair(w, h)
    const bv = this.createFboPair(w, h)
    const op = this.createFboPair(w, h)
    const ca = this.createFboPair(w, h)
    const cb = this.createFboPair(w, h)
    this.fboCompA = ca.fbo
    this.texCompA = ca.tex
    this.fboCompB = cb.fbo
    this.texCompB = cb.tex
    this.fboOptics = op.fbo
    this.texOptics = op.tex
    this.fboFxA = fa.fbo
    this.texFxA = fa.tex
    this.fboFxB = fb.fbo
    this.texFxB = fb.tex
    this.fboGrade = g.fbo
    this.texGrade = g.tex
    this.fboBlurH = bh.fbo
    this.texBlurH = bh.tex
    this.fboBlurV = bv.fbo
    this.texBlurV = bv.tex
    this.fboW = w
    this.fboH = h
  }

  /** Aktif çizili kareyi kalıcı FBO_Still dokusuna yakalar. */
  captureStillFromCanvas(): boolean {
    const gl = this.gl
    const canvas = gl.canvas as HTMLCanvasElement
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) return false
    if (!this.stillTex) {
      this.stillTex = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, this.stillTex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.stillTex)
    }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    this.hasStill = true
    return true
  }

  clearStill(): void {
    if (this.stillTex) {
      this.gl.deleteTexture(this.stillTex)
      this.stillTex = null
    }
    this.hasStill = false
  }

  hasStillTexture(): boolean {
    return this.hasStill && this.stillTex !== null
  }

  private ensureLut(lut: Lut3D | null): void {
    const key = lut ? `${lut.id}:${lut.size}` : 'none'
    if (key === this.uploadedLutKey) return
    this.uploadedLutKey = key

    const gl = this.gl
    // Eski dokuyu serbest bırakarak GPU bellek sızıntısını önle
    if (this.lutTex) {
      gl.deleteTexture(this.lutTex)
    }
    this.lutTex = gl.createTexture()!
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)

    if (!lut) {
      const id = new Uint8Array([
        0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 255, 255, 0, 255,
        0, 0, 255, 255, 255, 0, 255, 255, 0, 255, 255, 255, 255, 255, 255, 255
      ])
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 2, 2, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, id)
      return
    }

    const totalEntries = lut.size * lut.size * lut.size
    const rgbaF32 = new Float32Array(totalEntries * 4)
    for (let i = 0; i < totalEntries; i++) {
      const s = i * 3
      const d = i * 4
      rgbaF32[d] = lut.data[s] ?? 0
      rgbaF32[d + 1] = lut.data[s + 1] ?? 0
      rgbaF32[d + 2] = lut.data[s + 2] ?? 0
      rgbaF32[d + 3] = 1.0
    }

    // WebGL2 çekirdeğinde RGBA16F trilinear filtreleme desteklidir; desteklenmezse RGBA8 yedeği kullanılır
    while (gl.getError() !== gl.NO_ERROR) {
      // önceki hata bayraklarını temizle
    }
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGBA16F,
      lut.size,
      lut.size,
      lut.size,
      0,
      gl.RGBA,
      gl.FLOAT,
      rgbaF32
    )
    if (gl.getError() !== gl.NO_ERROR) {
      const bytes = new Uint8Array(totalEntries * 4)
      for (let i = 0; i < totalEntries; i++) {
        const s = i * 3
        const d = i * 4
        const r = lut.data[s] ?? 0
        const g = lut.data[s + 1] ?? 0
        const b = lut.data[s + 2] ?? 0
        bytes[d] = r <= 0 ? 0 : r >= 1 ? 255 : Math.round(r * 255)
        bytes[d + 1] = g <= 0 ? 0 : g >= 1 ? 255 : Math.round(g * 255)
        bytes[d + 2] = b <= 0 ? 0 : b >= 1 ? 255 : Math.round(b * 255)
        bytes[d + 3] = 255
      }
      gl.texImage3D(
        gl.TEXTURE_3D,
        0,
        gl.RGBA8,
        lut.size,
        lut.size,
        lut.size,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        bytes
      )
    }
  }

  private ensureCurves(grade: ColorGrade): boolean {
    const hasCurves = Boolean(grade.curves && !areCurvesNeutral(grade.curves))
    if (!hasCurves) return false
    const key = JSON.stringify(grade.curves)
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.curveTex)
    if (key !== this.uploadedCurveKey) {
      this.uploadedCurveKey = key
      const data = buildCurveLut256(grade.curves)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    }
    return true
  }

  render(
    source: HTMLVideoElement | HTMLImageElement,
    grade: ColorGrade,
    lut: Lut3D | null,
    split: boolean,
    wipePercent: number,
    falseColor = false,
    compareMode: 'none' | 'v-wipe' | 'h-wipe' | 'side-by-side' | 'original' = 'none',
    isPlaying = false,
    qualityScale: PlaybackQuality = 1,
    forceUpload = false,
    effects: ResolvedEffectStep[] = [],
    clipLocalTime = 0,
    displayWidthPx?: number,
    displayHeightPx?: number,
    overlays: WebGLOverlayLayerInput[] = []
  ): boolean {
    const isVideo = 'videoWidth' in source
    const srcW = isVideo ? source.videoWidth : source.naturalWidth
    const srcH = isVideo ? source.videoHeight : source.naturalHeight
    const ready = isVideo ? source.readyState >= 2 : source.complete
    const canUpload = ready && srcW > 0 && srcH > 0
    if (!canUpload && !this.hasUploadedFrame) return false
    const gl = this.gl
    const canvas = gl.canvas as HTMLCanvasElement
    const maxTex = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) || 4096
    // Videonun doğal en-boy oranını birebir koru (konteyner boyutuna göre tek eksende esnetme/bulanıklaştırma yapma)
    const scaleCap = Math.min(1, maxTex / Math.max(1, srcW), maxTex / Math.max(1, srcH))
    const effScale = qualityScale * scaleCap
    const targetW = Math.max(16, Math.round(srcW * effScale))
    const targetH = Math.max(16, Math.round(srcH * effScale))
    void displayWidthPx
    void displayHeightPx
    if (canUpload && (canvas.width !== targetW || canvas.height !== targetH)) {
      canvas.width = targetW
      canvas.height = targetH
    }

    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.bindVertexArray(this.vao)

    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    if (canUpload) {
      const sourceChanged = this.lastSourceEl !== source
      const curVideoTime = isVideo ? source.currentTime : 0
      const frameTimeChanged =
        !isVideo ||
        sourceChanged ||
        forceUpload ||
        Math.abs(curVideoTime - this.lastUploadedVideoTime) > 1e-5

      if (this.texW !== srcW || this.texH !== srcH) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source)
        this.texW = srcW
        this.texH = srcH
        this.lastSourceEl = source
        this.lastUploadedVideoTime = curVideoTime
        this.hasUploadedFrame = true
      } else if (frameTimeChanged) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source)
        this.lastSourceEl = source
        this.lastUploadedVideoTime = curVideoTime
        this.hasUploadedFrame = true
      }
    }

    // Pass 0: Sıralı EFFECTS Yığını (Transform -> Effects -> Color Grading)
    let sourceTex: WebGLTexture = this.videoTex
    if (effects.length > 0) {
      this.hadActiveEffects = true
      this.ensurePostFbos(canvas.width, canvas.height)
      gl.useProgram(this.fxProg)
      gl.uniform2f(this.fxLoc['u_texel'], 1 / canvas.width, 1 / canvas.height)
      gl.uniform2f(this.fxLoc['u_res'], canvas.width, canvas.height)
      gl.uniform1f(this.fxLoc['u_time'], clipLocalTime)
      gl.uniform1i(this.fxLoc['u_tex'], 0)

      for (let i = 0; i < effects.length; i++) {
        const ef = effects[i]
        const useB = i % 2 === 1
        const targetFbo = useB ? this.fboFxB : this.fboFxA
        const targetTex = useB ? this.texFxB : this.texFxA
        gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, sourceTex)

        const fxIdx = EFFECT_TYPE_INDEX[ef.effectType] ?? 0
        gl.uniform1i(this.fxLoc['u_fxType'], fxIdx)
        const p = ef.params
        let p0 = 0
        let p1 = 0
        let p2 = 0
        let p3 = 0
        switch (ef.effectType) {
          case 'gaussian-blur':
            p0 = (p.amount ?? 0) / 100
            p1 = 0
            break
          case 'directional-blur':
          case 'motion-blur':
            p0 = (p.amount ?? 0) / 100
            p1 = ((p.angle ?? 0) * Math.PI) / 180
            break
          case 'radial-blur':
          case 'zoom-blur':
            p0 = (p.intensity ?? 0) / 100
            p1 = (p.centerX ?? 50) / 100
            p2 = (p.centerY ?? 50) / 100
            break
          case 'lens-blur':
            p0 = (p.radius ?? 36) / 100
            p1 = (p.highlights ?? 45) / 100
            break
          case 'glow-bloom':
            p0 = (p.threshold ?? 62) / 100
            p1 = (p.radius ?? 45) / 100
            p2 = (p.intensity ?? 55) / 100
            break
          case 'light-rays':
            p0 = (p.intensity ?? 55) / 100
            p1 = (p.centerX ?? 50) / 100
            p2 = (p.centerY ?? 25) / 100
            p3 = (p.decay ?? 72) / 100
            break
          case 'lens-flare':
            p0 = (p.intensity ?? 60) / 100
            p1 = (p.centerX ?? 35) / 100
            p2 = (p.centerY ?? 30) / 100
            break
          case 'light-leak':
            p0 = (p.intensity ?? 55) / 100
            p1 = (p.warmth ?? 75) / 100
            p2 = (p.position ?? 20) / 100
            break
          case 'flash':
            p0 = (p.intensity ?? 60) / 100
            p1 = (p.decay ?? 50) / 100
            break
          case 'flicker':
            p0 = (p.speed ?? 55) / 100
            p1 = (p.intensity ?? 40) / 100
            break
          case 'lens-distortion':
            p0 = (p.amount ?? 0) / 100
            break
          case 'camera-shake': {
            const actionBoost = (p.preset ?? 0) >= 0.5 ? 1.55 : 1.0
            p0 = Math.min(1.5, ((p.speed ?? 38) / 100) * actionBoost)
            p1 = Math.min(1.5, ((p.ampX ?? 22) / 100) * actionBoost)
            p2 = Math.min(1.5, ((p.ampY ?? 22) / 100) * actionBoost)
            p3 = Math.min(1.5, ((p.rotation ?? 15) / 100) * actionBoost)
            break
          }
          case 'rgb-split':
            p0 = (p.distance ?? 32) / 100
            p1 = ((p.angle ?? 0) * Math.PI) / 180
            p2 = p.edgeOnly ?? 0
            break
          case 'vhs-scanlines':
            p0 = (p.lineDensity ?? 55) / 100
            p1 = (p.colorShift ?? 40) / 100
            p2 = (p.noise ?? 32) / 100
            p3 = (p.tracking ?? 30) / 100
            break
          case 'digital-glitch':
            p0 = (p.blockShift ?? 42) / 100
            p1 = (p.intensity ?? 48) / 100
            p2 = (p.seed ?? 16) / 100
            break
          case 'wave-distortion':
            p0 = (p.amplitude ?? 30) / 100
            p1 = (p.frequency ?? 35) / 100
            p2 = (p.speed ?? 40) / 100
            break
          case 'signal-interference':
            p0 = (p.intensity ?? 45) / 100
            p1 = (p.bandFreq ?? 40) / 100
            p2 = (p.noise ?? 50) / 100
            break
          case 'film-noise':
            p0 = (p.amount ?? 35) / 100
            p1 = (p.size ?? 25) / 100
            break
          case 'dust-scratches':
            p0 = (p.density ?? 45) / 100
            p1 = (p.intensity ?? 50) / 100
            break
          case 'vintage-film':
            p0 = (p.fade ?? 40) / 100
            p1 = (p.warmth ?? 55) / 100
            p2 = (p.vignette ?? 45) / 100
            break
          case 'old-movie':
            p0 = (p.sepia ?? 75) / 100
            p1 = (p.scratches ?? 45) / 100
            p2 = (p.flicker ?? 35) / 100
            break
          case 'film-burn':
            p0 = (p.intensity ?? 55) / 100
            p1 = (p.exposure ?? 60) / 100
            p2 = (p.warmth ?? 80) / 100
            break
          case 'black-white':
            p0 = (p.contrast ?? 35) / 100
            p1 = (p.tint ?? 0) / 100
            break
          case 'posterize':
            p0 = p.levels ?? 6
            break
          case 'invert':
            p0 = (p.mix ?? 100) / 100
            break
          case 'emboss':
            p0 = (p.strength ?? 55) / 100
            p1 = ((p.angle ?? 45) * Math.PI) / 180
            break
          case 'mosaic':
            p0 = p.blockSize ?? 24
            break
          case 'mirror':
            p0 = p.mode ?? 0
            break
          case 'edge-detection':
            p0 = (p.strength ?? 65) / 100
            p1 = (p.threshold ?? 20) / 100
            break
        }
        gl.uniform1f(this.fxLoc['u_p0'], p0)
        gl.uniform1f(this.fxLoc['u_p1'], p1)
        gl.uniform1f(this.fxLoc['u_p2'], p2)
        gl.uniform1f(this.fxLoc['u_p3'], p3)
        gl.drawArrays(gl.TRIANGLES, 0, 6)
        if (targetTex) sourceTex = targetTex
      }
    } else if (this.hadActiveEffects) {
      this.hadActiveEffects = false
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.useProgram(this.fxProg)
      gl.uniform1i(this.fxLoc['u_fxType'], 0)
      gl.uniform1f(this.fxLoc['u_p0'], 0)
      gl.uniform1f(this.fxLoc['u_p1'], 0)
      gl.uniform1f(this.fxLoc['u_p2'], 0)
      gl.uniform1f(this.fxLoc['u_p3'], 0)
      gl.uniform1f(this.fxLoc['u_time'], 0)
    }

    gl.useProgram(this.program)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, sourceTex)

    this.ensureLut(lut)
    const hasCurves = this.ensureCurves(grade)
    const hasHueVs =
      !areHueBandsNeutral(grade.hueVsSat) || !areHueBandsNeutral(grade.hueVsHue)

    const bypassed = Boolean(grade.primaryBypass)
    const lift = bypassed ? [0, 0, 0] : wheelToRgbOffset(grade.lift, 0.55, 0.35)
    const gamma = bypassed ? [0, 0, 0] : wheelToRgbOffset(grade.gamma, 0.75, 0.6)
    const gain = bypassed ? [0, 0, 0] : wheelToRgbOffset(grade.gain, 0.75, 0.6)
    const offset = bypassed ? [0, 0, 0] : wheelToRgbOffset(grade.offset ?? neutralWheel(), 0.45, 0.35)

    const hSat = (grade.hueVsSat ?? defaultHueBands()).map((v) => v / 100)
    const hHue = (grade.hueVsHue ?? defaultHueBands()).map((v) => v / 100)

    gl.uniform1i(this.loc['u_video'], 0)
    gl.uniform1i(this.loc['u_lut'], 1)
    gl.uniform1i(this.loc['u_curves'], 2)
    gl.uniform1f(this.loc['u_exposure'], grade.exposure)
    gl.uniform1f(this.loc['u_contrast'], grade.contrast / 100)
    gl.uniform1f(this.loc['u_highlights'], (grade.highlights ?? 0) / 100)
    gl.uniform1f(this.loc['u_shadows'], (grade.shadows ?? 0) / 100)
    gl.uniform1f(this.loc['u_temperature'], grade.temperature / 100)
    gl.uniform1f(this.loc['u_tint'], grade.tint / 100)
    gl.uniform1f(this.loc['u_vibrance'], (grade.vibrance ?? 0) / 100)
    gl.uniform1f(this.loc['u_saturation'], grade.saturation / 100)
    gl.uniform1f(this.loc['u_vignette'], (grade.vignette ?? 0) / 100)
    gl.uniform1f(this.loc['u_filmGrain'], (grade.filmGrain ?? 0) / 100)
    gl.uniform1f(this.loc['u_time'], (performance.now() % 10000) / 1000)
    gl.uniform3f(this.loc['u_lift'], lift[0], lift[1], lift[2])
    gl.uniform3f(this.loc['u_gamma'], gamma[0], gamma[1], gamma[2])
    gl.uniform3f(this.loc['u_gain'], gain[0], gain[1], gain[2])
    gl.uniform3f(this.loc['u_offset'], offset[0], offset[1], offset[2])
    gl.uniform1f(this.loc['u_hasCurves'], hasCurves ? 1 : 0)
    gl.uniform1f(this.loc['u_hasHueVs'], hasHueVs ? 1 : 0)
    gl.uniform1fv(this.loc['u_hueVsSat[0]'], new Float32Array(hSat))
    gl.uniform1fv(this.loc['u_hueVsHue[0]'], new Float32Array(hHue))
    gl.uniform1f(this.loc['u_hasLut'], lut && !bypassed ? 1 : 0)
    gl.uniform1f(this.loc['u_lutIntensity'], bypassed ? 0 : grade.lutIntensity / 100)
    gl.uniform1f(this.loc['u_lutSize'], lut?.size ?? 2)
    const dMin = lut?.domainMin ?? [0, 0, 0]
    const dMax = lut?.domainMax ?? [1, 1, 1]
    gl.uniform3f(this.loc['u_domainMin'], dMin[0], dMin[1], dMin[2])
    gl.uniform3f(this.loc['u_domainMax'], dMax[0], dMax[1], dMax[2])
    gl.uniform1f(this.loc['u_split'], split ? 1 : 0)
    gl.uniform1f(this.loc['u_wipe'], wipePercent / 100)
    gl.uniform1f(this.loc['u_profile'], cameraProfileIndex(grade.cameraProfile))
    gl.uniform1f(this.loc['u_halation'], (grade.halation ?? 0) / 100)
    gl.uniform1f(this.loc['u_mist'], (grade.mist ?? 0) / 100)
    gl.uniform1f(this.loc['u_falseColor'], falseColor ? 1 : 0)
    gl.uniform2f(this.loc['u_texel'], 1 / canvas.width, 1 / canvas.height)

    // NoirFilm uniformları
    const nf = grade.noirFilm
    const nfInt = (nf?.lookIntensity ?? 100) / 100
    const emu = nf?.filmEmulation
    const fmtNum = emu?.format === '8mm' ? 2 : emu?.format === '16mm' ? 1 : 0
    const hiTint = hexToRgb01(emu?.highlightTint ?? '#FFF8EE')
    const shTint = hexToRgb01(emu?.shadowTint ?? '#0D141C')
    const hal = nf?.lightEffects?.halation
    const halCol = hexToRgb01(hal?.color ?? '#FF4B1F')
    const blm = nf?.lightEffects?.bloom
    const dif = nf?.lightEffects?.diffusion
    const mst = nf?.lightEffects?.mist
    const tex = nf?.texture
    const grainActive = Boolean(tex?.enabled && (!isPlaying || tex?.playbackPreview !== false))
    const cmpVal =
      compareMode === 'v-wipe'
        ? 1
        : compareMode === 'h-wipe'
          ? 2
          : compareMode === 'side-by-side'
            ? 3
            : compareMode === 'original'
              ? 4
              : 0

    gl.uniform1f(this.loc['u_nfIntensity'], nfInt)
    gl.uniform1f(this.loc['u_nfEmuEnabled'], emu?.enabled ? 1 : 0)
    gl.uniform1f(this.loc['u_nfEmuFormat'], fmtNum)
    gl.uniform4f(
      this.loc['u_nfEmu1'],
      (emu?.contrast ?? 0) / 100,
      (emu?.highlightRolloff ?? 35) / 100,
      (emu?.shadowResponse ?? 0) / 100,
      (emu?.saturation ?? 100) / 100
    )
    gl.uniform4f(
      this.loc['u_nfEmu2'],
      (emu?.colorDensity ?? 0) / 100,
      (emu?.temperature ?? 0) / 100,
      (emu?.filmResponse ?? 0) / 100,
      0
    )
    gl.uniform3f(this.loc['u_nfEmuHiTint'], hiTint[0], hiTint[1], hiTint[2])
    gl.uniform3f(this.loc['u_nfEmuShTint'], shTint[0], shTint[1], shTint[2])

    gl.uniform4f(
      this.loc['u_nfHalation'],
      hal?.enabled ? (hal.intensity ?? 0) / 100 : 0,
      (hal?.threshold ?? 62) / 100,
      (hal?.radius ?? 45) / 100,
      (hal?.spread ?? 50) / 100
    )
    gl.uniform3f(this.loc['u_nfHalationColor'], halCol[0], halCol[1], halCol[2])
    gl.uniform1f(this.loc['u_nfHalationBlend'], (hal?.blend ?? 65) / 100)

    gl.uniform4f(
      this.loc['u_nfBloom'],
      blm?.enabled ? (blm.intensity ?? 0) / 100 : 0,
      (blm?.threshold ?? 65) / 100,
      (blm?.radius ?? 50) / 100,
      (blm?.softness ?? 55) / 100
    )
    gl.uniform1f(this.loc['u_nfBloomHi'], (blm?.highlightStrength ?? 60) / 100)

    gl.uniform4f(
      this.loc['u_nfDiffusion'],
      dif?.enabled ? (dif.strength ?? 0) / 100 : 0,
      (dif?.highlightDiffusion ?? 55) / 100,
      (dif?.softness ?? 50) / 100,
      (dif?.contrastPreservation ?? 70) / 100
    )

    gl.uniform4f(
      this.loc['u_nfMist'],
      mst?.enabled ? (mst.intensity ?? 0) / 100 : 0,
      (mst?.highlightSpread ?? 55) / 100,
      (mst?.atmosphericSoftness ?? 50) / 100,
      (mst?.contrastReduction ?? 25) / 100
    )

    gl.uniform4f(
      this.loc['u_nfGrain1'],
      grainActive ? 1 : 0,
      (tex?.amount ?? 0) / 100,
      (tex?.size ?? 38) / 100,
      (tex?.strength ?? 45) / 100
    )
    gl.uniform4f(
      this.loc['u_nfGrain2'],
      (tex?.softness ?? 35) / 100,
      (tex?.distribution ?? 50) / 100,
      (tex?.luminanceGrain ?? 75) / 100,
      (tex?.colorGrain ?? 25) / 100
    )
    const ck = nf?.chromaKey
    const ckCol = hexToRgb01(ck?.keyColor ?? '#00B140')
    const ckBg = hexToRgb01(ck?.bgColor ?? '#0B0D12')
    gl.uniform4f(
      this.loc['u_ckParams'],
      ck?.enabled ? 1 : 0,
      (ck?.tolerance ?? 32) / 100,
      (ck?.edgeSoftness ?? 18) / 100,
      (ck?.spillSuppression ?? 45) / 100
    )
    gl.uniform3f(this.loc['u_ckColor'], ckCol[0], ckCol[1], ckCol[2])
    gl.uniform3f(this.loc['u_ckBgColor'], ckBg[0], ckBg[1], ckBg[2])
    gl.uniform2f(
      this.loc['u_ckModes'],
      ck?.mattePreview ? 1 : 0,
      (ck?.opacity ?? 100) / 100
    )

    const analog = grade.analog ?? defaultAnalogFilm()
    const useStillCompare = this.hasStill && cmpVal > 0.5 && cmpVal < 3.5
    const usePostPass = isAnalogFilmActive(analog) || useStillCompare

    // NoirFilm Optik Modülleri (0 olan modülün pası tamamen atlanır; false color aktifken optik pas çalışmaz)
    const optics = resolveNoirOpticsPlan(nf)
    const bleachOn = optics.bleachOn && !falseColor
    const opticsPassOn = optics.needsPass && !falseColor
    gl.uniform2f(this.loc['u_bleach'], bleachOn ? optics.bleach : 0, optics.bleachContrast)
    gl.uniform1f(this.loc['u_optHandoff'], opticsPassOn ? 1 : 0)

    // Hazır üst video/görsel katmanlarını (V2, V3...) süz
    const readyOverlays: Array<WebGLOverlayLayerInput & { srcW: number; srcH: number }> = []
    for (const ov of overlays) {
      if (ov.opacity <= 0.001) continue
      const ovSrc = ov.source
      const isOvVid = 'videoWidth' in ovSrc
      const ow = isOvVid ? ovSrc.videoWidth : ovSrc.naturalWidth
      const oh = isOvVid ? ovSrc.videoHeight : ovSrc.naturalHeight
      const ovReady = isOvVid ? ovSrc.readyState >= 2 : ovSrc.complete
      if (ovReady && ow > 0 && oh > 0) {
        readyOverlays.push({ ...ov, srcW: ow, srcH: oh })
      }
    }
    const hasOverlays = readyOverlays.length > 0 && !falseColor
    if (hasOverlays) {
      this.ensurePostFbos(canvas.width, canvas.height)
    }

    if (!usePostPass && !opticsPassOn) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, hasOverlays ? this.fboCompA : null)
      gl.uniform1f(this.loc['u_finalDither'], hasOverlays ? 0 : 1)
      gl.uniform1f(this.loc['u_compareMode'], cmpVal)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      if (hasOverlays) {
        this.compositeOverlays(readyOverlays, canvas.width, canvas.height)
      }
      return true
    }

    // Pass 1: Renk derecelendirme + LUT + LGG + Bleach Bypass -> texGrade (RGBA16F FBO, dither kapalı)
    this.ensurePostFbos(canvas.width, canvas.height)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboGrade)
    gl.uniform1f(this.loc['u_finalDither'], 0)
    gl.uniform1f(this.loc['u_compareMode'], useStillCompare ? 0 : cmpVal)
    gl.drawArrays(gl.TRIANGLES, 0, 6)

    // Pass 1b: Optik pas zinciri (Anamorphic Streak -> Lens Edge Softness -> Film Grain)
    let gradeSrc: WebGLTexture | null = this.texGrade
    if (opticsPassOn) {
      if (optics.anamorphicOn) {
        // Sigma(px) ≈ 5.3 * stride (iki geçişli 9-tap: stride s ve 2.6 s). Çizgi uzunluğu genişliğin %1.5–18.5'i.
        const sigmaPx = canvas.width * (0.015 + 0.17 * optics.anamorphicLength)
        const s1 = Math.max(1, sigmaPx / 5.3)
        const s2 = s1 * 2.6
        gl.useProgram(this.blurProg)
        gl.uniform1i(this.blurLoc['u_tex'], 0)
        // Streak A1: eşik üstü parlak alanlar + geniş yatay blur -> texFxA
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboFxA)
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, this.texGrade)
        gl.uniform2f(this.blurLoc['u_texelDir'], s1 / canvas.width, 0)
        gl.uniform1f(this.blurLoc['u_extract'], 1)
        gl.uniform1f(this.blurLoc['u_threshold'], optics.anamorphicThreshold)
        gl.drawArrays(gl.TRIANGLES, 0, 6)
        // Streak A2: ikinci geniş yatay blur -> texFxB
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboFxB)
        gl.bindTexture(gl.TEXTURE_2D, this.texFxA)
        gl.uniform2f(this.blurLoc['u_texelDir'], s2 / canvas.width, 0)
        gl.uniform1f(this.blurLoc['u_extract'], 0)
        gl.drawArrays(gl.TRIANGLES, 0, 6)
      }

      gl.useProgram(this.opticsProg)
      gl.bindFramebuffer(
        gl.FRAMEBUFFER,
        usePostPass ? this.fboOptics : hasOverlays ? this.fboCompA : null
      )
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.texGrade)
      gl.uniform1i(this.opticsLoc['u_src'], 0)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, optics.anamorphicOn ? this.texFxB : this.texGrade)
      gl.uniform1i(this.opticsLoc['u_streak'], 1)
      gl.uniform2f(this.opticsLoc['u_res'], canvas.width, canvas.height)
      gl.uniform1f(this.opticsLoc['u_time'], (performance.now() % 10000) / 1000)
      gl.uniform1f(this.opticsLoc['u_anaOn'], optics.anamorphicOn ? 1 : 0)
      gl.uniform1f(this.opticsLoc['u_anaIntensity'], optics.anamorphicIntensity)
      gl.uniform3f(
        this.opticsLoc['u_anaTint'],
        optics.anamorphicTint[0],
        optics.anamorphicTint[1],
        optics.anamorphicTint[2]
      )
      gl.uniform1f(this.opticsLoc['u_lensSoft'], optics.lensOn ? optics.lensSoftness : 0)
      gl.uniform1f(this.opticsLoc['u_lensRadius'], optics.lensSharpRadius)
      gl.uniform1f(this.opticsLoc['u_filmGrain'], (grade.filmGrain ?? 0) / 100)
      gl.uniform1f(this.opticsLoc['u_nfIntensity'], nfInt)
      gl.uniform4f(
        this.opticsLoc['u_nfGrain1'],
        grainActive ? 1 : 0,
        (tex?.amount ?? 0) / 100,
        (tex?.size ?? 38) / 100,
        (tex?.strength ?? 45) / 100
      )
      gl.uniform4f(
        this.opticsLoc['u_nfGrain2'],
        (tex?.softness ?? 35) / 100,
        (tex?.distribution ?? 50) / 100,
        (tex?.luminanceGrain ?? 75) / 100,
        (tex?.colorGrain ?? 25) / 100
      )
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      gl.activeTexture(gl.TEXTURE0)
      if (!usePostPass) {
        if (hasOverlays) {
          this.compositeOverlays(readyOverlays, canvas.width, canvas.height)
        }
        return true
      }
      gradeSrc = this.texOptics
    }

    const halOn = isAnalogHalationActive(analog)
    const hp = analogHalationParams(analog)
    if (halOn) {
      const stepPx = Math.max(1, canvas.height * hp.sigmaFrac * 0.45)
      gl.useProgram(this.blurProg)
      // Pass 2a: Eşik üstü parlak alanlar + Yatay Gauss Blur -> texBlurH
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBlurH)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, gradeSrc)
      gl.uniform1i(this.blurLoc['u_tex'], 0)
      gl.uniform2f(this.blurLoc['u_texelDir'], stepPx / canvas.width, 0)
      gl.uniform1f(this.blurLoc['u_extract'], 1)
      gl.uniform1f(this.blurLoc['u_threshold'], hp.threshold)
      gl.drawArrays(gl.TRIANGLES, 0, 6)

      // Pass 2b: Dikey Gauss Blur -> texBlurV
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboBlurV)
      gl.bindTexture(gl.TEXTURE_2D, this.texBlurH)
      gl.uniform2f(this.blurLoc['u_texelDir'], 0, stepPx / canvas.height)
      gl.uniform1f(this.blurLoc['u_extract'], 0)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
    }

    // Pass 3: Halation screen + Luminance-Aware Film Grain + Still Wipe -> Ekran (veya V2/V3 kompozitör tabanı)
    gl.bindFramebuffer(gl.FRAMEBUFFER, hasOverlays ? this.fboCompA : null)
    gl.useProgram(this.postProg)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, gradeSrc)
    gl.uniform1i(this.postLoc['u_gradeTex'], 0)

    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, halOn ? this.texBlurV : gradeSrc)
    gl.uniform1i(this.postLoc['u_halTex'], 1)

    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, useStillCompare ? this.stillTex : gradeSrc)
    gl.uniform1i(this.postLoc['u_stillTex'], 2)

    const gp = analogGrainParams(analog)
    const grainOn = isAnalogGrainActive(analog)
    gl.uniform1f(this.postLoc['u_halActive'], halOn ? 1 : 0)
    gl.uniform1f(this.postLoc['u_halIntensity'], hp.opacity)
    gl.uniform3f(
      this.postLoc['u_halTint'],
      HALATION_TINT[0] * HALATION_GAIN,
      HALATION_TINT[1] * HALATION_GAIN,
      HALATION_TINT[2] * HALATION_GAIN
    )
    gl.uniform1f(this.postLoc['u_grainActive'], grainOn ? 1 : 0)
    gl.uniform1f(this.postLoc['u_grainAmp'], gp.amplitude)
    gl.uniform1f(this.postLoc['u_grainCell'], Math.max(1, gp.cellPx1080 * (canvas.height / 1080)))
    gl.uniform1f(this.postLoc['u_grainRoughness'], gp.roughness)
    gl.uniform2f(this.postLoc['u_res'], canvas.width, canvas.height)
    gl.uniform1f(this.postLoc['u_time'], (performance.now() % 10000) / 1000)
    gl.uniform1f(this.postLoc['u_hasStill'], useStillCompare ? 1 : 0)
    gl.uniform1f(this.postLoc['u_compareMode'], cmpVal)
    gl.uniform1f(this.postLoc['u_wipe'], wipePercent / 100)
    gl.drawArrays(gl.TRIANGLES, 0, 6)
    if (hasOverlays) {
      this.compositeOverlays(readyOverlays, canvas.width, canvas.height)
    }
    return true
  }

  /**
   * Üst video/görsel kanallarını (V2, V3...) V1 çıktısı (texCompA) üzerine
   * Blend Mode (Normal/Screen/Multiply/Overlay/Add/Darken/Lighten),
   * Transform (Scale/Pos/Rotation/Opacity) ve Chroma Key ile GPU üzerinde birleştirir.
   */
  private compositeOverlays(
    overlays: Array<WebGLOverlayLayerInput & { srcW: number; srcH: number }>,
    baseW: number,
    baseH: number
  ): void {
    const gl = this.gl
    gl.useProgram(this.compProg)
    gl.uniform2f(this.compLoc['u_baseRes'], baseW, baseH)
    gl.uniform1i(this.compLoc['u_baseTex'], 0)
    gl.uniform1i(this.compLoc['u_ovTex'], 1)

    let currentBaseTex = this.texCompA!
    for (let i = 0; i < overlays.length; i++) {
      const ov = overlays[i]
      const isLast = i === overlays.length - 1
      const targetFbo = isLast ? null : currentBaseTex === this.texCompA ? this.fboCompB : this.fboCompA
      const nextBaseTex = currentBaseTex === this.texCompA ? this.texCompB! : this.texCompA!

      // Üst katman dokusunu yükle
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, this.overlayTex)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, ov.source)

      // Taban dokusunu bağla
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, currentBaseTex)

      gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo)
      gl.uniform2f(this.compLoc['u_ovRes'], ov.srcW, ov.srcH)
      gl.uniform2f(this.compLoc['u_pos'], ov.posX / 100, ov.posY / 100)
      gl.uniform1f(this.compLoc['u_scale'], Math.max(0.05, ov.scale))
      gl.uniform1f(this.compLoc['u_rotRad'], (ov.rotationDeg * Math.PI) / 180)
      gl.uniform1f(this.compLoc['u_opacity'], Math.max(0, Math.min(1, ov.opacity)))
      gl.uniform1i(this.compLoc['u_blendMode'], blendModeToIndex(ov.blendMode))

      const ck = ov.chromaKey
      const ckCol = hexToRgb01(ck?.keyColor ?? '#00B140')
      gl.uniform4f(
        this.compLoc['u_ckParams'],
        ck?.enabled ? 1 : 0,
        (ck?.tolerance ?? 32) / 100,
        (ck?.edgeSoftness ?? 18) / 100,
        (ck?.spillSuppression ?? 45) / 100
      )
      gl.uniform3f(this.compLoc['u_ckColor'], ckCol[0], ckCol[1], ckCol[2])
      gl.uniform1f(this.compLoc['u_finalDither'], isLast ? 1 : 0)

      gl.drawArrays(gl.TRIANGLES, 0, 6)
      currentBaseTex = nextBaseTex
    }
    gl.activeTexture(gl.TEXTURE0)
  }

  dispose(): void {
    const gl = this.gl
    this.disposePostFbos()
    this.clearStill()
    gl.deleteTexture(this.videoTex)
    gl.deleteTexture(this.overlayTex)
    gl.deleteTexture(this.lutTex)
    gl.deleteTexture(this.curveTex)
    gl.deleteBuffer(this.vbo)
    gl.deleteVertexArray(this.vao)
    gl.deleteProgram(this.program)
    gl.deleteProgram(this.fxProg)
    gl.deleteProgram(this.blurProg)
    gl.deleteProgram(this.postProg)
    gl.deleteProgram(this.compProg)
    gl.deleteProgram(this.opticsProg)
  }
}
