import { expect, it, vi } from 'vitest'
import { projectState, type StateNode } from './state-vfs'

it('selects paths and visibility before reading and never substitutes a private value for a missing mask', () => {
  const privateRead = vi.fn(() => 'private')
  const nodes: StateNode<string>[] = [
    { path:'/vitals/hyd', tier:'ephemeral', visibility:'public', read:{0:()=> '充盈', 2:privateRead} },
    { path:'/items/cup', tier:'persistent', visibility:'masked',
      read:{0:privateRead, 1:privateRead, 2:privateRead}, writer:{1:()=> '琥珀色'} },
    { path:'/items/hidden', tier:'persistent', visibility:'masked',
      read:{1:privateRead}, writer:{1:()=> undefined} },
    { path:'/hooks/next', tier:'persistent', visibility:'gm_only', read:{0:privateRead} },
  ]
  const visible = projectState(nodes, { perspective:'writer' })
  expect(visible.map(f => [f.path,f.lod,f.value])).toEqual([
    ['/vitals/hyd',0,'充盈'], ['/items/cup',1,'琥珀色'],
  ])
  expect(projectState(nodes, { perspective:'writer', lod:2 })).toEqual([])
  expect(projectState(nodes, { perspective:'writer', tier:'persistent' })).toEqual([visible[1]])
  expect(privateRead).not.toHaveBeenCalled()
  expect(projectState(nodes, { perspective:'gm', paths:new Set(['/items/cup']), lod:2 }))
    .toMatchObject([{path:'/items/cup', lod:2, value:'private'}])
  expect(privateRead).toHaveBeenCalledOnce()
  expect(() => projectState([nodes[0],nodes[0]], { perspective:'gm' })).toThrow('重复的状态路径')
})
