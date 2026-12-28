import { z } from "zod";
import { canonicalUrl,importSchema,isRecent,type Settings } from "./domain";
import { emptySourceCheck,explicitCvEmail,type SourceCheck } from "./portal-domain";
import { linkedInPostUrn,linkedInPersonUrn } from "./linkedin-domain";
import type { AgentDb } from "./cloud-browser";
const providerSchema=z.object({
  portal:z.enum(["LinkedIn","NaukriGulf"]),channel:z.enum(["personal_feed","hiring_posts","jobs"]),userId:z.uuid(),url:z.url().refine(x=>x.startsWith("https://")),
  tokenEnv:z.string().regex(/^[A-Z][A-Z0-9_]{2,80}$/),permissionNote:z.string().trim().min(20).max(1000),publicCvRequests:z.boolean().default(false),
});
const feedItem=z.object({
  external_id:z.string().max(200),source_url:z.url().refine(x=>x.startsWith("https://")),title:z.string().min(1).max(200),company:z.string().min(1).max(200),location:z.string().max(250).default(""),description:z.string().max(20000).default(""),published_at:z.iso.datetime({offset:true}).nullable(),recruiter_name:z.string().max(200).nullable().optional(),post_urn:linkedInPostUrn.optional(),author_urn:linkedInPersonUrn.optional()
});
export function approvedFeeds(){
  const raw=process.env.AUTHORIZED_JOB_FEEDS_JSON;if(!raw)return [];
  return z.array(providerSchema).max(30).parse(JSON.parse(raw));
}
export async function collectAuthorizedFeeds(db:AgentDb,userId:string,settings:Settings,runId:string){
  if(!settings.portal_monitoring)return [];
  const configured=approvedFeeds().filter(x=>x.userId===userId&&settings.enabled_portals.includes(x.portal));
  const reports:SourceCheck[]=[];
  for(const source of configured){
    const report=emptySourceCheck(source.portal,source.channel,"success","Authorized structured feed.");
    try{
      const token=process.env[source.tokenEnv];if(!token)throw new Error("Missing approved feed credential.");
      const url=new URL(source.url);url.searchParams.set("published_after",new Date(Date.now()-settings.lookback_hours*3600000).toISOString());
      const response=await fetch(url,{headers:{authorization:"Bearer "+token,accept:"application/json"},redirect:"error",cache:"no-store",signal:AbortSignal.timeout(15000)});
      if(!response.ok)throw new Error("Feed unavailable.");
      const raw=await response.text();if(raw.length>3_000_000)throw new Error("Feed response too large.");
      const parsed=z.object({items:z.array(feedItem).max(200),has_more:z.boolean().default(false)}).parse(JSON.parse(raw));
      if(parsed.has_more){report.status="partial";report.detail="Provider returned more results than this bounded run can process.";}
      for(const item of parsed.items){
        const host=new URL(item.source_url).hostname,domain=source.portal==="LinkedIn"?"linkedin.com":"naukrigulf.com";
        if(host!==domain&&!host.endsWith("."+domain)){report.status="partial";continue;}
        report.discovered++;
        if(!item.published_at)report.unknown_dates++;else if(!isRecent(item.published_at,settings.lookback_hours))report.old_count++;
        const {post_urn,author_urn,...fields}=item;
        const job=importSchema.parse({...fields,portal:source.portal,recruiter_email:source.publicCvRequests?explicitCvEmail(item.description):null,email_verified:false,discovery_channel:source.channel});
        const key=canonicalUrl(job.source_url);
        const result=await db.from("agent_opportunities").upsert({...job,user_id:userId,canonical_url:key,public_cv_request:source.publicCvRequests&&!!job.recruiter_email,linkedin_post_urn:source.portal==="LinkedIn"?post_urn||null:null,linkedin_author_urn:source.portal==="LinkedIn"?author_urn||null:null},{onConflict:"user_id,canonical_url",ignoreDuplicates:true}).select("id");
        if(result.error){report.status="partial";continue;}
        if(result.data?.length)report.new_count++;else{report.duplicates++;await db.from("agent_opportunities").update({last_checked_at:new Date().toISOString()}).eq("user_id",userId).eq("canonical_url",key);}
      }
    }catch{report.status="failed";report.detail="Authorized feed could not be read or validated; verify approval, URL and credentials.";}
    reports.push(report);
  }
  if(reports.length){const write=await db.from("agent_source_checks").insert(reports.map(r=>({...r,user_id:userId,run_id:runId})));if(write.error)throw new Error("Could not save authorized feed report.");}
  return reports;
}
