import {useCallback,useEffect,useRef,useState,type CSSProperties} from 'react'
import {createRoot} from 'react-dom/client'
import {BranchManagerView} from 'rp:branch'
import {WorkspaceLayoutFrame} from 'rp:frame'
import {WorkspaceContentFrame} from 'rp:content'
import {ApplicationSidebar} from 'rp:sidebar'
import {SessionNavigation} from 'rp:sessions'
import {TimelineSidebar} from 'rp:timeline'
import {FormDialog} from 'rp:dialog'
import {HomeView} from 'rp:home'
import {SpriteIcon} from 'rp:icon'
import {Button,FeedbackProvider,ListRow,useConfirm} from 'rp:ui'
import cover from '../art/cover.webp'
import {ModelCenter,type ModelPage} from './provider-page'
import stylesheet from 'rp:styles'
import branchFit from './branch-fit.css?inline'
import {catalogKey,type Pane,type StageCatalog} from './rp-data'
import {lastPoint,recentBranch,sceneName,type Point} from '../model'
const dateTime=new Intl.DateTimeFormat('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})

export type InitialPane=Pane|ModelPage
function Screen({s,initial,restore,returnToRoom}:{s:StageCatalog;initial:InitialPane;restore:boolean;returnToRoom?:()=>void}){
 const [pane,setPane]=useState<Pane>(initial==='providers'||initial==='bindings'?'home':initial),[chosen,setChosen]=useState<Point|null>(null),[inspect,setInspect]=useState<Point|null>(null)
 const [role,setRole]=useState(true),[timeline,setTimeline]=useState(true),[roleWidth,setRoleWidth]=useState(196),[timelineWidth,setTimelineWidth]=useState(156),[drag,setDrag]=useState<string|null>(null)
 const point=s.branch.points.find(cp=>cp.id===chosen?.id)??lastPoint(s.branch)
 const [center,setCenter]=useState<ModelPage|null>(initial==='providers'||initial==='bindings'?initial:null)
 const dirty=useRef(false),confirm=useConfirm()
 const centerOpener=useRef<HTMLElement|null>(null)
 function go(next:Pane){setPane(next);setInspect(null);if(next!=='map'&&s.map)s.list()}
 async function mayLeave(){return !dirty.current||await confirm({title:'Discard unsaved changes?',description:'Unsaved form edits will be discarded.',confirmLabel:'Discard'})}
 async function showCenter(next:ModelPage){
  if(next===center||!await mayLeave())return
  if(!center)centerOpener.current=document.activeElement as HTMLElement
  dirty.current=false;setCenter(next)
 }
 const closeCenter=useCallback(()=>{
  dirty.current=false
  if(returnToRoom)returnToRoom()
  else{setCenter(null);requestAnimationFrame(()=>centerOpener.current?.focus())}
 },[returnToRoom])
 async function navigate(next:Pane){
  if(!await mayLeave())return
  if(center&&returnToRoom){closeCenter();return}
  dirty.current=false;setCenter(null);go(next)
 }
 useEffect(()=>{setChosen(null);setInspect(null)},[s.branch.id,s.session.id])
 useEffect(()=>{if(restore&&pane==='sessions')document.querySelector<HTMLButtonElement>('[data-session="'+s.session.id+'"]')?.focus({preventScroll:true})},[restore,pane,s.session.id])
 const value={stage:s,pane,go,point,pick:setChosen,history:(p:Point)=>{setChosen(p);setInspect(p)},role,timeline,setRole,setTimeline,roleWidth,timelineWidth,setRoleWidth,setTimelineWidth,drag,setDrag}
 const hasSide=pane!=='home'&&role, hasTimeline=pane==='map'&&timeline
 const stateClasses=['rp-root ui-theme',hasSide?'':'is-role-hidden',hasTimeline?'':'is-timeline-hidden',drag?'is-resizing':''].join(' ')
 return <catalogKey.Provider value={value}><div className={stateClasses} style={{'--main-role-w':hasSide?roleWidth+'px':'0px','--main-timeline-w':hasTimeline?timelineWidth+'px':'0px'} as CSSProperties}>
  <nav className="activity-rail" aria-label="作品导航">
    <div className="home-anchor"><button title={returnToRoom?'返回游戏':'作品库'} className={'act-item home-nav-item '+(!center&&pane==='home'?'active':'')} onClick={()=>void navigate('home')}><span className="act-pill"/><span className="act-box"><SpriteIcon name="icon-home" viewBox="0 0 256 256"/></span></button></div>
    <div className="rail-application-stack"><div className="application-shortcut-group"><button title="光与水的孩子 · Lutie" className={'act-item '+(!center&&pane!=='home'?'active':'')} onClick={()=>void navigate('sessions')}><span className="act-pill"/><span className="act-box char-avatar-box"><img src={cover} alt=""/></span></button></div></div>
    <div className="tool-group">
      <button className={'tool-btn '+(center==='providers'?'active':'')} title="模型与供应商" onClick={()=>void showCenter('providers')}><SpriteIcon name="icon-plug" viewBox="0 0 256 256" className="solid-icon"/></button>
      <button className={'tool-btn '+(center==='bindings'?'active':'')} title="模型槽位" onClick={()=>void showCenter('bindings')}><SpriteIcon name="icon-settings" viewBox="0 0 256 256" className="solid-icon"/></button>
    </div>
  </nav>
  {center?<ModelCenter key={center} page={center} onClose={closeCenter} onDirty={v=>{dirty.current=v}}/>:<>
  <WorkspaceLayoutFrame mode={pane==='home'?'home':'session'} documentTabs={null} rolePanel={hasSide?<ApplicationSidebar mode="sessions"><SessionNavigation/></ApplicationSidebar>:null} secondaryPanel={pane==='map'?<TimelineSidebar/>:null}>
   <WorkspaceContentFrame>
    {pane==='home'?<HomeView/>:pane==='map'?<BranchManagerView/>:
    <section className="records-workspace-view"><div className="records-hub-shell"><header className="records-hub-head"><div><span className="records-hub-kicker">Lutie · 0.4.0</span><h1>光与水的孩子</h1></div><div className="records-hub-actions"><Button appearance="quiet" density="compact" onClick={()=>s.resume(s.sessions[0])}>▶ 继续最近观测</Button><Button appearance="quiet" density="compact" onClick={s.create}>＋ 新建观测会话</Button></div></header>
    <section className="records-hub-panel"><div className="records-hub-panel-head"><span>观测会话</span><em>{s.sessions.length} sessions</em></div>
      {s.sessions.map(session=>{
       const recent=recentBranch(session)
       return <div className="session-entry" key={session.id}>
        <ListRow className="records-hub-row" data-session={session.id} aria-label={'查看会话 '+session.title+' 的谱系'} onClick={()=>{s.selectSession(session.id);setPane('map')}}>
         <span className="records-hub-row-main"><strong>{session.title}</strong><em>{recent.name} · Cycle 01 / 切面 01 / {sceneName[lastPoint(recent).scene]} · {dateTime.format(session.updatedAt)}</em></span>
        </ListRow>
        <Button density="compact" appearance="quiet" aria-label={'继续 '+session.title} onClick={()=>s.resume(session)}>▶ 继续</Button>
       </div>
      })}
    </section></div></section>}
   </WorkspaceContentFrame>
  </WorkspaceLayoutFrame>
  {inspect&&<HistoryDialog point={inspect} head={inspect.id===lastPoint(s.branch).id} close={()=>setInspect(null)} read={()=>{s.read(s.branch,inspect);setInspect(null)}}/>}
 </>}</div></catalogKey.Provider>
}
function HistoryDialog({point,head,close,read}:{point:Point;head:boolean;close:()=>void;read:()=>void}){
 return <FormDialog open label="读取检查点" title={point.label} size="sm" onClose={close} description={point.time} footer={<><Button density="compact" onClick={close}>取消</Button><Button density="compact" onClick={read}>{head?'读取并进入':'从此新建分支并进入'}</Button></>}><p>{head?'读取本支当前位置。':'将从此历史检查点新建分支，原分支保留现有进度。'}</p></FormDialog>
}
export function mountRp(el:HTMLElement,initial:InitialPane,restore:boolean,returnToRoom?:()=>void){
 const css=document.createElement('style');css.textContent=stylesheet+'\n'+branchFit;document.head.append(css)
 const root=createRoot(el)
 return {update:(s:StageCatalog)=>root.render(<FeedbackProvider><Screen s={s} initial={initial} restore={restore} returnToRoom={returnToRoom}/></FeedbackProvider>),dispose:()=>{root.unmount();css.remove()}}
}
