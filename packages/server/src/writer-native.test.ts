import {it,expect} from 'vitest'
import {MockLanguageModelV3} from 'ai/test'
import {runAgent} from './agent'
import {response} from './model-fixture.test-support'
import {modelRunner, type Binding} from './models'
import {applyPresetRules} from './preset-rules'
import {type KomaApp,type EventKind,type Json,type ModelMessage,type PresetRule,z} from '@koma/protocol'

it.each(['none','merge_adjacent_role'] as const)('Google %s records the same request the adapter received and restores the continuation before decode',async policy=>{
  const prefill='<planning>\n', returned='杯沿。</planning><line>窗边</line>'
  const events:{kind:EventKind;data:Record<string,unknown>}[]=[]
  let received:ModelMessage[]=[]
  const binding:Binding={provider:'google',model:'offline'}
  const access=modelRunner({gm:binding,writer:binding},()=>new MockLanguageModelV3({doGenerate:async args=>{
    received=args.prompt.map(m=>({role:m.role,content:typeof m.content==='string'?m.content:m.content.map(p=>p.type==='text'?p.text:'').join('')})) as ModelMessage[]
    return response([{type:'text',text:returned}])
  }}))
  const rules:PresetRule[]=[
    {id:'history',stage:'Prompt-Only',flags:'g',pattern:'窗边',replacement:'雨后'},
    {id:'reader',stage:'Display-Only',flags:'g',pattern:'窗边',replacement:'灯下'},
  ]
  const history=[{role:'user' as const,content:'窗边'}]
  const spec={schemaVersion:1 as const,presetId:'room',codecRef:'line',assistantPrefill:prefill,mergePolicy:policy,rules,
    sequence:[
      {id:'format',title:'格式',kind:'marker' as const,marker:'output_protocol' as const,placement:{kind:'sequence' as const},role:'system' as const},
      {id:'past',title:'历史',kind:'marker' as const,marker:'chat_history' as const,placement:{kind:'sequence' as const},role:'user' as const},
      {id:'last',title:'后置',text:'收束',kind:'text' as const,placement:{kind:'sequence' as const},role:'system' as const}]}
  const call={presetId:'room',mode:'room',decision:'room',brief:null}
  const policyForAction={lane:'direct_writer' as const,writer:call}
  const app:KomaApp<Record<string,never>>={appId:'offline-fixture',state:z.object({}),initial:()=>({}),projectView:()=>({}),apply:()=>({state:{},result:null}),
    agent:{skill:'',tools:{},dispatch:()=>policyForAction,projectContext:()=>null,
      projectWriter:()=>({preset:spec,slots:{},input:'窗边',history,format:'格式',publication:{scope:'scene' as const,format:'json' as const},
        decode:(raw:string)=>{expect(raw).toBe(prefill+returned);return {value:{line:'窗边'}}}}),
      displayReading:()=>[{text:'窗边',cues:{}}]}}
  const staged=await runAgent(app,{},{action:'say',payload:{},clientRequestId:'r'},policyForAction,access,
    new AbortController().signal,(kind,data:Json)=>{events.push({kind,data:data as Record<string,unknown>});return events.length})
  const request=events.find(e=>e.kind==='writer_request')!.data
  expect(request.messages).toEqual([{role:'system',content:'格式'},{role:'user',content:'雨后\n\n窗边\n\n收束'},{role:'assistant',content:prefill}])
  expect(request.messages).toEqual(received)
  expect(request.roleMapping).toContain('Google')
  expect(events.map(e=>e.kind).indexOf('writer_request')).toBeLessThan(events.map(e=>e.kind).indexOf('model_start'))
  expect(events.find(e=>e.kind==='writer_response')?.data).toMatchObject({prefill,returnedText:returned,fullRaw:prefill+returned})
  expect(staged.presentations[0]).toMatchObject({value:{line:'窗边'},page:{rawText:returned,fullRaw:prefill+returned,blocks:[{text:'灯下'}]}})
  expect(history[0].content).toBe('窗边')
})

it('terminates a blocking regular expression and honours cancellation',async()=>{
  const rule:PresetRule={id:'slow',stage:'Display-Only',flags:'',pattern:'^(a+)+$',replacement:''}
  await expect(applyPresetRules(['a'.repeat(40)+'!'],[rule],'Display-Only',new AbortController().signal)).rejects.toThrow('超时')
  const stop=new AbortController()
  const pending=applyPresetRules(['a'.repeat(40)+'!'],[rule],'Display-Only',stop.signal)
  stop.abort(Error('切换分支'))
  await expect(pending).rejects.toThrow('切换分支')
})
