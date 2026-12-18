import {defineKomaApp, projectLore, writerCall, zoneRef, zoneState, lensEntry, z,
  type Json, type ZoneState} from '../../packages/protocol/src/index'
import {activateLore, addNote, advanceZone, enterZone, leaveZone, partitionEpisodes, suggestClose} from '../../packages/protocol/src/zone'

const state = z.object({
  zone:zoneState.nullable(), caseNo:z.string().nullable(), filed:z.boolean(), confirmed:z.boolean(), admitted:z.boolean(),
})
type State = z.infer<typeof state>
const key = z.object({docket:z.string()})
const question = {presetId:'whisper', mode:'cross', decision:'ask', speakerId:'judge', brief:null}
export const verdict = {title:'证言记录',episodes:partitionEpisodes([
  {id:'testimony',title:'现场证言',startTurn:1,endTurn:2,summary:'证人回答了法官的问题。',deltas:[]},
],2)}
export const modelSamples = {
  gm:{question:{tool:'run_writer',input:question},file:{tool:'file_record',input:{admit:true}}},
  writer:{whisper:'当时你在哪里？',answer:'我在码头。'},
}
export const inspector = {
  speakers:{scribe:'庭审记录',judge:'法官',witness:'证人'},
  actions:{convene:{label:'开庭'},question:{label:'发问'},answer:{label:'答复'},file:{label:'归档'}},
  stream:{actions:['convene','question','answer','file']},
}

function record(s:State, action:string, payload:Json) {
  const id = key.parse(payload).docket
  const submit = action==='file'
  if (id!==s.caseNo || (submit ? s.filed : s.confirmed)) throw Error('无效的案号或重复签署')
  const complete = submit ? s.confirmed : s.filed
  const next = {...s, filed:s.filed || submit, confirmed:s.confirmed || !submit,
    admitted:complete, caseNo:complete ? null : id}
  return {
    state:next, result:null, sceneJoined:complete,
    facts:{settlement:{decisionId:id,side:submit ? 'submit' as const : 'confirm' as const,pending:!complete},
      ...(submit && {recap:verdict})},
    source:complete ? 'scene' as const : 'action' as const,
    episodes:complete ? [{...verdict.episodes[0],sourceEpisodeId:'testimony',digest:'证言获采纳',
      quote:'我在码头。',touch:['/case/admitted'],after:next}] : [],
  }
}

