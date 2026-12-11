import { it, expect } from 'vitest'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hash } from './database'
import { inside, loadApp } from './app-package'
it('checks the chosen entry bytes before importing any extension', async () => {
  const root = await mkdtemp(join(tmpdir(), 'koma-package-'))
  try {
    await mkdir(join(root, 'server'))
    await writeFile(join(root, 'server/index.mjs'), 'throw Error("must not load")')
    await writeFile(
      join(root, 'manifest.json'),
      JSON.stringify({
        appId: 'fixture',
        release: '1',
        protocolVersion: 1,
        viewSchemaVersion: 1,
        entries: { surface: 'index.html', server: { path: 'server/index.mjs', sha256: '0'.repeat(64) } },
      }),
    )
    await expect(loadApp(root)).rejects.toThrow('完整性')
    const entry='throw Error("must not load")'
    await writeFile(join(root,'helper.js'),'changed')
    await writeFile(join(root,'manifest.json'),JSON.stringify({appId:'fixture',release:'2',protocolVersion:1,viewSchemaVersion:1,
      entries:{surface:'index.html',server:{path:'server/index.mjs',sha256:hash(entry)},shared:{'helper.js':hash('expected')}}}))
    await expect(loadApp(root)).rejects.toThrow('共享模块完整性')
    await expect(inside(root, '..')).rejects.toThrow('outside')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
