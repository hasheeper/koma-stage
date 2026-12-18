import {it,expect} from 'vitest'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,renameSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {gmLoreCandidates,type ExecutionEvent} from '@koma/protocol'
import {hearingFixture} from '../../../tests/hearing-fixture'

it('mounts, edits, moves, disables and removes a Markdown book in one running host',async()=>{
  const dataDir=mkdtempSync(join(tmpdir(),'stage-books-'))
  const {ledger,issue,dispose}=await hearingFixture({dataDir})
  ledger.mount('local','trial')
  const first=await issue('convene')
  await issue('question')
  const shelf=join(dataDir,'lorebooks','hearing'), book=join(shelf,'harbour'), dir=join(book,'港区','旧灯塔')
  const page=()=>ledger.history('local')[0].presentation.pages[0]
  const read=()=>ledger.extension.readLoreCatalog!()
  const branch=()=>issue('fork',{sourceCheckpointId:first.receipt.checkpointId})
  const respond=()=>issue('question')
  const prefix='---\nid: light\nactivation: conditional\nslot: world_lore_before\nmatch:\n  place: [court, recess]\n---\n'
  try {
    const bundled = read().map(book => book.bookId)
    expect(page().loreBooks!.map(book => book.bookId)).toEqual(bundled)
    mkdirSync(dir,{recursive:true})
    writeFileSync(join(book,'book.json'),JSON.stringify({bookId:'harbour',name:'港口记事',scope:'auxiliary'}))
    const path=join(dir,'潮灯.md')
    writeFileSync(path,prefix+'港口旧灯映着潮水。')
    writeFileSync(join(dir,'港雾.md'),'---\nid: fog\nactivation: gm\nslot: world_lore_after\nwhen: 谈及港雾时\n---\n雾里的钟声传来。')
    await branch()
    const editDuringGM=(e:ExecutionEvent)=>{
      if(e.kind==='model_start') {writeFileSync(path,prefix+'换灯以后，岸边亮了。');ledger.journal.observers.delete(editDuringGM)}
    }
    ledger.journal.observers.add(editDuringGM)
    const receipt=await respond()
    const oldPage=page(), oldBook=oldPage.loreBooks!.find(b=>b.bookId==='harbour')!
    expect(oldBook.entries.find(e=>e.id==='light')).toMatchObject({active:true,folderPath:['港区','旧灯塔'],content:'港口旧灯映着潮水。'})
    expect(oldBook.entries.find(e=>e.id==='fog')).toMatchObject({active:true,content:'雾里的钟声传来。'})
    const oldBranch=receipt.snapshot.branchId
    renameSync(dir,join(book,'港区','新灯塔'))
    await branch()
    await respond()
    expect(page().loreBooks!.find(b=>b.bookId==='harbour')!.entries.find(e=>e.id==='light')).toMatchObject({folderPath:['港区','新灯塔'],content:'换灯以后，岸边亮了。'})
    writeFileSync(join(shelf,'mounts.json'),'{"harbour":false}')
    expect(gmLoreCandidates(read()).some(e=>e.bookId==='harbour')).toBe(false)
    await branch()
    await respond()
    const off=page().loreBooks!.find(b=>b.bookId==='harbour')!
    expect(off.enabled).toBe(false)
    expect(off.entries.every(e=>!e.active && !Object.hasOwn(e,'content'))).toBe(true)
    expect(page().entries!.flatMap(e=>e.items ?? []).some(e=>e.bookId==='harbour')).toBe(false)
    rmSync(join(shelf,'mounts.json'))
    expect(gmLoreCandidates(read()).some(e=>e.bookId==='harbour')).toBe(true)
    rmSync(book,{recursive:true})
    expect(read().map(book => book.bookId)).toEqual(bundled)
    await issue('switch',{branchId:oldBranch})
    expect(page()).toEqual(oldPage)
  } finally {await dispose();rmSync(dataDir,{recursive:true,force:true})}
})
