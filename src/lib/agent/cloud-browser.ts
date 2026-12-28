import Browserbase from "@browserbasehq/sdk";
import { chromium,type Browser,type Page } from "playwright";
import { z } from "zod";
import { adapterSchema,knownPortalHomes,isAllowedPortalUrl,type PortalAdapter } from "./portal-domain";
import { browserSetupIssues } from "./integration-config";
import { createAdminClient } from "@/lib/supabase/admin";

export type AgentDb=ReturnType<typeof createAdminClient>;
export type Connection={user_id:string;portal:string;context_id:string|null;manual_session_id:string|null;manual_expires_at:string|null;status:string;lease_id:string;last_checked_at:string|null;last_error:string|null};
export function providerConfigured(){return browserSetupIssues(process.env).length===0;}
export function provider(){
  if(!providerConfigured())throw new Error("Configure BROWSERBASE_API_KEY and BROWSERBASE_PROJECT_ID first.");
  return new Browserbase({apiKey:process.env.BROWSERBASE_API_KEY!,timeout:12000,maxRetries:0});
}
export function adapters():PortalAdapter[]{
  const raw=process.env.PORTAL_ADAPTERS_JSON;
  if(!raw)return [];
  const result=z.array(adapterSchema).max(7).safeParse(JSON.parse(raw));
  if(!result.success||new Set(result.data.map(x=>x.portal)).size!==result.data.length)throw new Error("Invalid or duplicate authorized portal adapter configuration.");
  return result.data;
}
export function portalConfig(portal:string){
  const a=adapters().find(x=>x.portal===portal);
  if(a)return {url:a.homeUrl,domains:a.allowedDomains,adapter:a};
  const known=knownPortalHomes[portal];
  if(!known)throw new Error("This portal needs an administrator-configured permitted adapter.");
  return {...known,adapter:null};
}
export async function claimPortal(db:AgentDb,userId:string,portal:string):Promise<Connection>{
  const row=await db.from("agent_portal_connections").upsert({user_id:userId,portal},{onConflict:"user_id,portal",ignoreDuplicates:true});
  if(row.error)throw new Error("Could not initialize the cloud connection.");
  const claimed=await db.rpc("agent_portal_claim",{p_user:userId,p_portal:portal});
  if(claimed.error||!claimed.data?.length)throw new Error("Another browser action is in progress. Try again later.");
  return claimed.data[0] as Connection;
}
export async function updateConnection(db:AgentDb,row:Connection,patch:Record<string,unknown>){
  const {data,error}=await db.from("agent_portal_connections").update({...patch,updated_at:new Date().toISOString()}).eq("user_id",row.user_id).eq("portal",row.portal).eq("lease_id",row.lease_id).select("portal");
  if(error||!data?.length)throw new Error("Could not save browser state.");
}
export async function freePortal(db:AgentDb,row:Connection){await updateConnection(db,row,{lease_id:null,lease_until:null});}
export async function launchSession(contextId:string,domains:string[],manual:boolean){
  return provider().sessions.create({projectId:process.env.BROWSERBASE_PROJECT_ID,keepAlive:true,api_timeout:manual?600:180,
    browserSettings:{context:{id:contextId,persist:true},allowedDomains:domains,solveCaptchas:false,recordSession:false,logSession:false,verified:false,advancedStealth:false}});
}
export async function releaseSession(id:string){
  const p=provider();
  const state=await p.sessions.retrieve(id);
  if(state.status==="RUNNING"||state.status==="PENDING")await p.sessions.update(id,{status:"REQUEST_RELEASE",projectId:process.env.BROWSERBASE_PROJECT_ID});
}
export async function waitForSessionClose(id:string,allowError=false){
  for(let i=0;i<5;i++){
    const state=await provider().sessions.retrieve(id);
    if(["COMPLETED","TIMED_OUT","ERROR"].includes(state.status)){
      if(state.status==="ERROR"&&!allowError)throw new Error("Browser provider reported an error. Reconnect and verify login.");
      // Browserbase context persistence is asynchronous after session completion.
      await new Promise(resolve=>setTimeout(resolve,2500));return;
    }
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  throw new Error("Browser is still saving the session. Wait a few seconds and finish again.");
}
export async function pageFor(connectUrl:string):Promise<{browser:Browser;page:Page}>{
  const browser=await chromium.connectOverCDP(connectUrl,{timeout:12000});
  try{const context=browser.contexts()[0];if(!context)throw new Error("No isolated browser context.");
    const page=context.pages()[0]||await context.newPage();page.setDefaultTimeout(4000);return {browser,page};
  }catch(e){await browser.close().catch(()=>{});throw e;}
}
export async function navigateAllowed(page:Page,url:string,domains:string[]){
  if(!isAllowedPortalUrl(url,domains))throw new Error("URL is outside the permitted portal domains.");
  await page.goto(url,{waitUntil:"domcontentloaded",timeout:12000});
  if(!isAllowedPortalUrl(page.url(),domains))throw new Error("The portal redirected outside its authorized domains.");
}
export async function checkGate(page:Page,adapter:PortalAdapter){
  if(!isAllowedPortalUrl(page.url(),adapter.allowedDomains))throw new Error("Unauthorized browser navigation.");
  if(/(?:\/login|\/signin|\/authwall|\/checkpoint)(?:[/?#]|$)/i.test(page.url()))throw new Error("Login or verification required");
  if(await page.locator(adapter.challenge).first().isVisible().catch(()=>false))throw new Error("Human verification required");
  if(await page.locator(adapter.loginRequired).first().isVisible().catch(()=>false))throw new Error("Login or verification required");
}
async function liveView(id:string){
  const data=await provider().sessions.debug(id);
  const url=new URL(data.debuggerFullscreenUrl);
  if(url.protocol!=="https:")throw new Error("Browser live view is unavailable.");
  return url.href;
}
export async function openCloudBrowser(db:AgentDb,userId:string,portal:string,target?:string){
  if(!providerConfigured())throw new Error("Missing "+browserSetupIssues(process.env).join(", ")+". Add to .env.local and restart Next.js.");
  const config=portalConfig(portal);
  const destination=target||config.url;
  if(!isAllowedPortalUrl(destination,config.domains))throw new Error("Destination is outside this portal's permitted domains.");
  const row=await claimPortal(db,userId,portal);let createdSession:string|null=null,createdContext:string|null=null;
  try{
    if(row.manual_session_id){
      const state=await provider().sessions.retrieve(row.manual_session_id);
      if(state.status==="RUNNING"||state.status==="PENDING"){
        if(target)throw new Error("Finish the existing browser session before opening an application.");
        return {liveUrl:await liveView(row.manual_session_id),expiresAt:row.manual_expires_at};
      }
      await waitForSessionClose(row.manual_session_id);
      await updateConnection(db,row,{manual_session_id:null,manual_expires_at:null});
    }
    let contextId=row.context_id;
    if(!contextId){
      const context=await provider().contexts.create({projectId:process.env.BROWSERBASE_PROJECT_ID});
      contextId=context.id;createdContext=contextId;
      await updateConnection(db,row,{context_id:contextId});
      createdContext=null;
    }
    const session=await launchSession(contextId,config.domains,true);createdSession=session.id;
    await updateConnection(db,row,{manual_session_id:session.id,manual_expires_at:session.expiresAt,status:"login_pending",last_error:null});
    const {browser,page}=await pageFor(session.connectUrl);
    let warning:string|undefined;
    try{await navigateAllowed(page,destination,config.domains);}
    catch(e){
      if(target||!(page.url()==="about:blank"||isAllowedPortalUrl(page.url(),config.domains)))throw e;
      warning="The portal did not load automatically. Use the live browser to open the permitted portal manually; do not bypass access restrictions.";
    }finally{await browser.close().catch(()=>{});}
    const url=await liveView(session.id);createdSession=null;
    return {liveUrl:url,expiresAt:session.expiresAt,warning};
  }catch(e){
    if(createdSession){
      await releaseSession(createdSession).catch(()=>{});
      // Keep the ID so the next request can verify provider closure instead of starting another session.
      await updateConnection(db,row,{manual_session_id:createdSession,status:"login_pending",last_error:"Browser setup incomplete; finish or disconnect the session."}).catch(()=>{});
    }
    if(createdContext)await provider().contexts.delete(createdContext).catch(()=>{});
    throw e;
  }finally{await freePortal(db,row);}
}
export async function finishCloudBrowser(db:AgentDb,userId:string,portal:string,confirmed:boolean){
  const row=await claimPortal(db,userId,portal);
  try{
    if(!row.manual_session_id)throw new Error("No active browser session to finish.");
    await releaseSession(row.manual_session_id);await waitForSessionClose(row.manual_session_id);
    await updateConnection(db,row,{manual_session_id:null,manual_expires_at:null,status:confirmed?"connected":"needs_login",last_error:null});
  }finally{await freePortal(db,row);}
}
export async function disconnectCloudBrowser(db:AgentDb,userId:string,portal:string){
  const row=await claimPortal(db,userId,portal);
  try{
    await updateConnection(db,row,{status:"disconnect_pending"});
    if(row.manual_session_id){await releaseSession(row.manual_session_id);await waitForSessionClose(row.manual_session_id,true);}
    if(row.context_id)await provider().contexts.delete(row.context_id);
    await updateConnection(db,row,{status:"not_connected",context_id:null,manual_session_id:null,manual_expires_at:null,last_error:null});
  }finally{await freePortal(db,row);}
}
