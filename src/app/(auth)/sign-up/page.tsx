import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { PASSWORD_MIN } from "@/lib/validation/auth";
import { getCurrentUser, googleSignInEnabled } from "@/server/auth";
import { signUpAction } from "../actions";
import { AuthForm } from "../auth-form";
import { GoogleButton } from "../google-button";

export const metadata: Metadata = { title: "Create an account", robots: { index: false } };

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string }>;
}) {
  const sp = await searchParams;
  const next = safeRedirectPath(sp.next);
  if (await getCurrentUser()) redirect(next);
  return (
    <section className="mx-auto max-w-sm space-y-6">
      <h1 className="text-2xl font-bold">Create an account</h1>
      {sp.error === "google" ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-800">
          Google sign-in didn&apos;t finish. Please try again, or use your email.
        </p>
      ) : null}
      {googleSignInEnabled() ? <GoogleButton next={next} /> : null}
      <AuthForm mode="sign-up" action={signUpAction} next={next} passwordMin={PASSWORD_MIN} />
    </section>
  );
}
