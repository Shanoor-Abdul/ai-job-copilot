import { z } from "zod";
export const namedPortals = ["LinkedIn","NaukriGulf","Indeed","Bayt","GulfTalent","Glassdoor","Other"] as const;
export const sourceChannels=["personal_feed","hiring_posts","jobs","career_page"] as const;
export const portalPermissionSchema=z.object({
  portal_monitoring:z.boolean().default(false),
  monitor_job_alerts:z.boolean().default(false),
  allow_adaptive_career:z.boolean().default(false),
  allow_discovered_email:z.boolean().default(false),
  enabled_portals:z.array(z.enum(namedPortals)).max(7).default([]),
  allow_browser_preparation:z.boolean().default(false),
  allow_portal_submit:z.boolean().default(false),
  allow_comment:z.boolean().default(false),
  form_facts:z.object({
    full_name:z.string().trim().max(200).optional(),
    first_name:z.string().trim().max(100).optional(),
    last_name:z.string().trim().max(100).optional(),
    email:z.email().max(254).or(z.literal("")).optional(),
    phone:z.string().trim().max(100).optional(),
    location:z.string().trim().max(200).optional(),
    availability:z.string().trim().max(200).optional(),
    work_authorization:z.string().trim().max(200).optional(),
  }).default({}),
});
export type PortalPermissions=z.infer<typeof portalPermissionSchema>;
export const defaultPortalPermissions=portalPermissionSchema.parse({});
export const knownPortalHomes:Record<string,{url:string;domains:string[]}>={
  LinkedIn:{url:"https://www.linkedin.com/login",domains:["linkedin.com"]},
  NaukriGulf:{url:"https://www.naukrigulf.com/",domains:["naukrigulf.com"]},
  Indeed:{url:"https://www.indeed.com/",domains:["indeed.com"]},
  Bayt:{url:"https://www.bayt.com/",domains:["bayt.com"]},
  GulfTalent:{url:"https://www.gulftalent.com/",domains:["gulftalent.com"]},
  Glassdoor:{url:"https://www.glassdoor.com/",domains:["glassdoor.com"]},
};
export function isAllowedPortalUrl(value:string,domains:string[]){
  try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&domains.some(d=>u.hostname===d||u.hostname.endsWith("."+d));}catch{return false;}
}
export const selector=z.string().trim().min(1).max(400);
const httpsUrl=z.url().refine(u=>u.startsWith("https://"));
const fieldKey=z.enum(["full_name","email","phone","location","availability","work_authorization","resume"]);
export const adapterSchema=z.object({
  portal:z.enum(namedPortals), permissionNote:z.string().trim().min(15).max(1000),
  homeUrl:httpsUrl, allowedDomains:z.array(z.string().toLowerCase().regex(/^[a-z0-9]+(?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9-]+)+$/)).min(1).max(12),
  loginRequired:selector, challenge:selector,
  sources:z.array(z.object({
    channel:z.enum(sourceChannels),publicCvRequests:z.boolean().default(false),url:httpsUrl,card:selector,title:selector,company:selector,link:selector,
    location:selector.optional(),description:selector.optional(),published:selector.optional(),recruiter:selector.optional(),
    next:selector.optional(),
  })).max(4),
  comment:z.object({urlPrefix:httpsUrl,editor:selector,mentionOptions:selector,submit:selector,success:selector}).optional(),
  application:z.object({
    urlPrefix:httpsUrl,form:selector,fields:z.array(z.object({key:fieldKey,selector,kind:z.enum(["text","select","file"])})).min(1).max(20),
    submit:selector,success:selector,
  }).optional(),
}).superRefine((a,ctx)=>{
  const urls=[a.homeUrl,...a.sources.map(x=>x.url),...(a.application?[a.application.urlPrefix]:[]),...(a.comment?[a.comment.urlPrefix]:[])];
  if(urls.some(u=>!isAllowedPortalUrl(u,a.allowedDomains)))ctx.addIssue({code:"custom",message:"Adapter URL outside configured domains"});
  if(new Set(a.sources.map(s=>s.channel)).size!==a.sources.length)ctx.addIssue({code:"custom",message:"Duplicate source channels"});
  if(a.application&&a.application.fields.some(f=>(f.key==="resume")!==(f.kind==="file")))ctx.addIssue({code:"custom",message:"Resume is the only permitted file field"});
});
export type PortalAdapter=z.infer<typeof adapterSchema>;
export type SourceCheck={portal:string;channel:string;status:"success"|"partial"|"blocked"|"failed"|"not_configured";discovered:number;new_count:number;duplicates:number;unknown_dates:number;old_count:number;detail:string};
export function emptySourceCheck(portal:string,channel:string,status:SourceCheck["status"],detail:string):SourceCheck{return {portal,channel,status,discovered:0,new_count:0,duplicates:0,unknown_dates:0,old_count:0,detail};}
export function isWithinPrefix(value:string,prefix:string) {
  try{const candidate=new URL(value),base=new URL(prefix);if(candidate.origin!==base.origin||candidate.username||candidate.password)return false;const p=base.pathname.replace(/\/$/,"");return candidate.pathname===p||candidate.pathname.startsWith(p+"/");}catch{return false;}
}

// Only accept a single explicit CV/resume solicitation. Generic contact emails are not application invitations.
export function explicitCvEmail(description:string):string|null {
  const matches=[...description.matchAll(/(?:send|share|email|submit|forward)\s+(?:(?:your|updated|latest|the|a|us)\s+){0,4}(?:cv|r[ée]sum[ée]|resume)s?\s*(?:to|at|via|:|–|-)?\s*([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi)].map(x=>x[1].toLowerCase());
  const distinct=[...new Set(matches)];
  return distinct.length===1?distinct[0]:null;
}
