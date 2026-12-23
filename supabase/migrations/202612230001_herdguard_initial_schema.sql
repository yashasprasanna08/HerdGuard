-- HerdGuard PostgreSQL schema for Supabase
-- Applied to project fqnggonsrnyjofxsspbo

create schema if not exists private;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text not null,
  role text not null default 'owner' check (role in ('owner', 'worker', 'vet')),
  active_farm_id text,
  onboarding_complete boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.farms (
  id text primary key,
  name text not null,
  location text not null,
  center_lat double precision not null,
  center_lng double precision not null,
  herd_size integer not null default 0,
  units text not null default 'metric' check (units in ('metric', 'imperial')),
  notifications jsonb not null default '{}'::jsonb,
  integrations jsonb not null default '[]'::jsonb,
  weather jsonb not null default '{}'::jsonb,
  is_demo boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  version integer not null default 1
);

create index if not exists idx_farms_created_by on public.farms (created_by);

create table if not exists public.farm_members (
  id text primary key,
  farm_id text not null references public.farms(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  email text not null,
  name text not null,
  role text not null check (role in ('owner', 'worker', 'vet')),
  status text not null default 'active' check (status in ('active', 'invited', 'inactive')),
  invited_at timestamptz not null default now()
);

create index if not exists idx_farm_members_farm_id on public.farm_members (farm_id);
create index if not exists idx_farm_members_user_id on public.farm_members (user_id);

create table if not exists public.cattle (
  id text primary key,
  farm_id text not null references public.farms(id) on delete cascade,
  ear_tag text not null,
  name text not null,
  collar_id text not null,
  breed text not null,
  dob date not null,
  age_months integer not null,
  sex text not null default 'Female',
  sire text not null default '',
  dam text not null default '',
  group_name text not null,
  status text not null check (status in ('healthy', 'attention', 'alert', 'offline')),
  weight_kg double precision not null,
  milk_yield_l double precision not null default 0,
  lat double precision not null,
  lng double precision not null,
  heading double precision not null default 0,
  speed_kmh double precision not null default 0,
  zone_name text not null,
  last_seen timestamptz not null default now(),
  photo_data text not null default '',
  activity jsonb not null default '{}'::jsonb,
  health_indicators jsonb not null default '[]'::jsonb,
  repro jsonb not null default '{}'::jsonb,
  trails jsonb not null default '{}'::jsonb,
  notes text not null default '',
  is_simulated boolean not null default true,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create index if not exists idx_cattle_farm_id on public.cattle (farm_id);

create table if not exists public.collars (
  id text primary key,
  farm_id text not null references public.farms(id) on delete cascade,
  cattle_id text not null references public.cattle(id) on delete cascade,
  ear_tag text not null,
  animal_name text not null,
  online boolean not null default true,
  battery_pct integer not null,
  solar_status text not null,
  solar_mw integer not null default 0,
  signal_rssi integer not null,
  signal_quality text not null,
  network_type text not null default 'LoRaWAN (Simulated)',
  firmware_version text not null,
  latest_firmware text not null,
  firmware_status text not null,
  last_heartbeat timestamptz not null default now(),
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create index if not exists idx_collars_farm_id on public.collars (farm_id);
create index if not exists idx_collars_cattle_id on public.collars (cattle_id);

create table if not exists public.alerts (
  id text primary key,
  farm_id text not null references public.farms(id) on delete cascade,
  cattle_id text references public.cattle(id) on delete set null,
  ear_tag text not null default '',
  animal_name text not null default '',
  category text not null check (category in ('fence', 'security', 'health', 'reproduction', 'collar')),
  alert_type text not null,
  severity text not null check (severity in ('critical', 'warning', 'info')),
  title text not null,
  description text not null,
  signal_detail text not null default '',
  confidence_pct integer not null default 0,
  location_text text not null default '',
  lat double precision,
  lng double precision,
  status text not null default 'active' check (status in ('active', 'acknowledged', 'resolved')),
  assigned_to text not null default '',
  assigned_note text not null default '',
  acknowledged_by text not null default '',
  acknowledged_at timestamptz,
  is_simulated boolean not null default true,
  created_at timestamptz not null default now(),
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create index if not exists idx_alerts_farm_status on public.alerts (farm_id, status);
create index if not exists idx_alerts_cattle_id on public.alerts (cattle_id);

create table if not exists public.zones (
  id text primary key,
  farm_id text not null references public.farms(id) on delete cascade,
  name text not null,
  zone_type text not null check (zone_type in ('geofence', 'keep_out', 'water_point', 'scheduled_paddock')),
  polygon jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  schedule jsonb not null default '{}'::jsonb,
  alert_settings jsonb not null default '{}'::jsonb,
  color text not null,
  area_ha double precision not null default 0,
  created_by text not null,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create index if not exists idx_zones_farm_id on public.zones (farm_id);

create table if not exists public.health_records (
  id text primary key,
  farm_id text not null references public.farms(id) on delete cascade,
  cattle_id text not null references public.cattle(id) on delete cascade,
  ear_tag text not null,
  animal_name text not null,
  record_type text not null check (record_type in (
    'vaccination', 'deworming', 'hoof_care', 'treatment',
    'milk_yield', 'breeding', 'pregnancy_check', 'calving', 'note'
  )),
  title text not null,
  details text not null default '',
  medication text not null default '',
  dosage text not null default '',
  milk_withdrawal_days integer not null default 0,
  meat_withdrawal_days integer not null default 0,
  milk_withdrawal_until date,
  meat_withdrawal_until date,
  milk_yield_l double precision,
  sire_id text not null default '',
  preg_result text not null default '',
  expected_due_date date,
  recorded_by text not null,
  recorded_role text not null,
  recorded_at timestamptz not null default now(),
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create index if not exists idx_health_records_farm_id on public.health_records (farm_id);
create index if not exists idx_health_records_cattle_id on public.health_records (cattle_id);

create table if not exists public.followups (
  id text primary key,
  farm_id text not null references public.farms(id) on delete cascade,
  cattle_id text references public.cattle(id) on delete set null,
  ear_tag text not null default '',
  animal_name text not null default '',
  alert_id text references public.alerts(id) on delete set null,
  title text not null,
  assigned_to text not null,
  due_date date not null,
  priority text not null default 'normal' check (priority in ('high', 'normal', 'low')),
  status text not null default 'open' check (status in ('open', 'completed')),
  notes text not null default '',
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_followups_farm_id on public.followups (farm_id);
create index if not exists idx_followups_cattle_id on public.followups (cattle_id);
create index if not exists idx_followups_alert_id on public.followups (alert_id);

create table if not exists public.audit_logs (
  id text primary key,
  farm_id text not null references public.farms(id) on delete cascade,
  user_name text not null,
  user_role text not null,
  action text not null,
  target_type text not null,
  target_label text not null,
  details text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_farm_id on public.audit_logs (farm_id, created_at desc);

create or replace function private.is_farm_member(target_farm_id text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.farm_members fm
    where fm.farm_id = target_farm_id
      and fm.user_id = (select auth.uid())
      and fm.status = 'active'
  ) or exists (
    select 1 from public.farms f
    where f.id = target_farm_id
      and f.created_by = (select auth.uid())
  );
$$;

create or replace function private.has_farm_role(target_farm_id text, allowed_roles text[])
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.farm_members fm
    where fm.farm_id = target_farm_id
      and fm.user_id = (select auth.uid())
      and fm.status = 'active'
      and fm.role = any(allowed_roles)
  ) or (
    'owner' = any(allowed_roles) and exists (
      select 1 from public.farms f
      where f.id = target_farm_id
        and f.created_by = (select auth.uid())
    )
  );
$$;

revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
revoke all on function private.is_farm_member(text) from public, anon;
revoke all on function private.has_farm_role(text, text[]) from public, anon;
grant execute on function private.is_farm_member(text) to authenticated;
grant execute on function private.has_farm_role(text, text[]) to authenticated;

alter table public.profiles enable row level security;
alter table public.farms enable row level security;
alter table public.farm_members enable row level security;
alter table public.cattle enable row level security;
alter table public.collars enable row level security;
alter table public.alerts enable row level security;
alter table public.zones enable row level security;
alter table public.health_records enable row level security;
alter table public.followups enable row level security;
alter table public.audit_logs enable row level security;

create policy "profiles_select_own" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);
create policy "profiles_update_own" on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create policy "farms_select_member_or_demo" on public.farms
  for select to authenticated using (is_demo = true or (select private.is_farm_member(id)));
create policy "farms_insert_authenticated" on public.farms
  for insert to authenticated with check (created_by = (select auth.uid()) and is_demo = false);
create policy "farms_update_owner" on public.farms
  for update to authenticated
  using ((select private.has_farm_role(id, array['owner'])))
  with check ((select private.has_farm_role(id, array['owner'])));
create policy "farms_delete_owner" on public.farms
  for delete to authenticated
  using ((select private.has_farm_role(id, array['owner'])) and is_demo = false);

create policy "farm_members_select_member" on public.farm_members
  for select to authenticated using ((select private.is_farm_member(farm_id)) or user_id = (select auth.uid()));
create policy "farm_members_insert_owner_or_demo_join" on public.farm_members
  for insert to authenticated
  with check (
    (select private.has_farm_role(farm_id, array['owner']))
    or (user_id = (select auth.uid()) and exists (select 1 from public.farms f where f.id = farm_id and f.is_demo = true))
  );
create policy "farm_members_update_owner" on public.farm_members
  for update to authenticated
  using ((select private.has_farm_role(farm_id, array['owner'])))
  with check ((select private.has_farm_role(farm_id, array['owner'])));
create policy "farm_members_delete_owner" on public.farm_members
  for delete to authenticated using ((select private.has_farm_role(farm_id, array['owner'])));

create policy "cattle_select_member" on public.cattle
  for select to authenticated using ((select private.is_farm_member(farm_id)));
create policy "cattle_insert_owner_or_vet" on public.cattle
  for insert to authenticated with check ((select private.has_farm_role(farm_id, array['owner', 'vet'])));
create policy "cattle_update_member" on public.cattle
  for update to authenticated
  using ((select private.is_farm_member(farm_id)))
  with check ((select private.is_farm_member(farm_id)));
create policy "cattle_delete_owner" on public.cattle
  for delete to authenticated using ((select private.has_farm_role(farm_id, array['owner'])));

create policy "collars_select_member" on public.collars
  for select to authenticated using ((select private.is_farm_member(farm_id)));
create policy "collars_insert_owner_or_vet" on public.collars
  for insert to authenticated with check ((select private.has_farm_role(farm_id, array['owner', 'vet'])));
create policy "collars_update_owner" on public.collars
  for update to authenticated
  using ((select private.has_farm_role(farm_id, array['owner'])))
  with check ((select private.has_farm_role(farm_id, array['owner'])));

create policy "alerts_select_member" on public.alerts
  for select to authenticated using ((select private.is_farm_member(farm_id)));
create policy "alerts_insert_member" on public.alerts
  for insert to authenticated with check ((select private.is_farm_member(farm_id)));
create policy "alerts_update_member" on public.alerts
  for update to authenticated
  using ((select private.is_farm_member(farm_id)))
  with check ((select private.is_farm_member(farm_id)));

create policy "zones_select_member" on public.zones
  for select to authenticated using ((select private.is_farm_member(farm_id)));
create policy "zones_insert_owner" on public.zones
  for insert to authenticated with check ((select private.has_farm_role(farm_id, array['owner'])));
create policy "zones_update_owner" on public.zones
  for update to authenticated
  using ((select private.has_farm_role(farm_id, array['owner'])))
  with check ((select private.has_farm_role(farm_id, array['owner'])));
create policy "zones_delete_owner" on public.zones
  for delete to authenticated using ((select private.has_farm_role(farm_id, array['owner'])));

create policy "health_records_select_member" on public.health_records
  for select to authenticated using ((select private.is_farm_member(farm_id)));
create policy "health_records_insert_rbac" on public.health_records
  for insert to authenticated
  with check (
    (record_type in ('note', 'milk_yield', 'hoof_care', 'breeding', 'calving') and (select private.is_farm_member(farm_id)))
    or (record_type in ('treatment', 'vaccination', 'deworming', 'pregnancy_check') and (select private.has_farm_role(farm_id, array['owner', 'vet'])))
  );
create policy "health_records_update_owner_or_vet" on public.health_records
  for update to authenticated
  using ((select private.has_farm_role(farm_id, array['owner', 'vet'])))
  with check ((select private.has_farm_role(farm_id, array['owner', 'vet'])));
create policy "health_records_delete_owner" on public.health_records
  for delete to authenticated using ((select private.has_farm_role(farm_id, array['owner'])));

create policy "followups_select_member" on public.followups
  for select to authenticated using ((select private.is_farm_member(farm_id)));
create policy "followups_insert_member" on public.followups
  for insert to authenticated with check ((select private.is_farm_member(farm_id)));
create policy "followups_update_member" on public.followups
  for update to authenticated
  using ((select private.is_farm_member(farm_id)))
  with check ((select private.is_farm_member(farm_id)));

create policy "audit_logs_select_member" on public.audit_logs
  for select to authenticated using ((select private.is_farm_member(farm_id)));
create policy "audit_logs_insert_member" on public.audit_logs
  for insert to authenticated with check ((select private.is_farm_member(farm_id)));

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
to authenticated;
