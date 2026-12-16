import {
  identity, surfaceActivity, type ExecutionEvent, type PublicActivitySpec, type SurfaceActivity,
} from '@koma/protocol'

type Step = { key: string; stepId: number }
type Flight = {
  preparation?: Step | 'done'
  tools: Map<string, Step>
}

// Pair calls by execution, including across SSE reconnects. Neither the journal payload nor provider
// identifiers are part of the public wire format.
export function activityProjector(spec: PublicActivitySpec) {
  const actions = new Set(spec.actions)
  const names = new Map(Object.entries(spec.tools ?? {}))
  const flights = new Map<string, Flight>()

  return (event: ExecutionEvent): SurfaceActivity | undefined => {
    const { executionId, clientRequestId, seq, kind, data } = event
    if (kind === 'done' || kind === 'cancelled' || kind === 'failed') {
      flights.delete(executionId)
      return
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return
    if (kind === 'running') {
      if (typeof data.action === 'string' && actions.has(data.action) && !clientRequestId.startsWith('background/')) {
        flights.set(executionId, { tools: new Map() })
      }
      return
    }
    const flight = flights.get(executionId)
    if (!flight) return

    function publish(step: Step, phase: SurfaceActivity['phase']) {
      return surfaceActivity.parse({
        ...identity.parse(event), type: 'ui.surface.activity', executionId, clientRequestId,
        seq, stepId: step.stepId, key: step.key, phase,
      })
    }

    // Repeated transport attempts and later GM rounds share a single preparation row.
    if (spec.agent && data.role === 'gm') {
      if (kind === 'model_start' && !flight.preparation) {
        flight.preparation = { key: spec.agent, stepId: seq }
        return publish(flight.preparation, 'start')
      }
      if (kind === 'model_response' && flight.preparation && flight.preparation !== 'done') {
        const step = flight.preparation
        flight.preparation = 'done'
        return publish(step, 'complete')
      }
    }
    const id = data.toolCallId
    if (typeof id !== 'string') return
    if (kind === 'tool_call') {
      const key = typeof data.name === 'string' && names.get(data.name)
      if (!key) return
      const step = { key, stepId: seq }
      flight.tools.set(id, step)
      return publish(step, 'start')
    }
    const step = flight.tools.get(id)
    if (!step) return
    if (kind === 'writer_result') return publish(step, 'response')
    if (kind === 'tool_result' || kind === 'tool_error') flight.tools.delete(id)
    if (kind === 'tool_result') return publish(step, 'complete')
  }
}
