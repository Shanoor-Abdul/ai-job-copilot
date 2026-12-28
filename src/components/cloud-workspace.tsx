"use client";
import { useCallback,useEffect,useState } from "react";
import { namedPortals,type PortalPermissions } from "@/lib/agent/portal-domain";
import type { Settings } from "@/lib/agent/domain";
type Portal={portal:string;available:boolean;adapter:boolean;sources:string[];application:boolean;comment:boolean;status?:string;manual_expires_at?:string;last_checked_at?:string;last_error?:string};
type Event={id:string;company:string;job_title:string;portal:string;channel:string;outcome:string;destination:string|null;evidence:string|null;created_at:string};
type Source={id:string;portal:string;channel:string;status:string;discovered:number;new_count:number;duplicates:number;old_count:number;unknown_dates:number;detail:string;checked_at:string};
type CloudData={providerConfigured:boolean;portals:Portal[];events:Event[];sources:Source[]};
type Job={id:string;title:string;company:string;portal:string;source_url:string;status:string;email_status:string;comment_status:string;application_url?:string|null;application_portal?:string|null;application_channel?:string|null;planned_channel?:string|null};
const input="w-full rounded-lg border border-white/10 bg-[#101522] px-3 py-2 text-sm";
const button="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/10 disabled:opacity-40";
const mainButton="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold hover:bg-violet-400 disabled:opacity-40";
const label=(s:string)=>s.replaceAll("_"," ");
export function PortalPermissionControls({settings,update}:{settings:Settings;update:<K extends keyof Settings>(key:K,v:Settings[K])=>void}){
  const fields=["full_name","email","phone","location","availability","work_authorization"] as const;
  return <div className="border-t border-white/10 pt-4 space-y-3">
    <h4 className="font-medium">Portal permissions</h4>
    <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={settings.portal_monitoring} onChange={e=>update("portal_monitoring",e.target.checked)}/> Monitor selected connected portals with authorized adapters</label>
    <div className="flex flex-wrap gap-2">{namedPortals.map(p=><label key={p} className="text-sm rounded-md border border-white/10 p-2"><input className="mr-2" type="checkbox" checked={settings.enabled_portals.includes(p)} onChange={e=>update("enabled_portals",e.target.checked?[...settings.enabled_portals,p]:settings.enabled_portals.filter(x=>x!==p))}/>{p}</label>)}</div>
    {([{key:"allow_browser_preparation",text:"Allow browser form preparation and CV upload"},{key:"allow_portal_submit",text:"Allow submitting individually approved jobs using permitted form adapters"},{key:"allow_comment",text:"Allow posting one verified recruiter mention after confirmed email on supported adapters"}] as const).map(p=><label key={p.key} className="flex gap-2 items-center text-sm"><input type="checkbox" checked={settings[p.key]} onChange={e=>update(p.key,e.target.checked)}/>{p.text}</label>)}
    <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={settings.allow_discovered_email} onChange={e=>update("allow_discovered_email",e.target.checked)}/> Allow automatic email for an explicitly public CV request from a configured authorized source, only when AI confirms all mandatory eligibility conditions and the role is a recent match.</label>
    <p className="text-xs text-slate-400">Email permission is controlled by the application mode. Login, monitoring, form filling, submission and comments are separate permissions. Unknown questions and verification challenges require your intervention.</p>
    <h4 className="font-medium">Verified form answers</h4>
    <div className="grid gap-2 md:grid-cols-2">{fields.map(k=><label key={k} className="text-sm capitalize">{label(k)}<input type={k==="email"?"email":"text"} className={input} value={settings.form_facts[k]||""} onChange={e=>update("form_facts",{...settings.form_facts,[k]:e.target.value} as PortalPermissions["form_facts"])}/></label>)}</div>
  </div>;
}
export function CloudWorkspace({jobs,refresh}:{jobs:Job[];refresh:()=>Promise<void>}){
  const [cloud,setCloud]=useState<CloudData|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(""),[live,setLive]=useState<{portal:string;url:string;expiresAt?:string}|null>(null);
  const [selected,setSelected]=useState(""),[destination,setDestination]=useState(""),[channel,setChannel]=useState<"portal"|"career_page">("portal"),[portal,setPortal]=useState<string>("LinkedIn"),[evidence,setEvidence]=useState(""),[confirm,setConfirm]=useState(false),[eventFilter,setEventFilter]=useState("all");
  const load=useCallback(async()=>{const res=await fetch("/api/agent/cloud",{cache:"no-store"});const body=await res.json();if(!res.ok)throw new Error(body.error);setCloud(body);},[]);
  useEffect(()=>{load().catch(e=>setMessage(e.message));},[load]);
  const action=async(payload:unknown,success:string,refreshParent=false)=>{
    setBusy(true);setMessage("");
    try{const response=await fetch("/api/agent/cloud",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)}),body=await response.json();if(!response.ok)throw new Error(body.error);await load();if(refreshParent)await refresh();setMessage(success);return body;}
    catch(e){setMessage(e instanceof Error?e.message:"Browser action failed");return null;}
    finally{setBusy(false);}
  };
  const selectedJob=jobs.find(j=>j.id===selected);
  const filteredEvents=cloud?.events.filter(e=>eventFilter==="all"||e.channel===eventFilter||e.portal===eventFilter)||[];
  return <section id="cloud-browser" className="space-y-5">
    <div className="rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-4">
      <div className="flex flex-wrap justify-between gap-2"><div><h3 className="font-semibold">Cloud browser connections</h3><p className="text-xs text-slate-400">Isolated browser sessions for your job portal accounts.</p></div><span className="text-xs text-slate-400">{cloud?.providerConfigured?"Browserbase configured":"Browserbase keys required"}</span></div>
      {message&&<p role="status" className="rounded-lg bg-violet-500/10 p-3 text-sm">{message}</p>}
      {!cloud&&<button className={button} onClick={()=>void load().catch(e=>setMessage(e.message))}>Reload cloud workspace</button>}
      <div className="grid gap-3 md:grid-cols-2">
        {cloud?.portals.map(p=><article key={p.portal} className="rounded-lg border border-white/10 p-3 space-y-2">
          <div className="flex flex-wrap justify-between gap-1"><strong>{p.portal}</strong><span className="text-xs text-violet-300">{label(p.status||"not_connected")}</span></div>
          <p className="text-xs text-slate-400">{p.adapter?"Authorized adapter · "+(p.sources.map(label).join(", ")||"no discovery sources"):"Manual browser only · automated monitoring unavailable"}</p>
          {p.last_checked_at&&<p className="text-xs text-slate-400">Last scan: {new Date(p.last_checked_at).toLocaleString()}</p>}
          {p.last_error&&<p className="text-xs text-amber-300">{p.last_error}</p>}
          <div className="flex flex-wrap gap-2"><button className={button} disabled={busy||!cloud.providerConfigured||!p.available} onClick={async()=>{if(!window.confirm("Open an isolated cloud browser for "+p.portal+"? This uses your configured provider and may incur browser usage charges."))return;const result=await action({action:"open",portal:p.portal,confirm:true},"Cloud browser opened. Complete login manually.");if(result)setLive({portal:p.portal,url:result.liveUrl,expiresAt:result.expiresAt});}}>{p.status==="login_pending"?"Resume browser":"Open cloud browser"}</button>
          {p.status==="login_pending"&&<button className={button} disabled={busy} onClick={async()=>{if(!window.confirm("I completed portal login (or reviewed the application) and want to close and save this browser session."))return;if(await action({action:"finish",portal:p.portal,confirmed:true},"Browser session saved.")){if(live?.portal===p.portal)setLive(null);}}}>Finish and save</button>}
          {p.status&&p.status!=="not_connected"&&<button className={button} disabled={busy} onClick={async()=>{if(!window.confirm("Delete this portal's stored cloud browser context?"))return;if(await action({action:"disconnect",portal:p.portal},"Browser context deleted.")){if(live?.portal===p.portal)setLive(null);}}}>Disconnect</button>}</div>
        </article>)}
      </div>
      {live&&<div className="border border-violet-400/30 rounded-xl p-3 space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-2"><strong>{live.portal} live browser</strong><a href={live.url} target="_blank" rel="noreferrer" className={button}>Open in new tab</a></div>
        <p className="text-xs text-amber-300">Use this private view to complete login or manually verify an application. Close and save when finished. Never share the live URL. {live.expiresAt?"Expires "+new Date(live.expiresAt).toLocaleTimeString():""}</p>
        <iframe title={live.portal+" cloud browser"} src={live.url} referrerPolicy="no-referrer" className="w-full h-[540px] rounded-lg bg-white" />
        <div className="flex flex-wrap gap-2"><button className={mainButton} disabled={busy} onClick={async()=>{if(await action({action:"finish",portal:live.portal,confirmed:true},"Session saved."))setLive(null);}}>Finish and save session</button><button className={button} disabled={busy} onClick={async()=>{if(await action({action:"finish",portal:live.portal,confirmed:false},"Session closed; login still needs attention."))setLive(null);}}>Close without confirming login</button></div>
      </div>}
    </div>
    <div className="rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-4">
      <h3 className="font-semibold">Portal and employer applications</h3>
      <p className="text-xs text-slate-400">Approve a real vacancy for permitted form preparation or submission. Unsupported sites require manual completion. Record confirmation separately.</p>
      <label className="text-sm block">Tracked opportunity<select className={input} value={selected} onChange={e=>{const j=jobs.find(j=>j.id===e.target.value);setSelected(e.target.value);setDestination(j?.application_url||j?.source_url||"");setPortal(j?.application_portal||j?.portal||"LinkedIn");setConfirm(false);setEvidence("");}}><option value="">Select a job</option>{jobs.map(j=><option key={j.id} value={j.id}>{j.company} — {j.title} ({j.portal})</option>)}</select></label>
      {selectedJob&&<>
        <div className="grid gap-3 md:grid-cols-2"><label className="text-sm">Application method<select className={input} value={channel} onChange={e=>setChannel(e.target.value as typeof channel)}><option value="portal">Job portal</option><option value="career_page">Employer career page</option></select></label><label className="text-sm">Destination browser context<select className={input} value={portal} onChange={e=>setPortal(e.target.value)}>{cloud?.portals.map(p=><option key={p.portal} value={p.portal}>{p.portal}{p.application?" · form adapter":""}</option>)}</select></label></div>
        <label className="block text-sm">Direct application URL<input className={input} type="url" value={destination} onChange={e=>setDestination(e.target.value)}/></label>
        <label className="flex gap-2 text-sm items-start"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/> I verified this vacancy, its eligibility requirements and application destination; only use my confirmed answers and uploaded CV.</label>
        <div className="flex flex-wrap gap-2"><button className={button} disabled={busy||!confirm||!cloud?.portals.find(p=>p.portal===portal)?.application} onClick={()=>void action({action:"approve",id:selected,portal,url:destination,channel,confirm:true},"Application approval saved.",true)}>Approve browser application</button>
        <button className={button} disabled={busy||selectedJob.status!=="approved"||!selectedJob.application_portal} onClick={async()=>{const result=await action({action:"prepare",id:selected},"Form prepared. Verify answers in live browser.",true);if(result?.liveUrl)setLive({portal:selectedJob.application_portal!,url:result.liveUrl});}}>Prepare in cloud browser</button>
        <button className={button} disabled={busy||selectedJob.status!=="approved"||!confirm||!selectedJob.application_portal} onClick={async()=>{if(window.confirm("Submit this specific approved application using verified answers?"))await action({action:"submit",id:selected,confirm:true},"Configured submission confirmation recorded.",true);}}>Submit approved application</button>
        {/^https:\/\//i.test(destination)&&<a className={button} href={destination} target="_blank" rel="noreferrer">Open application manually</a>}</div>
        <label className="block text-sm">Manual submission or comment confirmation reference<textarea className={input} rows={2} value={evidence} maxLength={1000} onChange={e=>setEvidence(e.target.value)} placeholder="Confirmation page, reference number or link (no passwords or private codes)"/></label>
        <div className="flex flex-wrap gap-2"><button className={button} disabled={busy||!confirm||evidence.trim().length<3} onClick={()=>void action({action:"record_application",id:selected,channel,url:destination,evidence,confirm:true},"Your manual application confirmation recorded.",true)}>Record submitted by me</button>
        <button className={button} disabled={busy||selectedJob.email_status!=="sent"||selectedJob.comment_status==="posted"||!confirm||evidence.trim().length<3} onClick={()=>void action({action:"record_comment",id:selected,evidence,confirm:true},"Your comment confirmation recorded.",true)}>Record comment I posted</button>
        <button className={button} disabled={busy||selectedJob.email_status!=="sent"||selectedJob.comment_status==="posted"||!confirm||!cloud?.portals.find(p=>p.portal===selectedJob.portal)?.comment} onClick={()=>void action({action:"auto_comment",id:selected,confirm:true},"Browser comment confirmation recorded.",true)}>Post verified recruiter comment</button></div>
      </>}
    </div>
    <div className="rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-3">
      <div className="flex justify-between items-center gap-2"><h3 className="font-semibold">Application history</h3><select className="rounded-lg bg-[#101522] border border-white/10 p-2 text-xs" value={eventFilter} onChange={e=>setEventFilter(e.target.value)}>{["all","email","portal","career_page","comment",...namedPortals].map(v=><option key={v} value={v}>{label(v)}</option>)}</select></div>
      {!filteredEvents.length&&<p className="text-sm text-slate-400">No matching application actions recorded.</p>}
      <div className="overflow-x-auto"><table className="w-full text-left text-xs"><thead className="text-slate-400"><tr>{["Company / role","Source portal","Method","Outcome","Date / evidence"].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody>{filteredEvents.map(e=><tr className="border-t border-white/10" key={e.id}><td className="p-2 font-medium">{e.company}<p className="font-normal text-slate-400">{e.job_title}</p></td><td className="p-2">{e.portal}</td><td className="p-2 capitalize">{label(e.channel)}<p className="max-w-[160px] truncate text-slate-400" title={e.destination||""}>{e.destination}</p></td><td className="p-2 capitalize">{label(e.outcome)}</td><td className="p-2">{new Date(e.created_at).toLocaleString()}<p className="max-w-[220px] truncate text-slate-400" title={e.evidence||""}>{e.evidence}</p></td></tr>)}</tbody></table></div>
    </div>
    <div className="rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-3"><h3 className="font-semibold">Source coverage history</h3><p className="text-xs text-slate-400">Every configured source reports discovery, duplicates, old or unknown dates, and interruptions separately.</p>
      {!cloud?.sources.length&&<p className="text-sm text-slate-400">No portal monitoring runs recorded.</p>}
      {cloud?.sources.map(s=><div key={s.id} className="border-t border-white/10 pt-2 text-xs"><strong>{s.portal} · {label(s.channel)}</strong> <span className="text-violet-300">{label(s.status)}</span><p className="text-slate-400">{new Date(s.checked_at).toLocaleString()} · {s.discovered} found · {s.new_count} new · {s.duplicates} duplicates · {s.old_count} old · {s.unknown_dates} unknown dates</p>{s.detail&&<p className="text-amber-300">{s.detail}</p>}</div>)}
      <button className={button} disabled={busy} onClick={()=>void load().catch(e=>setMessage(e.message))}>Refresh history</button>
    </div>
  </section>;
}
