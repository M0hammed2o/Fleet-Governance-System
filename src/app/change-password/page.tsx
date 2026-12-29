"use client";

import { useState } from "react";
import { AuthShell } from "@/components/auth-shell";
import { Alert, Button, Field, Input } from "@/components/ui";

/**
 * R-24: the only screen an account holding a temporary credential can use. Every other API route
 * refuses that session with PASSWORD_CHANGE_REQUIRED, so this page is also where a user is sent
 * after signing in with a provisioning or administrator-reset password.
 */
export default function ChangePasswordPage() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError("The new passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Could not change the password.");
        return;
      }
      // A full load, so no cached page or header still believes the change is outstanding.
      window.location.assign("/dashboard");
    } catch {
      setError("Could not reach the server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      heading="Choose a new password"
      subheading="Your current password was issued to you temporarily. Set your own password to continue. Other devices signed in as you will be signed out."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <Field label="Current password" htmlFor="currentPassword" required>
          <Input
            id="currentPassword"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            required
          />
        </Field>

        <Field
          label="New password"
          htmlFor="newPassword"
          required
          hint="At least 10 characters, including an uppercase letter, a lowercase letter and a number."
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
          Change password
        </Button>
      </form>
    </AuthShell>
  );
}
