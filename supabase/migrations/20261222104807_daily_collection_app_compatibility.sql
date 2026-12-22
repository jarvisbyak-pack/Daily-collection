alter table public.payments
  add column if not exists cash_amount numeric not null default 0,
  add column if not exists upi_amount numeric not null default 0,
  add column if not exists client_name_snapshot text,
  add column if not exists membership_id_snapshot text,
  add column if not exists deleted_at timestamptz;

alter table public.payments
  drop constraint if exists payments_payment_method_check;
alter table public.payments
  add constraint payments_payment_method_check
  check (payment_method = any (array['cash','upi','both','card','bank_transfer','other']));

alter table public.pt_clients
  add column if not exists fee numeric not null default 0,
  add column if not exists payment_id uuid references public.payments(id) on delete set null,
  add column if not exists membership_id uuid references public.memberships(id) on delete set null,
  add column if not exists membership_id_snapshot text,
  add column if not exists deleted_at timestamptz;

alter table public.memberships
  add column if not exists deleted_at timestamptz;

alter table public.trainers
  add column if not exists deleted_at timestamptz;

alter table public.trainer_advances
  add column if not exists deleted_at timestamptz;

alter table public.cash_handovers
  add column if not exists direction text,
  add column if not exists person_name text,
  add column if not exists handled_by_label text;

alter table public.cash_handovers
  add constraint cash_handovers_direction_check
  check (direction is null or direction = any (array['IN','OUT']));

alter table public.activity_logs
  add column if not exists source_record_id text;

create unique index if not exists activity_logs_gym_source_record_id_uidx
  on public.activity_logs (gym_id, source_record_id)
  where source_record_id is not null;

create index if not exists payments_gym_deleted_at_idx on public.payments (gym_id, deleted_at);
create index if not exists memberships_gym_deleted_at_idx on public.memberships (gym_id, deleted_at);
create index if not exists trainers_gym_deleted_at_idx on public.trainers (gym_id, deleted_at);
create index if not exists pt_clients_gym_deleted_at_idx on public.pt_clients (gym_id, deleted_at);
create index if not exists trainer_advances_gym_deleted_at_idx on public.trainer_advances (gym_id, deleted_at);

drop policy if exists payments_update_owner_admin on public.payments;
create policy payments_update_owner_admin
on public.payments for update to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid())
      and p.gym_id = payments.gym_id
      and p.is_active
      and p.role in ('owner','admin')
  )
)
with check (
  exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid())
      and p.gym_id = payments.gym_id
      and p.is_active
      and p.role in ('owner','admin')
  )
);

drop policy if exists trainer_advances_update_owner_admin on public.trainer_advances;
create policy trainer_advances_update_owner_admin
on public.trainer_advances for update to authenticated
using (
  exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid())
      and p.gym_id = trainer_advances.gym_id
      and p.is_active
      and p.role in ('owner','admin')
  )
)
with check (
  exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid())
      and p.gym_id = trainer_advances.gym_id
      and p.is_active
      and p.role in ('owner','admin')
  )
);
