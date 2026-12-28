import { NextRequest,NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { encryptToken,exchangeCode } from "@/lib/agent/gmail";
export async function GET(request:NextRequest){
  const origin=process.env.APP_ORIGIN||request.nextUrl.origin;
  const finish=(ok:boolean)=>{
    const res=NextResponse.redirect(new URL("/dashboard?gmail="+(ok?"connected":"error")+"#automation",origin));
    res.cookies.set("agent_gmail_state","",{path:"/api/agent/gmail/callback",maxAge:0});return res;
  };
  try{
    const db=await createClient();const {data:{user}}=await db.auth.getUser();
    const state=request.nextUrl.searchParams.get("state"),code=request.nextUrl.searchParams.get("code");
    if(!user||!state||!code||request.cookies.get("agent_gmail_state")?.value!==user.id+"."+state)return finish(false);
    const token=await exchangeCode(code);
    if(!token.refresh_token)return finish(false);
    const result=await createAdminClient().from("agent_gmail").upsert({user_id:user.id,encrypted_refresh_token:encryptToken(token.refresh_token,user.id),connected_at:new Date().toISOString()});
    return finish(!result.error);
  }catch{return finish(false);}
}
