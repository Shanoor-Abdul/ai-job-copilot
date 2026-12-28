import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { linkedInConfig } from "@/lib/agent/linkedin-api";
export async function GET(){
  const db=await createClient();const {data:{user}}=await db.auth.getUser();if(!user)return NextResponse.json({error:"Sign in first."},{status:401});
  try{const config=linkedInConfig(),state=randomBytes(32).toString("hex"),url=new URL("https://www.linkedin.com/oauth/v2/authorization");
    url.search=new URLSearchParams({client_id:config.client_id,redirect_uri:config.redirect_uri,state,response_type:"code",scope:"openid profile r_member_social_feed w_member_social_feed"}).toString();
    const response=NextResponse.redirect(url);response.cookies.set("agent_linkedin_state",user.id+"."+state,{httpOnly:true,secure:config.redirect_uri.startsWith("https:"),sameSite:"lax",path:"/api/agent/linkedin/callback",maxAge:600});return response;
  }catch{return NextResponse.json({error:"Configure an approved LinkedIn API application."},{status:503});}
}
