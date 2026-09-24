import { redirect } from "next/navigation";
import { currentUser, homeOf } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/components/ui";
import { joinAction } from "../actions";

export default async function Join({ searchParams }: { searchParams: Promise<{ code?: string; error?: string }> }) {
  const me = await currentUser();
  if (me) redirect(homeOf(me));
  const { code = "", error } = await searchParams;
  const conn = await db();
  const invite = code
    ? await conn.get<{ email: string | null; used_at: string | null }>("SELECT email, used_at FROM invites WHERE code = ?", [code])
    : undefined;
  const valid = invite && !invite.used_at;

  return (
    <div className="mx-auto max-w-md pt-4 sm:pt-12">
      <h1 className="text-2xl font-semibold tracking-tight">Accept your invitation</h1>
      <p className="mt-1 text-ink-2">Create your account. You will confirm your investor status next.</p>
      <div className="mt-6">
        <Flash error={error} />
        {valid ? (
          <form action={joinAction} className="card space-y-4 p-6">
            <input type="hidden" name="code" value={code} />
            <div>
              <label className="label" htmlFor="name">Full legal name</label>
              <input className="field" id="name" name="name" autoComplete="name" required />
            </div>
            <div>
              <label className="label" htmlFor="email">Email</label>
              <input
                className="field"
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                defaultValue={invite.email ?? ""}
                readOnly={!!invite.email}
                required
              />
            </div>
            <div>
              <label className="label" htmlFor="password">Password</label>
              <input className="field" id="password" name="password" type="password" minLength={10} autoComplete="new-password" required />
              <p className="mt-1 text-xs text-ink-3">At least 10 characters.</p>
            </div>
            <button className="btn w-full">Create account</button>
          </form>
        ) : (
          <div className="card p-6 text-ink-2">This invitation link is not valid or has already been used. Ask the person who sent it for a new one.</div>
        )}
      </div>
    </div>
  );
}
