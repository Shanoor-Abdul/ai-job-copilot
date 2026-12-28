import { NextRequest,NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { connectLinkedIn } from "@/lib/agent/linkedin-api";
export async function GET(request:NextRequest){
  const finish=(ok:boolean)=>{const response=NextResponse.redirect(new URL("/dashboard?linkedin="+(ok?"connected":"error")+"#automation",process.env.APP_ORIGIN||request.nextUrl.origin));response.cookies.set("agent_linkedin_state","",{path:"/api/agent/linkedin/callback",maxAge:0});return response;};
  try{const db=await createClient(),{data:{user}}=await db.auth.getUser(),state=request.nextUrl.searchParams.get("state"),code=request.nextUrl.searchParams.get("code");
    if(!user||!state||!code||request.cookies.get("agent_linkedin_state")?.value!==user.id+"."+state)return finish(false);
    await connectLinkedIn(createAdminClient(),user.id,code);return finish(true);
  }catch{return finish(false);}
}
