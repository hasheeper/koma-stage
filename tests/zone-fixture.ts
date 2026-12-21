import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import type { Json } from '../packages/protocol/src/index'
import { loadApp } from '../packages/server/src/app-package'
import { database } from '../packages/server/src/database'
import { Ledger } from '../packages/server/src/ledger'
import { currentTask, mockModels, response } from '../packages/server/src/model-fixture.test-support'

export const windowLine = '听听看，窗上的雨和杯沿是不是一个声音？'
export const windowNote = '窗上有雨。露缇可以用指尖轻叩杯沿，听两种声音的间隔。'
export const forkLine = '把灯挪近，看看手心。'
const choices = '<choices>[{"label":"再听一会","hint":"留意窗边的声音"}]</choices>'
export const adopted = '<beat speaker="inner"><text>她把勺子放回碟边，等那一点颤音散尽。</text></beat>\n' +
  '<beat speaker="lutie"><text>杯子只响了一下。雨还在响。</text><cue expr="curious" body="peek"/></beat>\n' + choices
export const prefill='<planning>\n'
const continuation='杯与雨的声音。</planning>\n'
export const initialDraft = '  <planning>'+continuation+adopted.replace('</beat>','')
const opening = '<beat speaker="inner"><text>浅杯里的光停在桌边。露缇伸手，在那圈亮纹前面搭了一扇小门。</text></beat>\n' +
  '<beat speaker="lutie"><text>你把杯子往前推一点。它会从这里过去吗？</text><cue expr="curious"/></beat>\n' + choices
const ask = (toolName:string,args:unknown)=>response([{type:'tool-call',toolName,toolCallId:randomUUID(),input:JSON.stringify(args)}])
export const sceneProposal = {
  title:'杯底的光与窗上的雨', overview:'露缇从杯中的亮纹听到了窗上的雨。',
  gmNote:'她把杯子留在窗边。', focusStar:'尚未点亮的回声',
  episodes:[
    {id:'cup',title:'杯底的光',startTurn:1,endTurn:1,summary:'她伸手遮住亮纹，试着看清光从哪里来。',
      reinforce:['光'],highlight:'你把杯子往前推一点。它会从这里过去吗？',deltas:[{label:'稳固认知',value:'光'}]},
    {id:'rain',title:'窗上的雨声',startTurn:2,endTurn:4,summary:'她分辨出杯沿的余音和窗上的雨声，把杯子留在窗边。',
      satellites:[{host:'光',name:'杯沿的亮纹',p:5,k:4,m:2}],
      highlight:'明天再听。',deltas:[{label:'生成伴星',value:'杯沿的亮纹'}]},
  ],
}

// Reproduce the published 0.5.0 command names in the isolated fixture's history.
export function asDiningHistory(db:ReturnType<typeof database>) {
  for(const name of ['enter','open','respond']) {
    const old=name+'Dining', current=name+'Scene'
    db.prepare(`UPDATE execution_events SET data=json_set(data,'$.action',?)
      WHERE seq=1 AND json_extract(data,'$.action')=?`).run(old,current)
    db.prepare('UPDATE floors SET action=? WHERE action=?').run(old,current)
  }
  db.prepare("UPDATE floors SET input='{}' WHERE action='enterDining'").run()
}

