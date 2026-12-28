import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
export const runtime="nodejs";
export const maxDuration=30;
export async function GET(){
  const client=await createClient();const {data:{user}}=await client.auth.getUser();
  if(!user)return NextResponse.json({error:"Sign in first"},{status:401});
  try{
    const admin=createAdminClient();
    const {data,error}=await admin.from("profiles").select("resume_path").eq("id",user.id).maybeSingle();
    if(error||!data?.resume_path?.startsWith(user.id+"/"))return NextResponse.json({error:"Upload your resume first."},{status:400});
    const {data:file,error:downloadError}=await admin.storage.from("resumes").download(data.resume_path);
    if(downloadError||!file||file.size>5*1024*1024)throw new Error("Resume unavailable");
    const buffer=Buffer.from(await file.arrayBuffer());let text="";
    if(data.resume_path.endsWith(".pdf")){
      const {PDFParse}=await import("pdf-parse");const parser=new PDFParse({data:buffer});
      try{text=(await parser.getText()).text;}finally{await parser.destroy();}
    }else if(data.resume_path.endsWith(".docx")){
      const mammoth=await import("mammoth");text=(await mammoth.extractRawText({buffer})).value;
    }
    if(!text.trim())return NextResponse.json({error:"No text extracted. Scanned resumes require manual transcription."},{status:422});
    return NextResponse.json({text:text.trim().slice(0,12000)});
  }catch{return NextResponse.json({error:"Could not extract text from resume. Enter verified facts manually."},{status:422});}
}
