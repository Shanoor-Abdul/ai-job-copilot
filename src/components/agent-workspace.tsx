"use client";
import { useCallback,useEffect,useState } from "react";
import { CloudWorkspace,PortalPermissionControls } from "./cloud-workspace";
import { defaultSettings,portalNames,type Settings } from "@/lib/agent/domain";

type Opportunity={discovery_channel?:string;linkedin_post_urn?:string|null;recruiter_name?:string|null;application_url?:string|null;application_portal?:string|null;application_channel?:string|null;planned_channel?:string|null;id:string;title:string;company:string;portal:string;location:string;description:string;source_url:string;published_at:string|null;first_seen_at:string;last_checked_at:string;score:number|null;reasons:string[];status:string;email_status:string;comment_status:string;recruiter_email:string|null;email_verified:boolean;reply_count:number;ai_analysis:{verdict:string;summary:string;strengths:string[];gaps:string[]}|null};
type Run={id:string;started_at:string;finished_at:string|null;status:string;report:{newJobs?:number;checked?:number;matched?:number;sent?:number;replies?:number;errors?:string[];limitations?:string[]}};
type Workspace={settings:Settings;opportunities:Opportunity[];runs:Run[];gmailConnected:boolean;gmailSetupIssues:string[];aiConfigured:boolean};
type Draft={to:string|null;subject:string;body:string;hasResume:boolean};
const cls="w-full rounded-lg border border-white/10 bg-[#101522] px-3 py-2 text-sm text-slate-100";
const btn="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold hover:bg-white/10 disabled:opacity-40";
const primary="rounded-lg bg-violet-500 px-4 py-2 text-sm font-semibold hover:bg-violet-400 disabled:opacity-40";
const initialImport={portal:"LinkedIn",source_url:"",title:"",company:"",location:"",description:"",published_at:"",recruiter_email:"",recruiter_name:"",email_verified:false};
export function AgentWorkspace(){
  const [data,setData]=useState<Workspace|null>(null),[settings,setSettings]=useState<Settings>(defaultSettings),[manual,setManual]=useState(initialImport);
  const [verify,setVerify]=useState<{id:string;email:string;description:string;published:string;confirmed:boolean}|null>(null);
  const [message,setMessage]=useState(""),[busy,setBusy]=useState(false),[draft,setDraft]=useState<{id:string;value:Draft}|null>(null),[filter,setFilter]=useState("all"),[comment,setComment]=useState<{id:string;text:string}|null>(null);
  const load=useCallback(async()=>{
    const response=await fetch("/api/agent",{cache:"no-store"}),body=await response.json();
    if(!response.ok)throw new Error(body.error||"Could not load workspace");
    setData(body);setSettings(body.settings);
  },[]);
  useEffect(()=>{load().catch(e=>setMessage(e.message));},[load]);
  const action=async(payload:unknown,success:string,refresh=true)=>{
    setBusy(true);setMessage("");
    try{
      const res=await fetch("/api/agent",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
      const body=await res.json();if(!res.ok)throw new Error(body.error||"Request failed");
      if(refresh)await load();setMessage(success);return body;
    }catch(e){setMessage(e instanceof Error?e.message:"Request failed");return null;}
    finally{setBusy(false);}
  };
  const update=<K extends keyof Settings>(key:K,value:Settings[K])=>setSettings(s=>({...s,[key]:value}));
  const extractResume=async(file?:File)=>{
    setBusy(true);setMessage("");
    try{const form=new FormData();if(file)form.set("file",file);const res=await fetch("/api/agent/resume-text",file?{method:"POST",body:form}:{cache:"no-store"});const body=await res.json();if(!res.ok)throw new Error(body.error);update("candidate_facts",body.text);setMessage("Resume text extracted. Review the facts before saving."+ (file?" This only extracts text; upload the resume under My profile to attach it to applications.":""));}catch(e){setMessage(e instanceof Error?e.message:"Resume extraction failed.");}finally{setBusy(false);}
  };
  const save=()=>action({action:"settings",settings},"Settings saved.");
  const importJob=async(e:React.FormEvent)=>{
    e.preventDefault();
    const parsed={...manual,published_at:manual.published_at?new Date(manual.published_at).toISOString():null,recruiter_email:manual.recruiter_email||null};
    if(await action({action:"import",jobs:[parsed]},"Opportunity imported (duplicate URLs are ignored)."))setManual(initialImport);
  };
  const importFile=async(file:File)=>{
    try{
      if(file.size>2_000_000)throw new Error("Import file must be under 2 MB.");
      const jobs=JSON.parse(await file.text());if(!Array.isArray(jobs))throw new Error("Expected an array of job records.");
      await action({action:"import",jobs},"Import completed. Existing job links were not duplicated.");
    }catch(e){setMessage(e instanceof Error?e.message:"Invalid JSON");}
  };
  const list=data?.opportunities||[];
  const filtered=list.filter(j=>filter==="all"||j.status===filter||j.portal===filter);
  return <section id="automation" className="scroll-mt-6 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold">Agent workspace</h2><p className="text-sm text-slate-400">Discover, review, apply and track recent opportunities.</p></div><button className={primary} disabled={busy||!data} onClick={()=>void action({action:"run"},"Run finished. Review the report below.")}>{busy?"Working…":"Run now"}</button></div>
    {message&&<p role="status" className="rounded-lg border border-violet-400/20 bg-violet-400/10 p-3 text-sm">{message}</p>}
    {!data&&<button className={btn} onClick={()=>void load().catch(e=>setMessage(e.message))}>Retry loading</button>}
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[["Discovered",list.length],["Review",list.filter(j=>j.status==="review").length],["Emails sent",list.filter(j=>j.email_status==="sent").length],["Replies",list.reduce((n,j)=>n+j.reply_count,0)]].map(([label,value])=><div key={label} className="rounded-xl border border-white/10 bg-[#0d111b] p-4"><p className="text-xs text-slate-400">{label}</p><p className="mt-2 text-2xl font-semibold">{value}</p></div>)}</div>
    <div id="settings" className="rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-4">
      <h3 className="font-semibold">Automation settings</h3>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="space-y-1 text-sm">Run interval<select className={cls} value={settings.interval_minutes} onChange={e=>update("interval_minutes",Number(e.target.value) as Settings["interval_minutes"])}>{[[30,"30 minutes"],[60,"1 hour"],[180,"3 hours"],[300,"5 hours"],[720,"12 hours"]].map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
        <label className="space-y-1 text-sm">Application mode<select className={cls} value={settings.mode} onChange={e=>update("mode",e.target.value as Settings["mode"])}><option value="discover">Discovery only</option><option value="review">Review before emailing</option><option value="auto_email">Authorized automatic email</option></select></label>
        <label className="space-y-1 text-sm">Lookback hours<input className={cls} type="number" min={1} max={168} value={settings.lookback_hours} onChange={e=>update("lookback_hours",Number(e.target.value))}/></label>
        <label className="space-y-1 text-sm">Minimum match score<input className={cls} type="number" min={0} max={100} value={settings.min_score} onChange={e=>update("min_score",Number(e.target.value))}/></label>
        <label className="space-y-1 text-sm">Target titles (comma separated)<CommaInput value={settings.titles} onChange={v=>update("titles",v)} placeholder="Senior Frontend Developer, React Developer"/></label>
        <label className="space-y-1 text-sm">Locations (comma separated)<CommaInput value={settings.locations} onChange={v=>update("locations",v)} placeholder="Saudi Arabia, UAE, Qatar, Remote"/></label>
      </div>
      <label className="block space-y-1 text-sm">Verified professional facts from your resume<textarea className={cls} rows={5} value={settings.candidate_facts} onChange={e=>update("candidate_facts",e.target.value)} maxLength={12000} placeholder="Experience, actual skills, availability, work authorization, projects and contact details you authorize sharing."/><span className="text-xs text-slate-400">Only these facts will be included in email and optional AI analysis. Do not include sensitive details you do not want sent to recruiters.</span></label>
      <div className="flex flex-wrap items-center gap-2"><button className={btn} type="button" disabled={busy||!data} onClick={()=>void extractResume()}>Extract text from uploaded resume</button><label className="text-xs text-slate-300">Or extract from a file<input type="file" accept=".pdf,.docx" disabled={busy||!data} className="block text-xs" onChange={e=>{const file=e.target.files?.[0];if(file)void extractResume(file);e.target.value="";}}/></label><a className="text-xs text-violet-300" href="#profile">Manage saved resume</a></div>
      <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={settings.enabled} onChange={e=>update("enabled",e.target.checked)}/> Enable scheduled runs</label>
      <label className="flex gap-2 items-center text-sm"><input type="checkbox" checked={settings.ai_enabled} onChange={e=>update("ai_enabled",e.target.checked)}/> Send verified profile facts to configured AI for fit analysis</label>
      {settings.mode==="auto_email"&&<p className="text-xs text-amber-300">By saving this mode you authorize at most three automatic emails per run, only for recent high-match posts with confirmed CV requests. Discovered public requests require the separate permission and AI eligibility verification. Review facts before enabling.</p>}
      <PortalPermissionControls settings={settings} update={update}/>
      <button className={primary} disabled={busy||!data} onClick={()=>void save()}>Save settings</button>
    </div>
    <div className="rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-3">
      <h3 className="font-semibold">Connected services</h3>
      <div className="flex items-center justify-between gap-2"><div><p>Gmail</p><p className="text-xs text-slate-400">{data?.gmailConnected?"Connected · send and check replies to application threads":"Not connected"}</p></div>{data?.gmailConnected?<button className={btn} disabled={busy} onClick={async()=>{setBusy(true);try{const res=await fetch("/api/agent/gmail/disconnect",{method:"POST"});if(!res.ok)throw new Error("Disconnect failed; try Google account settings.");await load();setMessage("Gmail disconnected.");}catch(e){setMessage(String(e));}finally{setBusy(false);}}}>Disconnect</button>:data&&!data.gmailSetupIssues?.length?<a className={btn} href="/api/agent/gmail/connect">Connect Gmail</a>:<button className={btn} disabled>Connect Gmail</button>}</div>
      {!!data?.gmailSetupIssues?.length&&<div className="rounded-lg bg-amber-400/10 p-3 text-xs text-amber-200">Gmail setup needed. Add {data.gmailSetupIssues.join(", ")} to .env.local and restart Next.js. Register the callback <code>/api/agent/gmail/callback</code> in your Google OAuth web application.</div>}
      <p className="text-xs text-slate-400">AI provider: {data?.aiConfigured?"Configured":"Not configured"}. Public company boards use server-side configuration. Use the cloud browser controls below for portal login; an administrator-configured authorized adapter is required for scheduled collection.</p>
      <div className="flex flex-wrap gap-2">{portalNames.slice(0,6).map(name=><span key={name} className="rounded-md border border-white/10 px-2 py-1 text-xs text-slate-400">{name} · import</span>)}</div>
    </div>
    <CloudWorkspace jobs={list} refresh={load}/>
    <div className="rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-3">
      <h3 className="font-semibold">Import a job or hiring post</h3><p className="text-xs text-slate-400">Paste accurate listing details, including its original link and publication time. Unknown dates are saved but never treated as recent.</p>
      <form onSubmit={importJob} className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">Portal<select className={cls} value={manual.portal} onChange={e=>setManual(m=>({...m,portal:e.target.value}))}>{portalNames.map(v=><option key={v}>{v}</option>)}</select></label>
        <label className="text-sm">Original HTTPS link<input required type="url" className={cls} value={manual.source_url} onChange={e=>setManual(m=>({...m,source_url:e.target.value}))}/></label>
        {(["title","company","location","recruiter_email","recruiter_name"] as const).map(k=><label key={k} className="text-sm capitalize">{k.replaceAll("_"," ")}<input className={cls} required={k==="title"||k==="company"} type={k==="recruiter_email"?"email":"text"} value={manual[k]} onChange={e=>setManual(m=>({...m,[k]:e.target.value}))}/></label>)}
        <label className="text-sm md:col-span-2">Published at (your local time)<input type="datetime-local" className={cls} value={manual.published_at} onChange={e=>setManual(m=>({...m,published_at:e.target.value}))}/></label>
        <label className="text-sm md:col-span-2">Original job description<textarea className={cls} rows={5} value={manual.description} onChange={e=>setManual(m=>({...m,description:e.target.value}))}/></label>
        <label className="flex items-start gap-2 text-sm md:col-span-2"><input type="checkbox" className="mt-1" checked={manual.email_verified} onChange={e=>setManual(m=>({...m,email_verified:e.target.checked}))}/> I verified this public post expressly requests CVs at the entered email and I meet mandatory eligibility conditions.</label>
        <button className={primary} disabled={busy} type="submit">Import opportunity</button>
      </form>
      <label className="block border-t border-white/10 pt-3 text-sm">Import authorized browser export (JSON array)<input className="block mt-2 text-xs" type="file" accept="application/json,.json" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)void importFile(f);e.target.value="";}}/></label>
    </div>
    <div className="rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Tracked opportunities</h3><select className="bg-[#101522] rounded-lg border border-white/10 p-2 text-sm" value={filter} onChange={e=>setFilter(e.target.value)}>{["all","new","review","approved","sent","applied","interview","rejected","skipped","uncertain",...portalNames].map(v=><option key={v}>{v}</option>)}</select></div>
      {!filtered.length&&<p className="text-sm text-slate-400">No matching records. Import a post or run discovery.</p>}
      {filtered.map(j=><article key={j.id} className="rounded-lg border border-white/10 p-4 space-y-2">
        <div className="flex flex-wrap justify-between gap-2"><div><a className="font-semibold text-violet-200 hover:underline" href={j.source_url} target="_blank" rel="noreferrer">{j.title}</a><p className="text-xs text-slate-400">{j.company} · {j.location||"Location unknown"} · {j.portal}</p></div><span className="text-sm text-violet-300">{j.score===null?"Not scored":j.score+"%"} · {j.status}</span></div>
        <p className="text-xs text-slate-400">Published: {j.published_at?new Date(j.published_at).toLocaleString():"Unknown"} · Discovered: {new Date(j.first_seen_at).toLocaleString()} · Checked: {new Date(j.last_checked_at).toLocaleString()}</p>
        <p className="text-xs text-slate-400">Email: {j.email_status} · Replies: {j.reply_count} · Comment: {j.comment_status}</p>
        {j.reasons.length>0&&<p className="text-xs text-slate-300">{j.reasons.join(" · ")}</p>}
        {j.ai_analysis&&<div className="rounded-lg bg-white/5 p-3 text-xs"><p className="font-semibold">AI · {j.ai_analysis.verdict}</p><p>{j.ai_analysis.summary}</p><p>Strengths: {j.ai_analysis.strengths.join("; ")||"None confirmed"}</p><p>Gaps: {j.ai_analysis.gaps.join("; ")||"None identified"}</p></div>}
        <div className="flex flex-wrap gap-2">
          <button className={btn} disabled={busy||!data?.aiConfigured} onClick={()=>void action({action:"analyze",id:j.id},"AI review saved.")}>AI review</button>
          {!j.email_verified&&j.email_status==="not_sent"&&<button className={btn} disabled={busy} onClick={()=>setVerify({id:j.id,email:j.recruiter_email||"",description:j.description,published:j.published_at||"",confirmed:false})}>Verify recruiter email</button>}
          {j.email_verified&&j.email_status==="not_sent"&&<button className={btn} disabled={busy} onClick={async()=>{const value=await action({action:"draft",id:j.id},"Draft prepared.",false);if(value)setDraft({id:j.id,value});}}>Review email</button>}
          {j.email_status==="sent"&&j.comment_status!=="posted"&&<button className={btn} disabled={busy} onClick={async()=>{const result=await action({action:"comment",id:j.id},"Comment ready; post manually and tag recruiter.",false);if(result)setComment({id:j.id,text:result.comment});}}>Prepare comment</button>}
          {["interview","rejected","withdrawn"].map(s=><button key={s} className={btn} disabled={busy||["sending","uncertain"].includes(j.email_status)} onClick={()=>void action({action:"status",id:j.id,status:s},"Status recorded.")}>Mark {s}</button>)}
        </div>
        {verify?.id===j.id&&<form className="space-y-2 rounded-lg bg-white/5 p-3 text-sm" onSubmit={async e=>{e.preventDefault();if(!verify.confirmed)return;const result=await action({action:"verify_email",id:j.id,email:verify.email,description:verify.description,published_at:new Date(verify.published).toISOString(),confirm:true},"Public email and publication date verified.");if(result)setVerify(null);}}><label className="block">Recruiter email<input className={cls} type="email" required value={verify.email} onChange={e=>setVerify({...verify,email:e.target.value})}/></label><label className="block">Original description containing email<textarea required className={cls} rows={4} value={verify.description} onChange={e=>setVerify({...verify,description:e.target.value})}/></label><label className="block">Exact publication timestamp (ISO 8601, with timezone)<input className={cls} required value={verify.published} placeholder="2026-12-28T10:00:00+03:00" onChange={e=>setVerify({...verify,published:e.target.value})}/></label><label className="flex gap-2"><input type="checkbox" required checked={verify.confirmed} onChange={e=>setVerify({...verify,confirmed:e.target.checked})}/> This public post requests CVs at this email, the date is accurate, and I meet mandatory conditions.</label><button className={primary} disabled={busy||!verify.confirmed||!Number.isFinite(Date.parse(verify.published))}>Save verification</button> <button type="button" className={btn} onClick={()=>setVerify(null)}>Cancel</button></form>}
        {draft?.id===j.id&&<div className="rounded-lg bg-white/5 p-3 space-y-2 text-sm"><p>To: {draft.value.to}</p><p>{draft.value.subject}</p><pre className="whitespace-pre-wrap font-sans text-xs">{draft.value.body}</pre><p className="text-xs text-slate-400">Resume: {draft.value.hasResume?"Latest private resume attached at send time":"Missing"}</p><button className={primary} disabled={busy||!draft.value.hasResume||settings.mode==="discover"} onClick={async()=>{if(!window.confirm("Send this application with your latest resume to "+draft.value.to+"?"))return;const sent=await action({action:"send",id:j.id,confirm:true},"Gmail confirmed the send.");if(sent)setDraft(null);}}>Confirm and send</button> <button className={btn} onClick={()=>setDraft(null)}>Close</button></div>}
        {comment?.id===j.id&&<div className="space-y-2 rounded-lg bg-white/5 p-3 text-sm"><p>{comment.text}</p><button className={btn} onClick={()=>void navigator.clipboard.writeText(comment.text).then(()=>setMessage("Comment copied. Tag recruiter manually.")).catch(()=>setMessage("Copy the displayed comment manually."))}>Copy</button> <button className={btn} disabled={busy} onClick={async()=>{if(await action({action:"comment",id:j.id,markPosted:true},"Comment marked posted by you."))setComment(null);}}>I posted it</button></div>}
      </article>)}
    </div>
    <div className="rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-3"><h3 className="font-semibold">Run history</h3>{!(data?.runs.length)&&<p className="text-sm text-slate-400">No workflow runs yet.</p>}{data?.runs.map(run=><details key={run.id} className="rounded-lg border border-white/10 p-3"><summary className="cursor-pointer text-sm">{new Date(run.started_at).toLocaleString()} · {run.status} · {run.report.checked||0} checked · {run.report.sent||0} emailed</summary><p className="mt-2 text-xs text-slate-300">{run.report.newJobs||0} new · {run.report.matched||0} matched · {run.report.replies||0} new replies</p>{[...(run.report.errors||[]),...(run.report.limitations||[])].map((v,i)=><p key={i} className="mt-1 text-xs text-amber-200">{v}</p>)}</details>)}</div>
  </section>;
}
function CommaInput({value,onChange,placeholder}:{value:string[];onChange:(value:string[])=>void;placeholder:string}){
  const [text,setText]=useState(value.join(", "));
  useEffect(()=>{setText(value.join(", "));},[value]);
  return <input className={cls} value={text} placeholder={placeholder} onChange={e=>setText(e.target.value)} onBlur={()=>onChange(text.split(",").map(s=>s.trim()).filter(Boolean))}/>;
}
