import { createCipheriv,createDecipheriv,randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
const GOOGLE_TOKEN="https://oauth2.googleapis.com/token";
export function gmailConfig() {
  const client_id=process.env.GOOGLE_CLIENT_ID,client_secret=process.env.GOOGLE_CLIENT_SECRET,origin=process.env.APP_ORIGIN;
  if(!client_id||!client_secret||!origin) throw new Error("Gmail OAuth is not configured");
  return {client_id,client_secret,redirect_uri:new URL("/api/agent/gmail/callback",origin).href};
}
function key() {
  const value=Buffer.from(process.env.AGENT_ENCRYPTION_KEY||"","base64");
  if(value.length!==32) throw new Error("AGENT_ENCRYPTION_KEY must be a base64 encoded 32-byte key");
  return value;
}
export function encryptToken(token:string,userId:string) {
  const iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key(),iv);
  cipher.setAAD(Buffer.from(userId));
  const ciphertext=Buffer.concat([cipher.update(token,"utf8"),cipher.final()]);
  return [iv,cipher.getAuthTag(),ciphertext].map(x=>x.toString("base64url")).join(".");
}
export function decryptToken(token:string,userId:string) {
  const [iv,tag,body]=token.split(".").map(x=>Buffer.from(x,"base64url"));
  const cipher=createDecipheriv("aes-256-gcm",key(),iv);
  cipher.setAAD(Buffer.from(userId));cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(body),cipher.final()]).toString("utf8");
}
async function tokenRequest(fields:Record<string,string>) {
  const response=await fetch(GOOGLE_TOKEN,{method:"POST",body:new URLSearchParams(fields),signal:AbortSignal.timeout(15000),cache:"no-store"});
  if(!response.ok) throw new Error("Google OAuth request failed; reconnect Gmail");
  return await response.json() as {access_token?:string;refresh_token?:string};
}
export async function exchangeCode(code:string) {
  return tokenRequest({...gmailConfig(),code,grant_type:"authorization_code"});
}
export async function accessToken(userId:string) {
  const db=createAdminClient();
  const {data,error}=await db.from("agent_gmail").select("encrypted_refresh_token").eq("user_id",userId).maybeSingle();
  if(error||!data) throw new Error("Connect Gmail first");
  const {client_id,client_secret}=gmailConfig();
  const token=await tokenRequest({client_id,client_secret,refresh_token:decryptToken(data.encrypted_refresh_token,userId),grant_type:"refresh_token"});
  if(!token.access_token) throw new Error("Google did not return an access token");
  return token.access_token;
}
export async function revokeGmail(userId:string) {
  const db=createAdminClient();
  const {data,error}=await db.from("agent_gmail").select("encrypted_refresh_token").eq("user_id",userId).maybeSingle();
  if(error) throw new Error("Could not load Gmail connection");
  if(data) {
    const response=await fetch("https://oauth2.googleapis.com/revoke",{method:"POST",body:new URLSearchParams({token:decryptToken(data.encrypted_refresh_token,userId)}),signal:AbortSignal.timeout(15000)});
    if(!response.ok && response.status!==400) throw new Error("Google revocation failed; retry or revoke in Google Account settings");
    const result=await db.from("agent_gmail").delete().eq("user_id",userId);if(result.error) throw result.error;
  }
}
export function buildMime(input:{to:string;subject:string;body:string;filename:string;contentType:string;file:Buffer}) {
  if(!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(input.to) || /[\r\n]/.test(input.to)) throw new Error("Invalid email address");
  const boundary="jobcopilot_"+randomBytes(18).toString("hex");
  const wrap=(b:Buffer)=>b.toString("base64").match(/.{1,76}/g)?.join("\r\n")||"";
  const subject=Buffer.from(input.subject.replace(/[\r\n]/g," ")).toString("base64");
  const filename=input.filename.replace(/[^a-zA-Z0-9._-]/g,"_").slice(-100)||"resume.pdf";
  if(!["application/pdf","application/vnd.openxmlformats-officedocument.wordprocessingml.document"].includes(input.contentType)) throw new Error("Unsupported attachment type");
  return Buffer.from([
    "To: "+input.to,"Subject: =?UTF-8?B?"+subject+"?=","MIME-Version: 1.0",'Content-Type: multipart/mixed; boundary="'+boundary+'"',"",
    "--"+boundary,'Content-Type: text/plain; charset="UTF-8"',"Content-Transfer-Encoding: base64","",wrap(Buffer.from(input.body)),
    "--"+boundary,'Content-Type: '+input.contentType,'Content-Disposition: attachment; filename="'+filename+'"',"Content-Transfer-Encoding: base64","",wrap(input.file),"--"+boundary+"--",""
  ].join("\r\n")).toString("base64url");
}
export async function sendGmail(token:string,raw:string) {
  const response=await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send",{method:"POST",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({raw}),signal:AbortSignal.timeout(20000),cache:"no-store"});
  if(!response.ok) throw new Error("Gmail did not confirm delivery");
  const data=await response.json() as {id?:string;threadId?:string};
  if(!data.id) throw new Error("Gmail returned no message ID");
  return data;
}
export async function gmailReplyCount(token:string,threadId:string,originalId:string) {
  const url="https://gmail.googleapis.com/gmail/v1/users/me/threads/"+encodeURIComponent(threadId)+"?format=minimal";
  const response=await fetch(url,{headers:{authorization:"Bearer "+token},signal:AbortSignal.timeout(10000),cache:"no-store"});
  if(!response.ok) throw new Error("Gmail thread could not be checked");
  const data=await response.json() as {messages?:{id:string;labelIds?:string[]}[]};
  return (data.messages||[]).filter(m=>m.id!==originalId&&!m.labelIds?.includes("SENT")&&!m.labelIds?.includes("DRAFT")).length;
}
// Conservative duplicate check against existing Sent mail, including messages sent outside this application.
export async function findSentApplication(token:string,email:string,title:string){
  const safeTitle=title.replace(/["{}\r\n]/g," ").trim().slice(0,160);
  const url=new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
  url.search=new URLSearchParams({q:`in:sent to:${email} subject:"${safeTitle}"`,maxResults:"1"}).toString();
  const response=await fetch(url,{headers:{authorization:"Bearer "+token},signal:AbortSignal.timeout(10000),cache:"no-store"});
  if(!response.ok)throw new Error("Could not check Gmail Sent for duplicates. No email sent.");
  const data=await response.json() as {messages?:{id:string}[]};
  return !!data.messages?.length;
}
