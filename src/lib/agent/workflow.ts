import { createAdminClient } from "@/lib/supabase/admin";
import { canonicalUrl, defaultSettings, settingsSchema, matchJob, deliveryKey, applicationText, isRecent, type Settings, type ImportJob } from "./domain";
import { collectJobAlerts } from "./job-alerts";
import { collectAuthorizedFeeds } from "./authorized-feeds";
import { executeAdaptive } from "./adaptive-career";
import { postLinkedInMention } from "./linkedin-api";
import { collectPortals } from "./portal-worker";
import { executeBrowserApplication,executeBrowserComment } from "./browser-actions";
import { recordEvent } from "./application-events";
import { explicitCvEmail,type SourceCheck } from "./portal-domain";
import { analyzeOpportunity } from "./analysis";
import { accessToken,buildMime,sendGmail,gmailReplyCount,findSentApplication } from "./gmail";
type Db=ReturnType<typeof createAdminClient>;
type Profile={full_name:string|null;resume_path:string|null;tech_stack?:string[]|null;skills?:string[]|null};
type Opportunity=ImportJob & {id:string;status:string;email_status:string;score:number|null;gmail_thread_id:string|null;gmail_message_id:string|null;comment_status:string;ai_analysis:unknown;planned_channel?:string|null;application_channel?:string|null;recruiter_name?:string|null;public_cv_request?:boolean};
const fail=(error:unknown)=>{if(error)throw new Error("Database operation failed. Check the workflow migration.");};
export async function getSettings(db:Db,userId:string):Promise<Settings>{
  const {data,error}=await db.from("agent_settings").select("*").eq("user_id",userId).maybeSingle();fail(error);
  return data?settingsSchema.parse(data):defaultSettings;
}
export async function getProfile(db:Db,userId:string):Promise<Profile>{
  const {data,error}=await db.from("profiles").select("full_name,resume_path,tech_stack,skills").eq("id",userId).maybeSingle();fail(error);
  return data||{full_name:null,resume_path:null,tech_stack:[],skills:[]};
}
const profileSkills=(p:Profile)=>p.tech_stack||[];
export async function importOpportunity(db:Db,userId:string,job:ImportJob){
  const canonical_url=canonicalUrl(job.source_url);
  const {data,error}=await db.from("agent_opportunities").upsert({...job,user_id:userId,canonical_url},{onConflict:"user_id,canonical_url",ignoreDuplicates:true}).select("id");fail(error);
  if(!data?.length){
    const updated=await db.from("agent_opportunities").update({last_checked_at:new Date().toISOString()}).eq("user_id",userId).eq("canonical_url",canonical_url);fail(updated.error);
  }
  return !!data?.length;
}
async function readOpportunity(db:Db,userId:string,id:string):Promise<Opportunity>{
  const {data,error}=await db.from("agent_opportunities").select("*").eq("user_id",userId).eq("id",id).single();fail(error);return data as Opportunity;
}
export async function draftFor(db:Db,userId:string,id:string){
  const [job,settings,profile]=await Promise.all([readOpportunity(db,userId,id),getSettings(db,userId),getProfile(db,userId)]);
  if(!settings.candidate_facts.trim())throw new Error("Save your verified professional facts before preparing an email.");
  return {to:job.recruiter_email,subject:"Application – "+job.title+" – "+(profile.full_name||"Candidate"),body:applicationText(job,settings.candidate_facts,profile.full_name||""),hasResume:!!profile.resume_path?.startsWith(userId+"/")};
}
export async function reviewWithAI(db:Db,userId:string,id:string){
  const [job,settings,profile]=await Promise.all([readOpportunity(db,userId,id),getSettings(db,userId),getProfile(db,userId)]);
  const analysis=await analyzeOpportunity({title:job.title,company:job.company,location:job.location,description:job.description},settings.candidate_facts,profileSkills(profile));
  const {error}=await db.from("agent_opportunities").update({ai_analysis:analysis}).eq("user_id",userId).eq("id",id);fail(error);return analysis;
}
export async function executeEmail(db:Db,userId:string,id:string,automatic=false){
  const [job,settings,profile]=await Promise.all([readOpportunity(db,userId,id),getSettings(db,userId),getProfile(db,userId)]);
  if(settings.mode==="discover")throw new Error("Discovery-only mode is enabled.");
  if(!job.recruiter_email)throw new Error("The hiring post must contain a CV-request email.");
  if(!job.email_verified){
    if(!automatic||!settings.allow_discovered_email||!settings.ai_enabled||!job.public_cv_request||explicitCvEmail(job.description)!==job.recruiter_email.toLowerCase())throw new Error("Public CV-request email needs manual verification.");
    // Re-evaluate current confirmed facts and mandatory eligibility; never act on a stale model result.
    const eligibility=await reviewWithAI(db,userId,id);
    if(eligibility.verdict!=="strong"||eligibility.mandatoryEligibility!=="confirmed"||eligibility.gaps.length)throw new Error("Mandatory eligibility is uncertain. Review application manually.");
  }
  if(!isRecent(job.published_at,settings.lookback_hours))throw new Error("Publication date is missing or outside your search window.");
  if(job.planned_channel||job.application_channel)throw new Error("A portal application has been planned or completed.");
  if(job.email_status!=="not_sent"||!["new","review","approved"].includes(job.status))throw new Error("Application was already processed or is not eligible for sending.");
  if(automatic&&(!settings.enabled||settings.mode!=="auto_email"||!matchJob(job,settings,profileSkills(profile)).eligible))throw new Error("Automatic sending is not authorized or the match threshold was not met.");
  if(!profile.resume_path?.startsWith(userId+"/")||!settings.candidate_facts.trim()||!profile.full_name?.trim())throw new Error("Upload a resume and save verified facts and name first.");
  const draft=await draftFor(db,userId,id);
  const token=await accessToken(userId);
  if(await findSentApplication(token,job.recruiter_email,job.title)){await recordEvent(db,userId,job,"email","duplicate",job.recruiter_email,"Possible matching message in Gmail Sent.");throw new Error("Possible duplicate in Gmail Sent. Review it before applying again.");}
  const {data:file,error:fileError}=await db.storage.from("resumes").download(profile.resume_path);
  if(fileError||!file||file.size>5*1024*1024)throw new Error("Could not load private resume.");
  const filename=profile.resume_path.split("/").pop()||"resume.pdf";
  const contentType=filename.toLowerCase().endsWith(".docx")?"application/vnd.openxmlformats-officedocument.wordprocessingml.document":"application/pdf";
  const raw=buildMime({to:job.recruiter_email,subject:draft.subject,body:draft.body,filename,contentType,file:Buffer.from(await file.arrayBuffer())});
  // Claim by user + normalized vacancy + email; retain lock even if outcome is unclear.
  const key=deliveryKey(job.recruiter_email,job.company,job.title);
  const reserved=await db.from("agent_deliveries").insert({user_id:userId,dedupe_key:key,opportunity_id:id});
  if(reserved.error)throw new Error("Delivery already reserved or unavailable. Check history before trying again.");
  const claim=await db.from("agent_opportunities").update({status:"sending",email_status:"sending"}).eq("user_id",userId).eq("id",id).eq("email_status","not_sent").in("status",["new","review","approved"]).select("id");
  if(claim.error||!claim.data?.length)throw new Error("Job status changed; no message was sent. Delivery reservation requires manual review.");
  try{
    const receipt=await sendGmail(token,raw);
    const now=new Date().toISOString();
    const [a,b]=await Promise.all([
      db.from("agent_opportunities").update({status:"sent",email_status:"sent",application_channel:"email",applied_at:now,application_confirmation:receipt.id,gmail_message_id:receipt.id,gmail_thread_id:receipt.threadId||null,sent_at:now}).eq("user_id",userId).eq("id",id),
      db.from("agent_deliveries").update({status:"sent"}).eq("user_id",userId).eq("dedupe_key",key)
    ]);
    if(a.error||b.error)throw new Error("Delivery receipt could not be fully stored");
    await recordEvent(db,userId,job,"email","confirmed",job.recruiter_email,receipt.id||null);
    return receipt;
  }catch{
    await Promise.all([
      db.from("agent_opportunities").update({status:"uncertain",email_status:"uncertain"}).eq("user_id",userId).eq("id",id).eq("email_status","sending"),
      db.from("agent_deliveries").update({status:"uncertain"}).eq("user_id",userId).eq("dedupe_key",key).eq("status","sending")
    ]);
    await recordEvent(db,userId,job,"email","uncertain",job.recruiter_email,"Gmail or receipt storage did not confirm the complete operation.").catch(()=>{});
    throw new Error("Delivery outcome uncertain. Check Gmail Sent; automatic retry is blocked.");
  }
}
type Claim=Settings & {user_id:string;lease_id:string};
export async function runAgent(db:Db,userId?:string){
  const {data,error}=await db.rpc("agent_claim",{p_user:userId||null});fail(error);
  const claimed=(data as Claim[]|null)?.[0];if(!claimed)return null;
  const id=claimed.user_id,settings=settingsSchema.parse(claimed);
  const report={newJobs:0,checked:0,matched:0,sent:0,replies:0,aiReviewed:0,skipped:0,portalApplied:0,commentsPosted:0,sourceChecks:[] as SourceCheck[],limitations:["Only administrator-authorized portal adapters are polled.","Unknown publication dates excluded from automatic matching."],errors:[] as string[]};
  let status="success",runId:string|null=null,aiAttempts=0,emailAttempts=0;
  try{
    const run=await db.from("agent_runs").insert({user_id:id}).select("id").single();fail(run.error);if(!run.data)throw new Error("Unable to create run report");runId=run.data.id;
    const profile=await getProfile(db,id);
    try{report.sourceChecks=await collectPortals(db,id,settings,runId!);report.newJobs+=report.sourceChecks.reduce((sum,r)=>sum+r.new_count,0);if(report.sourceChecks.some(r=>r.status!=="success"))report.errors.push("Some selected portal sources were not fully checked. See source coverage.");}catch{report.errors.push("Cloud portal collection failed; public sources will still be checked.");}
    try{const sources=await collectAuthorizedFeeds(db,id,settings,runId!);report.sourceChecks.push(...sources);report.newJobs+=sources.reduce((n,r)=>n+r.new_count,0);if(sources.some(r=>r.status!=="success"))report.errors.push("Authorized feed not fully checked.");}catch{report.errors.push("Authorized feed unavailable.");}
    try{const alerts=await collectJobAlerts(db,id,settings,runId!);report.sourceChecks.push(...alerts);report.newJobs+=alerts.reduce((n,r)=>n+r.new_count,0);if(alerts.some(r=>r.status!=="success"))report.errors.push("Some job alerts were not fully checked.");}catch{report.errors.push("Job alert monitoring unavailable.");}
    const sync=await db.from("job_sync_runs").select("status,completed_at,source_results").order("started_at",{ascending:false}).limit(1).maybeSingle();
    if(sync.error||!sync.data)report.limitations.push("No public-board sync report available; configure job collection.");else report.limitations.push("Latest public-board sync: "+sync.data.status+" at "+(sync.data.completed_at||"in progress"));
    const cutoff=new Date(Date.now()-settings.lookback_hours*3600000).toISOString();
    // Global jobs come only from separately synchronized authorized public board APIs.
    const {data:jobs,error:jobsError}=await db.from("jobs").select("source,external_id,title,company_name,location_text,country,city,description,apply_url,published_at").eq("is_active",true).gte("published_at",cutoff).lte("published_at",new Date().toISOString()).order("published_at",{ascending:false}).limit(501);
    fail(jobsError);
    if(jobs&&jobs.length>500)report.limitations.push("Public-board scan capped at 500 newest listings.");
    const candidates=[];
    for(const j of (jobs||[]).slice(0,500)){
      const portal=({greenhouse:"Greenhouse",lever:"Lever",ashby:"Ashby"} as const)[j.source as "greenhouse"|"lever"|"ashby"]||"Other";
      if(!j.apply_url?.startsWith("https://"))continue;
      const input:ImportJob={portal,external_id:j.external_id,source_url:j.apply_url,title:j.title,company:j.company_name,location:[j.location_text,j.city,j.country].filter(Boolean).join(" "),description:(j.description||"").slice(0,20000),published_at:j.published_at,recruiter_email:null,email_verified:false,discovery_channel:"public_board"};
      // Keep only role/location matches from global board; private imported posts remain visible regardless of match.
      if(matchJob(input,settings,profileSkills(profile)).eligible)candidates.push({...input,user_id:id,canonical_url:canonicalUrl(input.source_url)});
    }
    for(let i=0;i<candidates.length;i+=100){const batch=[...new Map(candidates.slice(i,i+100).map(x=>[x.canonical_url,x])).values()];const result=await db.from("agent_opportunities").upsert(batch,{onConflict:"user_id,canonical_url",ignoreDuplicates:true}).select("id");fail(result.error);report.newJobs+=result.data?.length||0;}
    const {data:rows,error:rowsError}=await db.from("agent_opportunities").select("*").eq("user_id",id).in("status",["new","review","approved","skipped"]).gte("published_at",cutoff).order("published_at",{ascending:false}).limit(201);fail(rowsError);
    if(rows&&rows.length>200)report.limitations.push("Private opportunity scan capped at 200 recent rows.");
    for(const job of (rows||[]).slice(0,200) as Opportunity[]){
      const match=matchJob(job,settings,profileSkills(profile));report.checked++;
      if(match.eligible)report.matched++;else report.skipped++;
      const {error:updateError}=await db.from("agent_opportunities").update({score:match.score,reasons:match.reasons,last_checked_at:new Date().toISOString(),status:match.eligible?(job.status==="approved"?"approved":"review"):"skipped"}).eq("id",job.id).eq("user_id",id).in("status",["new","review","approved","skipped"]);fail(updateError);
      if(match.eligible&&settings.ai_enabled&&!job.ai_analysis&&aiAttempts<3){
        aiAttempts++;
        try{await reviewWithAI(db,id,job.id);report.aiReviewed++;}catch{report.errors.push("AI analysis unavailable");}
      }
      // Automated email is bounded and only acts on explicitly user-verified recruiter requests.
      if(match.eligible&&(job.email_verified||(settings.allow_discovered_email&&job.public_cv_request&&!!job.recruiter_email))&&job.email_status==="not_sent"&&!job.planned_channel&&!job.application_channel&&settings.enabled&&settings.mode==="auto_email"&&emailAttempts<3){
        emailAttempts++;
        try{await executeEmail(db,id,job.id,true);report.sent++;}catch(e){report.errors.push(e instanceof Error?e.message:"Email failed");}
      }
    }
    if(settings.enabled&&settings.allow_portal_submit&&settings.mode!=="discover"){
      const queue=await db.from("agent_opportunities").select("id,application_portal").eq("user_id",id).eq("status","approved").eq("email_status","not_sent").not("planned_channel","is",null).gte("published_at",cutoff).limit(1);
      fail(queue.error);for(const job of queue.data||[]){try{if(job.application_portal==="Adaptive career"){const result=await executeAdaptive(db,id,job.id,true,true);if(result.status==="confirmed")report.portalApplied++;else report.errors.push("Career form prepared for manual review.");}else{await executeBrowserApplication(db,id,job.id,true,true);report.portalApplied++;}}catch{report.errors.push("Approved browser application needs review or confirmation.");}}
    }
    if(settings.enabled&&settings.allow_comment&&settings.mode!=="discover"){
      const queue=await db.from("agent_opportunities").select("id,portal,linkedin_post_urn").eq("user_id",id).eq("email_status","sent").eq("comment_status","not_posted").not("recruiter_name","is",null).gte("published_at",cutoff).limit(1);
      fail(queue.error);for(const job of queue.data||[]){try{if(job.portal==="LinkedIn"&&job.linkedin_post_urn)await postLinkedInMention(db,id,job.id,true);else await executeBrowserComment(db,id,job.id);report.commentsPosted++;}catch{report.errors.push("Comment requires permitted adapter or manual review.");}}
    }
    const {data:sent,error:sentError}=await db.from("agent_opportunities").select("id,gmail_thread_id,gmail_message_id,reply_count").eq("user_id",id).eq("email_status","sent").not("gmail_thread_id","is",null).order("sent_at",{ascending:false}).limit(10);fail(sentError);
    if(sent?.length){
      try{
        const token=await accessToken(id);
        for(const job of sent){
          const count=await gmailReplyCount(token,job.gmail_thread_id,job.gmail_message_id);
          report.replies+=Math.max(0,count-job.reply_count);
          const updated=await db.from("agent_opportunities").update({reply_count:count}).eq("id",job.id).eq("user_id",id);fail(updated.error);
        }
      }catch{report.errors.push("Gmail reply monitoring unavailable");}
    }
    if(report.errors.length)status="partial";
  }catch(e){status="failed";report.errors.push(e instanceof Error?e.message:"Workflow failed");}
  finally{
    const now=new Date();
    if(runId){const result=await db.from("agent_runs").update({status,finished_at:now.toISOString(),report}).eq("id",runId).eq("user_id",id);if(result.error)throw new Error("Could not persist run report; lease will expire.");}
    const release=await db.from("agent_settings").update({lease_until:null,lease_id:null,next_run_at:new Date(now.getTime()+settings.interval_minutes*60000).toISOString()}).eq("user_id",id).eq("lease_id",claimed.lease_id);fail(release.error);
  }
  return {runId,status,...report};
}
