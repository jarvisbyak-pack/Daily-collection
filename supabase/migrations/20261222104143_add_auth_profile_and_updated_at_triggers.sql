create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_gym_id uuid;
begin
  select g.id into v_gym_id
  from public.gyms as g
  where g.id::text = new.raw_app_meta_data ->> 'gym_id'
  limit 1;

  if v_gym_id is null then
    select g.id into v_gym_id
    from public.gyms as g
    order by g.created_at asc
    limit 1;
  end if;

  if v_gym_id is null then
    raise exception 'Cannot create profile: no gym is configured';
  end if;

  insert into public.profiles (user_id, gym_id, full_name, role, is_active)
  values (
    new.id,
    v_gym_id,
    coalesce(
      nullif(new.raw_user_meta_data ->> 'full_name', ''),
      nullif(new.raw_user_meta_data ->> 'name', '')
    ),
    'staff',
    true
  )
  on conflict (user_id) do nothing;

  return new;
end;
$function$;

revoke all on function public.handle_new_auth_user() from public, anon, authenticated;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  new.updated_at := pg_catalog.now();
  return new;
end;
$function$;

revoke all on function public.set_updated_at() from public, anon, authenticated;

create trigger profiles_set_updated_at before update on public.profiles
for each row execute function public.set_updated_at();

create trigger clients_set_updated_at before update on public.clients
for each row execute function public.set_updated_at();

create trigger trainers_set_updated_at before update on public.trainers
for each row execute function public.set_updated_at();

create trigger memberships_set_updated_at before update on public.memberships
for each row execute function public.set_updated_at();

create trigger pt_clients_set_updated_at before update on public.pt_clients
for each row execute function public.set_updated_at();

create trigger gym_settings_set_updated_at before update on public.gym_settings
for each row execute function public.set_updated_at();
