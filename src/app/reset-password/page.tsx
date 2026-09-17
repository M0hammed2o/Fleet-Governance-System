import { Suspense } from "react";
import { ResetPasswordForm } from "./reset-password-form";

/**
 * The token lives in the query string, so the form reads it with useSearchParams and this page
 * provides the Suspense boundary that requires — same shape as the driver detail page.
 */
export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<main className="p-8 text-[13px] text-ink-3">Loading…</main>}>
      <ResetPasswordForm />
    </Suspense>
  );
}
