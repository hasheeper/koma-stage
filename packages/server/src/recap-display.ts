import { presetRule, z, type PresetRule, type Recap } from '@koma/protocol'
import { applyPresetRules } from './preset-rules'

const config = z.object({ rules: presetRule.array() })

export function projectRecapText(texts: string[], rules: PresetRule[], stage: PresetRule['stage'], signal: AbortSignal) {
  return applyPresetRules(texts, rules, stage, signal)
}

export async function presentRecaps<T extends {presentation:{recap?: Recap}}>(rows: T[], load: (() => Promise<unknown>) | undefined, signal: AbortSignal) {
  const projected: (T & {presentation:{recapView?: Recap; recapRuleError?: string}})[] = rows.map(row => ({...row,presentation:{...row.presentation}}))
  const ready = projected.filter(row=>row.presentation.recap)
  if (!ready.length || !load) return projected
  try {
    const {rules} = config.parse(await load())
    if (!rules.some(rule=>rule.stage==='Display-Only')) return projected
    // Rewrite prose in one worker call. IDs, anchors and tool evidence never enter it.
    const fields = ready.flatMap(({presentation})=>{
      const recap = structuredClone(presentation.recap!)
      presentation.recapView = recap
      return [recap, ...recap.episodes.flatMap(episode=>[episode,...episode.deltas])]
        .flatMap(item=>Object.keys(item).flatMap(key=>{
          if (!['overview','summary','highlight','value'].includes(key)) return []
          const field = item as Record<string,unknown>
          return typeof field[key] === 'string' ? [{field,key,text:field[key]}] : []
        }))
    })
    const display = await projectRecapText(fields.map(field=>field.text),rules,'Display-Only',signal)
    for (const [index,{field,key}] of fields.entries()) field[key] = display[index]
  } catch (error) {
    signal.throwIfAborted()
    for (const {presentation} of ready) {
      presentation.recapView = undefined
      presentation.recapRuleError = error instanceof Error ? error.message : String(error)
    }
  }
  return projected
}
