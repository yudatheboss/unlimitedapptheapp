import Link from "next/link";
import { requestResetAction } from "./actions";

export const dynamic = "force-dynamic";

/* `white/35`, not `white/15`. At 15% the border composited to #333a4a on this
   navy -- 1.57:1, under the 3:1 a form control's boundary needs -- so the box
   was invisible until you focused it and the form read as two floating
   labels. */
const fieldCls =
  "mt-1 w-full rounded-lg border border-white/35 bg-white/10 px-3 py-2.5 text-base text-white placeholder:text-slate-400 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/40";

export default async function ForgotPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  const { sent } = await searchParams;

  return (
    <div className="flex flex-1 items-center justify-center bg-slate-950 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="text-3xl font-bold text-white">Unlimited Appliances</div>
          <div className="mt-1 text-sm text-slate-400">Reset your password</div>
        </div>

        {sent ? (
          <div className="pane-ink p-6">
            <p className="text-sm text-slate-200">
              If that account exists and has an email address on file, a reset link is on its way. It works once and
              expires in an hour.
            </p>
            <p className="mt-3 text-sm text-slate-400">
              Nothing arrived? Check spam. Workers usually have no email on file — ask an admin to set your password
              from the Team page.
            </p>
            <Link
              href="/login"
              className="press mt-5 block w-full rounded-lg bg-sky-600 px-4 py-3 text-center text-base font-semibold text-white hover:bg-sky-700"
            >
              Back to log in
            </Link>
          </div>
        ) : (
          <form action={requestResetAction} className="pane-ink flex flex-col gap-4 p-6">
            <label className="block">
              <span className="text-sm font-medium text-slate-200">Username or email</span>
              <input name="who" autoComplete="username" autoCapitalize="none" required className={fieldCls} />
            </label>
            <button
              type="submit"
              className="press mt-1 w-full rounded-lg bg-sky-600 px-4 py-3 text-base font-semibold text-white hover:bg-sky-700 active:bg-sky-800"
            >
              Email me a reset link
            </button>
            <Link href="/login" className="press text-center text-sm text-sky-400 hover:underline">
              Back to log in
            </Link>
          </form>
        )}
      </div>
    </div>
  );
}
