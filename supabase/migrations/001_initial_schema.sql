-- Rutas Turushmalca – Huamachuco
-- Ejecutar en Supabase SQL Editor. No insertar claves privadas en el frontend.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'passenger' check (role in ('passenger','admin')),
  full_name text,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

create table if not exists public.fares (
  origin text not null,
  destination text not null,
  amount numeric(10,2) not null check (amount > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  primary key (origin, destination),
  check (
    (origin in ('Turushmalca','Llanten','Mullate','San Juan') and destination = 'Huamachuco')
    or
    (origin = 'Huamachuco' and destination in ('Turushmalca','Llanten','Mullate','San Juan'))
  )
);

create table if not exists public.departures (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('ida','retorno')),
  departure_at timestamptz not null,
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);

create index if not exists departures_active_time_idx
  on public.departures(active, departure_at);

create table if not exists public.reservations (
  id uuid primary key default gen_random_uuid(),
  departure_id uuid not null references public.departures(id),
  seat_number integer not null check (seat_number between 1 and 14),
  passenger_name text not null check (length(trim(passenger_name)) between 2 and 120),
  origin text not null,
  destination text not null,
  origin_order integer not null check (origin_order between 1 and 5),
  destination_order integer not null check (destination_order between 1 and 5),
  amount numeric(10,2) not null check (amount > 0),
  status text not null default 'held' check (status in ('held','confirmed','cancelled','expired')),
  hold_expires_at timestamptz,
  created_at timestamptz not null default now(),
  payment_method text,
  payment_reference text,
  check (origin_order < destination_order)
);

create index if not exists reservations_departure_seat_idx
  on public.reservations(departure_id, seat_number, status);

create or replace function public.hold_seat(
  p_departure_id uuid,
  p_seat_number integer,
  p_passenger_name text,
  p_origin text,
  p_destination text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_direction text;
  v_origin_order integer;
  v_destination_order integer;
  v_amount numeric(10,2);
  v_reservation_id uuid;
  v_expires_at timestamptz;
begin
  if p_seat_number < 1 or p_seat_number > 14 then
    raise exception 'Asiento no válido';
  end if;
  if length(trim(coalesce(p_passenger_name,''))) < 2 then
    raise exception 'Ingresa el nombre del pasajero';
  end if;

  select direction into v_direction
  from public.departures
  where id = p_departure_id and active = true and departure_at > now();

  if v_direction is null then
    raise exception 'La salida no existe o ya no está disponible';
  end if;

  if v_direction = 'ida' then
    v_origin_order := case p_origin
      when 'Turushmalca' then 1 when 'Llanten' then 2
      when 'Mullate' then 3 when 'San Juan' then 4 else null end;
    v_destination_order := case when p_destination = 'Huamachuco' then 5 else null end;
  else
    v_origin_order := case when p_origin = 'Huamachuco' then 1 else null end;
    v_destination_order := case p_destination
      when 'San Juan' then 2 when 'Mullate' then 3
      when 'Llanten' then 4 when 'Turushmalca' then 5 else null end;
  end if;

  if v_origin_order is null or v_destination_order is null or v_origin_order >= v_destination_order then
    raise exception 'El trayecto no corresponde al sentido de esta salida';
  end if;

  select amount into v_amount
  from public.fares
  where origin = p_origin and destination = p_destination;

  if v_amount is null then
    raise exception 'La tarifa de este trayecto aún no está configurada';
  end if;

  -- Serializa intentos concurrentes del mismo asiento en la misma salida.
  perform pg_advisory_xact_lock(hashtextextended(p_departure_id::text || ':' || p_seat_number::text, 0));

  update public.reservations
  set status = 'expired'
  where departure_id = p_departure_id
    and status = 'held'
    and hold_expires_at <= now();

  if exists (
    select 1
    from public.reservations r
    where r.departure_id = p_departure_id
      and r.seat_number = p_seat_number
      and r.status in ('held','confirmed')
      and (r.status = 'confirmed' or r.hold_expires_at > now())
      and v_origin_order < r.destination_order
      and r.origin_order < v_destination_order
  ) then
    raise exception 'Este asiento ya está reservado para parte de ese recorrido';
  end if;

  v_expires_at := now() + interval '8 minutes';

  insert into public.reservations (
    departure_id, seat_number, passenger_name, origin, destination,
    origin_order, destination_order, amount, status, hold_expires_at
  ) values (
    p_departure_id, p_seat_number, trim(p_passenger_name), p_origin, p_destination,
    v_origin_order, v_destination_order, v_amount, 'held', v_expires_at
  ) returning id into v_reservation_id;

  return jsonb_build_object(
    'reservation_id', v_reservation_id,
    'amount', v_amount,
    'status', 'held',
    'hold_expires_at', v_expires_at
  );
end;
$$;

create or replace function public.confirm_reservation(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'No autorizado';
  end if;

  update public.reservations
  set status = 'confirmed', hold_expires_at = null
  where id = p_reservation_id
    and status = 'held'
    and hold_expires_at > now();

  if not found then
    raise exception 'La reserva venció o ya no está pendiente';
  end if;
end;
$$;

alter table public.profiles enable row level security;
alter table public.fares enable row level security;
alter table public.departures enable row level security;
alter table public.reservations enable row level security;

drop policy if exists "Users read own profile" on public.profiles;
create policy "Users read own profile" on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());

drop policy if exists "Admins manage fares" on public.fares;
create policy "Public read fares" on public.fares
  for select to anon, authenticated using (true);
create policy "Admins manage fares" on public.fares
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Public read active departures" on public.departures;
create policy "Public read active departures" on public.departures
  for select to anon, authenticated using (active = true or public.is_admin());
create policy "Admins manage departures" on public.departures
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

drop policy if exists "Admins read reservations" on public.reservations;
create policy "Admins read reservations" on public.reservations
  for select to authenticated using (public.is_admin());

grant select on public.fares, public.departures to anon, authenticated;
grant select on public.profiles, public.reservations to authenticated;
grant execute on function public.hold_seat(uuid, integer, text, text, text) to anon, authenticated;
grant execute on function public.confirm_reservation(uuid) to authenticated;


-- Crear automáticamente un perfil básico cuando alguien se registra.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''))
  on conflict (id) do nothing;
  return new;
end;
$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- Después de crear tu usuario administrador en Authentication > Users,
-- asigna el rol con:
-- update public.profiles set role = 'admin' where id = 'UUID_DEL_USUARIO';
-- La fila del perfil debe existir antes de ejecutar ese UPDATE.
