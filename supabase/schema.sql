-- Rutas Turushmalca - Huamachuco
-- Ejecutar completo en Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.routes (
  id uuid primary key default gen_random_uuid(),
  origin text not null,
  destination text not null,
  direction text not null check (direction in ('ida','retorno')),
  active boolean not null default true,
  unique(origin, destination)
);

insert into public.routes (origin,destination,direction) values
 ('Turushmalca','Huamachuco','ida'),
 ('Llanten','Huamachuco','ida'),
 ('Mullate','Huamachuco','ida'),
 ('San Juan','Huamachuco','ida'),
 ('Huamachuco','Turushmalca','retorno'),
 ('Huamachuco','Llanten','retorno'),
 ('Huamachuco','Mullate','retorno'),
 ('Huamachuco','San Juan','retorno')
on conflict (origin,destination) do nothing;

create table if not exists public.fares (
  route_id uuid primary key references public.routes(id) on delete cascade,
  amount numeric(10,2) not null default 0 check (amount >= 0),
  updated_at timestamptz not null default now()
);

insert into public.fares(route_id,amount)
select id,0 from public.routes
on conflict (route_id) do nothing;

create table if not exists public.departures (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes(id),
  departure_at timestamptz not null,
  capacity smallint not null default 14 check (capacity = 14),
  status text not null default 'published' check (status in ('published','cancelled')),
  created_at timestamptz not null default now(),
  unique(route_id,departure_at)
);

create table if not exists public.admin_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.reservations (
  id uuid primary key default gen_random_uuid(),
  departure_id uuid not null references public.departures(id),
  seat_number smallint not null check (seat_number between 1 and 14),
  passenger_name text not null check (char_length(trim(passenger_name)) between 2 and 120),
  passenger_phone text,
  fare_amount numeric(10,2) not null check (fare_amount >= 0),
  status text not null default 'held' check (status in ('held','confirmed','cancelled','expired')),
  hold_expires_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists reservations_one_live_seat
on public.reservations(departure_id,seat_number)
where status in ('held','confirmed');

create index if not exists departures_route_time_idx on public.departures(route_id,departure_at);
create index if not exists reservations_departure_idx on public.reservations(departure_id,status);

create or replace function public.is_transport_admin()
returns boolean language sql stable security definer set search_path=public
as $$
  select exists(select 1 from public.admin_users where user_id=auth.uid());
$$;

alter table public.routes enable row level security;
alter table public.fares enable row level security;
alter table public.departures enable row level security;
alter table public.admin_users enable row level security;
alter table public.reservations enable row level security;

drop policy if exists "public can read active routes" on public.routes;
create policy "public can read active routes" on public.routes for select to anon, authenticated using (active);
drop policy if exists "public can read fares" on public.fares;
create policy "public can read fares" on public.fares for select to anon, authenticated using (true);
drop policy if exists "public can read published departures" on public.departures;
create policy "public can read published departures" on public.departures for select to anon, authenticated using (status='published');

drop policy if exists "admins manage routes" on public.routes;
create policy "admins manage routes" on public.routes for all to authenticated using (public.is_transport_admin()) with check (public.is_transport_admin());
drop policy if exists "admins manage fares" on public.fares;
create policy "admins manage fares" on public.fares for all to authenticated using (public.is_transport_admin()) with check (public.is_transport_admin());
drop policy if exists "admins manage departures" on public.departures;
create policy "admins manage departures" on public.departures for all to authenticated using (public.is_transport_admin()) with check (public.is_transport_admin());
drop policy if exists "admins read admin users" on public.admin_users;
create policy "admins read admin users" on public.admin_users for select to authenticated using (public.is_transport_admin());
drop policy if exists "admins manage reservations" on public.reservations;
create policy "admins manage reservations" on public.reservations for all to authenticated using (public.is_transport_admin()) with check (public.is_transport_admin());

create or replace function public.create_reservation_hold(
  p_departure_id uuid,
  p_seat_number integer,
  p_passenger_name text,
  p_passenger_phone text default null
) returns uuid
language plpgsql security definer set search_path=public
as $$
declare v_id uuid; v_fare numeric(10,2);
begin
  if p_seat_number < 1 or p_seat_number > 14 then
    raise exception 'Asiento no válido';
  end if;
  if char_length(trim(coalesce(p_passenger_name,''))) < 2 then
    raise exception 'Ingresa el nombre del pasajero';
  end if;

  update public.reservations
  set status='expired'
  where status='held' and hold_expires_at <= now();

  select f.amount into v_fare
  from public.departures d join public.fares f on f.route_id=d.route_id
  where d.id=p_departure_id and d.status='published' and d.departure_at > now();

  if v_fare is null or v_fare <= 0 then
    raise exception 'La salida no existe o todavía no tiene tarifa configurada';
  end if;

  insert into public.reservations(departure_id,seat_number,passenger_name,passenger_phone,fare_amount,status,hold_expires_at)
  values(p_departure_id,p_seat_number,trim(p_passenger_name),nullif(trim(coalesce(p_passenger_phone,'')),''),v_fare,'held',now()+interval '10 minutes')
  returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'Este asiento ya está reservado o temporalmente bloqueado';
end;
$$;

create or replace function public.get_departure_seats(p_departure_id uuid)
returns table(seat_number integer,status text)
language plpgsql security definer set search_path=public
as $$
begin
  update public.reservations
  set status='expired'
  where departure_id=p_departure_id and status='held' and hold_expires_at <= now();

  return query
  select r.seat_number::integer,
    case when r.status='held' then 'held' else 'confirmed' end
  from public.reservations r
  where r.departure_id=p_departure_id and r.status in ('held','confirmed');
end;
$$;

grant execute on function public.create_reservation_hold(uuid,integer,text,text) to anon,authenticated;
grant execute on function public.get_departure_seats(uuid) to anon,authenticated;

-- Después de crear tu usuario administrador en Authentication > Users,
-- copia su UUID y ejecuta:
-- insert into public.admin_users(user_id) values ('UUID-DEL-USUARIO-ADMIN');
