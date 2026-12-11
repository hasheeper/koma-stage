// Presentation data for the original RP front end in the 4337 preview.
// The live Stage host has its own model store. This module has no transport or persistence.
import type {
  CreateModelTargetInput, CreateProviderInput, ProviderCatalogModelDto, ProviderGroupDto,
  ProviderListData, ProviderProfileDto, UpdateProviderInput, ModelTargetDescriptorDto,
} from 'rp-style-lab/src/shared/provider-api'

export type ModelRole = 'gm' | 'writer' | 'fast'
export const roleNames: Record<ModelRole,string> = {gm:'GM',writer:'Writer',fast:'Fast'}
type Bindings = Record<ModelRole,string>
const catalog: ProviderListData = {providerGroups:[],providers:[],providerModels:[],modelTargets:[],connections:[]}
const bindings: Bindings = {gm:'',writer:'',fast:''}
const listeners = new Set<()=>void>()
let snapshot = {catalog:structuredClone(catalog),bindings:{...bindings}}
export const getSnapshot = () => snapshot
export function subscribe(listener:()=>void) { listeners.add(listener); return ()=>{listeners.delete(listener)} }
function publish() {
  snapshot = {catalog:structuredClone(catalog),bindings:{...bindings}}
  for(const listener of listeners) listener()
}
const stamp=()=>({status:'active' as const,revision:1,createdAt:Date.now(),updatedAt:Date.now()})
function active<T extends {id:string;status?:string}>(items:T[],id:string) {
  const value=items.find(item=>item.id===id&&item.status!=='archived')
  if(!value)throw Error('This item is no longer available.')
  return value
}
function checkRevision(value:{revision:number},expected:number) {
  if(value.revision!==expected)throw Error('Settings changed. Reload this preview and retry.')
}
function newGroup(name:string) {
  const group:ProviderGroupDto={id:crypto.randomUUID(),name,providerIds:[],...stamp()}
  catalog.providerGroups.push(group)
  return group
}
function addRoute(group:ProviderGroupDto, input:Omit<CreateProviderInput,'group'>,configured=false) {
  const id=crypto.randomUUID()
  const provider:ProviderProfileDto={id,connectionId:'connection-'+id,...input,...stamp(),
    credentialConfigured:configured,configured,defaultModelId:'',defaultModelTargetId:null,activeModelTargetCount:0,
    capabilities:{generate:true,stream:true,modelDiscovery:input.protocol!=='anthropic',
      generation:{supportedParameters:['temperature','maxOutputTokens'],stopSequenceLimit:4,messageStructure:'preserve'},
      cache:{configurable:true,mode:input.cacheMode}}}
  group.providerIds.push(id);group.revision++;catalog.providers.push(provider)
  return provider
}
function addTarget(provider:ProviderProfileDto,input:Pick<CreateModelTargetInput,'remoteModelId'|'displayName'|'model'>) {
  if(catalog.modelTargets.some(t=>t.providerId===provider.id&&t.status==='active'&&t.remoteModelId===input.remoteModelId))throw Error('This model already exists on this interface.')
  const group=catalog.providerGroups.find(g=>g.providerIds.includes(provider.id))!
  const display=input.displayName?.trim()||input.remoteModelId
  let model:ProviderCatalogModelDto
  if(input.model){model=active(catalog.providerModels,input.model.id);checkRevision(model,input.model.expectedRevision)}
  else{
    model={id:crypto.randomUUID(),groupId:group.id,name:display,targetIds:[],...stamp()}
    catalog.providerModels.push(model)
  }
  const id=crypto.randomUUID()
  const target:ModelTargetDescriptorDto={id,providerId:provider.id,providerName:group.name,connectionId:provider.connectionId,
    remoteModelId:input.remoteModelId,displayName:display,revision:1,revisionHash:id,status:'active',modelCapabilities:{
      version:'model-target-capabilities-v2',source:'adapter-default',structuredOutput:'unknown',contextWindowTokens:null,maxOutputTokens:null,parameterOverrides:{}}}
  catalog.modelTargets.push(target);model.targetIds.push(id);model.revision++
  provider.activeModelTargetCount++;provider.revision++
  if(!provider.defaultModelTargetId){provider.defaultModelTargetId=id;provider.defaultModelId=target.remoteModelId}
  return target
}
for(const [name,protocol,transport,baseUrl,model,role] of [
  ['OpenAI','openai-compatible','responses','https://api.openai.example/v1','gm-preview','gm'],
  ['Google Gemini','google','google-generate-content','https://google.example','writer-preview','writer'],
  ['DeepSeek','openai-compatible','chat-completions','https://deepseek.example/v1','fast-preview','fast'],
] as const){
  const route=addRoute(newGroup(name),{name,protocol,transport,baseUrl,cacheMode:'off'},true)
  const target=addTarget(route,{remoteModelId:model})
  if(role!=='fast')bindings[role]=target.id
}
publish()
export function bindRole(role:ModelRole,id:string) {
  if(id)active(catalog.modelTargets,id)
  if(!id&&role!=='fast')throw Error('Choose a model for this role.')
  bindings[role]=id;publish()
}
export function modelName(role:ModelRole, state=getSnapshot()) {
  const id=state.bindings[role]||(role==='fast'?state.bindings.writer:'')
  return state.catalog.modelTargets.find(t=>t.id===id)?.remoteModelId??'—'
}
export async function createProviderGroup(input:{name:string}) {
  const group=newGroup(input.name);publish();return {group}
}
export async function updateProviderGroup(id:string,input:{expectedRevision:number;name?:string;icon?:string|null}) {
  const group=active(catalog.providerGroups,id);checkRevision(group,input.expectedRevision)
  if(input.name!==undefined)group.name=input.name
  if(input.icon!==undefined)group.icon=input.icon
  group.revision++;publish();return {group}
}
export async function archiveProviderGroup(id:string,rev:number) {
  const group=active(catalog.providerGroups,id);checkRevision(group,rev)
  if(group.providerIds.length||catalog.providerModels.some(m=>m.groupId===id&&m.status==='active'))throw Error('Archive the interfaces and models first.')
  group.status='archived';group.revision++;publish();return {group}
}
export async function createProvider(input:CreateProviderInput) {
  const {group:choice,...values}=input
  if(!choice)throw Error('Choose a provider.')
  const group=active(catalog.providerGroups,choice.id);checkRevision(group,choice.expectedRevision)
  const provider=addRoute(group,values);publish();return {provider}
}
export async function updateProvider(id:string,input:UpdateProviderInput) {
  const provider=active(catalog.providers,id),{expectedRevision,...values}=input
  checkRevision(provider,expectedRevision)
  if(values.baseUrl){const url=new URL(values.baseUrl);if(!['https:','http:'].includes(url.protocol))throw Error('Enter an HTTP or HTTPS address.')}
  Object.assign(provider,values)
  if(values.defaultModelTargetId)provider.defaultModelId=active(catalog.modelTargets,values.defaultModelTargetId).remoteModelId
  provider.revision++;publish();return {provider}
}
export async function archiveProvider(id:string,rev:number) {
  const provider=active(catalog.providers,id);checkRevision(provider,rev)
  if(provider.activeModelTargetCount)throw Error('Remove the models on this interface first.')
  const group=catalog.providerGroups.find(g=>g.providerIds.includes(id))!
  group.providerIds=group.providerIds.filter(r=>r!==id);group.revision++;provider.status='archived';provider.revision++
  publish();return {revision:provider.revision}
}
function setKeyState(id:string,rev:number,configured:boolean) {
  const provider=active(catalog.providers,id);checkRevision(provider,rev)
  provider.credentialConfigured=provider.configured=configured;provider.revision++;publish()
  return {revision:provider.revision,credentialConfigured:configured}
}
export async function setProviderSecret(id:string,input:string,rev:number) {return setKeyState(id,rev,Boolean(input.trim()))}
export async function clearProviderSecret(id:string,rev:number) {return setKeyState(id,rev,false)}
export async function getProviderModels(id:string) {
  const provider=active(catalog.providers,id)
  if(!provider.credentialConfigured||!provider.capabilities.modelDiscovery)throw Error('Discovery unavailable. Add a model manually.')
  const ids=new Set(catalog.modelTargets.filter(t=>t.providerId===id&&t.status==='active').map(t=>t.remoteModelId))
  ids.add('discovered-preview')
  return {models:[...ids].map(id=>({id,name:id})),fetchedAt:Date.now(),profileId:id}
}
export async function runProviderConnectionTest(id:string,selection:{modelTargetId?:string;modelId?:string}) {
  const provider=active(catalog.providers,id)
  if(!provider.credentialConfigured)throw Error('Enter a sample key to test this interface.')
  return {ok:true,profileId:id,transport:provider.transport,modelId:selection.modelTargetId?active(catalog.modelTargets,selection.modelTargetId).remoteModelId:selection.modelId,
    latencyMs:0,responseText:'Preview response',finishReason:'stop',usage:{inputTokens:null,outputTokens:null,totalTokens:null}}
}
export async function createProviderModelTarget(id:string,input:CreateModelTargetInput) {
  const provider=active(catalog.providers,id);checkRevision(provider,input.expectedRevision)
  const modelTarget=addTarget(provider,input);publish();return {provider,modelTarget}
}
export async function updateProviderCatalogModel(id:string,input:{expectedRevision:number;name?:string;icon?:string|null}) {
  const model=active(catalog.providerModels,id);checkRevision(model,input.expectedRevision)
  if(input.name!==undefined)model.name=input.name
  if(input.icon!==undefined)model.icon=input.icon
  model.revision++;publish();return {model}
}
export async function archiveProviderModelTarget(id:string,targetId:string,rev:number) {
  const provider=active(catalog.providers,id);checkRevision(provider,rev)
  const target=active(catalog.modelTargets,targetId)
  if(target.providerId!==id)throw Error('Model belongs to another interface.')
  if(bindings.gm===targetId||bindings.writer===targetId)throw Error('Assign another model to the active GM or Writer slot first.')
  if(bindings.fast===targetId)bindings.fast=''
  target.status='archived'
  const model=catalog.providerModels.find(m=>m.targetIds.includes(targetId))!
  model.targetIds=model.targetIds.filter(t=>t!==targetId);model.revision++
  if(provider.defaultModelTargetId===targetId){
    const fallback=catalog.modelTargets.find(t=>t.providerId===id&&t.status==='active')
    provider.defaultModelTargetId=fallback?.id??null;provider.defaultModelId=fallback?.remoteModelId??''
  }
  provider.activeModelTargetCount--;provider.revision++;publish();return {provider}
}
export async function archiveProviderCatalogModel(id:string,rev:number) {
  const model=active(catalog.providerModels,id);checkRevision(model,rev)
  if(model.targetIds.length)throw Error('Unbind the model interfaces first.')
  model.status='archived';model.revision++;publish();return {model}
}