export async function zoneFixture(options:Parameters<typeof loadApp>[1]={}, beforeSettlement?:()=>Promise<void>, beforeWriter?:()=>void) {
  const surfaceRoot = resolve(process.env.LUTIE_ROOT ?? '../project-lutie')
  const root = resolve(surfaceRoot,'dist-koma/lutie.koma-app')
  const {extension,info,inspector,samples} = await loadApp(root,options)
  const agent=extension.agent!
  const previewApp={...extension,agent:{...agent, projectWriter(...args:Parameters<typeof agent.projectWriter>) {
    const spec=agent.projectWriter(...args), mode=args[2].mode
    if(mode!=='opening' && mode!=='continue') return spec
    return {...spec,preset:{...spec.preset,assistantPrefill:prefill,mergePolicy:mode==='opening'?'single_user' as const:'none' as const,
      // This deck exercises authored in-chat placement independently of the work's default.
      sequence:[...spec.preset.sequence.map(node=>node.kind==='marker' && node.marker==='gm_notes'
        ? {...node,role:'system' as const,placement:{kind:'in_chat' as const,depth:spec.history.length,order:0}} : node),
        {kind:'text' as const,id:'after-history',title:'本轮收束',role:'system' as const,
        placement:{kind:'sequence' as const},text:'承接上一幕可见的动作。'}]}}
  }}}
  const models = mockModels(async args=>{
    const {event,loreCandidates}=currentTask(args)
    if (event.action==='commit_scene_settlement') {
      await beforeSettlement?.()
      return ask('commit_scene_settlement',sceneProposal)
    }
    if (event.action==='finishSceneSeason') return ask('advance_season',{nextSeasonMemo:'再听听杯沿和窗上的雨声。'})
    const entering = event.action==='openScene'
    const tools=args.prompt.slice(args.prompt.findLastIndex(m=>m.role==='user')+1).flatMap(m=>m.role==='tool'?m.content.map(c=>'toolName' in c?c.toolName:''):[])
    const pick=event.payload.pick?.text
    const target=pick===forkLine?'迷雾海的航路':pick
    const entry=loreCandidates?.find((e:{title:string})=>e.title===target)
    if(pick===forkLine && !entry?.when) throw Error('GM 任务中缺少世界书索引')
    if (entry && !tools.includes('activate_lore_entry')) {
      return ask('activate_lore_entry',{bookId:entry.bookId,entryId:entry.entryId})
    }
    if (!tools.some(name=>name==='inspect_stars'||name==='add_zone_note')) {
      if (entering) return ask('inspect_stars',{names:['光']})
      const text = event.payload.pick?.text === windowLine ? windowNote : '灯移到了掌心旁边。'
      return ask('add_zone_note',{text})
    }
    const mode=entering?'opening':'continue'
    const sampleBrief=(samples.gm.openScene.input as {brief:Record<string,unknown>}).brief
    return ask('run_writer',{presetId:mode,mode,decision:mode,brief:entering ? {
      ...sampleBrief,
      focus:'光',relatedStars:['光','水'],direction:'从杯底经过的亮纹开始。',tone:'轻声',
    }:null})
  },async args=>{
    beforeWriter?.()
    const prompt=JSON.stringify(args.prompt)
    const text = prompt.includes('仅修复以下原文的格式') ? adopted
      : prompt.includes('本轮指定 whisper') ? '<lutie>亮着呢。</lutie><cue expr="curious"/>'
      : prompt.includes('本轮指定 close') ? '<beat speaker="lutie"><text>明天再听。</text></beat><snapshot>明天再听。</snapshot><journal>她把杯子留在窗边。</journal>'
      : prompt.includes('本轮指定 opening') ? continuation+opening
      : prompt.includes(forkLine) ? continuation+'<beat speaker="lutie"><text>光在手心里。</text></beat>'+choices
      : prompt.includes(windowLine) ? initialDraft : continuation+adopted
    return response([{type:'text',text}])
  })
  const db=database(':memory:')
  const ledger=new Ledger(db,previewApp,info.release,models)
  ledger.mount('local','seed')
  const issue=(action:string,payload:Json={})=>{
    const s=ledger.view('local')
    return ledger.execute({...s,action,payload,expectedCheckpointId:s.checkpointId,clientRequestId:randomUUID()})
  }
  await issue('prologueSeen')
  await issue('whisper',{input:'观察窗那边，也亮着吗？'})
  await issue('enterScene',{room:'dining'})
  const first=await issue('openScene')
  const second=await issue('respondScene',{pick:{kind:'custom',text:windowLine}})
  return {db,ledger,issue,first,second,root,surfaceRoot,info,inspector}
}
