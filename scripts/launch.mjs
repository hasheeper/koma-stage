import { resolve } from 'node:path'
import { launch } from '../packages/server/dist/launcher.js'

try {
  await launch(resolve(import.meta.dirname, '../..'))
} catch (error) {
  console.error('启动失败 ·', error.message)
  process.exitCode = 1
}
