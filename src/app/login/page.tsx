import { redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { loginAction } from "./actions";

export const dynamic = "force-dynamic";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const user = await getCurrentUser();
  if (user) redirect(user.role === "worker" ? "/scan" : "/admin");
  const { error } = await searchParams;

  return (
    <div className="flex flex-1 items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="text-3xl font-bold text-white">Unlimited Appliances</div>
          <div className="mt-1 text-sm text-slate-400">Inventory Scanning System</div>
        </div>
        <form
          action={loginAction}
          className="pane-ink flex flex-col gap-4 p-6"
        >
          {error && (
            <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
              {error === "locked"
                ? "Too many attempts. Wait a few minutes and try again."
                : "Wrong username or password, or the account is deactivated."}
            </div>
          )}
          <label className="block">
            <span className="text-sm font-medium text-slate-200">Username</span>
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              required
              className="mt-1 w-full rounded-lg border border-white/35 bg-white/10 px-3 py-2.5 text-base text-white placeholder:text-slate-400 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/40"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-slate-200">Password</span>
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="mt-1 w-full rounded-lg border border-white/35 bg-white/10 px-3 py-2.5 text-base text-white placeholder:text-slate-400 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/40"
            />
          </label>
          <button
            type="submit"
            className="press mt-2 w-full rounded-lg bg-sky-600 px-4 py-3 text-base font-semibold text-white hover:bg-sky-700 active:bg-sky-800"
          >
            Log in
          </button>
          <Link href="/forgot" className="press text-center text-sm text-sky-400 hover:underline">
            Forgot your password?
          </Link>
        </form>
      </div>
    </div>
  );
}
