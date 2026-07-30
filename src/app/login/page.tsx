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
    <div className="flex flex-1 items-center justify-center bg-slate-900 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="text-3xl font-bold text-white">Unlimited Appliances</div>
          <div className="mt-1 text-sm text-slate-400">Inventory Scanning System</div>
        </div>
        <form
          action={loginAction}
          className="rounded-2xl bg-white p-6 shadow-xl flex flex-col gap-4"
        >
          {error && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
              {error === "locked"
                ? "Too many attempts. Wait a few minutes and try again."
                : "Wrong username or password, or the account is deactivated."}
            </div>
          )}
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Username</span>
            <input
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              required
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-sky-500 focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-sm font-medium text-slate-700">Password</span>
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-sky-500 focus:outline-none"
            />
          </label>
          <button
            type="submit"
            className="mt-2 w-full rounded-lg bg-sky-600 px-4 py-3 text-base font-semibold text-white hover:bg-sky-700 active:bg-sky-800"
          >
            Log in
          </button>
          <Link href="/forgot" className="text-center text-sm text-sky-700 hover:underline">
            Forgot your password?
          </Link>
        </form>
      </div>
    </div>
  );
}
