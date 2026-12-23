-- Extend public.collars with full GPS collar device metadata, connection states,
-- reporting intervals, sensor status, and connection history; add public.collar_assignments.

alter table public.collars alter column cattle_id drop not null;
alter table public.collars drop constraint if exists collars_cattle_id_fkey;
alter table public.collars
  add constraint collars_cattle_id_fkey
  foreign key (cattle_id) references public.cattle(id) on delete set null;

alter table public.collars
  add column if not exists device_type text not null default 'GPS Collar',
  add column if not exists model text not null default 'HG-Solar Pro v3',
  add column if not exists provider text not null default 'LoRaWAN Gateway (Demo)',
  add column if not exists connection_method text not null default 'provider_lora',
  add column if not exists connection_status text not null default 'connected',
  add column if not exists reporting_interval_min integer not null default 15,
  add column if not exists last_location_at timestamptz,
  add column if not exists last_sync_at timestamptz,
  add column if not exists sensor_status jsonb not null default '{}'::jsonb,
  add column if not exists connection_history jsonb not null default '[]'::jsonb,
  add column if not exists is_simulated boolean not null default true;

alter table public.collars drop constraint if exists collars_connection_status_check;
alter table public.collars
  add constraint collars_connection_status_check
  check (connection_status in (
    'available', 'connecting', 'connected', 'offline', 'low_battery', 'needs_attention', 'unassigned'
  ));

create table if not exists public.collar_assignments (
  id text primary key,
  farm_id text not null references public.farms(id) on delete cascade,
  collar_id text not null references public.collars(id) on delete cascade,
  action text not null check (action in ('assigned', 'moved', 'unassigned', 'paired')),
  from_cattle_id text references public.cattle(id) on delete set null,
  from_label text not null default '',
  to_cattle_id text references public.cattle(id) on delete set null,
  to_label text not null default '',
  changed_by text not null,
  changed_role text not null,
  notes text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_collar_assignments_farm_id on public.collar_assignments (farm_id, created_at desc);
create index if not exists idx_collar_assignments_collar_id on public.collar_assignments (collar_id, created_at desc);
create index if not exists idx_collar_assignments_from_cattle on public.collar_assignments (from_cattle_id);
create index if not exists idx_collar_assignments_to_cattle on public.collar_assignments (to_cattle_id);

alter table public.collar_assignments enable row level security;

create policy "collar_assignments_select_member" on public.collar_assignments
  for select to authenticated
  using ((select private.is_farm_member(farm_id)));

create policy "collar_assignments_insert_owner_or_vet" on public.collar_assignments
  for insert to authenticated
  with check ((select private.has_farm_role(farm_id, array['owner', 'vet'])));

drop policy if exists "collars_update_owner" on public.collars;
create policy "collars_update_owner_or_vet" on public.collars
  for update to authenticated
  using ((select private.has_farm_role(farm_id, array['owner', 'vet'])))
  with check ((select private.has_farm_role(farm_id, array['owner', 'vet'])));

grant select, insert, update, delete on public.collar_assignments to authenticated, service_role;
