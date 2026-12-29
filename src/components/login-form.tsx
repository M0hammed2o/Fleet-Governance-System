"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AuthShell } from "@/components/auth-shell";
import { Alert, Button, Field, Input } from "@/components/ui";

export function LoginForm({ demoSignUpEnabled }: { demoSignUpEnabled: boolean }) {
  const router = useRouter();
  const [tenantSlug, setTenantSlug] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantSlug, email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Login failed");
        return;
      }
      // R-24: a temporary credential can only reach the change-password screen.
      router.push(data.passwordChangeRequired ? "/change-password" : data.onboardingRequired ? "/onboarding" : "/dashboard");
      router.refresh();
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      heading="Sign in"
      subheading="Use the company workspace name from your invitation."
      footer={demoSignUpEnabled ? (
        <>
          Preparing a customer demonstration?{" "}
          <Link href="/register" className="font-semibold text-accent hover:underline">
            Create a demo workspace
          </Link>
        </>
      ) : undefined}
    >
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
        <Field label="Password" htmlFor="password" required>
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>

        {error ? (
          <div role="alert">
            <Alert tone="crit" title={error} />
          </div>
        ) : null}

        <Button type="submit" variant="primary" size="lg" className="w-full" loading={submitting} loadingText="Signing in…">
          Sign in
        </Button>

        <p className="text-center text-[13px] text-ink-3">
          <Link href="/forgot-password" className="font-semibold text-accent hover:underline">
            Forgot your password?
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
