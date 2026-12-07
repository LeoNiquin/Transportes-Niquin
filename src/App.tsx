import { useMemo, useState } from "react";
import { ArrowLeftRight, BusFront, CalendarDays, MapPin, ShieldCheck } from "lucide-react";

type Direction = "ida" | "vuelta";
const stops = ["Turushmalca", "Mullate", "San Juan", "Llanten"];
const seats = Array.from({ length: 14 }, (_, i) => i + 1);

export default function App() {
  const [direction, setDirection] = useState<Direction>("ida");
  const [origin, setOrigin] = useState("Turushmalca");
  const [destination, setDestination] = useState("Huamachuco");
  const [date, setDate] = useState("");
  const [selectedSeat, setSelectedSeat] = useState<number | null>(null);
  const [passenger, setPassenger] = useState("");

  const routeOptions = useMemo(() => direction === "ida" ? stops : ["Huamachuco"], [direction]);
  const destinationOptions = useMemo(() => direction === "ida" ? ["Huamachuco"] : stops, [direction]);

  function changeDirection(next: Direction) {
    setDirection(next);
    setOrigin(next === "ida" ? "Turushmalca" : "Huamachuco");
    setDestination(next === "ida" ? "Huamachuco" : "Turushmalca");
    setSelectedSeat(null);
  }

  function submitBooking() {
    if (!passenger.trim() || !date || !selectedSeat) {
      alert("Completa tu nombre, fecha y elige un asiento.");
      return;
    }
    alert("Esta es una vista de demostración. Las reservas se activarán al conectar Supabase y configurar los horarios.");
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand-mark"><BusFront size={25} /></div>
        <div><strong>RUTAS TURUSHMALCA</strong><span>Turushmalca – Huamachuco</span></div>
        <span className="secure"><ShieldCheck size={15}/> Seguro</span>
      </header>

      <section className="hero">
        <div className="eyebrow">VIAJA CÓMODO, VIAJA SEGURO</div>
        <h1>Tu próximo viaje<br/><em>comienza aquí.</em></h1>
        <p>Elige tu ruta y reserva el asiento que prefieras.</p>
        <div className="hero-route"><span>Turushmalca</span><span className="route-line"/><span>Huamachuco</span></div>
      </section>

      <section className="booking-card">
        <div className="section-heading"><div><span className="step">01</span><h2>Tu viaje</h2></div><span className="muted">Selecciona tu ruta</span></div>
        <div className="direction-switch">
          <button className={direction === "ida" ? "active" : ""} onClick={() => changeDirection("ida")}>IDA</button>
          <button className={direction === "vuelta" ? "active" : ""} onClick={() => changeDirection("vuelta")}>VUELTA</button>
        </div>
        <div className="field-grid">
          <label><span><MapPin size={15}/> Origen</span><select value={origin} onChange={e => setOrigin(e.target.value)}>{routeOptions.map(s => <option key={s}>{s}</option>)}</select></label>
          <div className="swap"><ArrowLeftRight size={18}/></div>
          <label><span><MapPin size={15}/> Destino</span><select value={destination} onChange={e => setDestination(e.target.value)}>{destinationOptions.map(s => <option key={s}>{s}</option>)}</select></label>
          <label className="date-field"><span><CalendarDays size={15}/> Fecha de viaje</span><input type="date" value={date} min={new Date().toISOString().slice(0,10)} onChange={e => {setDate(e.target.value);setSelectedSeat(null);}}/></label>
        </div>
        <div className="section-heading seat-heading"><div><span className="step">02</span><h2>Elige tu asiento</h2></div><span className="muted">14 asientos disponibles</span></div>
        <div className="seat-legend"><span><i className="free"/> Libre</span><span><i className="chosen"/> Tu elección</span><span><i className="taken"/> Ocupado</span></div>
        <div className="bus-layout">
          <div className="driver-row"><span>FRENTE DE LA COMBI</span><div className="driver-seat">CONDUCTOR</div></div>
          <div className="seat-grid">{seats.map(n => <button key={n} className={selectedSeat === n ? "seat selected" : "seat"} onClick={() => setSelectedSeat(n)} aria-label={`Asiento ${n}`}><small>ASIENTO</small><b>{n.toString().padStart(2,"0")}</b></button>)}</div>
          <div className="rear-label">PARTE POSTERIOR</div>
        </div>
        <p className="demo-note">La disponibilidad real y el bloqueo de asientos se habilitarán al conectar la base de datos. Esta vista todavía no confirma reservas.</p>
        <div className="section-heading passenger-heading"><div><span className="step">03</span><h2>Datos del pasajero</h2></div></div>
        <label className="passenger-field"><span>Nombre completo</span><input value={passenger} onChange={e => setPassenger(e.target.value)} placeholder="Escribe tu nombre y apellido"/></label>
        <div className="selection-summary"><div><span>Tu asiento</span><strong>{selectedSeat ? `N.º ${selectedSeat.toString().padStart(2,"0")}` : "Sin elegir"}</strong></div><div><span>Trayecto</span><strong>{origin} → {destination}</strong></div></div>
        <button className="continue-button" onClick={submitBooking}>Continuar con mi reserva <span>→</span></button>
        <p className="terms">Al continuar podrás revisar los datos de tu viaje y los medios de pago disponibles.</p>
      </section>
      <footer>© {new Date().getFullYear()} Rutas Turushmalca – Huamachuco</footer>
    </main>
  );
}