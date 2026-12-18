import { z, type KomaApp } from '@koma/protocol'

// Optional, display-only vocabulary carried by the verified application entry.
export const inspectorStyle = z.object({
  title: z.string().optional(),
  stream: z.object({
    actions: z.array(z.string()),
    recapRulesFile: z.string().optional(),
  }).optional(),
  speakers: z.record(z.string(), z.string()).default({}),
  tools: z.record(z.string(), z.string()).default({}),
  actions: z
    .record(
      z.string(),
      z.object({
        label: z.string(),
        featured: z.boolean().optional(),
        summary: z.boolean().optional(),
      }),
    )
    .default({}),
  presets: z
    .record(z.string(), z.object({ label: z.string(), uiDensity: z.enum(['compact', 'stage']) }))
    .default({}),
})
export type InspectorStyle = z.output<typeof inspectorStyle>

export function inspectorConfig<S>(style:InspectorStyle, app:KomaApp<S>) {
  return {...style,execution:{
    policies:app.actionPolicies ?? {},
    settlement:app.settlement,
    stateOnlyActions:app.stateOnlyActions ?? [],
  }}
}
