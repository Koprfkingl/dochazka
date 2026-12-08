-- =====================================================================
--  Docházka – Spolujízda: databázové schéma pro Supabase
--  Spusť celý soubor jednou v Supabase → SQL Editor → New query → Run.
--  Skript je možné spustit opakovaně (nic nesmaže).
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- tabulky ----------

create table if not exists public.people (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid unique references auth.users(id) on delete set null,
  name        text not null check (length(trim(name)) between 1 and 60),
  email       text unique,
  status      text not null default 'pending' check (status in ('pending', 'member', 'admin', 'blocked')),
  created_at  timestamptz not null default now()
);

create table if not exists public.cars (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 60),
  seats       int  not null check (seats between 1 and 9),
  price       numeric(8,2) not null default 0 check (price >= 0),
  owner_id    uuid references public.people(id) on delete set null,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

create table if not exists public.rides (
  id          uuid primary key default gen_random_uuid(),
  ride_date   date not null,
  direction   text not null check (direction in ('tam', 'zpet')),
  car_id      uuid references public.cars(id) on delete set null,
  driver_id   uuid not null references public.people(id) on delete restrict,
  seats       int  not null check (seats between 1 and 9),
  price       numeric(8,2) not null default 0 check (price >= 0),
  split_mode  text not null default 'people' check (split_mode in ('people', 'seats')),
  status      text not null default 'active' check (status in ('active', 'cancelled')),
  note        text check (length(note) <= 200),
  created_by  uuid references public.people(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists rides_date_idx on public.rides (ride_date);

create table if not exists public.ride_passengers (
  ride_id     uuid not null references public.rides(id) on delete cascade,
  person_id   uuid not null references public.people(id) on delete restrict,
  created_at  timestamptz not null default now(),
  primary key (ride_id, person_id)
);

-- „hledám místo“ – plánování dopředu
create table if not exists public.signups (
  id          uuid primary key default gen_random_uuid(),
  ride_date   date not null,
  direction   text not null check (direction in ('tam', 'zpet')),
  person_id   uuid not null references public.people(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (ride_date, direction, person_id)
);

create table if not exists public.payments (
  id          uuid primary key default gen_random_uuid(),
  from_id     uuid not null references public.people(id) on delete restrict,
  to_id       uuid not null references public.people(id) on delete restrict,
  amount      numeric(8,2) not null check (amount > 0),
  paid_on     date not null default current_date,
  note        text check (length(note) <= 200),
  created_by  uuid references public.people(id) on delete set null,
  created_at  timestamptz not null default now(),
  check (from_id <> to_id)
);

-- ---------- pomocné funkce ----------

create or replace function public.my_person_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.people where user_id = auth.uid()
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.people where user_id = auth.uid() and status in ('member', 'admin'))
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.people where user_id = auth.uid() and status = 'admin')
$$;

-- pro GitHub Actions: drží projekt vzhůru (nic nevrací z dat)
create or replace function public.keepalive() returns timestamptz
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from public.people limit 1;
  return now();
end $$;
grant execute on function public.keepalive() to anon, authenticated;

-- ---------- registrace: nový uživatel → záznam v people ----------
-- První registrovaný je správce. Pokud správce předem přidal osobu se
-- stejným e-mailem, účet se s ní spojí a je rovnou schválený.

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  existing uuid;
begin
  select id into existing from public.people
   where lower(email) = lower(new.email) and user_id is null
   limit 1;

  if existing is not null then
    update public.people
       set user_id = new.id,
           status  = case when status = 'pending' then 'member' else status end
     where id = existing;
  else
    insert into public.people (user_id, name, email, status)
    values (
      new.id,
      coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), split_part(new.email, '@', 1)),
      lower(new.email),
      case when exists (select 1 from public.people where status = 'admin') then 'pending' else 'admin' end
    );
  end if;
  return new;
end $$;

-- účty vytvořené ještě před spuštěním tohoto skriptu: doplnit záznam v people
-- (nejstarší účet se stane správcem, pokud správce ještě není)
insert into public.people (user_id, name, email, status)
select u.id,
       coalesce(nullif(trim(u.raw_user_meta_data->>'name'), ''), split_part(u.email, '@', 1)),
       lower(u.email),
       case when not exists (select 1 from public.people where status = 'admin')
             and u.id = (select id from auth.users order by created_at limit 1)
            then 'admin' else 'pending' end
  from auth.users u
 where not exists (select 1 from public.people p where p.user_id = u.id)
   and not exists (select 1 from public.people p where lower(p.email) = lower(u.email))
 order by u.created_at;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- běžný člen nesmí měnit svůj stav ani propojení s účtem
