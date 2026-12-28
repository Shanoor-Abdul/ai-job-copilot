import { encryptToken,decryptToken } from "./gmail";
import { linkedInCommentPayload,linkedInPostUrn,linkedInPersonUrn } from "./linkedin-domain";
import { settingsSchema,isRecent,commentText } from "./domain";
import { recordEvent } from "./application-events";
import type { AgentDb } from "./cloud-browser";
export function linkedInConfigured(){return !!(process.env.LINKEDIN_CLIENT_ID&&process.env.LINKEDIN_CLIENT_SECRET&&process.env.LINKEDIN_API_VERSION&&process.env.APP_ORIGIN);}
export function linkedInConfig(){
  if(!linkedInConfigured()||!/^\d{6}$/.test(process.env.LINKEDIN_API_VERSION!))throw new Error("Configure an approved LinkedIn app and supported API version.");
  return {client_id:process.env.LINKEDIN_CLIENT_ID!,client_secret:process.env.LINKEDIN_CLIENT_SECRET!,redirect_uri:new URL("/api/agent/linkedin/callback",process.env.APP_ORIGIN).href};
}
async function api(token:string,path:string,body?:unknown){
  const r=await fetch("https://api.linkedin.com/rest/"+path,{method:body?"POST":"GET",headers:{authorization:"Bearer "+token,"Linkedin-Version":process.env.LINKEDIN_API_VERSION!,"X-Restli-Protocol-Version":"2.0.0","Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{}),cache:"no-store",signal:AbortSignal.timeout(15000)});
  return r;
}
export async function connectLinkedIn(db:AgentDb,userId:string,code:string){
  const response=await fetch("https://www.linkedin.com/oauth/v2/accessToken",{method:"POST",body:new URLSearchParams({...linkedInConfig(),grant_type:"authorization_code",code}),signal:AbortSignal.timeout(12000),cache:"no-store"});
  if(!response.ok)throw new Error("LinkedIn OAuth token exchange failed.");
  const data=await response.json();
  if(!data.access_token||!Number.isFinite(data.expires_in)||data.expires_in<=0)throw new Error("Provider did not return an access token.");
  const identity=await fetch("https://api.linkedin.com/v2/userinfo",{headers:{authorization:"Bearer "+data.access_token},signal:AbortSignal.timeout(12000),cache:"no-store"});
  if(!identity.ok)throw new Error("LinkedIn identity unavailable.");
  const who=await identity.json();const actor=linkedInPersonUrn.parse("urn:li:person:"+who.sub);
  const result=await db.from("agent_linkedin_oauth").upsert({user_id:userId,actor_urn:actor,encrypted_access_token:encryptToken(data.access_token,userId+":linkedin"),expires_at:new Date(Date.now()+data.expires_in*1000).toISOString()});
  if(result.error)throw new Error("Could not save LinkedIn OAuth connection.");
}
async function connection(db:AgentDb,userId:string){
  const r=await db.from("agent_linkedin_oauth").select("*").eq("user_id",userId).maybeSingle();
  if(r.error||!r.data||Date.parse(r.data.expires_at)<=Date.now()+30000)throw new Error("Connect or renew the approved LinkedIn API account.");
  return {actor:linkedInPersonUrn.parse(r.data.actor_urn),token:decryptToken(r.data.encrypted_access_token,userId+":linkedin")};
}
export async function verifyLinkedInPost(db:AgentDb,userId:string,id:string,urn:string,name:string){
  const post=linkedInPostUrn.parse(urn),conn=await connection(db,userId);
  const job=await db.from("agent_opportunities").select("id,portal,source_url,recruiter_name").eq("user_id",userId).eq("id",id).single();
  if(job.error||job.data?.portal!=="LinkedIn"||!name.trim())throw new Error("Select a LinkedIn opportunity and confirm the recruiter's name.");
  const original=new URL(job.data.source_url);
  if(!(original.hostname==="linkedin.com"||original.hostname.endsWith(".linkedin.com")))throw new Error("Original post is not LinkedIn.");
  const r=await api(conn.token,"posts/"+encodeURIComponent(post));if(!r.ok)throw new Error("Approved LinkedIn Posts API could not retrieve this post.");
  const data=await r.json();if(data.id!==post)throw new Error("Post identity could not be verified.");
  const author=linkedInPersonUrn.parse(data.author);
  // A public URL's activity ID need not equal the share ID. Do not guess the mapping.
  const urlMatch=decodeURIComponent(original.pathname).replace(/\/$/,"")==="/feed/update/"+post;
  if(!urlMatch)throw new Error("Use the exact authorized post URN URL as the opportunity's source; activity IDs cannot be safely converted.");
  const update=await db.from("agent_opportunities").update({linkedin_post_urn:post,linkedin_author_urn:author,recruiter_name:name.trim().slice(0,200)}).eq("user_id",userId).eq("id",id);
  if(update.error)throw new Error("Could not save verified post identity.");
}
export async function postLinkedInMention(db:AgentDb,userId:string,id:string,scheduled=false){
  const [j,s]=await Promise.all([db.from("agent_opportunities").select("*").eq("user_id",userId).eq("id",id).single(),db.from("agent_settings").select("*").eq("user_id",userId).single()]);
  if(j.error||s.error||!j.data||!s.data)throw new Error("Opportunity or settings unavailable.");
  const job=j.data,settings=settingsSchema.parse(s.data);
  if(job.portal!=="LinkedIn"||!job.linkedin_post_urn||!job.linkedin_author_urn||!job.recruiter_name||job.email_status!=="sent"||job.comment_status==="posted"||!settings.allow_comment||settings.mode==="discover"||(scheduled&&!settings.enabled)||!isRecent(job.published_at,settings.lookback_hours))throw new Error("A recent verified post, confirmed email and comment permission are required.");
  const conn=await connection(db,userId);
  const post=await api(conn.token,"posts/"+encodeURIComponent(job.linkedin_post_urn));if(!post.ok)throw new Error("Cannot verify post author through approved API.");
  const current=await post.json();if(current.id!==job.linkedin_post_urn||current.author!==job.linkedin_author_urn)throw new Error("Post identity changed.");
  const payload=linkedInCommentPayload(conn.actor,job.linkedin_post_urn,job.linkedin_author_urn,job.recruiter_name,commentText(job.title));
  const lock=await db.from("agent_comment_attempts").insert({user_id:userId,opportunity_id:id});if(lock.error)throw new Error("Comment already reserved; verify previous outcome.");
  try{
    const r=await api(conn.token,"socialActions/"+encodeURIComponent(job.linkedin_post_urn)+"/comments",payload);
    if(!r.ok)throw new Error("Comment API did not confirm the request.");
    const data=await r.json().catch(()=>({}));const receipt=data.commentUrn||data.id||r.headers.get("x-restli-id")||r.headers.get("x-resourceidentity-urn");if(!receipt)throw new Error("No comment receipt.");
    const [a,b]=await Promise.all([db.from("agent_opportunities").update({comment_status:"posted",comment_posted_at:new Date().toISOString(),comment_evidence:String(receipt)}).eq("id",id).eq("user_id",userId),db.from("agent_comment_attempts").update({outcome:"confirmed"}).eq("user_id",userId).eq("opportunity_id",id)]);
    if(a.error||b.error)throw new Error("Could not save comment receipt.");
    await recordEvent(db,userId,job,"comment","confirmed",job.source_url,String(receipt));return {status:"confirmed",receipt};
  }catch{await recordEvent(db,userId,job,"comment","uncertain",job.source_url,"LinkedIn did not provide a confirmed stored receipt. Manual review required.").catch(()=>{});throw new Error("Comment unconfirmed; retry blocked.");}
}
