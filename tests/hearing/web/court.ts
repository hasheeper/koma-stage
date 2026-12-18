import {connectSurface} from '../../../packages/protocol/src/surface'
import {z} from '../../../packages/protocol/src/index'

const decode=z.object({turn:z.number().nullable(),docket:z.string().nullable(),admitted:z.boolean()})
const client=await connectSurface({appId:'hearing',decode:value=>decode.parse(value),focusTarget:()=>document.querySelector('main')})
const [advance,save,load]=document.querySelectorAll('button')
const output=document.querySelector('output')!
let version:string|null=null
function render() {
  const {turn,docket,admitted}=client.view
  output.textContent=admitted ? '证词已采纳' : docket ? '待签署' : turn===null ? '等待开庭' : '第 '+turn+' 轮'
  advance.textContent=docket ? '签署' : turn===0 ? '发问' : turn===1 ? '答复' : '开庭'
  advance.disabled=admitted
  save.disabled=turn!==1
  load.disabled=!version
}
client.subscribe(render)
render()
advance.onclick=async()=>{
  const {turn,docket}=client.view
  advance.disabled=true
  if (docket) await client.command('sign',{docket})
  else await client.command(turn===0 ? 'question' : turn===1 ? 'answer' : 'convene')
}
save.onclick=async()=>{
  const data=await client.hostedFolio('save','witness',version)
  version=data.slots[0].version
  render()
}
load.onclick=async()=>{
  await client.hostedFolio('load','witness',version)
  render()
}
