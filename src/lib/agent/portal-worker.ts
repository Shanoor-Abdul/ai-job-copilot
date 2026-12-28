import type { Page } from "playwright";
import { adapters,claimPortal,freePortal,updateConnection,launchSession,releaseSession,waitForSessionClose,pageFor,navigateAllowed,checkGate,providerConfigured,type AgentDb } from "./cloud-browser";
import { importSchema,canonicalUrl,isRecent,type Settings } from "./domain";
import { emptySourceCheck,isAllowedPortalUrl,explicitCvEmail,type SourceCheck,type PortalAdapter } from "./portal-domain";
const expected=(portal:string)=>portal==="LinkedIn"?["personal_feed","hiring_posts","jobs"]:["jobs"];
async function scanSource(db:AgentDb,userId:string,settings:Settings,page:Page,adapter:PortalAdapter,source:PortalAdapter["sources"][number]):Promise<SourceCheck>{
  const report=emptySourceCheck(adapter.portal,source.channel,"success","");
  try{
    await navigateAllowed(page,source.url,adapter.allowedDomains);await checkGate(page,adapter);
    const seen=new Set<string>();
    for(let n=0;n<2;n++){
      const cards=page.locator(source.card);
      if(!await cards.first().isVisible().catch(()=>false)){
        await cards.first().waitFor({state:"visible",timeout:3000}).catch(()=>{});
        await checkGate(page,adapter);
        if(!await cards.count()){report.status="partial";report.detail="No visible cards; source may be empty or selectors changed.";break;}
      }
      const count=await cards.count();if(count>30){report.status="partial";report.detail="Visible results capped at 30 cards per page.";}
      const captured=await cards.evaluateAll((elements,s)=>{
        const text=(el:Element,selector?:string)=>selector?el.querySelector(selector)?.textContent?.trim()||"":"";
        return elements.slice(0,30).map(el=>({
          href:el.querySelector(s.link)?.getAttribute("href")||"",
          title:text(el,s.title),company:text(el,s.company),location:text(el,s.location),description:text(el,s.description),recruiter_name:text(el,s.recruiter),
          published:s.published?el.querySelector(s.published)?.getAttribute("datetime")||"": "",
        }));
      },source);
      for(const card of captured){
        try{
          if(!card.href||!card.title||!card.company)continue;
          const url=new URL(card.href,page.url()).href;if(!isAllowedPortalUrl(url,adapter.allowedDomains))continue;
          const canonical=canonicalUrl(url);
          if(seen.has(canonical)){report.duplicates++;continue;}seen.add(canonical);report.discovered++;
          const published=/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(card.published)&&Number.isFinite(Date.parse(card.published))?new Date(card.published).toISOString():null;
          if(!published)report.unknown_dates++;else if(!isRecent(published,settings.lookback_hours))report.old_count++;
          const result=importSchema.safeParse({portal:adapter.portal,source_url:url,title:card.title.slice(0,200),company:card.company.slice(0,200),location:card.location.slice(0,250),description:card.description.slice(0,20000),recruiter_name:card.recruiter_name.slice(0,200)||null,published_at:published,recruiter_email:explicitCvEmail(card.description),email_verified:false,discovery_channel:source.channel});
          if(!result.success){report.status="partial";continue;}
          const inserted=await db.from("agent_opportunities").upsert({...result.data,public_cv_request:source.publicCvRequests&&!!result.data.recruiter_email,user_id:userId,canonical_url:canonical},{onConflict:"user_id,canonical_url",ignoreDuplicates:true}).select("id");
          if(inserted.error)throw new Error("Opportunity storage failed.");
          if(inserted.data?.length)report.new_count++;else {
            report.duplicates++;
            const updated=await db.from("agent_opportunities").update({last_checked_at:new Date().toISOString()}).eq("user_id",userId).eq("canonical_url",canonical);
            if(updated.error)throw new Error("Checkpoint write failed.");
            if(published){const date=await db.from("agent_opportunities").update({published_at:published}).eq("user_id",userId).eq("canonical_url",canonical).is("published_at",null);if(date.error)report.status="partial";}
            if(result.data.recruiter_email&&source.publicCvRequests){const enriched=await db.from("agent_opportunities").update({recruiter_email:result.data.recruiter_email,public_cv_request:true,description:result.data.description,recruiter_name:result.data.recruiter_name}).eq("user_id",userId).eq("canonical_url",canonical).eq("email_verified",false).eq("email_status","not_sent").is("recruiter_email",null);if(enriched.error)report.status="partial";}
          }
        }catch{report.status="partial";report.detail="Some cards could not be stored or parsed.";}
      }
      if(!source.next)break;
      const next=page.locator(source.next).first();
      if(!await next.isVisible().catch(()=>false)||!await next.isEnabled().catch(()=>false))break;
      if(n===1){report.status="partial";report.detail="Pagination capped at two pages.";break;}
      // Only follow actual allowlisted links; avoid arbitrary side effects from clicking a generic selector.
      const href=await next.getAttribute("href").catch(()=>null);if(!href){report.status="partial";report.detail="Pagination link unavailable.";break;}
      await navigateAllowed(page,new URL(href,page.url()).href,adapter.allowedDomains);await checkGate(page,adapter);
    }
  }catch(e){
    const message=e instanceof Error?e.message:"Source failed";
    report.status=/login|verification/i.test(message)?"blocked":"failed";
    report.detail=report.status==="blocked"?"Login or manual verification required.":"Source navigation or collection failed.";
  }
  return report;
}
export async function collectPortals(db:AgentDb,userId:string,settings:Settings,runId:string){
  const reports:SourceCheck[]=[];
  if(!settings.portal_monitoring)return reports;
  const configured=adapters();
  const runPortal=async(portal:string)=>{
    const a=configured.find(x=>x.portal===portal),channels=[...new Set([...expected(portal),...(a?.sources.map(s=>s.channel)||[])])];
    if(!a||!providerConfigured()){
      for(const c of channels)reports.push(emptySourceCheck(portal,c,"not_configured","No authorized automation adapter or Browserbase credentials."));return;
    }
    let row,sessionId:string|null=null,browser:Awaited<ReturnType<typeof pageFor>>["browser"]|null=null;
    try{
      row=await claimPortal(db,userId,portal);
      if(row.status!=="connected"||!row.context_id||row.manual_session_id){
        for(const c of channels)reports.push(emptySourceCheck(portal,c,"blocked","Connect and finish login in the cloud browser first."));return;
      }
      const session=await launchSession(row.context_id,a.allowedDomains,false);sessionId=session.id;
      // Persist the active provider session ID to prevent orphaned/concurrent reuse after a process failure.
      await updateConnection(db,row,{manual_session_id:sessionId,manual_expires_at:session.expiresAt});
      const connection=await pageFor(session.connectUrl);browser=connection.browser;
      let blocked=false;
      for(const c of channels){
        const source=a.sources.find(s=>s.channel===c);
        if(!source){reports.push(emptySourceCheck(portal,c,"not_configured","No authorized source selector configuration."));continue;}
        if(blocked){reports.push(emptySourceCheck(portal,c,"blocked","Previous source requires user verification."));continue;}
        const report=await scanSource(db,userId,settings,connection.page,a,source);reports.push(report);
        if(report.status==="blocked")blocked=true;
      }
      await releaseSession(sessionId);await browser.close().catch(()=>{});browser=null;await waitForSessionClose(sessionId);sessionId=null;
      await updateConnection(db,row,{manual_session_id:null,manual_expires_at:null,status:blocked?"needs_login":"connected",last_checked_at:new Date().toISOString(),last_error:blocked?"Login or verification required":null});
    }catch{
      for(const c of channels)if(!reports.some(r=>r.portal===portal&&r.channel===c))reports.push(emptySourceCheck(portal,c,"failed","Browser session unavailable, locked, or source failed."));
    }finally{
      if(browser)await browser.close().catch(()=>{});
      if(sessionId)await releaseSession(sessionId).catch(()=>{});
      if(row)await freePortal(db,row).catch(()=>{});
    }
  };
  // Run independent isolated portal contexts in parallel. Every selected portal has a reported outcome.
  await Promise.all([...new Set(settings.enabled_portals)].map(runPortal));
  if(reports.length){const result=await db.from("agent_source_checks").insert(reports.map(r=>({...r,user_id:userId,run_id:runId})));if(result.error)throw new Error("Could not persist per-source coverage report.");}
  return reports;
}
