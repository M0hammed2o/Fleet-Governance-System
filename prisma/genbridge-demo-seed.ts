import { config } from "dotenv";
import { createGenBridgeDemoClient, resetGenBridgeDemo, seedGenBridgeDemo, verifyGenBridgeDemo, GB_DEMO } from "../src/lib/fleet-demo/genbridge-demo-dataset";

config({ path: ".env", quiet: true });
const mode = process.argv[2] ?? "seed";

// Simulated demo tenant "GenBridge Logistics & Field Services — Demo".
// Local loopback databases only; never production; touches only that tenant.
// Never prints passwords.
async function main() {
  if (process.env.APP_ENV === "production" || process.env.NODE_ENV === "production") throw new Error("Refusing: production environment.");
  const prisma = createGenBridgeDemoClient();
  try {
    if (mode === "seed") {
      const started = Date.now();
      const summary = await seedGenBridgeDemo(prisma, new Date(), (m) => process.stdout.write(`  ${m}\n`));
      const { problems } = await verifyGenBridgeDemo(prisma);
      process.stdout.write(`\nLoaded "${GB_DEMO.name}" (simulated) in ${Math.round((Date.now() - started) / 1000)} s\n${JSON.stringify(summary, null, 2)}\n`);
      process.stdout.write(problems.length ? `\nINTEGRITY PROBLEMS:\n  ${problems.join("\n  ")}\n` : "\nIntegrity checks: all passed.\n");
      process.stdout.write(`\nSign in: company "${GB_DEMO.slug}", admin@${GB_DEMO.emailDomain} (password: FLEET_DEMO_ADMIN_PASSWORD in .env);\nother demo users use DEMO_SEED_PASSWORD (see docs/LOCAL_SETUP.md).\n`);
      if (problems.length) process.exitCode = 2;
    } else if (mode === "verify") {
      const result = await verifyGenBridgeDemo(prisma);
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      if (result.problems.length) process.exitCode = 2;
    } else if (mode === "remove") {
      process.stdout.write(`${(await resetGenBridgeDemo(prisma)) ? "Demo tenant removed." : "Demo tenant was not present."}\n`);
    } else {
      throw new Error("Usage: tsx prisma/genbridge-demo-seed.ts seed|verify|remove");
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : "Demo seed failed."}\n`);
  process.exitCode = 1;
});
