import { createHash } from 'crypto'
import { createReadStream } from 'fs'

export const WHISPER_CLI_RELEASE_TAG = 'b5907'

export const WHISPER_CLI_SHA256 = {
  'whisper-bin-ubuntu-x64.tar.gz':
    'a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd',
  'whisper-bin-x64.zip':
    'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b'
} as const

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const rs = createReadStream(filePath)
    rs.on('data', (chunk) => hash.update(chunk))
    rs.on('error', reject)
    rs.on('end', () => resolve(hash.digest('hex')))
  })
}

export async function verifyFileSha256(
  filePath: string,
  expectedSha256: string
): Promise<{ ok: boolean; actual: string; expected: string }> {
  const expected = expectedSha256.trim().toLowerCase()
  const actual = (await computeFileSha256(filePath)).toLowerCase()
  return {
    ok: expected.length === 64 && actual === expected,
    actual,
    expected
  }
}
