import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { Flash } from "@/components/ui";
import { setupAction } from "../actions";

/** Creates the first admin. Gone for good once one exists. */
export default async function Setup({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const conn = await db();
  const admin = await conn.get("SELECT id FROM users WHERE role = 'admin' LIMIT 1");
  if (admin) redirect("/login");
  const { error } = await searchParams;
  return (
    <div className="mx-auto max-w-md pt-4 sm:pt-12">
      <h1 className="text-2xl font-semibold tracking-tight">Set up 92</h1>
      <p className="mt-1 text-ink-2">Create the first admin account. This page closes once it exists.</p>
      <div className="mt-6">
        <Flash error={error} />
        <form action={setupAction} className="card space-y-4 p-6">
          <div>
            <label className="label" htmlFor="token">Setup token</label>
            <input className="field" id="token" name="token" type="password" required />
            <p className="mt-1 text-xs text-ink-3">The SETUP_TOKEN value from the server environment.</p>
          </div>
          <div>
            <label className="label" htmlFor="name">Your name</label>
            <input className="field" id="name" name="name" required />
          </div>
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input className="field" id="email" name="email" type="email" required />
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <input className="field" id="password" name="password" type="password" minLength={10} required />
          </div>
          <button className="btn w-full">Create admin</button>
        </form>
      </div>
    </div>
  );
}
