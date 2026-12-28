import { NextResponse, NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { extractResumeText,MAX_RESUME_BYTES } from "@/lib/agent/resume-text";
export const runtime="nodejs";
export const maxDuration=30;
function fail(error:string,status:number,code:string){return NextResponse.json({error,code},{status,headers:{"Cache-Control":"no-store"}});}
async function userId(){const client=await createClient();const {data:{user}}=await client.auth.getUser();return user?.id;}
async function extract(file:Blob){
  if(!file.size||file.size>MAX_RESUME_BYTES)return fail("Choose a nonempty PDF or DOCX under 5 MB.",413,"RESUME_SIZE");
  try{
    const text=await extractResumeText(Buffer.from(await file.arrayBuffer()));
    if(!text)return fail("No selectable text found. A scanned resume may need OCR or manual transcription.",422,"RESUME_EMPTY_TEXT");
    return NextResponse.json({text},{headers:{"Cache-Control":"no-store"}});
  }catch{return fail("Could not read the document. Try a text-based PDF or DOCX, or enter verified facts manually.",422,"RESUME_PARSE");}
}
export async function GET(){
  const id=await userId();if(!id)return fail("Sign in first.",401,"AUTH_REQUIRED");
  try{
    const admin=createAdminClient();
    const {data,error}=await admin.from("profiles").select("resume_path").eq("id",id).maybeSingle();
    if(error)return fail("Could not read your profile. Check the Supabase profile schema and server configuration.",503,"PROFILE_QUERY");
    if(!data?.resume_path)return fail("No resume is saved in your app profile. Upload one under My profile or choose a file to extract below.",404,"RESUME_NOT_SAVED");
    if(!data.resume_path.startsWith(id+"/"))return fail("Your saved resume uses an outdated or invalid storage path. Re-upload it under My profile.",409,"RESUME_PATH_INVALID");
    const {data:file,error:downloadError}=await admin.storage.from("resumes").download(data.resume_path);
    if(downloadError||!file)return fail("Could not download the saved resume from private storage. Re-upload it under My profile and check the resumes bucket.",409,"RESUME_DOWNLOAD");
    return extract(file);
  }catch{return fail("Resume storage is unavailable. Check Supabase server settings.",503,"RESUME_STORAGE");}
}
export async function POST(request:NextRequest){
  const id=await userId();if(!id)return fail("Sign in first.",401,"AUTH_REQUIRED");
  if(request.headers.get("origin")!==new URL(process.env.APP_ORIGIN||request.url).origin)return fail("Invalid request origin.",403,"ORIGIN");
  if(Number(request.headers.get("content-length")||0)>MAX_RESUME_BYTES+256*1024)return fail("Maximum resume size is 5 MB.",413,"RESUME_SIZE");
  try{
    const file=(await request.formData()).get("file");
    if(!(file instanceof File)||! /\.(pdf|docx)$/i.test(file.name))return fail("Select a PDF or DOCX.",400,"RESUME_TYPE");
    return extract(file);
  }catch{return fail("Could not read the uploaded document.",400,"RESUME_UPLOAD");}
}
