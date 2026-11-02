\set ON_ERROR_STOP 1
begin;
-- Tenant guard: abort unless the demo tenant is exactly the expected one.
do $$ begin
  if (select count(*) from tenants where id='demo-genbridge-lfs-v1' and slug='genbridge-logistics-demo' and "demoWorkspace") <> 1 then raise exception 'demo tenant identity check failed'; end if;
end $$;
-- D2: articulated-truck and relief drivers -> code EC
update drivers set "licenceClass"='EC' where "tenantId"='demo-genbridge-lfs-v1' and "employeeNumber" in ('GLF-D001','GLF-D003','GLF-D005','GLF-D007','GLF-D043','GLF-D045');
-- D1: Scenario A driver PrDP expires in 16 days; D5: GLF-D013 PrDP expired 48 days ago
update drivers set "pdpExpiry"=timestamp '2026-11-02 11:55:48.261' + interval '16 days' where "tenantId"='demo-genbridge-lfs-v1' and "employeeNumber"='GLF-D001';
update drivers set "pdpExpiry"=timestamp '2026-11-02 11:55:48.261' - interval '48 days', "pdpStatus"='EXPIRED' where "tenantId"='demo-genbridge-lfs-v1' and "employeeNumber"='GLF-D013';
update compliance_documents c set "expiryDate"=d."pdpExpiry", "issueDate"=d."pdpExpiry" - interval '730 days' from drivers d where d.id=c."driverId" and c."tenantId"='demo-genbridge-lfs-v1' and c."documentType"='PDP' and d."employeeNumber" in ('GLF-D001','GLF-D013');
-- D3: GLF-022 licence disc in 10 days; D4: GLF-041 (parked) disc lapsed 3 days ago
update vehicles set "licenceDiscExpiry"=timestamp '2026-11-02 11:55:48.261' + interval '10 days' where "tenantId"='demo-genbridge-lfs-v1' and "fleetNumber"='GLF-022';
update vehicles set "licenceDiscExpiry"=timestamp '2026-11-02 11:55:48.261' - interval '3 days' where "tenantId"='demo-genbridge-lfs-v1' and "fleetNumber"='GLF-041';
update compliance_documents c set "expiryDate"=v."licenceDiscExpiry", "issueDate"=v."licenceDiscExpiry" - interval '365 days', "verifiedAt"=v."licenceDiscExpiry" - interval '360 days' from vehicles v where v.id=c."vehicleId" and c."tenantId"='demo-genbridge-lfs-v1' and c."documentType"='VEHICLE_LICENCE' and v."fleetNumber" in ('GLF-022','GLF-041');
commit;
