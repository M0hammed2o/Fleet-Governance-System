"use client";

import { useState } from "react";
import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { Alert, Button, Field, Input } from "@/components/ui";

/**
 * "I forgot my password". The screen deliberately tells the user nothing about whether the
 * address exists — the confirmation below is shown for every accepted request, because a
 * message that varied would let anyone test which addresses have accounts here.
 */
export default function ForgotPasswordPage() {
  const [tenantSlug, setTenantSlug] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantSlug, email }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not start the reset.");
        return;
      }
      setSent(data.message);
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      heading="Reset your password"
      subheading="We will send a link to the email address on your account."
      footer={
        <>
          Remembered it?{" "}
          <Link href="/login" className="font-semibold text-accent hover:underline">
            Back to sign in
          </Link>
        </>
      }
    >
      {sent ? (
        <div className="space-y-4">
          <Alert tone="ok" title="Check your email">
            {sent}
          </Alert>
          <p className="text-[13px] text-ink-3">
            Nothing after a few minutes? Check the spam folder, confirm the company workspace name, or
            ask your administrator — they can issue a temporary password directly.
          </p>
          <Link
            href="/login"
            className="inline-flex text-[13px] font-semibold text-accent hover:underline"
          >
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <Field label="Company" htmlFor="tenantSlug" required hint="The workspace name on your invitation, e.g. acme-logistics.">
            <Input
              id="tenantSlug"
              type="text"
              autoComplete="organization"
              value={tenantSlug}
              onChange={(e) => setTenantSlug(e.target.value)}
              placeholder="acme-logistics"
              required
            />
          </Field>
          <Field label="Email" htmlFor="email" required>
            <Input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </Field>

          {error ? (
            <div role="alert">
              <Alert tone="crit" title={error} />
            </div>
          ) : null}

          <Button type="submit" variant="primary" size="lg" className="w-full" loading={submitting} loadingText="Sending…">
            Send reset link
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
