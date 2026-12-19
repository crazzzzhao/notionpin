// Builds the macOS window-shape addon as one universal (arm64 + x64) Node-API binary.
// Node-API is ABI-stable, so the running Node's headers are enough; no Electron headers
// or downloads are needed. Other platforms skip the addon and keep native corners.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(appRoot, 'native/window-shape/window_shape.mm')
const output = join(appRoot, 'resources/native/window_shape.node')

if (process.platform !== 'darwin') {
  console.log('window-shape: skipped (macOS only)')
  process.exit(0)
}

const headers = join(dirname(dirname(process.execPath)), 'include/node')
if (!existsSync(join(headers, 'node_api.h'))) {
  console.error(`window-shape: Node-API headers not found in ${headers}`)
  process.exit(1)
}

mkdirSync(dirname(output), { recursive: true })
const result = spawnSync(
  'xcrun',
  [
    'clang++',
    '-ObjC++',
    '-fobjc-arc',
    '-std=c++17',
    '-O2',
    '-Wall',
    '-Werror',
    '-shared',
    '-Wl,-install_name,@rpath/window_shape.node',
    '-undefined',
    'dynamic_lookup',
    '-arch',
    'arm64',
    '-arch',
    'x86_64',
    '-mmacosx-version-min=13.0',
    '-DNAPI_VERSION=8',
    '-DNODE_GYP_MODULE_NAME=window_shape',
    `-I${headers}`,
    '-framework',
    'AppKit',
    '-framework',
    'QuartzCore',
    source,
    join(appRoot, 'native/window-shape/tab_lens.mm'),
    join(appRoot, 'native/window-shape/toast.mm'),
    join(appRoot, 'native/window-shape/task_panels.mm'),
    join(appRoot, 'native/window-shape/calendar.mm'),
    join(appRoot, 'native/window-shape/orb.mm'),
    join(appRoot, 'native/window-shape/settings.mm'),
    '-o',
    output
  ],
  { stdio: 'inherit' }
)
if (result.status !== 0) process.exit(result.status ?? 1)
console.log(`window-shape: built ${output}`)
