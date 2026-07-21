import Link from "next/link";
import { requestResetAction } from "./actions";

export const dynamic = "force-dynamic";

const fieldCls =
  "mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-base focus:border-sky-500 focus:outline-none";

export default async function ForgotPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  const { sent } = await searchParams;

  return (
    <div className="flex flex-1 items-center justify-center bg-slate-900 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          <div className="text-3xl font-bold text-white">Unlimited Appliances</div>
          <div className="mt-1 text-sm text-slate-400">Reset your password</div>
        </div>

        {sent ? (
          <div className="rounded-2xl bg-white p-6 shadow-xl">
            <p className="text-sm text-slate-700">
              If that account exists and has an email address on file, a reset link is on its way. It works once and
              expires in an hour.
            </p>
            <p className="mt-3 text-sm text-slate-500">
              Nothing arrived? Check spam. Workers usually have no email on file — ask an admin to set your password
              from the Team page.
            </p>
            <Link
              href="/login"
              className="mt-5 block w-full rounded-lg bg-sky-600 px-4 py-3 text-center text-base font-semibold text-white hover:bg-sky-700"
            >
              Back to log in
            </Link>
          </div>
        ) : (
          <form action={requestResetAction} className="flex flex-col gap-4 rounded-2xl bg-white p-6 shadow-xl">
            <label className="block">
              <span className="text-sm font-medium text-slate-700">Username or email</span>
              <input name="who" autoComplete="username" autoCapitalize="none" required className={fieldCls} />
            </label>
            <button
              type="submit"
              className="mt-1 w-full rounded-lg bg-sky-600 px-4 py-3 text-base font-semibold text-white hover:bg-sky-700 active:bg-sky-800"
            >
              Email me a reset link
            </button>
            <Link href="/login" className="text-center text-sm text-sky-700 hover:underline">
              Back to log in
            </Link>
          </form>
        )}
      </div>
    </div>
  );
}
