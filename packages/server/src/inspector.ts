import { z } from '@koma/protocol'

// Optional, display-only vocabulary carried by the verified application entry.
export const inspectorStyle = z.object({
  title: z.string().optional(),
  stream: z.object({
    actions: z.array(z.string()),
    settlement: z.object({submit:z.string(), confirm:z.string(), localSubmit:z.string().optional(), legacyQuotePrefix:z.string().min(1).optional()}).optional(),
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
        recapTool: z.string().optional(),
        entryAction: z.string().optional(),
        reroll: z.boolean().optional(),
      }),
    )
    .default({}),
  presets: z
    .record(z.string(), z.object({ label: z.string(), uiDensity: z.enum(['compact', 'stage']) }))
    .default({}),
})
export type InspectorStyle = z.output<typeof inspectorStyle>
