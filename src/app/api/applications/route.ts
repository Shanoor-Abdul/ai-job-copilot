import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

const statuses = ["saved", "ready_for_review", "approved", "submitted", "interview", "rejected", "withdrawn", "expired"] as const;
const saveSchema = z.object({ jobId: z.uuid() });
const updateSchema = saveSchema.extend({ status: z.enum(statuses), notes: z.string().max(2000).optional() });
const fields = "id,job_id,status,notes,updated_at,jobs(title,company_name,location_text,apply_url)";
const unavailable = () => NextResponse.json({ error: "Could not access your application tracker. Please try again." }, { status: 503 });

async function session() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  return { db, user };
}
const unauthorized = () => NextResponse.json({ error: "Please sign in." }, { status: 401 });

export async function GET() {
  const { db, user } = await session();
  if (!user) return unauthorized();
  const { data, error } = await db.from("applications").select(fields).eq("user_id", user.id).order("updated_at", { ascending: false });
  if (error) return unavailable();
  return NextResponse.json({ applications: data });
}

export async function POST(request: NextRequest) {
  const { db, user } = await session();
  if (!user) return unauthorized();
  const result = saveSchema.safeParse(await request.json().catch(() => null));
  if (!result.success) return NextResponse.json({ error: "Invalid job ID." }, { status: 400 });
  const { error: profileError } = await db.from("profiles").upsert({ id: user.id }, { onConflict: "id", ignoreDuplicates: true });
  if (profileError) return unavailable();
  const { error } = await db.from("applications").upsert({ user_id: user.id, job_id: result.data.jobId }, { onConflict: "user_id,job_id", ignoreDuplicates: true });
  if (error) return unavailable();
  return NextResponse.json({ saved: true });
}

export async function PATCH(request: NextRequest) {
  const { db, user } = await session();
  if (!user) return unauthorized();
  const result = updateSchema.safeParse(await request.json().catch(() => null));
  if (!result.success) return NextResponse.json({ error: "Invalid application status or notes." }, { status: 400 });
  const { jobId, status, notes } = result.data;
  const { data, error } = await db.from("applications").update({ status, ...(notes !== undefined ? { notes } : {}) }).eq("user_id", user.id).eq("job_id", jobId).select("id").maybeSingle();
  if (error) return unavailable();
  if (!data) return NextResponse.json({ error: "Application not found." }, { status: 404 });
  return NextResponse.json({ updated: true });
}
