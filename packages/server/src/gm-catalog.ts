import { tool, type ToolSet } from 'ai'
import { writerCall, type AgentExtension, type GameTool } from '@koma/protocol'
import { GM_CONSTITUTION } from './gm-constitution'
import type { ToolSpec } from './text-tools'

export function gmCatalog<S>(agent:AgentExtension<S>, tools:Record<string,GameTool<S>>) {
  const catalog=new Map<string,ToolSpec>()
  catalog.set('run_writer',{
    description:'委派无工具的文笔子代理。提交本轮预设、阶段、公开简报与导演决定。',
    schema:agent.writerSchema ?? writerCall,
  })
  for (const name of Object.keys(tools).sort()) catalog.set(name,tools[name])
  return catalog
}

export function gmSystem(skill:string) {
  return [GM_CONSTITUTION,skill,
    '每次只处理最后一条任务，按该任务的准入清单调用工具。历史交接只覆盖所标检查点，后续已生效的变化优先。context 同名字段按最新值更新，null 表示移除。演出内容与玩家实际输入分别归因。']
    .filter(Boolean).join('\n\n')
}

// Keep one declaration order for normal calls and native compression. Only the
// normal task runner can attach executors, and it checks admission separately.
export function declarations(catalog:ReadonlyMap<string,ToolSpec>) {
  const result:ToolSet=Object.create(null)
  for (const [name,spec] of catalog)
    result[name]=tool({description:spec.description,inputSchema:spec.schema})
  return result
}
