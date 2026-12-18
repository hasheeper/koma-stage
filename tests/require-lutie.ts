import {existsSync} from 'node:fs'
import {resolve} from 'node:path'

const pack=resolve(process.env.LUTIE_ROOT ?? '../project-lutie','dist-koma/lutie.koma-app/manifest.json')
if (!existsSync(pack)) throw Error('Lutie 联调需要先在 project-lutie 执行 npm run build，或用 LUTIE_ROOT 指向已构建的作品仓。独立验收请运行 pnpm test:core。')
