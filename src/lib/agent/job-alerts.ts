import type { AgentDb } from "./cloud-browser";
import { accessToken } from "./gmail";
import { alertPortal,parseAlertLinks } from "./alert-domain";
import { canonicalUrl,type Settings } from "./domain";
import { emptySourceCheck,type SourceCheck } from "./portal-domain";
type Part={mimeType?:string;body?:{data?:string};parts?:Part[];headers?:{name:string;value:string}[]};
function htmlOf(p:Part):string{
  if(p.mimeType==="text/html"&&p.body?.data)return Buffer.from(p.body.data,"base64url").toString("utf8").slice(0,300000);
  return (p.parts||[]).map(htmlOf).find(Boolean)||"";
}
async function gmailGet(token:string,path:string,query?:URLSearchParams){
  const url=new URL("https://gmail.googleapis.com/gmail/v1/users/me/"+path);
  if(query)url.search=query.toString();
  const r=await fetch(url,{headers:{authorization:"Bearer "+token},cache:"no-store",signal:AbortSignal.timeout(12000)});
  if(!r.ok)throw new Error("Job alert mailbox unavailable.");
  return r.json();
}
export async function collectJobAlerts(db:AgentDb,userId:string,settings:Settings,runId:string){
  if(!settings.monitor_job_alerts)return [];
  const selected=settings.enabled_portals.filter(p=>p==="LinkedIn"||p==="NaukriGulf");
  if(!selected.length)return [];
  const reports:SourceCheck[]=selected.map(p=>emptySourceCheck(p,"job_alert","success","Email alerts only; publication dates and employer names must be verified on the original listing."));
  try{
    const token=await accessToken(userId);
    const since=Math.floor((Date.now()-settings.lookback_hours*3600000)/1000);
    const query=new URLSearchParams({q:`after:${since} {from:linkedin.com from:naukrigulf.com} {subject:job subject:jobs subject:alert}`,maxResults:"25"});
    const list=await gmailGet(token,"messages",query);
    if(list.nextPageToken)for(const r of reports){r.status="partial";r.detail="Mailbox scan capped at 25 alert messages; publication dates remain unverified.";}
    // Only read messages matching the narrow saved query; never follow links or load images.
    for(const message of (list.messages||[]).slice(0,25) as {id:string}[]){
      const data=await gmailGet(token,"messages/"+encodeURIComponent(message.id),new URLSearchParams({format:"full"}));
      const headers:Part["headers"]=data.payload?.headers||[];
      const from=headers?.find(h=>h.name.toLowerCase()==="from")?.value||"";
      const subject=headers?.find(h=>h.name.toLowerCase()==="subject")?.value||"";
      const portal=alertPortal(from);if(!portal||!selected.includes(portal)||!/\b(job|jobs|alert|opportunit(?:y|ies))\b/i.test(subject))continue;
      const report=reports.find(x=>x.portal===portal)!;
      const received=Number(data.internalDate),date=Number.isFinite(received)&&received>=since*1000?new Date(received).toISOString():null;if(!date)continue;
      for(const link of parseAlertLinks(htmlOf(data.payload||{}),portal)){
        report.discovered++;report.unknown_dates++;
        const canonical=canonicalUrl(link.url);
        const result=await db.from("agent_opportunities").upsert({user_id:userId,portal,source_url:link.url,canonical_url:canonical,title:link.title,company:"Employer not verified",location:"",description:"Job alert received through your connected mailbox. Review the original listing before applying.",published_at:null,alert_received_at:date,discovery_channel:"job_alert",recruiter_email:null,email_verified:false,public_cv_request:false},{onConflict:"user_id,canonical_url",ignoreDuplicates:true}).select("id");
        if(result.error){report.status="partial";continue;}
        if(result.data?.length)report.new_count++;else report.duplicates++;
      }
    }
  }catch{for(const r of reports){r.status="blocked";r.detail="Gmail job alert access not available. Connect Gmail and enable portal alerts."}}
  const result=await db.from("agent_source_checks").insert(reports.map(r=>({...r,user_id:userId,run_id:runId})));if(result.error)throw new Error("Could not save alert monitoring report.");
  return reports;
}
