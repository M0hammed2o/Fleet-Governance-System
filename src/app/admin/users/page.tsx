"use client";

import { useCallback, useEffect, useState } from "react";
import { PrivateProfileUpload } from "@/components/private-profile-upload";
import { Button, Card, Input, Select, StatusBadge } from "@/components/ui";

interface StaffRow { id: string; email: string; name: string; status: "ACTIVE" | "SUSPENDED" | "INVITED"; roleName: string; lastLoginAt: string | null; employeeNumber: string | null; approvalStatus: "NOT_REQUIRED" | "PENDING" | "APPROVED" | "REJECTED"; approvalReason: string | null; assignedSite: { id: string; name: string } | null; assignedGate: { id: string; name: string } | null; profileMediaAssetId: string | null; permissions: string[] }
interface Site { id: string; name: string; gates: Array<{ id: string; name: string }> }
interface Role { id: string; name: string }

export default function AdminUsersPage() {
  const [users, setUsers] = useState<StaffRow[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [u, r, s] = await Promise.all([fetch("/api/admin/users"), fetch("/api/admin/roles"), fetch("/api/admin/sites")]);
    const ud = await u.json();
    if (!u.ok) throw new Error(ud.error ?? "Staff could not be loaded");
    setUsers(ud.users);
    if (r.ok) setRoles((await r.json()).roles);
    if (s.ok) setSites((await s.json()).sites);
  }, []);
  useEffect(() => { queueMicrotask(() => load().catch((cause) => setError(cause.message))); }, [load]);

  async function invite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setBusy(true); setError(null); setInviteLink(null);
    const form = new FormData(formElement);
    const response = await fetch("/api/admin/users/invite", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: form.get("name"), email: form.get("email"), employeeNumber: form.get("employeeNumber") || undefined, roleId: form.get("roleId"), assignedSiteId: form.get("assignedSiteId") || undefined, assignedGateId: form.get("assignedGateId") || undefined }) });
    const result = await response.json();
    if (!response.ok) setError(result.error ?? "Staff record could not be created");
    else { formElement.reset(); setInviteLink(`${window.location.origin}/accept-invitation?token=${result.invitationToken}`); await load(); }
    setBusy(false);
  }

  async function decide(id: string, decision: "APPROVE" | "REJECT") {
    const reason = window.prompt(`${decision === "APPROVE" ? "Approval" : "Rejection"} reason (minimum 5 characters):`);
    if (!reason) return;
    const response = await fetch(`/api/admin/users/${id}/approval`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, reason }) });
    const result = await response.json();
    if (!response.ok) setError(result.error ?? "Approval could not be recorded"); else await load();
  }

  async function status(id: string, action: "suspend" | "reactivate") {
    if (action === "suspend" && !window.confirm("Deactivate this staff member? They will immediately lose access until reactivated.")) return;
    const response = await fetch(`/api/admin/users/${id}/${action}`, { method: "POST" });
    const result = await response.json();
    if (!response.ok) setError(result.error ?? "Status could not be changed"); else await load();
  }

  return (
    <main className="min-h-screen bg-canvas px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header>
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">Access governance</p>
          <h1 className="mt-1 text-[30px] font-semibold text-ink">Staff and security guards</h1>
          <p className="mt-2 text-[13px] text-ink-2">Roles use the existing permission catalogue. Gate security officers require independent approval before gate duty.</p>
        </header>

        {error && <div role="alert" className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}

        <Card>
          <h2 className="text-[21px] font-semibold text-ink">Create local staff invitation</h2>
          <p className="mt-1 text-[13px] text-ink-3">No real email is sent. A one-time local acceptance link is shown after creation.</p>
          <form onSubmit={invite} className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-[13px] font-medium text-ink">Name<Input name="name" required className="mt-1" /></label>
            <label className="text-[13px] font-medium text-ink">Employee number<Input name="employeeNumber" className="mt-1" /></label>
            <label className="text-[13px] font-medium text-ink">Email<Input name="email" type="email" required className="mt-1" /></label>
            <label className="text-[13px] font-medium text-ink">Role<Select name="roleId" required className="mt-1">{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</Select></label>
            <label className="text-[13px] font-medium text-ink">Assigned site<Select name="assignedSiteId" className="mt-1"><option value="">No site</option>{sites.map((site) => <option key={site.id} value={site.id}>{site.name}</option>)}</Select></label>
            <label className="text-[13px] font-medium text-ink">Assigned gate<Select name="assignedGateId" className="mt-1"><option value="">No gate</option>{sites.flatMap((site) => site.gates).map((gate) => <option key={gate.id} value={gate.id}>{gate.name}</option>)}</Select></label>
            <Button type="submit" disabled={busy || !roles.length} loading={busy} loadingText="Creating…" className="sm:col-span-2 lg:col-span-3">Create staff invitation</Button>
          </form>
          {inviteLink && <p className="mt-4 break-all rounded-control border border-warn-line bg-warn-tint p-md text-[11.5px] text-warn-dark"><strong>No email was sent.</strong> Local acceptance link: {inviteLink}</p>}
        </Card>

        <section className="grid gap-4 xl:grid-cols-2">
          {users.map((user) => (
            <Card key={user.id} className="min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[15px] font-semibold text-ink">{user.name}</h2>
                  <p className="break-words text-[13px] text-ink-3">{user.employeeNumber ?? "No employee number"} · {user.email}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StatusBadge status={user.status === "ACTIVE" ? "active" : "inactive"} label={user.status} />
                  {user.approvalStatus !== "NOT_REQUIRED" && (
                    <StatusBadge
                      status={user.approvalStatus === "APPROVED" ? "approved" : user.approvalStatus === "REJECTED" ? "rejected" : "pending"}
                      label={user.approvalStatus === "PENDING" ? "Approval pending" : user.approvalStatus.toLowerCase()}
                    />
                  )}
                </div>
              </div>
              <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-[13px]">
                <dt className="text-ink-3">Role</dt><dd className="font-medium text-ink">{user.roleName}</dd>
                <dt className="text-ink-3">Placement</dt><dd className="text-ink">{user.assignedSite?.name ?? "All authorised sites"}{user.assignedGate ? ` · ${user.assignedGate.name}` : ""}</dd>
                <dt className="text-ink-3">Last access</dt><dd className="text-ink">{user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : "No recorded access"}</dd>
              </dl>
              <details className="mt-4 rounded-control bg-sunken p-md">
                <summary className="cursor-pointer text-[13px] font-medium text-ink">Permissions summary ({user.permissions.length})</summary>
                <p className="mt-2 break-words text-[11.5px] leading-5 text-ink-2">{user.permissions.join(" · ") || "No permissions assigned"}</p>
              </details>
              {user.roleName === "Gate Security Officer" && user.approvalStatus !== "APPROVED" && (
                <div className="mt-4 flex gap-2">
                  <Button size="sm" onClick={() => decide(user.id, "APPROVE")}>Approve guard</Button>
                  <Button variant="destructive-secondary" size="sm" onClick={() => decide(user.id, "REJECT")}>Reject</Button>
                </div>
              )}
              <div className="mt-4 flex gap-2">
                {user.status === "ACTIVE" && <Button variant="destructive-secondary" size="sm" onClick={() => status(user.id, "suspend")}>Deactivate</Button>}
                {user.status === "SUSPENDED" && <Button variant="secondary" size="sm" onClick={() => status(user.id, "reactivate")}>Reactivate</Button>}
              </div>
              <details className="mt-4">
                <summary className="cursor-pointer text-[13px] font-medium text-accent">Manage authorised profile image</summary>
                <div className="mt-3"><PrivateProfileUpload ownerType="STAFF_PROFILE" ownerId={user.id} currentMediaAssetId={user.profileMediaAssetId} linkEndpoint={`/api/admin/users/${user.id}`} linkField="profileMediaAssetId" label={`Profile image for ${user.name}`} onChanged={load} /></div>
              </details>
            </Card>
          ))}
          {users.length === 0 && <p className="text-[13px] text-ink-3">No staff records found.</p>}
        </section>
      </div>
    </main>
  );
}
