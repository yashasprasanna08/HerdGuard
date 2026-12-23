-- Grant backend server (service_role / sb_secret_ key) table privileges on HerdGuard tables.
-- Note: anon remains unprivileged; authenticated remains strictly governed by RLS policies.
grant usage on schema public to service_role;

grant select, insert, update, delete on
  public.profiles,
  public.farms,
  public.farm_members,
  public.cattle,
  public.collars,
  public.alerts,
  public.zones,
  public.health_records,
  public.followups,
  public.audit_logs
to service_role;
