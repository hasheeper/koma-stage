import { expect, it } from 'vitest'
import { stateReferences } from '../packages/server/src/state-references'
import { stateTree, treeRows } from '../packages/workbench/src/state-tree'

it('keeps typed paths and distinguishes missing values, null and whole subtrees in a diff',()=>{
  const tree=stateTree(
    {a:[{'0':null}], 'a.b':{steps:[0]}, stable:{x:false,y:''}},
    {a:[{'0':0}], 'a/b':null, stable:{y:'',x:false}},
  )
  const diff={mode:'diff' as const,checkpointId:'here',path:''}
  const rows=treeRows(tree,diff,new Set(),new Set(['a','a[0]']),new Set())
  expect(tree.root.count).toBe(3)
  expect(rows.map(({node})=>node.path)).toEqual(['a','a[0]','a[0]["0"]','["a.b"]','["a/b"]'])
  expect(tree.nodes.get('a[0]["0"]')).toMatchObject({before:0,value:null,action:'update'})
  expect(tree.nodes.get('["a/b"]')).toMatchObject({value:null,action:'remove'})
  expect(treeRows(stateTree({a:null}),diff,new Set(),new Set(),new Set())).toEqual([])
})

it('uses unique object references, excluding equal copies, ambiguous aliases and transient facts',()=>{
  const item={name:'same'}, duplicate={name:'same'}
  const state={items:[item],first:duplicate,last:duplicate}
  const refs=stateReferences(state,[
    {path:'/item',tier:'persistent',visibility:'public',persist:()=>({item,duplicate,copy:{...item}}),read:{}},
    {path:'/copy',tier:'persistent',visibility:'public',persist:()=>({...item}),read:{2:()=>({item})}},
    {path:'/temporary',tier:'ephemeral',visibility:'public',read:{2:()=>item}},
  ])
  expect(refs).toEqual([
    {path:'/item',key:['item'],dest:['items',0],source:'persist'},
    {path:'/copy',key:['item'],dest:['items',0],source:'read'},
  ])
})
