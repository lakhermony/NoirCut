import { writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { bakeColorGradeToCube, isNeutralGrade, type ColorGrade } from '../../shared/color'
import type { Lut3D } from '../../shared/lut'

/**
 * FFmpeg `lut3d=file='...'` filtresi için platform bağımsız yol kaçışı.
 * Windows sürücü harflerindeki `:` ve `\` karakterlerini güvenle kaçırır.
 */
export function escapeFfmpegLutPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
}

export function bakeGradeLut(opts: {
  grade: ColorGrade
  lut: Lut3D | null
  outDir?: string
  fileName?: string
}): { cubePath: string | null; filterStr: string | null } {
  const { grade, lut, outDir, fileName } = opts
  const lutEffective = lut && grade.lutIntensity > 0.001 ? lut : null
  if (grade.primaryBypass || (isNeutralGrade(grade) && !lutEffective)) {
    return { cubePath: null, filterStr: null }
  }

  const targetSize = lutEffective && lutEffective.size >= 65 ? 65 : 33
  const gradeForBake = lutEffective ? { ...grade, lutId: lutEffective.id } : grade
  const customLuts = lutEffective ? { [lutEffective.id]: lutEffective } : undefined
  const cubeText = bakeColorGradeToCube(gradeForBake, customLuts, targetSize)
  const dir = outDir ?? tmpdir()
  const name =
    fileName ?? `noircut-grade-${process.pid}-${Date.now().toString(36)}.cube`
  const cubePath = join(dir, name)
  writeFileSync(cubePath, cubeText, 'utf-8')
  const filterStr = `lut3d=file='${escapeFfmpegLutPath(cubePath)}':interp=trilinear`
  return { cubePath, filterStr }
}
