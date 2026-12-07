import { supabase } from "./supabase";

export type RouteRow = { id: string; origin: string; destination: string; direction: "ida" | "retorno" };
export type FareRow = { route_id: string; amount: number };
export type DepartureRow = { id: string; route_id: string; departure_at: string; status: string };
export type SeatRow = { seat_number: number; status: "held" | "confirmed" };

function requireSupabase() {
  if (!supabase) throw new Error("La aplicación todavía no está conectada a Supabase. Configura VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY.");
  return supabase;
}

export async function loadRoutesAndFares() {
  const client = requireSupabase();
  const [{ data: routes, error: routesError }, { data: fares, error: faresError }] = await Promise.all([
    client.from("routes").select("id,origin,destination,direction").eq("active", true).order("origin"),
    client.from("fares").select("route_id,amount")
  ]);
  if (routesError) throw routesError;
  if (faresError) throw faresError;
  return { routes: (routes ?? []) as RouteRow[], fares: (fares ?? []) as FareRow[] };
}

export async function loadDepartures(routeId: string, date: string) {
  const client = requireSupabase();
  const start = new Date(date + "T00:00:00").toISOString();
  const end = new Date(new Date(date + "T00:00:00").getTime() + 86400000).toISOString();
  const { data, error } = await client.from("departures")
    .select("id,route_id,departure_at,status")
    .eq("route_id", routeId).eq("status", "published")
    .gte("departure_at", start).lt("departure_at", end)
    .gt("departure_at", new Date().toISOString())
    .order("departure_at");
  if (error) throw error;
  return (data ?? []) as DepartureRow[];
}

export async function loadDepartureSeats(departureId: string) {
  const { data, error } = await requireSupabase().rpc("get_departure_seats", { p_departure_id: departureId });
  if (error) throw error;
  return (data ?? []) as SeatRow[];
}

export async function createReservationHold(input: {
  departureId: string; seatNumber: number; passengerName: string; passengerPhone?: string;
}) {
  const { data, error } = await requireSupabase().rpc("create_reservation_hold", {
    p_departure_id: input.departureId,
    p_seat_number: input.seatNumber,
    p_passenger_name: input.passengerName,
    p_passenger_phone: input.passengerPhone ?? null
  });
  if (error) throw error;
  return data as string;
}

export async function saveFare(routeId: string, amount: number) {
  const client = requireSupabase();
  const { error } = await client.from("fares").upsert({ route_id: routeId, amount, updated_at: new Date().toISOString() });
  if (error) throw error;
}
