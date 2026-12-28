export const MAX_RESUME_BYTES=5*1024*1024;
export async function extractResumeText(buffer:Buffer){
  if(!buffer.length||buffer.length>MAX_RESUME_BYTES)throw new Error("Choose a nonempty resume under 5 MB.");
  let text:string;
  if(buffer.subarray(0,5).toString()==="%PDF-"){
    const {PDFParse}=await import("pdf-parse");
    const parser=new PDFParse({data:buffer});
    try{text=(await parser.getText()).text;}finally{await parser.destroy();}
  }else if(buffer.subarray(0,4).equals(Buffer.from([0x50,0x4b,0x03,0x04]))){
    const mammoth=await import("mammoth");
    text=(await mammoth.extractRawText({buffer})).value;
  }else throw new Error("The file must be a valid PDF or DOCX.");
  return text.replace(/\u0000/g,"").trim().slice(0,12000);
}
