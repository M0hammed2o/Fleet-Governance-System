import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";
import {
  BOOTSTRAP_INVITATION_TTL_MS,
  bootstrapFirstPlatformAdministrator,
  inspectPlatformBootstrapState,
  reissueBootstrapInvitation,
} from "../src/lib/bootstrap/platform-bootstrap";

/**
 * Operator script for register R-14 — see docs/pilot/PILOT_BOOTSTRAP_AND_IMPORT.md before use.
 *
 *   npx tsx scripts/bootstrap-platform-admin.ts --confirm-database <db> --confirm-host <host>                    # read-only inspection
 *   npx tsx scripts/bootstrap-platform-admin.ts --confirm-database <db> --confirm-host <host> --email <e> --name <n> --execute
 *   npx tsx scripts/bootstrap-platform-admin.ts --confirm-database <db> --confirm-host <host> --email <e> --reissue --execute
 *
 * Reads DATABASE_URL and APP_BASE_URL from the environment only. It deliberately does NOT load .env:
 * a silently-loaded local file is how a command meant for one database lands on another. Nothing is
 * written without --execute, and the target must be named twice (database and host) to match the
 * connection string. The only secret it prints is the one-time invitation link.
 */

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

function fail(message: string, code = 2): never {
  process.stderr.write(`bootstrap-platform-admin: ${message}\n`);
  process.exit(code);
}

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) fail("DATABASE_URL is not set in the environment (.env is intentionally not loaded).");

let target: { host: string; database: string };
try {
  const parsed = new URL(databaseUrl);
  target = { host: parsed.hostname, database: decodeURIComponent(parsed.pathname.replace(/^\//, "")) };
} catch {
  fail("DATABASE_URL is not a valid URL.");
}

process.stdout.write(`Target database: ${target.database} on host ${target.host} (APP_ENV=${process.env.APP_ENV ?? "unset"})\n`);

if (argument("confirm-database") !== target.database || argument("confirm-host") !== target.host) {
  fail("--confirm-database and --confirm-host must both match the target shown above. Nothing was changed.");
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

async function main() {
  const state = await inspectPlatformBootstrapState(prisma);
  process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);

  if (!flag("execute")) {
    process.stdout.write("Dry run only (no --execute). Nothing was changed.\n");
    return;
  }

  const email = argument("email");
  if (!email) fail("--email is required with --execute.");
  const baseUrl = process.env.APP_BASE_URL?.replace(/\/+$/, "");
  if (!baseUrl) fail("APP_BASE_URL must be set so the invitation link points at the deployed application.");

  const invitation = flag("reissue")
    ? await reissueBootstrapInvitation(prisma, { email })
    : await bootstrapFirstPlatformAdministrator(prisma, { email, name: argument("name") ?? "" });

  const hours = BOOTSTRAP_INVITATION_TTL_MS / 3_600_000;
  process.stdout.write(
    [
      "",
      "Platform Administrator invitation created. Deliver this link to that person only, through the approved secure channel.",
      "Do not paste it into tickets, chat, commit messages or shared logs. It is shown once and is not stored.",
      `${baseUrl}/accept-invitation?token=${invitation.invitationToken}`,
      `Expires: ${invitation.invitationExpiresAt.toISOString()} (${hours} h). If it expires unused, rerun with --reissue.`,
      "",
    ].join("\n"),
  );
}

const SAFE_TO_PRINT = new Set(["InvalidBootstrapInputError", "PlatformAlreadyBootstrappedError", "BootstrapReissueNotAllowedError", "PermissionCatalogueIncompleteError"]);

main()
  .then(() => prisma.$disconnect())
  .catch(async (error: unknown) => {
    await prisma.$disconnect().catch(() => {});
    // Bootstrap errors are written to be safe to show. Driver/database errors can name hosts or
    // databases, so only their type is printed.
    const name = error instanceof Error ? error.name : "UnknownError";
    fail(error instanceof Error && SAFE_TO_PRINT.has(name) ? `${name}: ${error.message}` : `${name} (details withheld). Re-run the dry run to inspect the current state before retrying.`, 1);
  });
