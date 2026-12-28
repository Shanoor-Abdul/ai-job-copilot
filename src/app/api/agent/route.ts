import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { settingsSchema,importSchema,commentText } from "@/lib/agent/domain";
import { recordEvent } from "@/lib/agent/application-events";
import { getSettings,importOpportunity,runAgent,draftFor,executeEmail,reviewWithAI } from "@/lib/agent/workflow";
import { gmailSetupIssues } from "@/lib/agent/integration-config";
export const runtime="nodejs";
export const maxDuration=300;
const form=z.discriminatedUnion("action",[
  z.object({action:z.literal("settings"),settings:settingsSchema}),
  z.object({action:z.literal("import"),jobs:z.array(importSchema).min(1).max(100)}),
  z.object({action:z.literal("run")}),
  z.object({action:z.literal("verify_email"),id:z.uuid(),description:z.string().trim().min(1).max(20000),email:z.email().max(254),published_at:z.iso.datetime({offset:true}),confirm:z.literal(true)}).refine(p=>p.description.toLowerCase().includes(p.email.toLowerCase()),"The confirmed email must appear in the supplied post."),
  z.object({action:z.literal("draft"),id:z.uuid()}),
  z.object({action:z.literal("analyze"),id:z.uuid()}),
  z.object({action:z.literal("send"),id:z.uuid(),confirm:z.literal(true)}),
  z.object({action:z.literal("status"),id:z.uuid(),status:z.enum(["approved","interview","rejected","withdrawn"])}),
  z.object({action:z.literal("comment"),id:z.uuid(),markPosted:z.boolean().default(false)})
]);
async function userId(){const supabase=await createClient();const {data:{user}}=await supabase.auth.getUser();return user?.id;}
function jsonError(error:string,status:number){return NextResponse.json({error},{status});}
export async function GET(){
  const id=await userId();if(!id)return jsonError("Sign in first.",401);
  try{
    const db=createAdminClient();
    const [settings,opportunities,runs,gmail]=await Promise.all([getSettings(db,id),db.from("agent_opportunities").select("*").eq("user_id",id).order("first_seen_at",{ascending:false}).limit(250),db.from("agent_runs").select("*").eq("user_id",id).order("started_at",{ascending:false}).limit(20),db.from("agent_gmail").select("connected_at").eq("user_id",id).maybeSingle()]);
    if(opportunities.error||runs.error||gmail.error)throw new Error("Database unavailable");
    return NextResponse.json({settings,opportunities:opportunities.data,runs:runs.data,gmailConnected:!!gmail.data,gmailSetupIssues:gmailSetupIssues(process.env),aiConfigured:!!process.env.ANTHROPIC_API_KEY});
  }catch{return jsonError("Apply the agent workflow migration and configure Supabase.",503);}
}
export async function POST(request:NextRequest){
  if(request.headers.get("origin")!==new URL(process.env.APP_ORIGIN||request.url).origin)return jsonError("Invalid origin.",403);
  const id=await userId();if(!id)return jsonError("Sign in first.",401);
  if(Number(request.headers.get("content-length")||0)>2_500_000)return jsonError("Request too large.",413);
  const parsed=form.safeParse(await request.json().catch(()=>null));if(!parsed.success)return jsonError(parsed.error.issues[0]?.message||"Invalid request.",400);
  const p=parsed.data,db=createAdminClient();
  try{
    switch(p.action){
      case "settings":{
        const {error}=await db.from("agent_settings").upsert({user_id:id,...p.settings,next_run_at:new Date().toISOString()},{onConflict:"user_id"});if(error)throw new Error("Could not save settings.");return NextResponse.json({ok:true});}
      case "import":{
        let added=0;for(const job of p.jobs)if(await importOpportunity(db,id,job))added++;return NextResponse.json({added,duplicates:p.jobs.length-added});}
      case "run":{
        const {error}=await db.from("agent_settings").upsert({user_id:id},{onConflict:"user_id",ignoreDuplicates:true});if(error)throw new Error("Could not initialize workflow.");
        const result=await runAgent(db,id);if(!result)return jsonError("A run is already in progress.",409);return NextResponse.json({result});}
      case "verify_email":{
        const {data,error}=await db.from("agent_opportunities").update({description:p.description,recruiter_email:p.email,email_verified:true,published_at:p.published_at,status:"review"}).eq("user_id",id).eq("id",p.id).eq("email_status","not_sent").in("status",["new","review","skipped","approved"]).select("id");
        if(error||!data?.length)return jsonError("Opportunity cannot be updated.",409);return NextResponse.json({ok:true});}
      case "draft":return NextResponse.json(await draftFor(db,id,p.id));
      case "analyze":return NextResponse.json({analysis:await reviewWithAI(db,id,p.id)});
      case "send":return NextResponse.json({receipt:await executeEmail(db,id,p.id)});
      case "status":{
        const {data,error}=await db.from("agent_opportunities").update({status:p.status}).eq("user_id",id).eq("id",p.id).neq("email_status","sending").neq("email_status","uncertain").select("id");if(error||!data?.length)return jsonError("Opportunity unavailable or delivery still unconfirmed.",409);return NextResponse.json({ok:true});}
      case "comment":{
        const {data,error}=await db.from("agent_opportunities").select("id,title,company,portal,source_url,email_status,comment_status").eq("user_id",id).eq("id",p.id).single();
        if(error||data.email_status!=="sent")return jsonError("A confirmed email is required before using this comment.",409);
        if(p.markPosted){if(data.comment_status==="posted")return jsonError("Comment already recorded.",409);const {error:e}=await db.from("agent_opportunities").update({comment_status:"posted",comment_posted_at:new Date().toISOString(),comment_evidence:"User marked comment as posted"}).eq("id",p.id).eq("user_id",id);if(e)throw new Error("Could not record comment.");await recordEvent(db,id,data,"comment","user_confirmed",data.source_url,"User marked comment as posted.");}
        return NextResponse.json({comment:commentText(data.title)});}
    }
  }catch(error){return jsonError(error instanceof Error?error.message:"Workflow request failed.",409);}
}
