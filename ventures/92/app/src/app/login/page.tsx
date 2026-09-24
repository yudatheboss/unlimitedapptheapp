import { redirect } from "next/navigation";
import { currentUser, homeOf } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { loginAction } from "../actions";

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const me = await currentUser();
  if (me) redirect(homeOf(me));
  const { error, notice } = await searchParams;
  return (
    <div className="mx-auto max-w-sm pt-4 sm:pt-12">
      <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
      <p className="mt-1 text-ink-2">Welcome back.</p>
      <div className="mt-6">
        <Flash error={error} notice={notice} />
        <form action={loginAction} className="card space-y-4 p-6">
          <div>
            <label className="label" htmlFor="email">Email</label>
            <input className="field" id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <div>
            <label className="label" htmlFor="password">Password</label>
            <input className="field" id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          <button className="btn w-full">Sign in</button>
        </form>
        <p className="mt-4 text-center text-sm text-ink-3">New investors join through an invitation link.</p>
      </div>
    </div>
  );
}
