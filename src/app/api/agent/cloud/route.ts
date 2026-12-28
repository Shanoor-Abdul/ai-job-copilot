import { NextRequest,NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { adapters,providerConfigured,openCloudBrowser,finishCloudBrowser,disconnectCloudBrowser } from "@/lib/agent/cloud-browser";
import { browserSetupIssues } from "@/lib/agent/integration-config";
import { namedPortals,knownPortalHomes } from "@/lib/agent/portal-domain";
import { approvePortalApplication,executeBrowserApplication,executeBrowserComment } from "@/lib/agent/browser-actions";
import { approveAdaptive,executeAdaptive,finishAdaptive } from "@/lib/agent/adaptive-career";
import { linkedInConfigured,verifyLinkedInPost,postLinkedInMention } from "@/lib/agent/linkedin-api";
import { linkedInPostUrn } from "@/lib/agent/linkedin-domain";
import { recordEvent } from "@/lib/agent/application-events";
import { deliveryKey } from "@/lib/agent/domain";
export const runtime="nodejs";
export const maxDuration=300;
const bodySchema=z.discriminatedUnion("action",[
  z.object({action:z.literal("open"),portal:z.enum(namedPortals),confirm:z.literal(true)}),
  z.object({action:z.literal("finish"),portal:z.enum(namedPortals),confirmed:z.boolean()}),
  z.object({action:z.literal("disconnect"),portal:z.enum(namedPortals)}),
  z.object({action:z.literal("approve"),id:z.uuid(),portal:z.enum(namedPortals),url:z.url().refine(x=>x.startsWith("https://")),channel:z.enum(["portal","career_page"]),confirm:z.literal(true)}),
  z.object({action:z.literal("approve_adaptive"),id:z.uuid(),url:z.url(),confirm:z.literal(true)}),
  z.object({action:z.literal("prepare_adaptive"),id:z.uuid()}),
  z.object({action:z.literal("submit_adaptive"),id:z.uuid(),confirm:z.literal(true)}),
  z.object({action:z.literal("finish_adaptive"),id:z.uuid()}),
  z.object({action:z.literal("verify_linkedin"),id:z.uuid(),urn:linkedInPostUrn,name:z.string().trim().min(1).max(200),confirm:z.literal(true)}),
  z.object({action:z.literal("linkedin_mention"),id:z.uuid(),confirm:z.literal(true)}),
  z.object({action:z.literal("disconnect_linkedin")}),
  z.object({action:z.literal("review_alert"),id:z.uuid(),title:z.string().trim().min(1).max(200),company:z.string().trim().min(1).max(200),location:z.string().trim().max(250),description:z.string().trim().max(20000),published_at:z.iso.datetime({offset:true}),confirm:z.literal(true)}),
  z.object({action:z.literal("prepare"),id:z.uuid()}),
  z.object({action:z.literal("submit"),id:z.uuid(),confirm:z.literal(true)}),
  z.object({action:z.literal("auto_comment"),id:z.uuid(),confirm:z.literal(true)}),
  z.object({action:z.literal("record_application"),id:z.uuid(),channel:z.enum(["portal","career_page"]),url:z.url().refine(x=>x.startsWith("https://")),evidence:z.string().trim().min(3).max(1000),confirm:z.literal(true)}),
  z.object({action:z.literal("record_comment"),id:z.uuid(),evidence:z.string().trim().min(3).max(1000),confirm:z.literal(true)}),
]);
async function userId(){const c=await createClient();const {data:{user}}=await c.auth.getUser();return user?.id;}
const err=(error:string,status:number)=>NextResponse.json({error},{status});
export async function GET(){
  const id=await userId();if(!id)return err("Sign in first.",401);
  try{
    const db=createAdminClient(),configured=adapters();
    const [connections,events,sources,linkedin,careers]=await Promise.all([
      db.from("agent_portal_connections").select("portal,status,manual_expires_at,last_checked_at,last_error").eq("user_id",id),
      db.from("agent_application_events").select("*").eq("user_id",id).order("created_at",{ascending:false}).limit(250),
      db.from("agent_source_checks").select("*").eq("user_id",id).order("checked_at",{ascending:false}).limit(100),
      db.from("agent_linkedin_oauth").select("expires_at").eq("user_id",id).maybeSingle(),
      db.from("agent_career_sessions").select("opportunity_id,state,expires_at").eq("user_id",id)
    ]);
    if(connections.error||events.error||sources.error)return err("Cloud workflow tables unavailable. Apply 20261230_cloud_portal_workflow.sql.",503);
    if(linkedin.error||careers.error)return err("Adaptive workflow tables unavailable. Apply 20261231_adaptive_workflow.sql.",503);
    const portals=namedPortals.map(portal=>({portal,available:!!(knownPortalHomes[portal]||configured.some(a=>a.portal===portal)),adapter:configured.some(a=>a.portal===portal),sources:configured.find(a=>a.portal===portal)?.sources.map(s=>s.channel)||[],application:!!configured.find(a=>a.portal===portal)?.application,comment:!!configured.find(a=>a.portal===portal)?.comment,...connections.data?.find(c=>c.portal===portal)}));
    return NextResponse.json({providerConfigured:providerConfigured(),browserSetupIssues:browserSetupIssues(process.env),linkedinConfigured:linkedInConfigured(),linkedinConnected:!!linkedin.data&&Date.parse(linkedin.data.expires_at)>Date.now(),careers:careers.data,portals,events:events.data,sources:sources.data});
  }catch{return err("Apply the cloud workflow migration and check the adapter configuration.",503);}
}
export async function POST(request:NextRequest){
  if(request.headers.get("origin")!==new URL(process.env.APP_ORIGIN||request.url).origin)return err("Invalid origin.",403);
  const id=await userId();if(!id)return err("Sign in first.",401);
  const parsed=bodySchema.safeParse(await request.json().catch(()=>null));if(!parsed.success)return err("Invalid browser action or missing confirmation.",400);
  const db=createAdminClient(),p=parsed.data;
  try{
    switch(p.action){
      case "open":return NextResponse.json(await openCloudBrowser(db,id,p.portal));
      case "finish":await finishCloudBrowser(db,id,p.portal,p.confirmed);return NextResponse.json({ok:true});
      case "disconnect":await disconnectCloudBrowser(db,id,p.portal);return NextResponse.json({ok:true});
      case "approve":await approvePortalApplication(db,id,p.id,p.portal,p.url,p.channel);return NextResponse.json({ok:true});
      case "approve_adaptive":await approveAdaptive(db,id,p.id,p.url);return NextResponse.json({ok:true});
      case "prepare_adaptive":return NextResponse.json(await executeAdaptive(db,id,p.id,false));
      case "submit_adaptive":return NextResponse.json(await executeAdaptive(db,id,p.id,true));
      case "finish_adaptive":await finishAdaptive(db,id,p.id);return NextResponse.json({ok:true});
      case "verify_linkedin":await verifyLinkedInPost(db,id,p.id,p.urn,p.name);return NextResponse.json({ok:true});
      case "linkedin_mention":return NextResponse.json(await postLinkedInMention(db,id,p.id));
      case "disconnect_linkedin":{const result=await db.from("agent_linkedin_oauth").delete().eq("user_id",id);if(result.error)throw new Error("Could not disconnect API token.");return NextResponse.json({ok:true});}
      case "review_alert":{const result=await db.from("agent_opportunities").update({title:p.title,company:p.company,location:p.location,description:p.description,published_at:p.published_at,status:"review"}).eq("user_id",id).eq("id",p.id).eq("discovery_channel","job_alert").eq("email_status","not_sent").is("application_channel",null).select("id");if(result.error||!result.data?.length)throw new Error("Alert opportunity unavailable.");return NextResponse.json({ok:true});}
      case "prepare":return NextResponse.json(await executeBrowserApplication(db,id,p.id,false));
      case "submit":return NextResponse.json(await executeBrowserApplication(db,id,p.id,true));
      case "auto_comment":return NextResponse.json(await executeBrowserComment(db,id,p.id));
      case "record_application":{
        const j=await db.from("agent_opportunities").select("*").eq("user_id",id).eq("id",p.id).single();
        if(j.error||!j.data||(j.data.email_status==="sending"||j.data.status==="sending"))throw new Error("Opportunity unavailable or email in progress.");
        const job=j.data;
        if(job.application_channel&&job.application_channel!=="email")throw new Error("Application already recorded.");
        // User attestation is distinct from an automated receipt; prevent future automated submission of the same employer/role.
        const key=deliveryKey("",job.company,job.title);
        const reservation=await db.from("agent_deliveries").upsert({user_id:id,dedupe_key:key,opportunity_id:p.id,status:"sent"},{onConflict:"user_id,dedupe_key",ignoreDuplicates:true});if(reservation.error)throw new Error("Could not record duplicate lock.");
        const update=await db.from("agent_opportunities").update({status:"applied",application_channel:p.channel,application_url:p.url,applied_at:new Date().toISOString(),application_confirmation:p.evidence}).eq("user_id",id).eq("id",p.id).neq("email_status","sending").neq("status","sending");
        if(update.error)throw new Error("Could not save application confirmation.");
        await recordEvent(db,id,job,p.channel,"user_confirmed",p.url,p.evidence);return NextResponse.json({ok:true});
      }
      case "record_comment":{
        const j=await db.from("agent_opportunities").select("*").eq("id",p.id).eq("user_id",id).single();
        if(j.error||!j.data||j.data.email_status!=="sent"||j.data.comment_status==="posted")throw new Error("Confirmed email and unpublished comment required.");
        const update=await db.from("agent_opportunities").update({comment_status:"posted",comment_posted_at:new Date().toISOString(),comment_evidence:p.evidence}).eq("id",p.id).eq("user_id",id).eq("comment_status","not_posted");
        if(update.error)throw new Error("Could not save comment.");
        await recordEvent(db,id,j.data,"comment","user_confirmed",j.data.source_url,p.evidence);return NextResponse.json({ok:true});
      }
    }
  }catch(e){
    // SDK errors can include provider request details; expose only safe app-authored messages.
    const message=e instanceof Error&&!(e.name.includes("API")||e.name.includes("Browser")||/api key|connectUrl|wss:\/\//i.test(e.message))?e.message:"Cloud provider operation failed. Check configuration and session state.";
    return err(message.slice(0,350),409);
  }
}
