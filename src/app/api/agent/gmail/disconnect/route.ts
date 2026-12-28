import { NextRequest,NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { revokeGmail } from "@/lib/agent/gmail";
export async function POST(request:NextRequest){
  if(request.headers.get("origin")!==new URL(process.env.APP_ORIGIN||request.url).origin)return NextResponse.json({error:"Invalid origin"},{status:403});
  const db=await createClient();const {data:{user}}=await db.auth.getUser();
  if(!user)return NextResponse.json({error:"Sign in first"},{status:401});
  try{await revokeGmail(user.id);return NextResponse.json({ok:true});}
  catch{return NextResponse.json({error:"Could not disconnect Gmail. Revoke access in your Google account if necessary."},{status:502});}
}
