import {cpSync, existsSync, readFileSync, realpathSync} from 'node:fs'
import {resolve} from 'node:path'
import type {DesignPlugin as Plugin} from '../vite.config'

// These are read-only design references. The production Vite configuration never loads them.
const rp=process.env.RP_UI_ROOT || resolve(realpathSync(resolve(import.meta.dirname,'node_modules')),'..')
const ask=process.env.ASK_UI_ROOT || resolve(import.meta.dirname,'../../../../../../koma-image')
const root=resolve(import.meta.dirname)
export function donorSources():Plugin {
 const assertFile=(path:string)=>{if(!existsSync(path))throw Error('Missing UI source: '+path+' (set RP_UI_ROOT and ASK_UI_ROOT)');return path}
 const components=rp+'/src/preview/react/components/'
 const map:Record<string,string>={
  'rp:branch':components+'main-workspace/branch/branch-manager-view.tsx','rp:home':components+'main-workspace/catalog/home-view.tsx',
  'rp:frame':components+'shell/workspace-layout-frame.tsx','rp:content':components+'main-workspace/shell.tsx',
  'rp:sidebar':components+'application-sidebar/application-sidebar.tsx','rp:sessions':components+'application-sidebar/session-navigation.tsx',
  'rp:providers':components+'centers/provider-center.tsx','rp:center':components+'centers/center-shell.tsx',
  'rp:dialog':components+'dialogs/modal-dialog.tsx','rp:timeline':components+'timeline/timeline-sidebar.tsx','rp:icon':components+'primitives/icon.tsx','rp:ui':rp+'/packages/ui/src/index.ts',
 }
 const centerStyles=['center-shell.css','provider-center.css','provider-management.css']
 const css=['packages/ui/src/theme.css','packages/ui/src/styles.css',
  ...JSON.parse(readFileSync(assertFile(rp+'/src/styles/manifest.json'),'utf8')).map((name:string)=>'src/'+name),
  ...centerStyles.map(name=>'src/preview/react/components/centers/'+name)]
 return {name:'read-only-frontend-sources',enforce:'pre',
  resolveId(id,importer){
   if(id==='rp:theme')return assertFile(rp+'/packages/ui/src/theme.css')+'?inline'
   if(id==='rp:styles')return '\0rp:styles'
   if(importer?.startsWith(components+'centers/')&&centerStyles.some(name=>id==='./'+name))return '\0rp:center-styles-mounted'
   if(id==='rp:sprite')return '\0rp:sprite'
   if(id==='/assets/icons.svg?raw'&&importer?.startsWith(ask+'/'))return ask+'/public/assets/icons.svg?raw'
   if(id==='ask:chrome')return '\0ask:chrome'
   if(id==='ask:globals')return '\0ask:globals'
   if(id.startsWith('ask-src/'))return assertFile(ask+'/src/'+id.slice(8))
   if(id.startsWith('ask-css/'))return assertFile(ask+'/public/styles/'+id.slice(8).split('?')[0])+'?inline'
   if(map[id])return assertFile(map[id])
   if(id==='@rp-style-lab/ui' && importer?.startsWith(rp+'/'))return map['rp:ui']
   if(!importer?.startsWith(rp+'/src/preview/'))return
   if(id.endsWith('/api/provider-client'))return root+'/provider-fixture.ts'
   if(/\/(foundation|routing\/navigation|routing\/session-navigation|conversation-model\/timeline|main-workspace\/chat\/chat-view|preferences\/conversation-view-preferences|api\/application-client)$/.test(id))return root+'/rp-data.ts'
   if(id==='react-router-dom' && importer.endsWith('workspace-layout-frame.tsx'))return root+'/rp-data.ts'
  },
  load(id){
   if(id==='\0rp:center-styles-mounted')return 'export {}'
   if(id==='\0ask:chrome'){
    const sheet=readFileSync(ask+'/src/ask/AskDrawer.vue','utf8')
    const rules=sheet.split('\n').filter(line=>/^\.(ask-head|ask-heading|ask-head-actions|ask-fill) \{/.test(line))
    return 'export default '+JSON.stringify(rules.join('\n'))
   }
   if(id==='\0ask:globals')return ['tokens','base','controls','ui'].map((name,i)=>'import a'+i+' from '+JSON.stringify(ask+'/public/styles/'+name+'.css?inline')).join('\n')+'\nexport default [a0,a1,a2,a3].join("\\n")'
   if(id==='\0rp:styles')return css.map((name,i)=>'import s'+i+' from '+JSON.stringify(rp+'/'+name+'?inline')).join('\n')+'\nexport default ['+css.map((_,i)=>'s'+i).join(',')+'].join("\\n")'
   if(id==='\0rp:sprite')return 'export default '+JSON.stringify(readFileSync(rp+'/src/assets/icons.svg','utf8'))
  },
  generateBundle(){this.emitFile({type:'asset',fileName:'assets/icons.svg',source:readFileSync(rp+'/src/assets/icons.svg')})},
  writeBundle({dir}) {
   if(dir)cpSync(ask+'/public/fonts',resolve(dir,'fonts'),{recursive:true})
  }
 }
}
