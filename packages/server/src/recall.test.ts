import {expect,it} from 'vitest'
import {selectEpisodes} from './recall'

const ep = (id:string, paths:string[], op='update') => ({
  episodeId:id,digest:'片段'+id,quote:'留影'+id,hits:paths.map(path=>({path,op})),
})
it('caps each path across origin, latest, touches, recent and explicit choices, retaining every match once',()=>{
  const rows = [ep('new',['/a'],'touch'),ep('latest',['/a','/b']),ep('older',['/a']),
    ep('high',['/b'],'touch'),ep('origin',['/a']),ep('free',[])]
  const {episodes} = selectEpisodes(rows,[{target:'episode',id:'free',mode:'select'}])
  expect(episodes.map(e=>e.episodeId)).toEqual(['free','latest','origin','high'])
  expect(episodes[1].reasons).toEqual(expect.arrayContaining(['recent','latest:/a','origin:/b','latest:/b']))
  expect(selectEpisodes(rows,[{target:'episode',id:'latest',mode:'suppress'}]).episodes.map(e=>e.episodeId))
    .not.toContain('latest')
})
it('enforces both history limits before delivery and counts plain recent scenes',()=>{
  const rows = Array.from({length:12},(_,i)=>ep(String(i),['/'+i]))
  expect(selectEpisodes(rows,[]).episodes).toHaveLength(6)
  const one = selectEpisodes(rows,[],{episodes:1,history:800})
  expect(selectEpisodes(rows,[],{episodes:6,history:one.tokens})).toEqual(one)
  expect(selectEpisodes(rows,[],{episodes:6,history:one.tokens-1}).episodes).toEqual([])
  expect(selectEpisodes([ep('1',[]),ep('2',[]),ep('3',[])],[]).episodes.map(e=>e.episodeId)).toEqual(['1','2'])
})