create or replace function public.people_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() and auth.uid() is not null then
    if new.status is distinct from old.status
       or new.user_id is distinct from old.user_id
       or new.email is distinct from old.email then
      raise exception 'Tuto změnu může udělat jen správce.';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists people_guard on public.people;
create trigger people_guard before update on public.people
  for each row execute function public.people_guard();

-- kapacita auta: řidič + spolujezdci <= sedadla, řidič nemůže být spolujezdec
create or replace function public.ride_capacity_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r public.rides;
  n int;
begin
  select * into r from public.rides where id = new.ride_id;
  if r.driver_id = new.person_id then
    raise exception 'Řidič nemůže být zároveň spolujezdec.';
  end if;
  select count(*) into n from public.ride_passengers where ride_id = new.ride_id;
  if n + 1 >= r.seats then
    raise exception 'Auto je plné.';
  end if;
  return new;
end $$;

drop trigger if exists ride_capacity_guard on public.ride_passengers;
create trigger ride_capacity_guard before insert on public.ride_passengers
  for each row execute function public.ride_capacity_guard();

-- ---------- Row Level Security ----------

alter table public.people          enable row level security;
alter table public.cars            enable row level security;
alter table public.rides           enable row level security;
alter table public.ride_passengers enable row level security;
alter table public.signups         enable row level security;
alter table public.payments        enable row level security;

-- people
drop policy if exists people_select on public.people;
create policy people_select on public.people for select to authenticated
  using (public.is_member() or user_id = auth.uid());
drop policy if exists people_insert on public.people;
create policy people_insert on public.people for insert to authenticated
  with check (public.is_admin());
drop policy if exists people_update on public.people;
create policy people_update on public.people for update to authenticated
  using (public.is_admin() or user_id = auth.uid())
  with check (public.is_admin() or user_id = auth.uid());
drop policy if exists people_delete on public.people;
create policy people_delete on public.people for delete to authenticated
  using (public.is_admin() and user_id is distinct from auth.uid());

-- cars
drop policy if exists cars_select on public.cars;
create policy cars_select on public.cars for select to authenticated using (public.is_member());
drop policy if exists cars_insert on public.cars;
create policy cars_insert on public.cars for insert to authenticated with check (public.is_member());
drop policy if exists cars_update on public.cars;
create policy cars_update on public.cars for update to authenticated
  using (public.is_admin() or owner_id = public.my_person_id())
  with check (public.is_admin() or owner_id = public.my_person_id());
drop policy if exists cars_delete on public.cars;
create policy cars_delete on public.cars for delete to authenticated
  using (public.is_admin() or owner_id = public.my_person_id());

-- rides (střídáte se, proto může zapisovat a upravovat každý člen)
drop policy if exists rides_select on public.rides;
create policy rides_select on public.rides for select to authenticated using (public.is_member());
drop policy if exists rides_insert on public.rides;
create policy rides_insert on public.rides for insert to authenticated with check (public.is_member());
drop policy if exists rides_update on public.rides;
create policy rides_update on public.rides for update to authenticated
  using (public.is_member()) with check (public.is_member());
drop policy if exists rides_delete on public.rides;
create policy rides_delete on public.rides for delete to authenticated
  using (public.is_admin() or created_by = public.my_person_id() or driver_id = public.my_person_id());

-- ride_passengers
drop policy if exists rp_select on public.ride_passengers;
create policy rp_select on public.ride_passengers for select to authenticated using (public.is_member());
drop policy if exists rp_insert on public.ride_passengers;
create policy rp_insert on public.ride_passengers for insert to authenticated with check (public.is_member());
drop policy if exists rp_delete on public.ride_passengers;
create policy rp_delete on public.ride_passengers for delete to authenticated using (public.is_member());

-- signups
drop policy if exists su_select on public.signups;
create policy su_select on public.signups for select to authenticated using (public.is_member());
drop policy if exists su_insert on public.signups;
create policy su_insert on public.signups for insert to authenticated with check (public.is_member());
drop policy if exists su_delete on public.signups;
create policy su_delete on public.signups for delete to authenticated using (public.is_member());

-- payments: zapsat může plátce, příjemce nebo správce
drop policy if exists pay_select on public.payments;
create policy pay_select on public.payments for select to authenticated using (public.is_member());
drop policy if exists pay_insert on public.payments;
create policy pay_insert on public.payments for insert to authenticated
  with check (public.is_member() and (public.is_admin()
              or from_id = public.my_person_id() or to_id = public.my_person_id()));
drop policy if exists pay_delete on public.payments;
create policy pay_delete on public.payments for delete to authenticated
  using (public.is_admin() or created_by = public.my_person_id());

grant select, insert, update, delete on all tables in schema public to authenticated;
