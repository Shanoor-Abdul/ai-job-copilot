import { NextRequest,NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { runAgent } from "@/lib/agent/workflow";
export const runtime="nodejs";
export const maxDuration=300;
export async function POST(request:NextRequest){
  if(!process.env.JOB_SYNC_SECRET||request.headers.get("authorization")!=="Bearer "+process.env.JOB_SYNC_SECRET)return NextResponse.json({error:"Unauthorized"},{status:401});
  try{
    // One due user per tick keeps the worker bounded; use a frequent cron for multi-user deployments.
    const result=await runAgent(createAdminClient());
    return NextResponse.json({result});
  }catch{return NextResponse.json({error:"Workflow failed; inspect database and run history."},{status:503});}
}
