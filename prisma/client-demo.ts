import { config } from "dotenv";

config({ path: ".env", quiet: true });

/**
 * Client demonstration data: both fictional tenants, end to end.
 *   migrate apply database migrations, only to the approved hosted demo database (the pre-deploy step)
 *   provision  first load: create each demo tenant that does not exist yet; never deletes or changes an existing one
 *   reset   delete and rebuild the demo tenants (only those), then verify
 *   verify  re-read them from the database and check integrity
 *   remove  delete the demo tenants
 * Optional second argument: "genbridge" or "kopano" (default: both).
 * Local databases only, unless HOSTED_DEMO_DATABASE approves a hosted one (src/lib/fleet-demo/demo-target.ts).
 * Never prints passwords.
 */
async function main() {
  const [mode = "", which = "all"] = process.argv.slice(2);
  if (!["migrate", "provision", "reset", "verify", "remove"].includes(mode) || !["all", "genbridge", "kopano"].includes(which)) throw new Error("Usage: client-demo.ts migrate|provision|reset|verify|remove [genbridge|kopano]");
  const { createGenBridgeDemoClient, seedGenBridgeDemo, verifyGenBridgeDemo, resetGenBridgeDemo, GB_DEMO, gbEmail } = await import("../src/lib/fleet-demo/genbridge-demo-dataset");
  const { seedFleetDemoTenant, resetFleetDemoTenant, fleetDemoEmail, FLEET_DEMO_TENANT_ID, FLEET_DEMO_TENANT_SLUG } = await import("../src/lib/fleet-demo/fleet-demo-dataset");
  const { assertDemoOnlyDatabase, assertHostedMigrationTarget, shouldBuildDemoTenant } = await import("../src/lib/fleet-demo/demo-target");
  const say = (message: string) => process.stdout.write(`${message}\n`);

  const prisma = createGenBridgeDemoClient(); // refuses an unapproved target
  try {
    if (mode === "migrate") {
      await assertHostedMigrationTarget(prisma);
      const { spawnSync } = await import("node:child_process");
      const result = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { stdio: "inherit" });
      process.exitCode = result.status ?? 1;
      return;
    }
    await assertDemoOnlyDatabase(prisma);
    const targets = [
      { key: "genbridge", slug: GB_DEMO.slug, tenantId: GB_DEMO.tenantId, seed: () => seedGenBridgeDemo(prisma, new Date(), (m) => say(`  ${m}`), mode === "reset"), remove: () => resetGenBridgeDemo(prisma), actors: { gate: gbEmail("gate.dbn"), supervisor: gbEmail("supervisor1"), fleet: gbEmail("fleet"), auditor: gbEmail("auditor") } },
      { key: "kopano", slug: FLEET_DEMO_TENANT_SLUG, tenantId: FLEET_DEMO_TENANT_ID, seed: () => seedFleetDemoTenant(prisma, new Date(), mode === "reset"), remove: () => resetFleetDemoTenant(prisma), actors: { gate: fleetDemoEmail("gate"), supervisor: fleetDemoEmail("manager"), fleet: fleetDemoEmail("fleet"), auditor: fleetDemoEmail("auditor") } },
    ].filter((t) => which === "all" || t.key === which);

    for (const target of targets) {
      const started = Date.now();
      say(`== ${target.slug}: ${mode}`);
      if (mode === "remove") {
        say((await target.remove()) ? "  removed" : "  was not present");
        continue;
      }
      const present = (await prisma.tenant.count({ where: { OR: [{ id: target.tenantId }, { slug: target.slug }] } })) > 0;
      if (mode === "provision" && present) say("  already present: nothing changed, checking it only");
      if (shouldBuildDemoTenant(mode, present)) {
        const { enrichDemoTenant } = await import("../src/lib/fleet-demo/demo-enrichment");
        await target.seed();
        say(`  ${JSON.stringify(await enrichDemoTenant(prisma, target, new Date(), (m) => say(`  ${m}`)))}`);
      }
      const T = { tenantId: target.tenantId };
      const counts = {
        vehicles: await prisma.vehicle.count({ where: T }), bodyTypes: (await prisma.vehicle.groupBy({ by: ["bodyType"], where: T })).length, drivers: await prisma.driver.count({ where: T }), portraits: await prisma.driver.count({ where: { ...T, portraitMediaAssetId: { not: null } } }),
        trips: await prisma.movementAuthorisation.count({ where: T }), gateEvents: await prisma.gateEvent.count({ where: T }), documents: await prisma.complianceDocument.count({ where: T }), documentFiles: await prisma.complianceDocument.count({ where: { ...T, attachmentMediaAssetId: { not: null } } }),
        inspectionEvidence: await prisma.gateEventInspectionItem.count({ where: { ...T, evidenceMediaAssetId: { not: null } } }), exceptions: await prisma.exception.count({ where: T }), openExceptions: await prisma.exception.count({ where: { ...T, resolvedAt: null } }),
        investigations: await prisma.investigationCase.count({ where: T }), indicators: await prisma.analyticsIndicator.count({ where: T }), auditEntries: await prisma.auditLog.count({ where: T }),
      };
      const problems = target.key === "genbridge" ? (await verifyGenBridgeDemo(prisma)).problems : [];
      if (counts.bodyTypes !== 9) problems.push(`expected all nine vehicle categories, found ${counts.bodyTypes}`);
      for (const key of ["portraits", "documentFiles", "inspectionEvidence", "investigations", "auditEntries"] as const) if (counts[key] === 0) problems.push(`no ${key}`);
      if (target.key === "genbridge" && counts.indicators === 0) problems.push("no risk indicators, the last step of a load"); // the small Kopano set has none
      say(`  ${JSON.stringify(counts)}`);
      say(problems.length ? `  PROBLEMS: ${problems.join("; ")}` : `  Integrity checks: all passed (${Math.round((Date.now() - started) / 1000)} s)`);
      if (problems.length && mode === "provision" && present) say(`  An earlier load may have stopped part-way. To rebuild it: npm run client-demo:reset -- ${target.key}`);
      if (problems.length) process.exitCode = 2;
    }
  } finally {
    await prisma.$disconnect();
    if (mode === "reset" || mode === "provision") await (await import("../src/lib/db/prisma")).prisma.$disconnect();
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : "Client demo operation failed."}\n`);
  process.exitCode = 1;
});
