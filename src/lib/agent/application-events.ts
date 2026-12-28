import type { AgentDb } from "./cloud-browser";
export type EventJob={id:string;company:string;title:string;portal:string};
export type ApplicationChannel="email"|"portal"|"career_page"|"comment";
export type ApplicationOutcome="confirmed"|"user_confirmed"|"prepared"|"blocked"|"uncertain"|"failed"|"duplicate";
export async function recordEvent(db:AgentDb,userId:string,job:EventJob,channel:ApplicationChannel,outcome:ApplicationOutcome,destination:string|null,evidence:string|null){
  const result=await db.from("agent_application_events").insert({user_id:userId,opportunity_id:job.id,company:job.company,job_title:job.title,portal:job.portal,channel,outcome,destination,evidence:evidence?.slice(0,1500)||null});
  if(result.error)throw new Error("Application event could not be persisted.");
}
