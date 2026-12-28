import { z } from "zod";
import { portalPermissionSchema,defaultPortalPermissions } from "./portal-domain.ts";
export const portalNames = ["LinkedIn","NaukriGulf","Indeed","Bayt","GulfTalent","Glassdoor","Greenhouse","Lever","Ashby","Other"] as const;
export const settingsSchema = portalPermissionSchema.extend({
  enabled: z.boolean(), interval_minutes: z.union([z.literal(30),z.literal(60),z.literal(180),z.literal(300),z.literal(720)]),
  lookback_hours: z.number().int().min(1).max(168), mode: z.enum(["discover","review","auto_email"]),
  min_score: z.number().int().min(0).max(100), titles: z.array(z.string().trim().min(1).max(120)).max(25),
  locations: z.array(z.string().trim().min(1).max(120)).max(25),
  candidate_facts: z.string().trim().max(12000), ai_enabled: z.boolean(),
});
export type Settings = z.infer<typeof settingsSchema>;
export const defaultSettings: Settings = {...defaultPortalPermissions,enabled:false,interval_minutes:300,lookback_hours:48,mode:"review",min_score:75,titles:[],locations:[],candidate_facts:"",ai_enabled:false};
export const importSchema = z.object({
  portal:z.enum(portalNames), external_id:z.string().trim().max(200).optional(), source_url:z.url().max(2000).refine(x=>/^https:\/\//i.test(x),"HTTPS URL required"),
  title:z.string().trim().min(1).max(200), company:z.string().trim().min(1).max(200),
  location:z.string().trim().max(250).default(""), description:z.string().trim().max(20000).default(""),
  published_at:z.iso.datetime({offset:true}).nullable(), recruiter_email:z.email().max(254).nullable().default(null),
  email_verified:z.boolean().default(false),
  recruiter_name:z.string().trim().max(200).nullable().optional(),
  discovery_channel:z.enum(["manual","personal_feed","hiring_posts","jobs","career_page","public_board","job_alert"]).default("manual"),
}).refine(x=>!x.email_verified || (!!x.recruiter_email && x.description.toLowerCase().includes(x.recruiter_email.toLowerCase())), "Verified email must appear in the supplied hiring post");
export type ImportJob = z.infer<typeof importSchema>;
export function canonicalUrl(value:string) {
  const url = new URL(value);
  url.hash="";
  if (/(^|\.)linkedin\.com$/.test(url.hostname)) {
    const job = url.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d+)\/?$/);
    if (job) return "https://www.linkedin.com/jobs/view/"+job[1];
    const post = (url.pathname+url.search).match(/(?:activity|ugcPost|share)[:-](\d+)/i);
    if (post) return "https://www.linkedin.com/feed/update/urn:li:activity:"+post[1];
  }
  for (const key of [...url.searchParams.keys()]) if (/^(utm_.+|trk|trackingId|refId|ref|source|fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  url.pathname=url.pathname.replace(/\/+$/,"") || "/";
  return url.toString();
}
export function isRecent(published:string|null, hours:number, now=Date.now()) {
  if (!published) return false;
  const time=Date.parse(published);
  return Number.isFinite(time) && time<=now && time>=now-hours*3600000;
}
const normalized=(s:string)=>s.toLowerCase().replace(/[^a-z0-9+#]+/g," ").trim();
const aliases:Record<string,string[]> = {"saudi arabia":["ksa","riyadh","jeddah","dammam","khobar","saudi arabia"],"uae":["uae","united arab emirates","dubai","abu dhabi","sharjah"],"qatar":["qatar","doha"],"remote":["remote","work from home"]};
function has(text:string, term:string) { return (" "+normalized(text)+" ").includes(" "+normalized(term)+" "); }
export function matchJob(job:Pick<ImportJob,"title"|"description"|"location"|"published_at">,settings:Settings,skills:string[], now=Date.now()) {
  const titleMatch=settings.titles.some(term=>has(job.title,term));
  const locMatch=settings.locations.some(term=>(aliases[term.toLowerCase()]||[term]).some(a=>has(job.location,a)));
  const matched=skills.filter(s=>has(job.title+" "+job.description,s));
  const recent=isRecent(job.published_at,settings.lookback_hours,now);
  const score=(titleMatch?40:0)+(locMatch?25:0)+Math.min(35,matched.length*7);
  const reasons=[titleMatch?"Target title matched":"Target title not confirmed",locMatch?"Preferred location matched":"Location or remote eligibility needs review",recent?"Publication within configured window":"Publication date unknown or outside window",matched.length?"Skills: "+matched.join(", "):"No saved skills found in posting"];
  return {score,reasons,eligible:recent&&titleMatch&&locMatch&&matched.length>0&&score>=settings.min_score};
}
export function deliveryKey(_email:string,company:string,title:string) { return [normalized(company),normalized(title)].join("|"); }
export function applicationText(job:{title:string;company:string},facts:string,name:string) {
  return `Dear Hiring Team,\n\nI am interested in the ${job.title} opportunity at ${job.company}.\n\n${facts.trim()}\n\nPlease find my updated CV attached for your review. I would welcome the opportunity to discuss my suitability.\n\nKind regards,\n${name.trim() || "Applicant"}`;
}
export function commentText(title:string) {return `Interested in the ${title} role. I have shared my updated CV and details via email. Kindly review and let me know if you need any further information. Thank you!`;}
