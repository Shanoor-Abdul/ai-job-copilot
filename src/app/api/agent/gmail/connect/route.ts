import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { gmailSetupIssues } from "@/lib/agent/integration-config";
import { gmailConfig } from "@/lib/agent/gmail";
export async function GET(){
  const supabase=await createClient();
  const {data:{user}}=await supabase.auth.getUser();
  if(!user)return NextResponse.json({error:"Sign in first."},{status:401});
  const missing=gmailSetupIssues(process.env);
  if(missing.length)return NextResponse.json({error:"Configure "+missing.join(", ")+" in .env.local and restart the app."},{status:503});
  try{
    const {client_id,redirect_uri}=gmailConfig();
    const state=randomBytes(32).toString("hex");
    const url=new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.search=new URLSearchParams({client_id,redirect_uri,state,response_type:"code",access_type:"offline",prompt:"consent",scope:"https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly"}).toString();
    const response=NextResponse.redirect(url);
    response.cookies.set("agent_gmail_state",user.id+"."+state,{httpOnly:true,secure:redirect_uri.startsWith("https:"),sameSite:"lax",path:"/api/agent/gmail/callback",maxAge:600});
    return response;
  }catch{return NextResponse.json({error:"Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and APP_ORIGIN."},{status:503});}
}
