import type { Page } from "playwright";
import { adapters,claimPortal,freePortal,updateConnection,launchSession,releaseSession,waitForSessionClose,pageFor,navigateAllowed,checkGate,provider,providerConfigured,type AgentDb } from "./cloud-browser";
import { settingsSchema,isRecent,deliveryKey,commentText } from "./domain";
import { isWithinPrefix,type PortalAdapter } from "./portal-domain";
import { recordEvent,type EventJob } from "./application-events";

type Job=EventJob&{source_url:string;published_at:string|null;application_url:string|null;application_portal:string|null;planned_channel:"portal"|"career_page"|null;status:string;email_status:string;recruiter_name:string|null;comment_status:string;application_channel:string|null};
async function jobAndSettings(db:AgentDb,userId:string,id:string){
  const [j,s]=await Promise.all([db.from("agent_opportunities").select("*").eq("id",id).eq("user_id",userId).single(),db.from("agent_settings").select("*").eq("user_id",userId).single()]);
  if(j.error||s.error||!j.data||!s.data)throw new Error("Opportunity or settings unavailable.");
  return {job:j.data as Job,settings:settingsSchema.parse(s.data)};
}
export async function approvePortalApplication(db:AgentDb,userId:string,id:string,portal:string,url:string,channel:"portal"|"career_page"){
  const {job,settings}=await jobAndSettings(db,userId,id);
  if(settings.mode==="discover"||!settings.allow_browser_preparation)throw new Error("Enable browser preparation and switch out of discovery-only mode.");
  if(!isRecent(job.published_at,settings.lookback_hours)||job.email_status!=="not_sent"||job.application_channel||!["new","review","approved","skipped"].includes(job.status))throw new Error("This job is stale, already applied, or unavailable.");
  const config=adapters().find(a=>a.portal===portal);
  if(!config?.application||!isWithinPrefix(url,config.application.urlPrefix))throw new Error("No authorized application form adapter for this destination.");
  const r=await db.from("agent_opportunities").update({status:"approved",planned_channel:channel,application_portal:portal,application_url:url}).eq("user_id",userId).eq("id",id).eq("email_status","not_sent").is("application_channel",null).select("id");
  if(r.error||!r.data?.length)throw new Error("Could not save application approval.");
}
async function runInBrowser<T>(db:AgentDb,userId:string,adapter:PortalAdapter,action:(page:Page,sessionId:string)=>Promise<{value:T;keepOpen:boolean}>):Promise<T>{
  if(!providerConfigured())throw new Error("Browserbase is not configured.");
  const row=await claimPortal(db,userId,adapter.portal);let sessionId:string|null=null,browser:Awaited<ReturnType<typeof pageFor>>["browser"]|null=null,keep=false;
  try{
    if(row.status!=="connected"||!row.context_id||row.manual_session_id)throw new Error("Connect and finish the selected cloud browser login first.");
    const session=await launchSession(row.context_id,adapter.allowedDomains,true);sessionId=session.id;
    await updateConnection(db,row,{manual_session_id:sessionId,manual_expires_at:session.expiresAt});
    const c=await pageFor(session.connectUrl);browser=c.browser;
    const result=await action(c.page,sessionId);keep=result.keepOpen;
    if(keep)await updateConnection(db,row,{status:"login_pending"});
    return result.value;
  }finally{
    if(browser)await browser.close().catch(()=>{});
    if(sessionId&&!keep){
      try{await releaseSession(sessionId);await waitForSessionClose(sessionId);await updateConnection(db,row,{manual_session_id:null,manual_expires_at:null});}catch{/* Retain session ID for manual reconciliation. */}
    }
    await freePortal(db,row).catch(()=>{});
  }
}
async function fillForm(db:AgentDb,userId:string,page:Page,adapter:PortalAdapter,job:Job,facts:Record<string,string|undefined>){
  const config=adapter.application!;
  if(!job.application_url||!isWithinPrefix(job.application_url,config.urlPrefix))throw new Error("Application URL no longer matches an authorized adapter.");
  await navigateAllowed(page,job.application_url,adapter.allowedDomains);await checkGate(page,adapter);
  if(!isWithinPrefix(page.url(),config.urlPrefix))throw new Error("Unexpected application form.");
  const form=page.locator(config.form);if(await form.count()!==1||!await form.isVisible())throw new Error("Expected application form not found.");
  for(const f of config.fields){
    const input=form.locator(f.selector);if(await input.count()!==1||!await input.isVisible())throw new Error("Configured form field missing.");
    if(f.kind==="file"){
      const p=await db.from("profiles").select("resume_path").eq("id",userId).single();
      const path=p.data?.resume_path;if(p.error||!path?.startsWith(userId+"/"))throw new Error("Upload your latest resume.");
      const file=await db.storage.from("resumes").download(path);
      if(file.error||!file.data||file.data.size>5*1024*1024)throw new Error("Private resume unavailable.");
      await input.setInputFiles({name:path.split("/").pop()||"resume.pdf",mimeType:path.endsWith(".docx")?"application/vnd.openxmlformats-officedocument.wordprocessingml.document":"application/pdf",buffer:Buffer.from(await file.data.arrayBuffer())});
    }else{
      const value=facts[f.key];if(!value)throw new Error("Missing confirmed answer: "+f.key);
      if(f.kind==="select")await input.selectOption({label:value});else await input.fill(value);
    }
  }
  return form;
}
export async function executeBrowserApplication(db:AgentDb,userId:string,id:string,submit:boolean,scheduled=false){
  const {job,settings}=await jobAndSettings(db,userId,id);
  if(settings.mode==="discover"||!settings.allow_browser_preparation||job.status!=="approved"||!job.application_portal||!job.planned_channel||job.email_status!=="not_sent"||job.application_channel||!isRecent(job.published_at,settings.lookback_hours))throw new Error("A recent, approved and unapplied opportunity is required.");
  if(submit&&!settings.allow_portal_submit)throw new Error("Automatic form submission permission is disabled.");
  const adapter=adapters().find(a=>a.portal===job.application_portal);
  if(!adapter?.application)throw new Error("No authorized form adapter configured.");
  const channel=job.planned_channel,config=adapter.application;
  return runInBrowser<{status:string;liveUrl:string|null}>(db,userId,adapter,async(page,sessionId)=>{
    const form=await fillForm(db,userId,page,adapter,job,settings.form_facts);
    const live=async()=>{const view=await provider().sessions.debug(sessionId);const url=new URL(view.debuggerFullscreenUrl);if(url.protocol!=="https:")throw new Error("Live view unavailable");return url.href;};
    if(!submit){await recordEvent(db,userId,job,channel,"prepared",job.application_url,"Form populated using verified answers; user submission not confirmed.");return {value:{status:"prepared",liveUrl:await live()},keepOpen:true};}
    // Refuse unknown inputs/agreements, including optional unanswered questions. No fabricated answers.
    const valid=await form.evaluate((el,selectors)=>{
      const known=new Set(selectors.map(s=>el.querySelector(s)));
      const inputs=[...el.querySelectorAll("input,textarea,select")].filter(i=>{
        const input=i as HTMLInputElement;return !input.disabled&&!["hidden","submit","button","reset"].includes(input.type)&&!!(input.offsetWidth||input.offsetHeight||input.getClientRects().length);
      });
      return inputs.every(i=>known.has(i))&&(el instanceof HTMLFormElement?el.checkValidity():inputs.every(i=>(i as HTMLInputElement).checkValidity()));
    },config.fields.map(f=>f.selector));
    if(!valid)throw new Error("Unrecognized or unanswered form fields require human review; no application submitted.");
    const submitButton=form.locator(config.submit);
    if(await submitButton.count()!==1||!await submitButton.isVisible()||!await submitButton.isEnabled()||await page.locator(config.success).first().isVisible().catch(()=>false))throw new Error("Submit or fresh confirmation selector is ambiguous.");
    const fresh=await jobAndSettings(db,userId,id);
    if(!fresh.settings.allow_portal_submit||(scheduled&&!fresh.settings.enabled)||fresh.job.status!=="approved"||fresh.job.application_url!==job.application_url||fresh.job.application_channel||fresh.job.email_status!=="not_sent")throw new Error("Approval changed. No submission.");
    const key=deliveryKey("",job.company,job.title);
    const reservation=await db.from("agent_deliveries").insert({user_id:userId,dedupe_key:key,opportunity_id:id});
    if(reservation.error){await recordEvent(db,userId,job,channel,"duplicate",job.application_url,"A matching application already exists or is reserved.");throw new Error("Duplicate or reserved application.");}
    const claimed=await db.from("agent_opportunities").update({status:"sending"}).eq("id",id).eq("user_id",userId).eq("status","approved").eq("email_status","not_sent").is("application_channel",null).select("id");
    if(claimed.error||!claimed.data?.length)throw new Error("Application state changed. Reservation retained for manual review.");
    try{
      await submitButton.click({timeout:5000});
      await page.locator(config.success).first().waitFor({state:"visible",timeout:10000});
      await checkGate(page,adapter);
      const evidence=(await page.locator(config.success).first().textContent())?.trim().slice(0,1000)||"Configured confirmation visible";
      const [a,b]=await Promise.all([
        db.from("agent_opportunities").update({status:"applied",application_channel:channel,applied_at:new Date().toISOString(),application_confirmation:evidence}).eq("id",id).eq("user_id",userId),
        db.from("agent_deliveries").update({status:"sent"}).eq("user_id",userId).eq("dedupe_key",key)
      ]);
      if(a.error||b.error)throw new Error("Confirmation storage failed");
      await recordEvent(db,userId,job,channel,"confirmed",job.application_url,evidence);
      return {value:{status:"confirmed",liveUrl:null},keepOpen:false};
    }catch{
      await db.from("agent_deliveries").update({status:"uncertain"}).eq("user_id",userId).eq("dedupe_key",key).eq("status","sending");
      await db.from("agent_opportunities").update({status:"uncertain"}).eq("id",id).eq("user_id",userId).is("application_channel",null);
      await recordEvent(db,userId,job,channel,"uncertain",job.application_url,"Submission may have occurred; verify manually before retry.");
      throw new Error("Submission outcome uncertain. Automatic retry blocked.");
    }
  });
}
export async function executeBrowserComment(db:AgentDb,userId:string,id:string){
  const {job,settings}=await jobAndSettings(db,userId,id);
  const adapter=adapters().find(a=>a.portal===job.portal),config=adapter?.comment;
  if(!adapter||!config||!isWithinPrefix(job.source_url,config.urlPrefix)||!settings.allow_comment||settings.mode==="discover"||job.email_status!=="sent"||job.comment_status==="posted"||!job.recruiter_name||!isRecent(job.published_at,settings.lookback_hours))throw new Error("Confirmed email, recruiter name, recent post and authorized comment adapter required.");
  const existing=await db.from("agent_comment_attempts").select("outcome").eq("user_id",userId).eq("opportunity_id",id).maybeSingle();
  if(existing.error||existing.data)throw new Error("Comment already reserved; reconcile manually.");
  const recruiter=job.recruiter_name;
  return runInBrowser(db,userId,adapter,async(page)=>{
    await navigateAllowed(page,job.source_url,adapter.allowedDomains);await checkGate(page,adapter);
    const editor=page.locator(config.editor);if(await editor.count()!==1||!await editor.isVisible())throw new Error("Comment editor unavailable.");
    await editor.fill("@"+recruiter);
    const mention=page.locator(config.mentionOptions).getByText(recruiter,{exact:true});
    if(await mention.count()!==1||!await mention.isVisible())throw new Error("Recruiter mention cannot be uniquely verified.");
    await mention.click();
    await editor.press("End");await page.keyboard.insertText(" "+commentText(job.title));
    const actual=(await editor.textContent())||await editor.inputValue().catch(()=>"");
    if(!actual.includes(recruiter)||!actual.includes(commentText(job.title)))throw new Error("Comment contents or mention could not be verified.");
    const button=page.locator(config.submit);
    if(await button.count()!==1||!await button.isVisible()||!await button.isEnabled()||await page.locator(config.success).first().isVisible().catch(()=>false))throw new Error("Comment confirmation is ambiguous.");
    const fresh=await jobAndSettings(db,userId,id);if(!fresh.settings.allow_comment||fresh.job.comment_status==="posted"||fresh.job.email_status!=="sent")throw new Error("Comment permission changed.");
    const reserved=await db.from("agent_comment_attempts").insert({user_id:userId,opportunity_id:id});
    if(reserved.error)throw new Error("Comment already reserved; manual verification required.");
    try{
      await button.click({timeout:5000});await page.locator(config.success).first().waitFor({state:"visible",timeout:10000});await checkGate(page,adapter);
      const proof=(await page.locator(config.success).first().textContent())?.trim()||"Configured comment confirmation visible";
      const [a,b]=await Promise.all([db.from("agent_opportunities").update({comment_status:"posted",comment_posted_at:new Date().toISOString(),comment_evidence:proof.slice(0,1000)}).eq("id",id).eq("user_id",userId),db.from("agent_comment_attempts").update({outcome:"confirmed"}).eq("user_id",userId).eq("opportunity_id",id)]);
      if(a.error||b.error)throw new Error("Comment receipt not saved");
      await recordEvent(db,userId,job,"comment","confirmed",job.source_url,proof);return {value:{status:"confirmed"},keepOpen:false};
    }catch{await recordEvent(db,userId,job,"comment","uncertain",job.source_url,"Comment outcome unconfirmed; manual review required.");throw new Error("Comment outcome uncertain; automatic retry blocked.");}
  });
}
