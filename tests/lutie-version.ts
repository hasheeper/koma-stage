import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
export const lutieVersion: string = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version
