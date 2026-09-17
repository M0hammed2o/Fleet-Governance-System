"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { Alert, Button, Field, Input } from "@/components/ui";

/**
 * Redeems a reset link. The token comes from the URL and is submitted once — it is single-use
 * server-side, so a refresh after success will correctly fail.
 *
 * On success the user is sent to sign in again, because completing a reset ends every session
 * on the account. That is the point of it: if someone else was signed in as you, they are not
 * any more.
 */
export function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const tenantSlug = searchParams.get("tenant") ?? "";
  const token = searchParams.get("token") ?? "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError("The two passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantSlug, token, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not reset the password.");
        return;
      }
      setDone(true);
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (!tenantSlug || !token) {
    return (
      <AuthShell heading="Reset your password" subheading="This link is incomplete.">
        <div className="space-y-4">
          <Alert tone="crit" title="This reset link is not valid">
            Open the link from your email exactly as it was sent, or request a new one.
          </Alert>
          <Link href="/forgot-password" className="inline-flex text-[13px] font-semibold text-accent hover:underline">
            Request a new link
          </Link>
        </div>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell heading="Password changed" subheading="Sign in with your new password.">
        <div className="space-y-4">
          <Alert tone="ok" title="Your password has been changed">
            Every device that was signed in to this account has been signed out, including this one.
          </Alert>
          <Button variant="primary" size="lg" className="w-full" onClick={() => router.push("/login")}>
            Go to sign in
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      heading="Choose a new password"
      subheading={`For your account at ${tenantSlug}.`}
      footer={
        <>
          Link expired?{" "}
          <Link href="/forgot-password" className="font-semibold text-accent hover:underline">
            Request a new one
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field
          label="New password"
          htmlFor="newPassword"
          required
          hint="At least 10 characters, with an uppercase letter, a lowercase letter and a number."
        >
          <Input
            id="newPassword"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
          />
        </Field>
        <Field label="Confirm new password" htmlFor="confirmPassword" required>
          <Input
            id="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
          />
        </Field>

        {error ? (
          <div role="alert">
            <Alert tone="crit" title={error} />
          </div>
        ) : null}

        <Button type="submit" variant="primary" size="lg" className="w-full" loading={submitting} loadingText="Saving…">
          Set new password
        </Button>
      </form>
    </AuthShell>
  );
}
