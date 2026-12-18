import {sceneFacts, type KomaApp, type Json, type Outcome} from '@koma/protocol'

export function settlementKey<S>(app:KomaApp<S>, action:string, payload:Json) {
  if (app.settlementKey) return app.settlementKey(action,payload)
  if (payload && typeof payload==='object' && !Array.isArray(payload) && typeof payload.decisionId==='string')
    return payload.decisionId
}

export function validatePolicies<S>(app:KomaApp<S>) {
  if (app.sceneFactsVersion!==undefined && app.sceneFactsVersion!==1)
    throw Error('作品声明了不支持的场景事实版本')
  const silent = new Set(app.stateOnlyActions)
  if (app.floorActions?.some(action=>silent.has(action)))
    throw Error('同一动作不能同时预分配楼层和仅提交状态')
  const join = app.settlement
  if (!join) return
  const submits = [join.submit,...(join.localSubmit ? [join.localSubmit] : [])]
  if (new Set([...submits,join.confirm]).size!==submits.length+1 || !silent.has(join.confirm) ||
      submits.some(action=>!app.floorActions?.includes(action)))
    throw Error('汇合动作必须互异，提交方须预分配楼层，确认方仅提交状态')
}

export function commitFacts<S>(app:KomaApp<S>, before:S, outcome:Outcome<S>, action:string,
  payload:Json, floorId:string|null, sourceFloor?:string) {
  // Only older works can omit the contract entirely. Check transitions even on the first entry.
  if (outcome.facts===undefined && app.sceneFactsVersion===undefined) return
  const facts = sceneFacts.parse(outcome.facts===undefined ? {} : outcome.facts)
  const previous = app.activeZone?.(before)
  const next = app.activeZone?.(outcome.state)
  const zone = facts.zone
  if (zone) {
    const enter = zone.phase==='enter'
    const leave = zone.phase==='leave'
    if (!floorId || (enter ? previous || zone.zoneTurn!==0 || zone.zoneId!==floorId :
        !previous || previous.zoneId!==zone.zoneId || zone.zoneTurn!==previous.zoneTurn+1))
      throw Error('子区入场或轮次与当前检查点不符')
    if (leave ? next || !facts.closes : !next || next.zoneId!==zone.zoneId || next.zoneTurn!==zone.zoneTurn || facts.closes)
      throw Error('子区阶段与提交后状态不符')
    const decision = app.agent?.decision?.(outcome.state)
    if (leave && decision && decision!==facts.closes) throw Error('离场与待结算决定不符')
  } else if (facts.closes || previous?.zoneId!==next?.zoneId || previous?.zoneTurn!==next?.zoneTurn) {
    throw Error('缺少子区阶段与轮次')
  }
  const join = app.settlement
  const half = facts.settlement
  if (half) {
    const expected = half.side==='local' ? join?.localSubmit : join?.[half.side]
    if (action!==expected || half.decisionId!==settlementKey(app,action,payload) ||
        half.pending===!!outcome.sceneJoined || (half.side==='confirm' && half.pending===!!sourceFloor) ||
        (half.side==='local' && half.pending)) throw Error('汇合动作与决定或提交状态不符')
    const source = half.side==='confirm' ? sourceFloor : floorId
    if (half.sourceFloorId && half.sourceFloorId!==source) throw Error('汇合来源楼层不符')
    if (source) half.sourceFloorId = source
  } else if (outcome.sceneJoined || (join && (action===join.submit || action===join.confirm || action===join.localSubmit)))
    throw Error('缺少汇合凭据')
  return facts
}

// Older floor rows predate sceneFacts. Interpret their work-specific fields only here.
export function historicalFacts(input:Json, result:Record<string,Json>, turns:Json[]|undefined, requestId:string) {
  const id = input && typeof input==='object' && !Array.isArray(input) ? input.decisionId : undefined
  const closed = turns?.some(t=>t && typeof t==='object' && !Array.isArray(t) && t.mode==='close')
  return {
    decision:typeof id==='string' ? id : undefined,
    closes:typeof result.closingDecisionId==='string' ? result.closingDecisionId : closed ? requestId : undefined,
    pending:result.awaitingConfirmation===true,
  }
}
