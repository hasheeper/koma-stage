import {configDefaults,defineConfig} from 'vitest/config'

// These journeys exercise the installed game, including its historic save formats.
const lutie = [
  'packages/server/src/{agent,model-routing,zone}.test.ts',
  'tests/{causality,ending,next-run,reader,recap-display,scene-recap,state-vfs,tides,working-memory}.test.ts',
]
export default defineConfig({
  test:{
    maxWorkers:2, minWorkers:1,
    projects:[
      {test:{name:'core',exclude:[...configDefaults.exclude,...lutie]}},
      {test:{name:'lutie',include:lutie,setupFiles:['tests/require-lutie.ts']}},
    ],
  },
})
