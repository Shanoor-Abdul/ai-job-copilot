import { z } from "zod";
export const linkedInPostUrn=z.string().regex(/^urn:li:(?:ugcPost|share):\d+$/);
export const linkedInPersonUrn=z.string().regex(/^urn:li:person:[A-Za-z0-9_-]+$/);
export function linkedInCommentPayload(actor:string,post:string,author:string,name:string,comment:string){
  const a=linkedInPersonUrn.parse(actor),p=linkedInPostUrn.parse(post),r=linkedInPersonUrn.parse(author);
  const tag=name.trim();if(!tag||tag.length>200||/[\r\n]/.test(tag))throw new Error("A verified recruiter display name is required.");
  // Entity annotation, not a plain @ string. The name is the first text span.
  return {actor:a,object:p,message:{text:tag+" "+comment,attributes:[{start:0,length:tag.length,value:{person:{person:r}}}]}};
}
