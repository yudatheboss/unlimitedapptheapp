import Link from "next/link";
import { employeeForResetToken, MIN_PASSWORD_LENGTH } from "@/lib/auth";
import { setPasswordAction } from "./actions";

export const dynamic = "force-dynamic";

const fieldCls =
  "mt-1 w-full rounded-lg border border-white/35 bg-white/10 px-3 py-2.5 text-base text-white placeholder:text-slate-400 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/40";

const ERRORS: Record<string, string> = {
  short: `Use at least ${MIN_PASSWORD_LENGTH} characters.`,
  match: "The two passwords don't match.",
  expired: "That link has expired or was already used.",
};

export default async function ResetPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  const employee = await employeeForResetToken(token);

  return (
    <div className="flex flex-1 items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="text-3xl font-bold text-white">Unlimited Appliances</div>
          <div className="mt-1 text-sm text-slate-400">
            {employee ? `Set a new password for ${employee.name}` : "Reset link"}
          </div>
        </div>

        {!employee ? (
          <div className="pane-ink p-6">
            <p className="text-sm text-slate-200">
              This link has expired, was already used, or isn&apos;t valid. Reset links last one hour and work once.
            </p>
            <Link
              href="/forgot"
              className="press mt-5 block w-full rounded-lg bg-sky-600 px-4 py-3 text-center text-base font-semibold text-white hover:bg-sky-700"
            >
              Send a new link
            </Link>
          </div>
        ) : (
          <form action={setPasswordAction} className="pane-ink flex flex-col gap-4 p-6">
            <input type="hidden" name="token" value={token} />
            {error && (
              <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                {ERRORS[error] ?? "That didn't work. Try again."}
              </div>
            )}
            <label className="block">
              <span className="text-sm font-medium text-slate-200">New password</span>
              <input
                name="password"
                type="password"
                autoComplete="new-password"
                minLength={MIN_PASSWORD_LENGTH}
                required
                className={fieldCls}
              />
              <span className="mt-1 block text-xs text-slate-400">At least {MIN_PASSWORD_LENGTH} characters.</span>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-slate-200">Type it again</span>
              <input name="confirm" type="password" autoComplete="new-password" required className={fieldCls} />
            </label>
            <button
              type="submit"
              className="press mt-1 w-full rounded-lg bg-sky-600 px-4 py-3 text-base font-semibold text-white hover:bg-sky-700 active:bg-sky-800"
            >
              Save and log in
            </button>
            <p className="text-center text-xs text-slate-400">
              Saving signs you out everywhere else.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
