// Run after packaging, before uploading. Errors identify the check, never the matched text.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { extractFile, listPackage } from '@electron/asar'

const sensitive =
  /(?:ntn_|secret_)[A-Za-z0-9_-]{12,}|["']encryptedToken["']\s*:\s*["'][A-Za-z0-9+/=]{16,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/
const localFile = /(?:^|\/)(?:\.env(?:\..*)?|\.npmrc|\.git|config\.json|.*\.(?:pem|p12|pfx|key))$/i
const addon = 'resources/native/window_shape.node'
const license = 'resources/LiquidLensDemo-LICENSE.txt'
const version = JSON.parse(readFileSync('package.json', 'utf8')).version

function checkBytes(path) {
  const bytes = readFileSync(path)
  assert(!sensitive.test(bytes.toString('latin1')), 'Credential-like content in release package')
}

for (const folder of ['mac', 'mac-arm64']) {
  const resources = join('dist', folder, 'Nopin.app', 'Contents', 'Resources')
  const archive = join(resources, 'app.asar')
  const unpacked = archive + '.unpacked'
  const entries = listPackage(archive).map((entry) => entry.replace(/^\//, ''))
  for (const required of [
    'out/main/index.js',
    'out/preload/index.js',
    'out/renderer/index.html',
    addon,
    license
  ]) {
    assert(entries.includes(required), 'Missing release file: ' + required)
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry.startsWith('node_modules/')) continue
    assert(!localFile.test(entry), 'Local configuration in release package')
    assert(
      ['out', 'resources', 'resources/native', addon, license, 'package.json'].includes(entry) ||
        /^out\/(main|preload|renderer)(\/|$)/.test(entry),
      'Unexpected project file in release package'
    )
  }
  assert.equal(JSON.parse(extractFile(archive, 'package.json').toString()).version, version)
  assert(statSync(join(unpacked, addon)).isFile(), 'Missing native module')
  checkBytes(archive)
  for (const file of readdirSync(unpacked, { recursive: true })) {
    if (!statSync(join(unpacked, file)).isFile()) continue
    assert(!localFile.test(file), 'Local configuration in unpacked resources')
    checkBytes(join(unpacked, file))
  }
  console.log(folder + ' release content checks passed')
}
