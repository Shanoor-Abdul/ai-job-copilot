"use client";
import { useState } from "react";

export type TrackedApplication = {
  id: string;
  job_id: string;
  status: string;
  notes: string | null;
  jobs: { title: string; company_name: string; location_text: string | null; apply_url: string } | null;
};
const statuses = ["saved", "ready_for_review", "approved", "submitted", "interview", "rejected", "withdrawn", "expired"];
const label = (status: string) => status.replaceAll("_", " ");
export function ApplicationTracker({ applications, busy, update }: {
  applications: TrackedApplication[];
  busy: boolean;
  update: (jobId: string, status: string, notes?: string) => Promise<void>;
}) {
  const [filter, setFilter] = useState("all");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  return <section id="applications" className="scroll-mt-6 rounded-xl border border-white/10 bg-[#0d111b] p-5 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold">Application tracker</h2><p className="text-xs text-slate-400">Track roles and update their real status after applying on the employer&apos;s site.</p></div>
      <select aria-label="Filter applications" value={filter} onChange={e=>setFilter(e.target.value)} className="rounded-lg border border-white/10 bg-[#111323] p-2 text-sm">
        <option value="all">All stages</option>{statuses.map(status=><option key={status} value={status}>{label(status)}</option>)}
      </select>
    </div>
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{["saved","submitted","interview","rejected"].map(status=><div key={status} className="rounded-lg border border-white/10 p-3"><div className="text-xl font-semibold">{applications.filter(a=>a.status===status).length}</div><div className="capitalize text-xs text-slate-400">{label(status)}</div></div>)}</div>
    {applications.filter(a=>filter==="all"||a.status===filter).length===0 && <p className="text-sm text-slate-400">No applications in this stage. Save a job above to start tracking.</p>}
    {applications.filter(a=>filter==="all"||a.status===filter).map(a=><article className="rounded-lg border border-white/10 p-3 space-y-3" key={a.id}>
      <div className="flex flex-wrap justify-between items-center gap-2"><div><h3 className="font-medium">{a.jobs?.title || "Job no longer listed"}</h3><p className="text-xs text-slate-400">{a.jobs?.company_name} · {a.jobs?.location_text || "Location unspecified"}</p></div><select aria-label="Application status" disabled={busy} value={a.status} className="rounded-lg border border-white/10 bg-[#111323] p-2 text-sm" onChange={e=>void update(a.job_id,e.target.value)}>{statuses.map(status=><option key={status} value={status}>{label(status)}</option>)}</select></div>
      <textarea aria-label="Application notes" maxLength={2000} value={drafts[a.id] ?? a.notes ?? ""} onChange={e=>setDrafts(d=>({...d,[a.id]:e.target.value}))} placeholder="Recruiter, follow-up date or interview notes" className="w-full rounded-lg border border-white/10 bg-black/20 p-2 text-sm" rows={2}/>
      <div className="flex items-center justify-between gap-2"><button disabled={busy || drafts[a.id] === undefined} onClick={()=>void update(a.job_id,a.status,drafts[a.id])} className="rounded-lg bg-violet-500 px-3 py-2 text-xs disabled:opacity-40">Save notes</button>{a.jobs?.apply_url && <a href={a.jobs.apply_url} target="_blank" rel="noreferrer" className="text-xs text-violet-300">Open employer listing</a>}</div>
    </article>)}
  </section>;
}