export const extension = defineKomaApp<State>({
  appId:'hearing', state, initial:()=>({zone:null,caseNo:null,filed:false,confirmed:false,admitted:false}),
  projectView:s=>({turn:s.zone?.zoneTurn ?? null,docket:s.caseNo,admitted:s.admitted}),
  publicActivity:{actions:['question'],agent:'review',tools:{note:'record',run_writer:'speak'}},
  saveSlots:['witness'],
  sceneFactsVersion:1,
  activeZone:s=>s.zone && zoneRef.parse(s.zone),
  floorActions:['convene','file'],stateOnlyActions:['sign','focus','note'],internalActions:['file','focus','note'],
  settlement:{submit:'file',confirm:'sign'},settlementKey:(_,payload)=>key.parse(payload).docket,
  actionPolicies:{question:{entryAction:'convene'},answer:{reroll:true},file:{recapTool:'file_record'}},
  describePlayer:(_,event)=>event.action==='answer' ? {text:'请证人回答',playerOrigin:{method:'action'}} : undefined,
  apply(s,action,payload,floor,prepared,requestId) {
    if (action==='convene' && !s.zone && !s.caseNo && floor) {
      const zone=enterZone(floor,'质询')
      return {state:{...s,zone},result:null,facts:{zone:{...zoneRef.parse(zone),phase:'enter'}}}
    }
    if (action==='file' || action==='sign') return record(s,action,payload)
    if (!s.zone) throw Error('未开庭')
    if (action==='focus') return {state:{...s,zone:{...s.zone,lens:lensEntry.array().parse(prepared)}},result:null}
    if (action==='note') return {state:{...s,zone:addNote(s.zone,z.string().parse(prepared))},result:null}
    const zone=advanceZone(s.zone)
    if (action==='question' && zone.zoneTurn===1)
      return {state:{...s,zone},result:null,facts:{zone:{...zoneRef.parse(zone),phase:'turn'}}}
    if (action!=='answer' || zone.zoneTurn!==2) throw Error('质询顺序错误')
    const closes='case-'+requestId
    const exit=leaveZone(zone)
    return {state:{...s,zone:exit.state,caseNo:closes},result:null,facts:{zone:exit.reference,closes}}
  },
  agent:{
    skill:'你是审判长，围绕证词进行简短质询。',writerSchema:writerCall.extend({speakerId:z.enum(['judge','witness'])}),
    joinedActions:['sign','file'],decision:s=>s.caseNo ?? undefined,
    pending:s=>s.caseNo && !s.filed ? {action:'file',decisionId:s.caseNo,payload:{docket:s.caseNo}} : undefined,
    sceneLens:s=>s.zone ? s.zone.lens ?? [] : undefined,
    prepareLens:lens=>({action:'focus',payload:null,prepared:lens}),
    stateVfs:s=>[{path:'/case/admitted',visibility:'public',tier:'persistent',focusable:true,persist:()=>s.admitted,read:{0:()=>s.admitted}}],
    projectContext:s=>({admitted:s.admitted}),
    dispatch(_s,{action}) {
      if (action==='question') return {lane:'agent',task:'询问证人',tools:['note','curate_scene_context','run_writer'],stopAfter:'run_writer',maxSteps:4}
      if (action==='answer') return {lane:'direct_writer',writer:{...question,presetId:'answer',mode:'testify',speakerId:'witness'}}
      if (action==='file') return {lane:'agent',task:'将证词归档',tools:['file_record'],stopAfter:'file_record',maxSteps:1}
      return {lane:'reducer'}
    },
    tools:{
      note:{description:'记录庭审注记',schema:z.object({text:z.string()}),execute:(_s,input)=>({
        value:true,mutation:{action:'note',payload:null,prepared:z.string().parse(input.text)},
      })},
      file_record:{description:'登记生效证词',schema:z.object({admit:z.literal(true)}),execute:(_s,_,event)=>({
        value:true,mutation:{action:'file',payload:event.payload},
      })},
    },
    projectWriter(s,event,call,catalog=[]) {
      const judge=event.action==='question'
      const speaker=z.object({speakerId:z.literal(judge?'judge':'witness')}).parse(call).speakerId
      let context:ZoneState=s.zone!
      for (const book of catalog) for (const entry of book.entries)
        if (entry.activation==='gm')
          context=activateLore(context,{bookId:book.bookId,entryId:entry.id})
      const loreBooks=projectLore(catalog,{place:'court'}, {}, context.activeLore ?? [],text=>text)
      const marker=(name:'world_lore_before'|'world_lore_after')=>({
        kind:'marker' as const,marker:name,id:name,title:name,role:'user' as const,placement:{kind:'sequence' as const},
      })
      const prefix='证词：'
      return {
        preset:{schemaVersion:1,presetId:call.presetId,codecRef:'court',assistantPrefill:prefix,
          sequence:[marker('world_lore_before'),marker('world_lore_after')]},
        history:[],input:judge?'质询':'回答',slots:{},format:'庭审原文',loreBooks,
        publication:{scope:'scene',format:'json'},
        decode(raw) {
          if (!raw.startsWith(prefix)) throw Error('缺少预填')
          const value={speaker,words:raw.slice(prefix.length),suggested:suggestClose(judge?'agent':'direct_writer',true,false)}
          return {value,mutation:{action:event.action,payload:event.payload,prepared:value}}
        },
      }
    },
    displayReading(_id,value) {
      const {speaker,words}=z.object({speaker:z.string(),words:z.string()}).parse(value)
      return [{speaker,role:'character',text:words,cues:{}},{speaker:'scribe',role:'narrator',text:'书记员记录在案。',cues:{}}]
    },
  },
})
