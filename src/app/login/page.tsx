import { connection } from "next/server";
import { LoginForm } from "@/components/login-form";
import { isDemoRegistrationEnabled } from "@/lib/demo/environment";

export default async function LoginPage() {
  await connection(); // read the switch when the page is served, not when the image is built
  return <LoginForm demoSignUpEnabled={isDemoRegistrationEnabled()} />;
}
