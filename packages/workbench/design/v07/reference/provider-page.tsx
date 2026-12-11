import {useCallback,useEffect,useState,useSyncExternalStore,type ChangeEvent} from 'react'
import {CenterShell} from 'rp:center'
import {ProviderCenter} from 'rp:providers'
import {SelectField,useConfirm} from 'rp:ui'
import {bindRole,getSnapshot,roleNames,subscribe,type ModelRole} from './provider-fixture'

export type ModelPage = 'providers'|'bindings'
export function ModelCenter({page,onClose,onDirty}:{page:ModelPage;onClose:()=>void;onDirty:(dirty:boolean)=>void}) {
  const state=useSyncExternalStore(subscribe,getSnapshot)
  const [dirty,setDirty]=useState(false)
  const confirm=useConfirm()
  useEffect(()=>{onDirty(dirty)},[dirty,onDirty])
  const close=useCallback(async()=>{
    if(!dirty||await confirm({title:'Discard unsaved changes?',description:'Unsaved form edits will be discarded.',confirmLabel:'Discard'}))onClose()
  },[dirty,confirm,onClose])
  useEffect(()=>{
    function escape(e:KeyboardEvent){
      if(e.key!=='Escape'||e.defaultPrevented||document.querySelector('[role="alertdialog"], [role="listbox"], [role="menu"], [role="dialog"]'))return
      e.preventDefault();void close()
    }
    window.addEventListener('keydown',escape);return ()=>window.removeEventListener('keydown',escape)
  },[close])
  const refreshed=useCallback(async()=>{},[])
  if(page==='providers')return <ProviderCenter catalog={state.catalog} onClose={close} onDirtyChange={setDirty} onReload={refreshed} onMutation={refreshed}/>
  return <CenterShell className="interface-center" label="模型槽位" kicker="Models" title="模型槽位" subtitle="为当前设计会话选择演出模型。" icon="icon-plug" onClose={close}>
    <section className="provider-workbench binding-preview">
      <div className="provider-editor-section"><div className="provider-form-grid">
        {(Object.keys(roleNames) as ModelRole[]).map(role=><SelectField key={role} density="dense" label={roleNames[role]} value={state.bindings[role]}
          onChange={(e:ChangeEvent<HTMLSelectElement>)=>bindRole(role,e.currentTarget.value)}>
          {role==='fast'&&<option value="">沿用 Writer</option>}
          {state.catalog.modelTargets.filter(t=>t.status==='active').map(target=>{
            const group=state.catalog.providerGroups.find(g=>g.providerIds.includes(target.providerId??''))
            return <option key={target.id} value={target.id}>{group?.name} / {target.remoteModelId}</option>
          })}
        </SelectField>)}
      </div></div>
    </section>
  </CenterShell>
}
