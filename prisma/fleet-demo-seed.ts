import { config } from "dotenv";
import { createFleetDemoClient, resetFleetDemoTenant, seedFleetDemoTenant } from "../src/lib/fleet-demo/fleet-demo-dataset";

config({ path: ".env", quiet: true });
const mode = process.argv[2] ?? "seed";

// Fictional client-demonstration tenant. Local (loopback) databases only.
// Never prints the password; accounts sign in with DEMO_SEED_PASSWORD from .env.
async function main() {
  const prisma = createFleetDemoClient();
  try {
    if (mode === "seed") {
      const { users } = await seedFleetDemoTenant(prisma);
      process.stdout.write(`Fictional demo tenant loaded: Kopano Freight (Fictional Demo)\nSign-in accounts (password = DEMO_SEED_PASSWORD in .env):\n  ${users.join("\n  ")}\n`);
    } else if (mode === "remove") {
      process.stdout.write(`${(await resetFleetDemoTenant(prisma)) ? "Demo tenant removed." : "Demo tenant was not present."}\n`);
    } else {
      throw new Error("Usage: tsx prisma/fleet-demo-seed.ts seed|remove");
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : "Demo seed failed."}\n`);
  process.exitCode = 1;
});
