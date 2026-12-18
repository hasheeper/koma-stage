import { expect, it } from 'vitest'
import { presentRecaps, projectRecapText } from '../packages/server/src/recap-display'

const signal = new AbortController().signal

it('uses plain field text for Prompt-Only rules and keeps the original if display regex fails', async () => {
  const recap = {title:'标题',episodes:[],overview:'证人留住了回声。'}
  const rules = [{id:'mask',stage:'Prompt-Only' as const,pattern:'证人',flags:'u',replacement:'她'}]
  expect(await projectRecapText([recap.overview],rules,'Prompt-Only',signal)).toEqual(['她留住了回声。'])
  const [floor] = await presentRecaps([{presentation:{recap}}],async () => ({
    rules:[{id:'bad',stage:'Display-Only',pattern:'[',flags:'u',replacement:''}],
  }),signal)
  expect(floor.presentation.recapRuleError).toBeTruthy()
  expect(floor.presentation.recapView).toBeUndefined()
  expect(floor.presentation.recap).toEqual(recap)
})
