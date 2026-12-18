import {randomUUID} from 'node:crypto'
import {copyFile, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {build} from 'tsup'
import {database, hash} from '../packages/server/src/database'
import {loadApp} from '../packages/server/src/app-package'
import {Ledger} from '../packages/server/src/ledger'
import {sampleModels} from '../packages/server/src/mock-models'
import type {ModelAccess} from '../packages/server/src/models'
import type {Json} from '../packages/protocol/src/index'

export async function buildHearing(root:string, vocabulary=true) {
  const source=resolve(import.meta.dirname,'hearing')
  for (const path of ['web','assets','server','books/rules']) await mkdir(join(root,path),{recursive:true})
  const options={format:['esm' as const],noExternal:[/.*/],silent:true,splitting:false,target:'es2022'}
  await build({...options,entry:{court:join(source,'web/court.ts')},platform:'browser',outDir:join(root,'web')})
  await build({...options,entry:{app:join(source,'server.ts')},platform:'node',outDir:join(root,'server'),
    outExtension:()=>({js:'.mjs'})})
  const entry='server/index.mjs'
  await writeFile(join(root,entry),'export {extension,modelSamples'+(vocabulary?',inspector':'')+'} from "./app.mjs"')
  await copyFile(join(source,'web/index.html'),join(root,'web/index.html'))
  await writeFile(join(root,'assets/court.css'),'main { font-family: system-ui; padding: 20px; }')
  await writeFile(join(root,'books/rules/book.json'),JSON.stringify({bookId:'rules',scope:'primary',name:'庭审规则'}))
  await writeFile(join(root,'manifest.json'),JSON.stringify({
    appId:'hearing',catalog:{title:'临时法庭'},release:'1',protocolVersion:1,viewSchemaVersion:1,
    entries:{lorebooks:'books',surface:'web/index.html',publicDirs:['web','assets'],
      server:{path:entry,sha256:hash(await readFile(join(root,entry)))},
      shared:{'server/app.mjs':hash(await readFile(join(root,'server/app.mjs')))}},
  }))
  return root
}

export async function hearingFixture(options:{dataDir?:string; models?:ModelAccess; vocabulary?:boolean}={}) {
  const root=await mkdtemp(join(tmpdir(),'hearing-'))
  try {
    const {info,extension,inspector,samples}=await loadApp(await buildHearing(root,options.vocabulary),options)
    const db=database(':memory:')
    const ledger=new Ledger(db,extension,info.release,options.models ?? sampleModels(samples))
    const view=()=>ledger.view('local')
    const issue=(action:string,payload:Json={})=>ledger.execute({
      ...view(),action,payload,clientRequestId:randomUUID(),expectedCheckpointId:view().checkpointId,
    })
    return {root,info,ledger,issue,view,inspector,db,async dispose(){
      db.close()
      await rm(root,{recursive:true,force:true})
    }}
  } catch(error) {
    await rm(root,{recursive:true,force:true})
    throw error
  }
}
