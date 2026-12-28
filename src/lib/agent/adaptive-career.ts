import type { Page } from "playwright";
import { observeForm,readField } from "./adaptive-observe";
import { classifyField,publicCareerUrl,freshConfirmation,type FactKey } from "./adaptive-domain";
import { settingsSchema,isRecent,deliveryKey } from "./domain";
import { providerConfigured,provider,launchSession,releaseSession,waitForSessionClose,pageFor,type AgentDb } from "./cloud-browser";
import { recordEvent } from "./application-events";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
type Job={id:string;company:string;title:string;portal:string;published_at:string|null;status:string;email_status:string;application_channel:string|null;application_url:string|null;application_portal:string|null;planned_channel:string|null};
async function verifiedDestination(url:string){
  const u=publicCareerUrl(url);
  // Reject private/loopback/link-local addresses before launching the remote browser. Provider also restricts top-level navigation.
  const addresses=await lookup(u.hostname,{all:true});
  if(!addresses.length||addresses.some(a=>a.family!==4||!isIP(a.address)||/^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|19[89]\.(?:18|19)\.|22[4-9]\.|23\d\.|24\d\.|25[0-5]\.)/.test(a.address)))throw new Error("Career host must resolve to public IPv4 addresses.");
  return u;
}
function sameOrigin(page:Page,origin:string){if(new URL(page.url()).origin!==origin)throw new Error("Destination changed. Approve the new employer site separately.");}
async function gate(page:Page,origin:string){
  sameOrigin(page,origin);
  if(/\/(?:login|signin|auth|challenge|captcha|checkpoint)(?:[/?#]|$)/i.test(page.url())||await page.locator("input[type=password],iframe[src*=captcha],iframe[title*=CAPTCHA i]").first().isVisible().catch(()=>false))throw new Error("Login or verification requires manual review.");
}
async function factsAndJob(db:AgentDb,userId:string,id:string){
  const [j,s]=await Promise.all([db.from("agent_opportunities").select("*").eq("id",id).eq("user_id",userId).single(),db.from("agent_settings").select("*").eq("user_id",userId).single()]);
  if(j.error||s.error||!j.data||!s.data)throw new Error("Opportunity or settings unavailable.");
  return {job:j.data as Job,settings:settingsSchema.parse(s.data)};
}
export async function approveAdaptive(db:AgentDb,userId:string,id:string,url:string){
  const {job,settings}=await factsAndJob(db,userId,id);
  if(!settings.allow_adaptive_career||!settings.allow_browser_preparation||settings.mode==="discover"||!isRecent(job.published_at,settings.lookback_hours)||job.email_status!=="not_sent"||job.application_channel||!["new","review","approved","skipped"].includes(job.status))throw new Error("Recent eligible job and adaptive career permission required.");
  const dest=await verifiedDestination(url);
  const r=await db.from("agent_opportunities").update({status:"approved",planned_channel:"career_page",application_portal:"Adaptive career",application_url:dest.href}).eq("user_id",userId).eq("id",id).eq("email_status","not_sent").is("application_channel",null).select("id");
  if(r.error||!r.data?.length)throw new Error("Could not save career-page approval.");
}
async function closeSession(db:AgentDb,userId:string,id:string){
  const r=await db.from("agent_career_sessions").select("*").eq("user_id",userId).eq("opportunity_id",id).maybeSingle();
  if(r.error||!r.data)throw new Error("No career browser session.");
  await db.from("agent_career_sessions").update({state:"closing"}).eq("user_id",userId).eq("opportunity_id",id);
  if(r.data.session_id){await releaseSession(r.data.session_id);await waitForSessionClose(r.data.session_id,true);}
  if(r.data.context_id)await provider().contexts.delete(r.data.context_id);
  const d=await db.from("agent_career_sessions").delete().eq("user_id",userId).eq("opportunity_id",id);if(d.error)throw new Error("Could not remove the closed session.");
}
export async function finishAdaptive(db:AgentDb,userId:string,id:string){const row=await db.from("agent_career_sessions").select("state,expires_at,created_at").eq("user_id",userId).eq("opportunity_id",id).single();if(row.error||!row.data||row.data.state==="starting"&&Date.parse(row.data.expires_at||row.data.created_at)>Date.now()-600000)throw new Error("Career session is still running.");await closeSession(db,userId,id);}
export async function executeAdaptive(db:AgentDb,userId:string,id:string,submit:boolean,scheduled=false){
  const {job,settings}=await factsAndJob(db,userId,id);
  if(!providerConfigured()||!settings.allow_adaptive_career||!settings.allow_browser_preparation||settings.mode==="discover"||job.status!=="approved"||job.application_portal!=="Adaptive career"||!job.application_url||job.email_status!=="not_sent"||job.application_channel||!isRecent(job.published_at,settings.lookback_hours))throw new Error("Approved recent employer career URL and browser connection required.");
  if(submit&&(!settings.allow_portal_submit||(scheduled&&!settings.enabled)))throw new Error("Submission permission is disabled.");
  const destination=await verifiedDestination(job.application_url);
  const existing=await db.from("agent_career_sessions").select("*").eq("user_id",userId).eq("opportunity_id",id).maybeSingle();
  if(existing.error)throw new Error("Could not check career session.");
  if(existing.data){if(existing.data.state==="review"&&existing.data.session_id&&Date.parse(existing.data.expires_at)>Date.now()&&!submit){const view=await provider().sessions.debug(existing.data.session_id);return {status:"review",liveUrl:new URL(view.debuggerFullscreenUrl).href,unknownFields:[]};}throw new Error("Close the previous career browser session before starting again.");}
  const claim=await db.from("agent_career_sessions").insert({user_id:userId,opportunity_id:id});if(claim.error)throw new Error("Career browser is already in progress.");
  let browser:Awaited<ReturnType<typeof pageFor>>["browser"]|null=null,keep=false,contextId:string|null=null,sessionId:string|null=null;
  try{
    const ctx=await provider().contexts.create({projectId:process.env.BROWSERBASE_PROJECT_ID});contextId=ctx.id;
    const c=await db.from("agent_career_sessions").update({context_id:contextId}).eq("user_id",userId).eq("opportunity_id",id);if(c.error)throw new Error("Could not reserve isolated career context.");
    const session=await launchSession(contextId,[destination.hostname],true);sessionId=session.id;
    const st=await db.from("agent_career_sessions").update({session_id:session.id,expires_at:session.expiresAt}).eq("user_id",userId).eq("opportunity_id",id);if(st.error)throw new Error("Could not save browser session.");
    const connection=await pageFor(session.connectUrl);browser=connection.browser;const page=connection.page;
    await page.goto(destination.href,{waitUntil:"domcontentloaded",timeout:12000});sameOrigin(page,destination.origin);
    const handoff=async(unknown:string[])=>{
      const result=await db.from("agent_career_sessions").update({state:"review"}).eq("user_id",userId).eq("opportunity_id",id);if(result.error)throw new Error("Could not save manual review session.");
      const view=await provider().sessions.debug(session.id);const link=new URL(view.debuggerFullscreenUrl);if(link.protocol!=="https:")throw new Error("Live view unavailable.");
      await recordEvent(db,userId,job,"career_page","prepared",destination.href,unknown.length?"Manual review required: "+unknown.join("; "):"Known fields prepared; manual review required.");
      keep=true;return {status:"review",liveUrl:link.href,unknownFields:unknown};
    };
    try{await gate(page,destination.origin);}catch{return handoff(["Login or human verification"]);}
    let form=await observeForm(page);
    // Follow a unique, ordinary same-origin application link only. Never click general site actions.
    if(!form){
      const links=page.getByRole("link",{name:/^(apply now|apply for this job|apply for this position|apply)$/i});
      if(await links.count()===1){
        const href=await links.first().getAttribute("href");if(href){const next=new URL(href,page.url());if(next.origin===destination.origin){await page.goto(next.href,{waitUntil:"domcontentloaded",timeout:12000});await gate(page,destination.origin);form=await observeForm(page);}}
      }
    }
    if(!form)return handoff(["Application form not uniquely recognized, redirected, or unsupported embedded form"]);
    const unknown:string[]=[];
    // Never split names automatically; first/last names are independent verified applicant facts.
    const facts=settings.form_facts as Partial<Record<FactKey,string>>;
    for(const f of form.fields){
      const currentMeta=await readField(f.node);if(currentMeta.label!==f.meta.label||currentMeta.type!==f.meta.type){unknown.push("Form changed while preparing");break;}
      const key=classifyField(f.meta);if(!key){unknown.push(f.meta.label||"Unlabelled field");continue;}
      if(key==="resume"){
        const p=await db.from("profiles").select("resume_path").eq("id",userId).single(),path=p.data?.resume_path;
        if(p.error||!path?.startsWith(userId+"/")){unknown.push("Resume");continue;}
        const file=await db.storage.from("resumes").download(path);
        if(file.error||!file.data||file.data.size>5*1024*1024){unknown.push("Resume upload");continue;}
        await f.node.setInputFiles({name:path.split("/").pop()||"resume.pdf",mimeType:path.endsWith(".docx")?"application/vnd.openxmlformats-officedocument.wordprocessingml.document":"application/pdf",buffer:Buffer.from(await file.data.arrayBuffer())});
      }else{
        const value=facts[key];if(!value){unknown.push(f.meta.label);continue;}
        if(f.meta.type==="select-one"){if(!f.meta.options.includes(value)){unknown.push(f.meta.label);continue;}await f.node.selectOption({label:value});}else await f.node.fill(value);
      }
    }
    if(!submit||unknown.length)return handoff(unknown);
    const latest=await observeForm(page);
    if(!latest||latest.fields.length!==form.fields.length)return handoff(["Form fields changed after filling"]);
    for(const f of latest.fields){
      const key=classifyField(f.meta);
      if(!key)return handoff([f.meta.label||"Unknown field"]);
      if(key==="resume"){if(!await f.node.evaluate(el=>(el as HTMLInputElement).files?.length||0))return handoff(["Resume missing"]);}
      else if(!facts[key]||await f.node.inputValue()!==facts[key]&&!(f.meta.type==="select-one"&&await f.node.evaluate(el=>(el as HTMLSelectElement).selectedOptions[0]?.label)===facts[key]))return handoff([f.meta.label||"Unconfirmed value"]);
    }
    form=latest;
    await gate(page,destination.origin);
    const valid=await form.form.evaluate(f=>f instanceof HTMLFormElement&&f.checkValidity());
    const buttons=form.form.getByRole("button",{name:/^(submit application|send application|submit my application)$/i});
    if(!valid||await buttons.count()!==1||!await buttons.first().isEnabled())return handoff(["Form validation or submit control requires review"]);
    const baseline=await page.locator("body").innerText();if(freshConfirmation("",baseline))return handoff(["Existing confirmation already visible; no new application sent"]);
    // Re-fetch permission and reserve across Gmail / employer / portal workflows immediately before submit.
    const fresh=await factsAndJob(db,userId,id);
    if(!fresh.settings.allow_adaptive_career||!fresh.settings.allow_portal_submit||(scheduled&&!fresh.settings.enabled)||fresh.job.status!=="approved"||fresh.job.application_url!==job.application_url||fresh.job.email_status!=="not_sent")return handoff(["Approval changed"]);
    const key=deliveryKey("",job.company,job.title);
    const lock=await db.from("agent_deliveries").insert({user_id:userId,dedupe_key:key,opportunity_id:id});if(lock.error)throw new Error("Duplicate or reserved application.");
    const flag=await db.from("agent_opportunities").update({status:"sending"}).eq("user_id",userId).eq("id",id).eq("status","approved").eq("email_status","not_sent").is("application_channel",null).select("id");if(flag.error||!flag.data?.length)throw new Error("Application state changed; reservation retained.");
    try{
      await buttons.first().click({timeout:5000});
      let confirmed=false;
      for(let n=0;n<5;n++){sameOrigin(page,destination.origin);const after=await page.locator("body").innerText();if(freshConfirmation(baseline,after)){confirmed=true;break;}await page.waitForTimeout(1000);}
      if(!confirmed)throw new Error("No fresh application confirmation.");
      const [a,b]=await Promise.all([db.from("agent_opportunities").update({status:"applied",application_channel:"career_page",applied_at:new Date().toISOString(),application_confirmation:"Fresh application confirmation text observed"}).eq("user_id",userId).eq("id",id),db.from("agent_deliveries").update({status:"sent"}).eq("user_id",userId).eq("dedupe_key",key)]);
      if(a.error||b.error)throw new Error("Receipt storage failed.");
      await recordEvent(db,userId,job,"career_page","confirmed",destination.href,"Fresh application confirmation text observed.");return {status:"confirmed",liveUrl:null,unknownFields:[]};
    }catch{
      await db.from("agent_deliveries").update({status:"uncertain"}).eq("user_id",userId).eq("dedupe_key",key).eq("status","sending");
      await db.from("agent_opportunities").update({status:"uncertain"}).eq("user_id",userId).eq("id",id).is("application_channel",null);
      await recordEvent(db,userId,job,"career_page","uncertain",destination.href,"Submission may have occurred. Do not retry automatically.").catch(()=>{});
      throw new Error("Application outcome uncertain. Check employer confirmation before retrying.");
    }
  }finally{
    if(browser)await browser.close().catch(()=>{});
    if(!keep){
      // If provider resource creation succeeded before storing the ID, attempt explicit cleanup.
      if(sessionId)await releaseSession(sessionId).catch(()=>{});
      await closeSession(db,userId,id).catch(async()=>{if(!sessionId&&contextId)await provider().contexts.delete(contextId).catch(()=>{});});
    }
  }
}
