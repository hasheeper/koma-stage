import {object} from './stream'

export function tokenUsage(reports:unknown[]) {
  const sum=(read:(value:Record<string,unknown>)=>unknown)=>{
    const values=reports.map(r=>read(object(r))).filter((n):n is number=>typeof n==='number')
    if (!values.length) return '未报告'
    return values.reduce((a,b)=>a+b,0).toLocaleString('zh-CN')+(values.length<reports.length?'*':'')
  }
  return {
    输入:sum(r=>object(r.inputTokens).total ?? r.inputTokens),
    输出:sum(r=>object(r.outputTokens).total ?? r.outputTokens),
    缓存读取:sum(r=>object(r.inputTokens).cacheRead ?? r.cachedInputTokens),
    缓存写入:sum(r=>object(r.inputTokens).cacheWrite),
  }
}
