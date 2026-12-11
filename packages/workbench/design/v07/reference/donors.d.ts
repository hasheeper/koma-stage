declare module 'rp:*' {
 import type {ComponentType,PropsWithChildren} from 'react'
 type Unit=ComponentType<PropsWithChildren<Record<string,unknown>>>
 export const FormDialog:Unit,BranchManagerView:Unit, HomeView:Unit,WorkspaceLayoutFrame:Unit,WorkspaceContentFrame:Unit, ApplicationSidebar:Unit, SessionNavigation:Unit,TimelineSidebar:Unit,SpriteIcon:Unit,ListRow:Unit,Button:Unit,SectionHeader:Unit,FeedbackProvider:Unit,SelectField:Unit,CenterShell:Unit,ProviderCenter:Unit
 export function useConfirm():(options:{title:string;description:string;confirmLabel:string;tone?:string})=>Promise<boolean>
 const styles:string
 export default styles
}
declare module 'ask-css/*' {const css:string;export default css}
declare module 'ask-src/*.vue' {import type {DefineComponent} from 'vue';const c:DefineComponent;export default c}

declare module 'ask:globals' {const css:string;export default css}
declare module 'ask-src/app/ask.ts' {export const askKey:symbol}
declare module 'ask-src/app/ui.ts' {export const uiKey:symbol;export function createUi():{toast:(text:string,tone?:string)=>void};export function useUi():ReturnType<typeof createUi>;export function message(error:unknown):string}
declare module 'ask-src/app/annotations.ts' {export const annotationsKey:symbol}
declare module 'ask-src/shared/files.ts' {export function copyText(text:string):Promise<void>;export function download(blob:Blob,name:string):void}

declare module 'ask:chrome' {const css:string;export default css}
declare module 'ask-src/ask/presentation.ts' {export const toolIcons:Readonly<Record<string,string>>}
