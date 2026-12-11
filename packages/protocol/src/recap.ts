import { z } from 'zod'

export const recapDelta = z.object({ label: z.string().min(1), value: z.string().min(1) })
export const recapEpisode = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  startTurn: z.int().positive(),
  endTurn: z.int().positive(),
  summary: z.string(),
  highlight: z.string().optional(),
  deltas: recapDelta.array(),
})
export const recap = z.object({
  title: z.string().min(1),
  overview: z.string().optional(),
  episodes: recapEpisode.array(),
})
export type Recap = z.infer<typeof recap>
export type RecapEpisode = z.infer<typeof recapEpisode>
