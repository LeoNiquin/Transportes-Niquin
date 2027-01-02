import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { BrowserMultiFormatReader } from "@zxing/browser";
import QRCode from "qrcode";
import { Capacitor } from "@capacitor/core";
import { TextToSpeech } from "@capacitor-community/text-to-speech";
import { PushNotifications } from "@capacitor/push-notifications";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";
import { createPortal } from "react-dom";
import { onAuthStateChanged, signInWithEmailAndPassword, signInWithPopup, signOut, type User } from "firebase/auth";
import { auth, googleProvider, db, firebaseApp } from "./lib/firebase";
import { getMessaging, getToken, isSupported, onMessage } from "firebase/messaging";
import { collection, onSnapshot, doc, setDoc, serverTimestamp, writeBatch, updateDoc, deleteDoc, getDocs, getDoc, deleteField, query, where } from "firebase/firestore";
import { ArrowLeftRight, BusFront, CalendarDays, MapPin, ShieldCheck, Settings, Save, ArrowLeft, MessageCircle, MessageSquare, Send, CheckCheck, Wallet, PlusCircle, FileSpreadsheet, Printer, Trash2, LayoutDashboard, Route, Users, Banknote, History, QrCode, MessageSquareText, Tags, ChevronRight, Volume2, VolumeX } from "lucide-react";

const WEB_PASSENGER_ONLY = import.meta.env.VITE_WEB_PASSENGER_ONLY === "true";
// Activar solo abriendo la web con ?modoPrueba=1. Simula la confirmación sin guardar en Firebase.
const RESERVATION_TEST_MODE = !WEB_PASSENGER_ONLY && new URLSearchParams(window.location.search).get("modoPrueba") === "1";

type Direction = "ida" | "vuelta";
const stops = ["Turushmalca", "Llanten", "Mullate", "San Juan"];
const seats = Array.from({ length: 15 }, (_, i) => i + 1);
const routePairs = [
  { key: "Turushmalca|Huamachuco", direction: "Ida", origin: "Turushmalca", destination: "Huamachuco" },
  { key: "Llanten|Huamachuco", direction: "Ida", origin: "Llanten", destination: "Huamachuco" },
  { key: "Mullate|Huamachuco", direction: "Ida", origin: "Mullate", destination: "Huamachuco" },
  { key: "San Juan|Huamachuco", direction: "Ida", origin: "San Juan", destination: "Huamachuco" },
  { key: "Huamachuco|Turushmalca", direction: "Retorno", origin: "Huamachuco", destination: "Turushmalca" },
  { key: "Huamachuco|Llanten", direction: "Retorno", origin: "Huamachuco", destination: "Llanten" },
  { key: "Huamachuco|Mullate", direction: "Retorno", origin: "Huamachuco", destination: "Mullate" },
  { key: "Huamachuco|San Juan", direction: "Retorno", origin: "Huamachuco", destination: "San Juan" }
];
type FareMap = Record<string, string>;
const initialFares: FareMap = Object.fromEntries(routePairs.map(route => [route.key, ""]));

// Todos los puntos intermedios comparten el mismo viaje y los mismos 15 asientos.
function journeyDirection(origin: string, destination: string): Direction {
  return origin === "Huamachuco" ? "vuelta" : "ida";
}
function journeyLockPrefix(origin: string, destination: string, date: string) {
  const direction = journeyDirection(origin, destination);
  const route = direction === "ida" ? "Turushmalca-Huamachuco" : "Huamachuco-Turushmalca";
  return `${route}-${date}`.toLowerCase();
}
function journeyDepartureId(origin: string, destination: string, date: string) {
  return journeyLockPrefix(origin, destination, date);
}

let fallbackAdminInstallationId: string | null = null;

function getAdminInstallationId() {
  const key = "niquin-admin-installation-id-v1";
  try {
    const existing = window.localStorage.getItem(key);
    if (existing && /^[A-Za-z0-9_-]{16,128}$/.test(existing)) return existing;
    const installationId = window.crypto?.randomUUID?.() || `niquin-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.localStorage.setItem(key, installationId);
    return installationId;
  } catch {
    // Si Android bloquea localStorage, conserva un único ID durante esta ejecución.
    if (!fallbackAdminInstallationId) {
      fallbackAdminInstallationId = window.crypto?.randomUUID?.() || `niquin-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    return fallbackAdminInstallationId;
  }
}

function getPassengerInstallationId() {
  const key = "niquin-passenger-installation-id";
  const existing = window.localStorage.getItem(key);
  if (existing && /^[A-Za-z0-9_-]{16,128}$/.test(existing)) return existing;
  const installationId = window.crypto.randomUUID();
  window.localStorage.setItem(key, installationId);
  return installationId;
}


function getEasterSunday(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function getSeasonalTheme(now = new Date()) {
  const { date } = getLimaDateTime(now);
  const [year, month, day] = date.split("-").map(Number);
  const today = Date.UTC(year, month - 1, day);
  const daysFrom = (other: Date) => Math.round((today - other.getTime()) / 86400000);
  const easter = getEasterSunday(year);
  const easterOffset = daysFrom(easter);
  const easterPrev = getEasterSunday(year - 1);
  const previousEasterOffset = daysFrom(easterPrev);

  if ((month === 12 && day >= 26) || (month === 1 && day <= 6)) return "new-year";
  if (month === 12 && day >= 1 && day <= 25) return "christmas";
  if (month === 2 && day >= 1 && day <= 15) return "valentines";
  if ((easterOffset >= -49 && easterOffset <= -46) || (previousEasterOffset >= -49 && previousEasterOffset <= -46)) return "carnaval";
  if ((easterOffset >= -7 && easterOffset <= 0) || (previousEasterOffset >= -7 && previousEasterOffset <= 0)) return "semana-santa";
  if (month === 7) return "patrias";
  if (month === 10 && day >= 15 || month === 11 && day === 1) return "halloween";
  if (month === 5 && day >= 1 && day <= 12) return "madres";
  if (month === 6 && day >= 10 && day <= 20) return "padres";
  return "default";
}

function getSeasonDecoration(theme: string) {
  const decorations: Record<string, string> = {
    christmas: "🎄", "new-year": "🎆", valentines: "💝", carnaval: "🎭",
    "semana-santa": "✝️", patrias: "🇵🇪", halloween: "🎃", madres: "💐", padres: "👔", default: "✦"
  };
  return decorations[theme] || "✦";
}

function getLimaDateTime(value: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(value);
  const part = (type: string) => parts.find(item => item.type === type)?.value || "";
  return { date: `${part("year")}-${part("month")}-${part("day")}`, time: `${part("hour")}:${part("minute")}:${part("second")}` };
}


async function speakReservationThanks() {
  const message = "¡Gracias por elegir Transportes Niquin! Tu asiento ha sido reservado correctamente. Prepara tu viaje y disfruta del camino. ¡Te esperamos!";
  const femaleNames = /helena|monica|mónica|paulina|luc[ií]a|laura|sabina|sofia|sofía|elena|carmen|isabel|valentina|zira|female|femenina/i;
  try {
    if (Capacitor.isNativePlatform()) {
      await TextToSpeech.stop();
      const { voices } = await TextToSpeech.getSupportedVoices();
      const spanishVoices = voices.filter(voice => /^es([_-]|$)/i.test(voice.lang));
      const preferred = spanishVoices.find(voice => femaleNames.test(voice.name));
      const selected = preferred || spanishVoices.find(voice => voice.default) || spanishVoices[0];
      await TextToSpeech.speak({
        text: message,
        lang: selected?.lang || "es-PE",
        ...(selected ? { voice: voices.indexOf(selected) } : {}),
        rate: 0.91,
        pitch: 1.10,
        volume: 1
      });
      return;
    }
    if (!("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    let voices = synth.getVoices();
    if (!voices.length) {
      await new Promise<void>(resolve => {
        const finish = () => resolve();
        synth.addEventListener("voiceschanged", finish, { once: true });
        window.setTimeout(finish, 900);
      });
      voices = synth.getVoices();
    }
    const spanishVoices = voices.filter(voice => /^es([_-]|$)/i.test(voice.lang));
    const preferred = spanishVoices.find(voice => femaleNames.test(voice.name));
    const selected = preferred || spanishVoices.find(voice => /natural|online|neural|google/i.test(voice.name)) || spanishVoices[0];
    const greeting = new SpeechSynthesisUtterance(message);
    greeting.voice = selected || null;
    greeting.lang = selected?.lang || "es-PE";
    greeting.rate = 0.91;
    greeting.pitch = 1.10;
    greeting.volume = 1;
    synth.speak(greeting);
  } catch (error) {
    console.info("Voz de agradecimiento no disponible", error);
    try {
      if ("speechSynthesis" in window) {
        const fallback = new SpeechSynthesisUtterance(message);
        fallback.lang = "es-PE";
        fallback.rate = 0.94;
        fallback.pitch = 1.08;
        fallback.volume = 1;
        window.speechSynthesis.speak(fallback);
      }
    } catch {}
  }
}
type ScannerResult = "idle" | "valid" | "used" | "invalid" | "cancelled" | "confirmed" | "error";
type ScannerVoiceProfile = "femenina" | "masculina" | "juvenil";

async function speakScannerMessage(message: string, profile: ScannerVoiceProfile = "femenina") {
  const femaleNames = /helena|monica|mónica|paulina|luc[ií]a|laura|sabina|sofia|sofía|elena|carmen|isabel|valentina|zira|female|femenina/i;
  const maleNames = /pablo|jorge|diego|raul|ra[uú]l|andres|andr[eé]s|alvaro|[áa]lvaro|carlos|juan|miguel|david|male|masculina/i;
  try {
    if (Capacitor.isNativePlatform()) {
      await TextToSpeech.stop();
      const { voices } = await TextToSpeech.getSupportedVoices();
      const spanishVoices = voices.filter(voice => /^es([_-]|$)/i.test(voice.lang));
      const preferred = profile === "femenina"
        ? spanishVoices.find(voice => femaleNames.test(voice.name))
        : profile === "masculina"
          ? spanishVoices.find(voice => maleNames.test(voice.name))
          : spanishVoices.find(voice => /natural|online|neural|google/i.test(voice.name));
      const selected = preferred || spanishVoices.find(voice => voice.default) || spanishVoices[0];
      await TextToSpeech.speak({
        text: message,
        lang: selected?.lang || "es-PE",
        ...(selected ? { voice: voices.indexOf(selected) } : {}),
        rate: profile === "juvenil" ? 1.04 : profile === "masculina" ? 0.90 : 0.94,
        pitch: profile === "juvenil" ? 1.18 : profile === "masculina" ? 0.90 : 1.08,
        volume: 1
      });
      return;
    }
    if (!("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(message);
    const voices = synth.getVoices();
    const spanishVoices = voices.filter(voice => /^es([_-]|$)/i.test(voice.lang));
    const preferred = profile === "femenina"
      ? spanishVoices.find(voice => femaleNames.test(voice.name))
      : profile === "masculina"
        ? spanishVoices.find(voice => maleNames.test(voice.name))
        : spanishVoices.find(voice => /natural|online|neural|google/i.test(voice.name));
    if (preferred) utterance.voice = preferred;
    utterance.lang = preferred?.lang || "es-PE";
    utterance.rate = profile === "juvenil" ? 1.04 : profile === "masculina" ? 0.90 : 0.94;
    utterance.pitch = profile === "juvenil" ? 1.18 : profile === "masculina" ? 0.90 : 1.08;
    utterance.volume = 1;
    synth.speak(utterance);
  } catch (error) {
    console.info("Voz del escáner no disponible", error);
    try {
      if ("speechSynthesis" in window) {
        const fallback = new SpeechSynthesisUtterance(message);
        fallback.lang = "es-PE";
        fallback.volume = 1;
        window.speechSynthesis.speak(fallback);
      }
    } catch {}
  }
}
let departureNoticeAudio: HTMLAudioElement | null = null;

function getDepartureNoticeAudio() {
  if (!departureNoticeAudio) {
    departureNoticeAudio = new Audio(`${import.meta.env.BASE_URL}niquin-claxon.mp3`);
    departureNoticeAudio.preload = "auto";
    departureNoticeAudio.volume = 1;
  }
  return departureNoticeAudio;
}

function unlockDepartureNoticeAudio() {
  try {
    const audio = getDepartureNoticeAudio();
    audio.muted = true;
    void audio.play().then(() => {
      audio.pause();
      audio.currentTime = 0;
      audio.muted = false;
    }).catch(error => {
      audio.muted = false;
      console.info("El navegador aún no permite preparar el claxon", error);
    });
  } catch (error) {
    console.info("No se pudo preparar el audio del claxon", error);
  }
}

function playDepartureNoticeSound() {
  try {
    const audio = getDepartureNoticeAudio();
    audio.pause();
    audio.currentTime = 0;
    void audio.play().catch(error => {
      console.info("Claxon real de aviso no disponible", error);
    });
  } catch (error) {
    console.info("Claxon real de aviso no disponible", error);
  }
}
function playReservationCelebration() {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      const audio = new AudioCtx();
      const playTone = (frequency: number, start: number, duration: number) => {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = "sine";
        oscillator.frequency.setValueAtTime(frequency, audio.currentTime + start);
        gain.gain.setValueAtTime(0.0001, audio.currentTime + start);
        gain.gain.exponentialRampToValueAtTime(0.16, audio.currentTime + start + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + start + duration);
        oscillator.connect(gain);
        gain.connect(audio.destination);
        oscillator.start(audio.currentTime + start);
        oscillator.stop(audio.currentTime + start + duration + 0.02);
      };
      void audio.resume().then(() => {
        playTone(659.25, 0, 0.22);
        playTone(783.99, 0.16, 0.25);
        playTone(1046.5, 0.34, 0.42);
        window.setTimeout(() => { void audio.close(); }, 1400);
      });
    }
  } catch (error) { console.info("Audio de confirmación no disponible", error); }

  // Primero termina la melodía; luego entra la voz para que no se superpongan.
  window.setTimeout(() => { void speakReservationThanks(); }, 820);
}


type RouteMapProps = { progress: number; returning: boolean; status: "IDA" | "RETORNO" | "ESTACIONADA" };
function RouteMap({ progress, returning, status }: RouteMapProps) {
  const mapElement = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const routeRef = useRef<any[]>([]);
  const combiMarkerRef = useRef<any>(null);
  const currentPlaceRef = useRef<HTMLSpanElement | null>(null);
  const stopMarkersRef = useRef<any[]>([]);
  const routeMetricsRef = useRef<{ lengths: number[]; total: number; stopDistances: number[] } | null>(null);
  const currentStopIndexRef = useRef(-1);
  const [mapStatus, setMapStatus] = useState("Cargando mapa y carretera real…");
  const [routeReady, setRouteReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let map: any = null;
    const loadLeaflet = async () => {
      if (!document.querySelector('link[data-niquin-leaflet]')) {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        link.dataset.niquinLeaflet = "true";
        document.head.appendChild(link);
      }
      if (!(window as any).L) {
        await new Promise<void>((resolve, reject) => {
          const existing = document.querySelector('script[data-niquin-leaflet]');
          if (existing) {
            existing.addEventListener("load", () => resolve(), { once: true });
            existing.addEventListener("error", () => reject(new Error("No se pudo cargar Leaflet")), { once: true });
            return;
          }
          const script = document.createElement("script");
          script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
          script.async = true;
          script.dataset.niquinLeaflet = "true";
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("No se pudo cargar Leaflet"));
          document.head.appendChild(script);
        });
      }
      return (window as any).L;
    };

    const start = async () => {
      try {
        const L = await loadLeaflet();
        if (cancelled || !mapElement.current) return;
        map = L.map(mapElement.current, { zoomControl: false, attributionControl: true, dragging: false, touchZoom: false, doubleClickZoom: false, scrollWheelZoom: false, boxZoom: false, keyboard: false, tap: false, zoomSnap: 0.25, zoomDelta: 1, maxZoom: 20, minZoom: 13, maxBoundsViscosity: 1 });
        // Vista cercana y fija: el usuario no puede arrastrar ni cambiar el zoom.
        // La cámara seguirá automáticamente a la combi durante todo el recorrido.
        map.setView([-7.9671939, -77.8793516], 15);
        mapRef.current = map;
        // Mostrar el mapa y la combi desde el inicio, sin esperar a los servicios externos de rutas.
        const initialCombiIcon = L.divIcon({
          className: "niquin-combi-marker",
          html: '<span class="niquin-combi-visual" aria-hidden="true" style="display:grid;place-items:center;width:44px;height:44px;filter:drop-shadow(0 3px 3px #001a3d99)"><svg class="niquin-combi-svg" viewBox="0 0 64 64" width="44" height="44" xmlns="http://www.w3.org/2000/svg"><path d="M19 5 Q32 1 45 5 L51 13 L54 48 Q53 57 45 59 L19 59 Q11 57 10 48 L13 13 Z" fill="#0876d9" stroke="#fff" stroke-width="3"/><path d="M19 9 Q32 5 45 9 L48 22 L16 22 Z" fill="#d9f3ff" stroke="#064b91" stroke-width="2"/><path d="M16 27 H48 V43 H16 Z" rx="3" fill="#f8fbff" stroke="#064b91" stroke-width="2"/><path d="M18 46 H46 V52 Q32 57 18 52 Z" fill="#0750a5"/><path d="M11 16 L15 14 L15 22 L11 24 Z M53 16 L49 14 L49 22 L53 24 Z" fill="#ffe58a" stroke="#fff" stroke-width="1"/><path d="M8 18 V28 M56 18 V28" stroke="#172b43" stroke-width="4" stroke-linecap="round"/><path d="M8 43 V51 M56 43 V51" stroke="#172b43" stroke-width="4" stroke-linecap="round"/><path d="M25 31 V40 M39 31 V40" stroke="#8ab8d8" stroke-width="2"/><path d="M22 55 H42" stroke="#b9e8ff" stroke-width="2" stroke-linecap="round"/></svg></span>',
          iconSize: [42, 48],
          iconAnchor: [21, 24]
        });
        combiMarkerRef.current = L.marker([-7.9671939, -77.8793516], {
          icon: initialCombiIcon, zIndexOffset: 1000
        }).addTo(map);
        map.invalidateSize({ pan: false });
        // Mapa satelital híbrido original: fotografía y nombres de calles.
        L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
          maxZoom: 20,
          maxNativeZoom: 17,
          attribution: 'Imagery &copy; <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community'
        }).addTo(map);
        // Relieve sombreado para dar profundidad visual al terreno andino sin falsear la carretera.
        L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}", {
          maxZoom: 19,
          maxNativeZoom: 16,
          opacity: 0.34,
          attribution: 'Terrain &copy; Esri'
        }).addTo(map);
        L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", {
          maxZoom: 20,
          maxNativeZoom: 19,
          opacity: 0.92,
          attribution: 'Labels &copy; Esri'
        }).addTo(map);

        const stops = [
          { name: "Transportes Niquin · Turushmalca", lat: -7.9671939, lon: -77.8793516 },
          { name: "Llanten", lat: -7.95073, lon: -77.87466 },
          { name: "Mullate", lat: -7.933528, lon: -77.866879 },
          { name: "San Juan", lat: -7.92579, lon: -77.8837 },
          { name: "Sarín", lat: -7.91028, lon: -77.9083 },
          { name: "ODEMA · Terminal Terrestre Sánchez Carrión", lat: -7.814942, lon: -78.038060 }
        ];
        // Trazado de llegada basado en la topología real de OpenStreetMap:
        // localizar el cruce compartido Ejército/Garcilaso y recorrer ambas avenidas
        // por sus nodos consecutivos. Así no se elige una calle paralela por cercanía.
        const streetQuery = '[out:json][timeout:35];way["highway"](-7.84,-78.07,-7.78,-78.00);out body;>;out skel qt;';
        let streetData: any = null;
        let streetError: unknown = null;
        for (const endpoint of [
          "https://overpass.kumi.systems/api/interpreter",
          "https://overpass-api.de/api/interpreter",
          "https://overpass.private.coffee/api/interpreter"
        ]) {
          try {
            const response = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
              body: "data=" + encodeURIComponent(streetQuery),
              signal: AbortSignal.timeout(16000)
            });
            if (!response.ok) throw new Error("El mapa vial no respondió");
            const candidate = await response.json();
            if ((candidate?.elements || []).some((item: any) => item.type === "way" && item.nodes?.length > 1)) {
              streetData = candidate;
              break;
            }
            throw new Error("OpenStreetMap no devolvió los nodos de las avenidas");
          } catch (error) { streetError = error; }
        }
        const elements = streetData?.elements || [];
        const nodesById = new Map<number, any>(
          elements.filter((item: any) => item.type === "node").map((node: any) => [node.id, node])
        );
        const ways = elements.filter((item: any) =>
          item.type === "way" && Array.isArray(item.nodes) && item.nodes.length > 1
        );
        const normalizeStreetName = (value: string) =>
          value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
        const ejercitoWays = ways.filter((way: any) => /ejercito/.test(normalizeStreetName(way.tags?.name || "")));
        const garcilasoWays = ways.filter((way: any) => /garcilaso/.test(normalizeStreetName(way.tags?.name || "")));
        if (!ejercitoWays.length || !garcilasoWays.length || !nodesById.size) {
          console.warn("No se pudo cargar la red vial de llegada:", streetError);
          throw new Error("No se pudo confirmar las avenidas del Ejército y Garcilaso en el mapa vial.");
        }
        const meters = (p: any, q: any) => {
          const dy = (p.lat - q.lat) * 111320;
          const dx = (p.lon - q.lon) * 111320 * Math.cos(p.lat * Math.PI / 180);
          return Math.hypot(dx, dy);
        };
        const makeGraph = (selectedWays: any[]) => {
          const graph = new Map<number, Array<{ id: number; distance: number }>>();
          for (const way of selectedWays) {
            for (let i = 1; i < way.nodes.length; i++) {
              const from = way.nodes[i - 1], to = way.nodes[i];
              const p = nodesById.get(from), q = nodesById.get(to);
              if (!p || !q) continue;
              const edge = meters(p, q);
              if (!graph.has(from)) graph.set(from, []);
              if (!graph.has(to)) graph.set(to, []);
              graph.get(from)!.push({ id: to, distance: edge });
              graph.get(to)!.push({ id: from, distance: edge });
            }
          }
          return graph;
        };
        // Dijkstra con cola de prioridad: calcula una sola vez las distancias
        // desde cada extremo. Evita repetir la búsqueda para cada nodo de Garcilaso.
        const shortestPaths = (graph: Map<number, Array<{ id: number; distance: number }>>, start: number) => {
          const distances = new Map<number, number>([[start, 0]]);
          const previous = new Map<number, number>();
          const heap: Array<{ id: number; distance: number }> = [];
          const push = (item: { id: number; distance: number }) => {
            heap.push(item);
            let index = heap.length - 1;
            while (index > 0) {
              const parent = Math.floor((index - 1) / 2);
              if (heap[parent].distance <= item.distance) break;
              heap[index] = heap[parent];
              index = parent;
            }
            heap[index] = item;
          };
          const pop = () => {
            const first = heap[0];
            const last = heap.pop()!;
            if (heap.length) {
              let index = 0;
              while (true) {
                const left = index * 2 + 1, right = left + 1;
                if (left >= heap.length) break;
                const child = right < heap.length && heap[right].distance < heap[left].distance ? right : left;
                if (heap[child].distance >= last.distance) break;
                heap[index] = heap[child];
                index = child;
              }
              heap[index] = last;
            }
            return first;
          };
          push({ id: start, distance: 0 });
          while (heap.length) {
            const current = pop();
            if (current.distance !== distances.get(current.id)) continue;
            for (const edge of graph.get(current.id) || []) {
              const nextDistance = current.distance + edge.distance;
              if (nextDistance < (distances.get(edge.id) ?? Infinity)) {
                distances.set(edge.id, nextDistance);
                previous.set(edge.id, current.id);
                push({ id: edge.id, distance: nextDistance });
              }
            }
          }
          return { distances, previous };
        };
        const rebuildStreetPath = (previous: Map<number, number>, start: number, end: number) => {
          if (start === end) return [start];
          const path = [end];
          let cursor = end;
          while (cursor !== start) {
            const parent = previous.get(cursor);
            if (parent === undefined) return null;
            cursor = parent;
            path.push(cursor);
          }
          return path.reverse();
        };
        const armyGraph = makeGraph(ejercitoWays);
        const garcilasoGraph = makeGraph(garcilasoWays);
        const armyNodeIds = new Set(armyGraph.keys());
        const garcilasoNodeIds = new Set(garcilasoGraph.keys());
        const odema = stops[stops.length - 1];
        const odemaNodeId = [...garcilasoNodeIds].sort((a, b) =>
          meters(nodesById.get(a), odema) - meters(nodesById.get(b), odema)
        )[0];
        if (meters(nodesById.get(odemaNodeId), odema) > 180) {
          throw new Error("ODEMA no coincide con la avenida Garcilaso en el mapa vial; no se dibujará una llegada aproximada.");
        }

        // La llegada debe seguir el corredor solicitado: Avenida del Ejército
        // y luego Avenida Garcilaso hasta ODEMA. No se permite que el algoritmo
        // invente un rodeo por calles transversales ni que use Ramiro Prialé.
        // OSM a veces dibuja el cruce de dos avenidas con nodos distintos,
        // aunque sus trazos se toquen físicamente. Primero buscamos un nodo común;
        // si no existe, ajustamos la topología solo cuando ambos trazos están a
        // 45 metros o menos. Nunca conectamos avenidas lejanas ni usamos otras calles.
        const sharedJunctions = [...armyNodeIds].filter(id => garcilasoNodeIds.has(id));
        let armyJunctionId: number;
        let garcilasoJunctionId: number;
        if (sharedJunctions.length) {
          const junctionId = sharedJunctions.sort((a, b) =>
            meters(nodesById.get(a), odema) - meters(nodesById.get(b), odema)
          )[0];
          armyJunctionId = junctionId;
          garcilasoJunctionId = junctionId;
        } else {
          let nearest: { army: number; garcilaso: number; distance: number } | null = null;
          for (const armyId of armyNodeIds) {
            const armyNode = nodesById.get(armyId);
            if (!armyNode) continue;
            for (const garcilasoId of garcilasoNodeIds) {
              const garcilasoNode = nodesById.get(garcilasoId);
              if (!garcilasoNode) continue;
              const distance = meters(armyNode, garcilasoNode);
              if (!nearest || distance < nearest.distance) nearest = { army: armyId, garcilaso: garcilasoId, distance };
            }
          }
          if (!nearest || nearest.distance > 45) {
            throw new Error("El mapa no tiene un empalme verificable entre Ejército y Garcilaso (los trazos están separados más de 45 m).");
          }
          armyJunctionId = nearest.army;
          garcilasoJunctionId = nearest.garcilaso;
          console.info("Conexión vial ajustada entre nodos OSM cercanos:", Math.round(nearest.distance), "m");
        }

        // Entrar por el extremo de Ejército más alejado de ODEMA y recorrer
        // esa avenida hasta su empalme con Garcilaso; luego seguir por Garcilaso.
        const armyStartId = [...armyNodeIds].sort((a, b) =>
          meters(nodesById.get(b), odema) - meters(nodesById.get(a), odema)
        )[0];
        const armyRoutes = shortestPaths(armyGraph, armyStartId);
        const garcilasoRoutes = shortestPaths(garcilasoGraph, odemaNodeId);
        const armyPath = rebuildStreetPath(armyRoutes.previous, armyStartId, armyJunctionId);
        const garcilasoPath = rebuildStreetPath(garcilasoRoutes.previous, odemaNodeId, garcilasoJunctionId)?.reverse() || null;
        if (!armyPath || armyPath.length < 2 || !garcilasoPath || garcilasoPath.length < 2) {
          throw new Error("Los tramos registrados de Ejército y Garcilaso no permiten completar la llegada a ODEMA.");
        }
        const armyPathIds = armyPath;
        const garcilasoPathIds = garcilasoPath;
        const sampleStreetPath = (ids: number[]) => {
          const sampled: number[] = [];
          let sinceLast = Infinity;
          ids.forEach((id, index) => {
            const node = nodesById.get(id);
            if (!node) return;
            const previousNode = index > 0 ? nodesById.get(ids[index - 1]) : null;
            if (index === 0 || index === ids.length - 1 || !previousNode || meters(previousNode, node) + sinceLast >= 110) {
              sampled.push(id);
              sinceLast = 0;
            } else {
              sinceLast += meters(previousNode, node);
            }
          });
          const lastId = ids[ids.length - 1];
          if (sampled[sampled.length - 1] !== lastId) sampled.push(lastId);
          return sampled.map(id => nodesById.get(id));
        };
        // El servicio de rutas solo lleva la combi hasta el inicio del tramo urbano.
        // Desde allí usamos los nodos reales de OSM para dibujar Ejército y luego
        // seguir de frente por Garcilaso; así OSRM no puede desviarla por Ramiro Prialé.
        const armyStart = nodesById.get(armyStartId);
        // Llanten, Mullate y San Juan son referencias junto a la carretera, no desvíos ni destinos de navegación.
        // Por eso el trazado vial solo fuerza el origen, Sarín y el ingreso a Huamachuco.
        const approachStops = [stops[0], stops[4], { name: "Inicio Av. del Ejército", lat: armyStart.lat, lon: armyStart.lon }];
        const coords = approachStops.map(stop => `${stop.lon},${stop.lat}`).join(";");
        let data: any = null;
        let routeError: unknown = null;
        const routers = [
          "https://router.project-osrm.org",
          "https://routing.openstreetmap.de/routed-car"
        ];
        for (const router of routers) {
          try {
            const response = await fetch(`${router}/route/v1/driving/${coords}?overview=full&geometries=geojson&steps=false`, {
              signal: AbortSignal.timeout(12000)
            });
            if (!response.ok) throw new Error("El servicio de carreteras no respondió");
            const candidate = await response.json();
            const candidateGeometry = candidate?.routes?.[0]?.geometry?.coordinates;
            if (candidateGeometry && candidateGeometry.length >= 2) {
              data = candidate;
              break;
            }
            throw new Error("El servicio no devolvió una carretera válida");
          } catch (error) {
            routeError = error;
          }
        }
        const approachGeometry = data?.routes?.[0]?.geometry?.coordinates;
        if (!approachGeometry || approachGeometry.length < 2) {
          console.warn("No se pudo obtener la carretera desde los servicios disponibles:", routeError);
          throw new Error("No se pudo cargar la carretera ahora. El mapa satelital seguirá visible; vuelve a intentarlo en unos momentos.");
        }
        const geometry = [
          ...approachGeometry,
          ...armyPathIds.slice(1).map((id: number) => {
            const node = nodesById.get(id);
            return [node.lon, node.lat];
          }),
          ...garcilasoPathIds.slice(1).map((id: number) => {
            const node = nodesById.get(id);
            return [node.lon, node.lat];
          }),
          [odema.lon, odema.lat]
        ];
        if (cancelled) return;

        const latLngs = geometry.map((point: number[]) => [point[1], point[0]]);
        L.polyline(latLngs, { color: "#071a2c", weight: 8, opacity: 0.62, lineCap: "round", lineJoin: "round" }).addTo(map);
        L.polyline(latLngs, { color: "#ffffff", weight: 5, opacity: 0.94, lineCap: "round", lineJoin: "round" }).addTo(map);
        L.polyline(latLngs, { color: "#1685ff", weight: 2.8, opacity: 0.98, lineCap: "round", lineJoin: "round" }).addTo(map);
        // Al abrir, acercar la vista a la llegada a Huamachuco:
        // incluye el tramo final de carretera, Avenida del Ejército,
        // Avenida Garcilaso y ODEMA. El recorrido completo permanece dibujado.
        const arrivalFocus = [
          ...approachGeometry.slice(-12).map((point: number[]) => [point[1], point[0]]),
          ...armyPathIds.map((id: number) => {
            const node = nodesById.get(id);
            return [node.lat, node.lon];
          }),
          ...garcilasoPathIds.map((id: number) => {
            const node = nodesById.get(id);
            return [node.lat, node.lon];
          }),
          [odema.lat, odema.lon]
        ];
        // Centrar la cámara en el inicio real de la ruta. No usar fitBounds ni límites
        // artificiales: impedían que panTo mantuviera la combi centrada durante el trayecto.
        map.invalidateSize({ pan: false });
        map.setView(latLngs[0], 15, { animate: false });
        map.setMinZoom(15);
        map.setMaxZoom(15);

        stopMarkersRef.current = stops.map((stop, index) => {
          const marker = L.circleMarker([stop.lat, stop.lon], {
            radius: 6, color: "#ffffff", weight: 2, fillColor: "#7b8794", fillOpacity: 0.9
          }).addTo(map);
          // La etiqueta se abre únicamente para la localidad que está recorriendo la combi.
          marker.bindTooltip(stop.name.toUpperCase(), {
            permanent: false, direction: "top", offset: [0, -8], opacity: 1,
            className: "niquin-map-label"
          });
          return { marker, index, name: stop.name };
        });
        // Reutilizar el marcador inicial: nunca ocultar la combi mientras se calcula la ruta.
        combiMarkerRef.current.setLatLng(latLngs[0]);
        routeRef.current = geometry.map((point: number[]) => [point[1], point[0]]);
        // Precalcular distancias una sola vez, no en cada actualización del reloj.
        const distance = (a: number[], b: number[]) => {
          const rad = (v: number) => v * Math.PI / 180;
          const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
          const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
          return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
        };
        const lengths = [0];
        for (let i = 1; i < routeRef.current.length; i++) {
          lengths.push(lengths[i - 1] + distance(routeRef.current[i - 1], routeRef.current[i]));
        }
        const stopCoordinates = [
          [-7.9671939, -77.8793516], [-7.95073, -77.87466], [-7.933528, -77.866879],
          [-7.92579, -77.8837], [-7.91028, -77.9083], [-7.814942, -78.038060]
        ];
        const stopDistances = stopCoordinates.map(stop => {
          let nearest = 0, nearestDistance = Infinity;
          routeRef.current.forEach((point, pointIndex) => {
            const currentDistance = distance(point, stop);
            if (currentDistance < nearestDistance) {
              nearestDistance = currentDistance;
              nearest = lengths[pointIndex];
            }
          });
          return nearest;
        });
        routeMetricsRef.current = { lengths, total: lengths[lengths.length - 1], stopDistances };
        currentStopIndexRef.current = -1;
        mapRef.current = map;
        setRouteReady(true);
        setMapStatus("");
      } catch (error) {
        if (!cancelled) {
          // Si Leaflet ya creó el mapa y el marcador, un fallo de Overpass/OSRM
          // no debe cubrir el mapa ni hacer parecer que la combi no existe.
          if (mapRef.current && combiMarkerRef.current) {
            console.warn("Mapa visible; trazado vial temporalmente no disponible:", error);
            setMapStatus("");
          } else {
            setMapStatus(error instanceof Error ? error.message : "No se pudo cargar el mapa. Revisa tu conexión.");
          }
        }
      }
    };
    void start();
    return () => {
      cancelled = true;
      if (map) map.remove();
      mapRef.current = null;
      routeRef.current = [];
      routeMetricsRef.current = null;
      currentStopIndexRef.current = -1;
      combiMarkerRef.current = null;
      stopMarkersRef.current = [];
    };
  }, []);

  useEffect(() => {
    const route = routeRef.current;
    const metrics = routeMetricsRef.current;
    if (!mapRef.current || route.length < 2 || !combiMarkerRef.current || !metrics) return;
    const { lengths, total, stopDistances } = metrics;
    const target = total * Math.max(0, Math.min(100, progress)) / 100;
    let low = 1, high = lengths.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (lengths[middle] < target) low = middle + 1;
      else high = middle;
    }
    const segment = low;
    const startDistance = lengths[segment - 1], segmentLength = lengths[segment] - startDistance;
    const ratio = segmentLength ? (target - startDistance) / segmentLength : 0;
    const position = [
      route[segment - 1][0] + (route[segment][0] - route[segment - 1][0]) * ratio,
      route[segment - 1][1] + (route[segment][1] - route[segment - 1][1]) * ratio
    ];
    combiMarkerRef.current.setLatLng(position);
    const combiVisual = combiMarkerRef.current.getElement()?.querySelector("span") as HTMLElement | null;
    if (combiVisual) {
      const vehicle = combiVisual.querySelector(".niquin-combi-svg") as SVGElement | null;
      if (vehicle) {
        // El progreso del retorno recorre la misma geometría al revés:
        // orientar el frente del vehículo con la tangente real de ese tramo.
        const from = returning ? route[segment] : route[segment - 1];
        const to = returning ? route[segment - 1] : route[segment];
        const meanLat = (from[0] + to[0]) * Math.PI / 360;
        const deltaLon = (to[1] - from[1]) * Math.cos(meanLat);
        const deltaLat = to[0] - from[0];
        const bearing = Math.atan2(deltaLon, deltaLat) * 180 / Math.PI;
        vehicle.style.transform = `rotate(${bearing}deg)`;
        vehicle.style.transformOrigin = "center center";
      }
    }
    mapRef.current.panTo(position, { animate: true, duration: 0.45 });
    // Seguir siempre a la combi: mantenerla centrada y conservar el zoom cercano.
    const currentStopIndex = stopDistances.reduce(
      (best, value, index) => Math.abs(value - target) < Math.abs(stopDistances[best] - target) ? index : best,
      0
    );
    const stopNames = ["TRANSPORTES NIQUIN · TURUSHMALCA", "LLANTEN", "MULLATE", "SAN JUAN", "SARÍN", "ODEMA"];
    if (currentPlaceRef.current) currentPlaceRef.current.textContent = stopNames[currentStopIndex];
    // Cambiar marcadores y etiquetas solo cuando la combi entra a otra localidad.
    if (currentStopIndexRef.current !== currentStopIndex) {
      currentStopIndexRef.current = currentStopIndex;
      stopMarkersRef.current.forEach((entry: any, index: number) => {
        const current = index === currentStopIndex;
        entry.marker.setStyle({
          radius: current ? 9 : 5, color: "#ffffff", weight: current ? 2.5 : 1.5,
          opacity: current ? 1 : 0.72, fillColor: current ? "#1769e0" : "#7b8794",
          fillOpacity: current ? 1 : 0.72
        });
        if (current) {
          if (!entry.marker.isTooltipOpen()) entry.marker.openTooltip();
        } else if (entry.marker.isTooltipOpen()) {
          entry.marker.closeTooltip();
        }
      });
    }
    combiMarkerRef.current.setZIndexOffset(returning ? 1100 : 1000);
  }, [progress, returning, routeReady]);

  return <div className="route-real-map-wrap">
    <div ref={mapElement} className="route-real-map" role="img" aria-label="Mapa real de carretera desde el paradero Transportes Niquin en Turushmalca hasta el ODEMA, pasando por Llanten, Mullate y San Juan" />
    {mapStatus && <div className="route-map-status">{mapStatus}</div>}
  </div>;
}

export default function App() {
  // Rota el montaje de color una sola vez por apertura, sin cambiarlo durante una reserva.
  const paletteRotationInitialized = useRef(false);
  useEffect(() => {
    if (paletteRotationInitialized.current) return;
    paletteRotationInitialized.current = true;
    const palettes = ["cacao", "naranja", "electrico", "esmeralda", "violeta", "rojo"];
    try {
      const previous = localStorage.getItem("niquin-visual-palette");
      const previousIndex = palettes.indexOf(previous || "");
      const nextPalette = palettes[(previousIndex + 1 + palettes.length) % palettes.length];
      document.body.dataset.palette = nextPalette;
      localStorage.setItem("niquin-visual-palette", nextPalette);
    } catch {
      document.body.dataset.palette = palettes[Math.floor(Math.random() * palettes.length)];
    }
  }, []);

  // La apariencia cambia sola según el calendario de celebraciones en Perú.
  useEffect(() => {
    const applySeason = () => { document.body.dataset.season = getSeasonalTheme(new Date()); };
    applySeason();
    const timer = window.setInterval(applySeason, 60_000);
    return () => {
      window.clearInterval(timer);
      delete document.body.dataset.season;
    };
  }, []);
  const [showWelcome, setShowWelcome] = useState(true);
  const [showInstallInvite, setShowInstallInvite] = useState(false);
  const [installEvent, setInstallEvent] = useState<any>(null);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
    if (standalone) return;
    try {
      if (localStorage.getItem("niquin-pwa-install-invite-v1") === "closed") return;
    } catch {}
    setShowInstallInvite(true);
    const captureInstall = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as any);
    };
    const installed = () => {
      setShowInstallInvite(false);
      setInstallEvent(null);
      try { localStorage.setItem("niquin-pwa-install-invite-v1", "closed"); } catch {}
    };
    window.addEventListener("beforeinstallprompt", captureInstall);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("beforeinstallprompt", captureInstall);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [scriptureIndex, setScriptureIndex] = useState(0);
  const welcomeVerses = [
    { text: "Jehová guardará tu salida y tu entrada", reference: "SALMO 121:8" },
    { text: "El Señor es mi pastor; nada me faltará", reference: "SALMO 23:1" },
    { text: "Fíate de Jehová de todo tu corazón", reference: "PROVERBIOS 3:5" },
    { text: "No temas, porque yo estoy contigo", reference: "ISAÍAS 41:10" },
    { text: "Encomienda a Jehová tu camino", reference: "SALMO 37:5" },
    { text: "El camino de Dios es perfecto", reference: "SALMO 18:30" }
  ];
  const currentVerse = welcomeVerses[scriptureIndex];
  const [direction, setDirection] = useState<Direction>("ida");
  const [origin, setOrigin] = useState("Turushmalca");
  const [destination, setDestination] = useState("Huamachuco");
  const [date, setDate] = useState("");
  const [selectedSeats, setSelectedSeats] = useState<number[]>([]);
  const [bookingStep, setBookingStep] = useState<"seats" | "details">("seats");
  const [passenger, setPassenger] = useState("");
  const [adminOpen, setAdminOpen] = useState(false);
  const [activeAdminSection, setActiveAdminSection] = useState("inicio");
  const [loginOpen, setLoginOpen] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [adminDeviceRegistrationBusy, setAdminDeviceRegistrationBusy] = useState(false);
  const [adminDeviceRegistrationStatus, setAdminDeviceRegistrationStatus] = useState("");
  const [adminDeviceRegistrationRequired, setAdminDeviceRegistrationRequired] = useState(false);
  const [adminDeviceRegistrationChecked, setAdminDeviceRegistrationChecked] = useState(false);
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [authError, setAuthError] = useState("");
  const [fareMessage, setFareMessage] = useState("");
  const [fareSaving, setFareSaving] = useState(false);
  const [reservationSchedule, setReservationSchedule] = useState({ idaCloseTime: "05:00", returnOpenTime: "05:00", returnCloseTime: "15:30" });
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleMessage, setScheduleMessage] = useState("");
  const [phone, setPhone] = useState("");
  const [passengerPushStatus, setPassengerPushStatus] = useState("");
  const [passengerPushSaving, setPassengerPushSaving] = useState(false);
  const [stopNoticeDate, setStopNoticeDate] = useState(() => getLimaDateTime(new Date()).date);
  const [stopNoticeFeedback, setStopNoticeFeedback] = useState("");
  const [stopNoticeSaving, setStopNoticeSaving] = useState(false);
  const [bookingMessage, setBookingMessage] = useState("");
  const [bookingSaving, setBookingSaving] = useState(false);
  const [reservationCelebration, setReservationCelebration] = useState(false);
  const [bookingTickets, setBookingTickets] = useState<any[]>([]);
  const [myTripSearch, setMyTripSearch] = useState("");
  const [myTripLoading, setMyTripLoading] = useState(false);
  const [myTripError, setMyTripError] = useState("");
  const [myTripReservations, setMyTripReservations] = useState<any[]>([]);
  const [scannerActive, setScannerActive] = useState(false);
  const [ticketCodeInput, setTicketCodeInput] = useState("");
  const [scannedReservation, setScannedReservation] = useState<any>(null);
  const [scannerFeedback, setScannerFeedback] = useState("");
  const [scannerResult, setScannerResult] = useState<ScannerResult>("idle");
  const [scannerVoiceProfile, setScannerVoiceProfile] = useState<ScannerVoiceProfile>(() => {
    try {
      const saved = localStorage.getItem("niquin-scanner-voice");
      return saved === "masculina" || saved === "juvenil" ? saved : "femenina";
    } catch { return "femenina"; }
  });
  const [boardingSaving, setBoardingSaving] = useState(false);
  const scannerVideoRef = useRef<HTMLVideoElement | null>(null);
  const [seatLocks, setSeatLocks] = useState<Record<string, any>>(() => {
    try {
      const cached = localStorage.getItem("niquin-seat-locks-cache-v1");
      return cached ? JSON.parse(cached) : {};
    } catch { return {}; }
  });
  const [seatLocksReady, setSeatLocksReady] = useState(false);
  const [departures, setDepartures] = useState<any[]>(() => {
    try {
      const cached = JSON.parse(localStorage.getItem("niquin-departures-cache-v1") || "[]");
      return Array.isArray(cached) ? cached : [];
    } catch { return []; }
  });
  const [clockNow, setClockNow] = useState(() => new Date());
  const [departureDate, setDepartureDate] = useState("");
  const [adminAvailabilityDate, setAdminAvailabilityDate] = useState(() => getLimaDateTime(new Date()).date);
  const [adminAvailabilityRoute, setAdminAvailabilityRoute] = useState("Turushmalca|Huamachuco");
  const [departureRoute, setDepartureRoute] = useState(routePairs[0].key);
  const [departureSaving, setDepartureSaving] = useState(false);
  const [departureMessage, setDepartureMessage] = useState("");
  const [adminReservations, setAdminReservations] = useState<any[]>([]);
  const [reservationLoadError, setReservationLoadError] = useState("");
  const [newReservationAlert, setNewReservationAlert] = useState<any | null>(null);
  const [reservationNoticeCount, setReservationNoticeCount] = useState(0);
  const firstReservationSnapshot = useRef(true);
  const [adminMessages, setAdminMessages] = useState<any[]>([]);
  const [cashMovements, setCashMovements] = useState<any[]>([]);
  const [cashClosures, setCashClosures] = useState<any[]>([]);
  const [cashType, setCashType] = useState<"income" | "expense">("income");
  const [cashCategory, setCashCategory] = useState("Otros ingresos");
  const [cashDescription, setCashDescription] = useState("");
  const [cashAmount, setCashAmount] = useState("");
  const [cashSaving, setCashSaving] = useState(false);
  const [cashFeedback, setCashFeedback] = useState("");
  const [cashSaleRoute, setCashSaleRoute] = useState(routePairs[0].key);
  const [cashSaleDate, setCashSaleDate] = useState(() => getLimaDateTime(new Date()).date);
  const [cashSaleSeat, setCashSaleSeat] = useState("1");
  const [cashSalePassenger, setCashSalePassenger] = useState("");
  const [cashSalePhone, setCashSalePhone] = useState("");
  const [cashSaleAmount, setCashSaleAmount] = useState("");
  const [cashSaleSaving, setCashSaleSaving] = useState(false);
  const [cashSaleFeedback, setCashSaleFeedback] = useState("");
  const [contactOpen, setContactOpen] = useState(false);
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [contactText, setContactText] = useState("");
  const [contactSaving, setContactSaving] = useState(false);
  const [contactFeedback, setContactFeedback] = useState("");
  const ADMIN_UID = "sY8g9JizbjT6H4sikzUNAAl1QlD3";
  
  async function registerAdminDeviceManually() {
    if (adminDeviceRegistrationBusy) return;
    setAdminDeviceRegistrationBusy(true);
    setAdminDeviceRegistrationStatus("Comprobando cuenta y permisos…");
    let registrationListener: { remove: () => Promise<void> } | null = null;
    let errorListener: { remove: () => Promise<void> } | null = null;
    let timeoutId: number | undefined;
    try {
      if (!Capacitor.isNativePlatform()) throw new Error("Esta opción solo funciona en la APK Android del administrador.");
      if (auth.currentUser?.uid !== ADMIN_UID) throw new Error("La sesión abierta no corresponde al administrador autorizado.");
      const installationId = getAdminInstallationId();
      const deviceRef = doc(db, "adminDevices", installationId);

      // El teléfono conserva una sola ficha. En cada nuevo inicio de sesión
      // se actualiza su actividad y se renueva el token FCM sin crear otro documento.
      const existingDevice = await getDoc(deviceRef);
      const hasCompleteRegistration = existingDevice.exists()
        && existingDevice.data().uid === ADMIN_UID
        && existingDevice.data().deviceId === installationId
        && typeof existingDevice.data().token === "string"
        && existingDevice.data().token.length > 20;

      await setDoc(deviceRef, {
        uid: ADMIN_UID,
        deviceId: installationId,
        platform: Capacitor.getPlatform(),
        firebaseProjectId: firebaseApp.options.projectId || "",
        ...(hasCompleteRegistration ? {} : {
          registrationStatus: "pending_fcm_token",
          registrationAttemptAt: serverTimestamp()
        }),
        lastLoginAt: serverTimestamp(),
        lastSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      }, { merge: true });
      const initialCheck = await getDoc(deviceRef);
      if (!initialCheck.exists()) {
        throw new Error("Firestore no creó el documento del teléfono en adminDevices.");
      }
      const initialData = initialCheck.data();
      if (initialData.uid !== ADMIN_UID || initialData.deviceId !== installationId || initialData.registrationStatus !== "pending_fcm_token") {
        throw new Error("Firestore creó el documento, pero no confirmó sus campos. ID: " + installationId);
      }
      setAdminDeviceRegistrationStatus("Ficha confirmada en adminDevices. ID: " + installationId + ". Proyecto: " + (firebaseApp.options.projectId || "desconocido") + ". Solicitando token FCM…");
      const currentPermission = await PushNotifications.checkPermissions();
      const permission = currentPermission.receive === "granted"
        ? currentPermission
        : await PushNotifications.requestPermissions();
      if (permission.receive !== "granted") {
        throw new Error("Android no concedió el permiso de notificaciones. Actívalo en Ajustes de Android para Transportes Niquin.");
      }

      let resolveToken!: (value: string) => void;
      let rejectToken!: (reason: Error) => void;
      const tokenPromise = new Promise<string>((resolve, reject) => {
        resolveToken = resolve;
        rejectToken = reject;
      });
      registrationListener = await PushNotifications.addListener("registration", async token => {
        try {
          if (auth.currentUser?.uid !== ADMIN_UID) throw new Error("La sesión del administrador cambió durante el registro.");
          if (!token.value) throw new Error("Firebase devolvió un token vacío.");
          setAdminDeviceRegistrationStatus("Token recibido. Guardándolo en Firebase…");
          await setDoc(deviceRef, {
            uid: ADMIN_UID,
            deviceId: installationId,
            token: token.value,
            platform: Capacitor.getPlatform(),
            firebaseProjectId: firebaseApp.options.projectId || "",
            registrationStatus: "registered",
            tokenUpdatedAt: serverTimestamp(),
            lastSeenAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          }, { merge: true });
          const saved = await getDoc(deviceRef);
          if (!saved.exists()
            || saved.data().uid !== ADMIN_UID
            || saved.data().deviceId !== installationId
            || saved.data().token !== token.value
            || saved.data().registrationStatus !== "registered"
            || saved.data().firebaseProjectId !== firebaseApp.options.projectId) {
            throw new Error("Firebase no confirmó todos los datos del teléfono y el token en adminDevices. ID: " + installationId);
          }
          resolveToken(token.value);
        } catch (error) {
          rejectToken(error instanceof Error ? error : new Error(String(error)));
        }
      });
      errorListener = await PushNotifications.addListener("registrationError", error => {
        const detail = typeof error === "string" ? error : JSON.stringify(error);
        rejectToken(new Error("Android/FCM no pudo entregar el token: " + detail));
      });
      timeoutId = window.setTimeout(() => {
        rejectToken(new Error("Pasaron 25 segundos y Android no entregó el token FCM. La ficha puede estar guardada, pero todavía no hay token para recibir avisos."));
      }, 25000);
      setAdminDeviceRegistrationStatus("Solicitando a Android el token de notificaciones…");
      await PushNotifications.register();
      const token = await tokenPromise;
      setAdminDeviceRegistrationStatus("¡REGISTRO VERIFICADO! adminDevices · ID: " + installationId + " · Proyecto: " + (firebaseApp.options.projectId || "desconocido") + " · Token FCM guardado y leído correctamente.");
      setAdminDeviceRegistrationRequired(false);
      setAdminDeviceRegistrationChecked(true);
    } catch (error) {
      const value = error as { code?: string; message?: string };
      const detail = [value?.code, value?.message || String(error)].filter(Boolean).join(": ");
      setAdminDeviceRegistrationStatus("No se pudo completar el registro. " + detail);
      setAdminDeviceRegistrationRequired(true);
    } finally {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      if (registrationListener) await registrationListener.remove().catch(() => undefined);
      if (errorListener) await errorListener.remove().catch(() => undefined);
      setAdminDeviceRegistrationBusy(false);
    }
  }


  function playChristmasWelcomeSound() {
    if (!soundEnabled || getSeasonalTheme(new Date()) !== "christmas") return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const audio = new AudioCtx();
      void audio.resume().then(() => {
        // Campanitas navideñas muy suaves; solo suenan tras tocar "Comenzar".
        const notes = [
          { frequency: 659.25, at: 0, duration: 0.34 },
          { frequency: 783.99, at: 0.19, duration: 0.34 },
          { frequency: 987.77, at: 0.39, duration: 0.42 },
          { frequency: 1174.66, at: 0.64, duration: 0.58 }
        ];
        notes.forEach(note => {
          const oscillator = audio.createOscillator();
          const gain = audio.createGain();
          const start = audio.currentTime + note.at;
          oscillator.type = "sine";
          oscillator.frequency.setValueAtTime(note.frequency, start);
          gain.gain.setValueAtTime(0.0001, start);
          gain.gain.exponentialRampToValueAtTime(0.035, start + 0.025);
          gain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration);
          oscillator.connect(gain);
          gain.connect(audio.destination);
          oscillator.start(start);
          oscillator.stop(start + note.duration + 0.03);
        });
        window.setTimeout(() => { void audio.close(); }, 1700);
      }).catch(() => { void audio.close(); });
    } catch (error) {
      console.info("Campanitas navideñas no disponibles", error);
    }
  }

  function playUiTapSound(kind: "tap" | "seat" = "tap") {
    if (!soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const audio = new AudioCtx();
      void audio.resume();
      const now = audio.currentTime;
      const playTone = (frequency: number, start: number, duration: number, volume: number, type: OscillatorType = "sine") => {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        oscillator.type = type;
        oscillator.frequency.setValueAtTime(frequency, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(volume, start + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        oscillator.connect(gain); gain.connect(audio.destination);
        oscillator.start(start); oscillator.stop(start + duration + 0.02);
      };
      const isChristmas = getSeasonalTheme(new Date()) === "christmas";
      if (kind === "seat") {
        // En Navidad, los toques usan campanitas más cálidas y discretas.
        playTone(isChristmas ? 783.99 : 659.25, now, 0.22, isChristmas ? 0.032 : 0.045, "sine");
        playTone(isChristmas ? 987.77 : 830.61, now + 0.065, 0.25, isChristmas ? 0.027 : 0.038, "sine");
        playTone(isChristmas ? 1174.66 : 987.77, now + 0.13, 0.34, isChristmas ? 0.023 : 0.032, "sine");
        playTone(isChristmas ? 2349.32 : 1975.53, now + 0.13, 0.16, 0.007, "triangle");
      } else {
        // Clic musical discreto; en Navidad tiene un brillo de campanita.
        playTone(isChristmas ? 659.25 : 587.33, now, 0.11, 0.02, "sine");
        playTone(isChristmas ? 880 : 783.99, now + 0.045, 0.13, 0.015, "sine");
      }
      window.setTimeout(() => { void audio.close(); }, 700);
    } catch (error) { console.info("Sonido de interfaz no disponible", error); }
  }

  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    const setupForegroundMessages = async () => {
      try {
        if (!(await isSupported())) return;
        const messaging = getMessaging(firebaseApp);
        const stop = onMessage(messaging, payload => {
          const data = payload.data || {};
          const title = data.title || "Transportes Niquin";
          const body = data.body || "Tienes una actualización sobre tu viaje.";
          // Sonido de timbre y anuncio hablado cuando la página está visible.
          playDepartureNoticeSound();
          speakPassengerNotice(`${title}: ${body}`);
          void navigator.serviceWorker.ready.then(registration => registration.showNotification(
            title,
            { body, icon: `${import.meta.env.BASE_URL}niquin-icon.svg`, tag: "niquin-viaje-" + Date.now(), silent: false, vibrate: [250], data: { url: window.location.href } } as NotificationOptions & { vibrate: number[] }
          ));
        });
        if (cancelled) stop(); else unsubscribe = stop;
      } catch (error) {
        console.info("Notificaciones web en primer plano no disponibles", error);
      }
    };
    void setupForegroundMessages();
    return () => { cancelled = true; unsubscribe?.(); };
  }, []);

  // Las voces se precargan al abrir la app para que el anuncio salga al tocar, sin consultas previas.
  const passengerNativeVoiceRef = useRef<{ lang: string; index: number } | null>(null);
  const passengerWebVoiceRef = useRef<SpeechSynthesisVoice | null>(null);

  useEffect(() => {
    const femaleNames = /helena|monica|mónica|paulina|luc[ií]a|laura|sabina|sofia|sofía|elena|carmen|isabel|valentina|zira|female|femenina/i;
    if (Capacitor.isNativePlatform()) {
      void TextToSpeech.getSupportedVoices().then(({ voices }) => {
        const spanishVoices = voices.filter(voice => /^es([_-]|$)/i.test(voice.lang));
        const selected = spanishVoices.find(voice => femaleNames.test(voice.name))
          || spanishVoices.find(voice => voice.default) || spanishVoices[0];
        if (selected) passengerNativeVoiceRef.current = { lang: selected.lang, index: voices.indexOf(selected) };
      }).catch(error => console.info("No se pudieron precargar las voces", error));
      return;
    }
    if (!("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    const cacheVoices = () => {
      const spanishVoices = synth.getVoices().filter(voice => /^es([_-]|$)/i.test(voice.lang));
      passengerWebVoiceRef.current = spanishVoices.find(voice => femaleNames.test(voice.name))
        || spanishVoices.find(voice => /natural|online|neural|google/i.test(voice.name))
        || spanishVoices[0] || null;
    };
    cacheVoices();
    synth.addEventListener("voiceschanged", cacheVoices);
    return () => synth.removeEventListener("voiceschanged", cacheVoices);
  }, []);

  function speakPassengerNotice(message: string) {
    if (!soundEnabled) return;
    try {
      if (Capacitor.isNativePlatform()) {
        const voice = passengerNativeVoiceRef.current;
        // speak() se dispara directamente; Android reemplaza el anuncio anterior sin esperar stop().
        void TextToSpeech.speak({
          text: message,
          lang: voice?.lang || "es-PE",
          ...(voice ? { voice: voice.index } : {}),
          rate: 0.94,
          pitch: 1.10,
          volume: 0.92
        }).catch(error => console.info("Voz de pasajero no disponible", error));
        return;
      }
      if (!("speechSynthesis" in window)) return;
      const synth = window.speechSynthesis;
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(message);
      const selected = passengerWebVoiceRef.current;
      utterance.voice = selected || null;
      utterance.lang = selected?.lang || "es-PE";
      utterance.rate = 0.94;
      utterance.pitch = 1.10;
      utterance.volume = 0.92;
      synth.speak(utterance);
    } catch (error) {
      console.info("Voz de pasajero no disponible", error);
    }
  }

  useEffect(() => {
    if (WEB_PASSENGER_ONLY || !Capacitor.isNativePlatform()) {
      setAdminDeviceRegistrationRequired(false);
      setAdminDeviceRegistrationChecked(true);
      return;
    }
    if (authUser?.uid !== ADMIN_UID) {
      setAdminDeviceRegistrationRequired(false);
      setAdminDeviceRegistrationChecked(true);
      return;
    }
    let active = true;
    setAdminDeviceRegistrationChecked(false);
    const installationId = getAdminInstallationId();
    void (async () => {
      try {
        const currentDevice = await getDoc(doc(db, "adminDevices", installationId));
        let registeredDevice = currentDevice.exists()
          && currentDevice.data().uid === ADMIN_UID
          && typeof currentDevice.data().token === "string"
          && currentDevice.data().token.length > 20
          ? currentDevice
          : null;

        // Si Android/WebView renovó o perdió el ID local, recuperar la ficha
        // anterior solo cuando existe una única ficha registrada para este administrador.
        if (!registeredDevice) {
          const devices = await getDocs(query(collection(db, "adminDevices"), where("uid", "==", ADMIN_UID)));
          const validDevices = devices.docs.filter(item =>
            typeof item.data().token === "string" && item.data().token.length > 20
          );
          if (validDevices.length > 0) {
            // Este proyecto usa una sola instalación administradora autorizada.
            // Reutiliza la ficha ya registrada más recientemente; nunca crea otra.
            validDevices.sort((left, right) => {
              const leftTime = left.data().lastSeenAt?.toMillis?.() || left.data().updatedAt?.toMillis?.() || 0;
              const rightTime = right.data().lastSeenAt?.toMillis?.() || right.data().updatedAt?.toMillis?.() || 0;
              return rightTime - leftTime;
            });
            registeredDevice = validDevices[0];
            window.localStorage.setItem("niquin-admin-installation-id-v1", registeredDevice.id);
          }
        }

        if (!active) return;
        const hasSavedToken = Boolean(registeredDevice);
        setAdminDeviceRegistrationRequired(!hasSavedToken);
        setAdminDeviceRegistrationChecked(true);
        setAdminDeviceRegistrationStatus(hasSavedToken ? "" : "Este teléfono todavía no figura registrado. Regístralo una sola vez para activar las notificaciones.");
      } catch (error) {
        if (!active) return;
        const detail = error instanceof Error ? error.message : String(error);
        setAdminDeviceRegistrationRequired(true);
        setAdminDeviceRegistrationChecked(true);
        setAdminDeviceRegistrationStatus("No se pudo comprobar el registro de este teléfono: " + detail);
      }
    })().catch(error => {
      if (!active) return;
      const detail = error instanceof Error ? error.message : String(error);
      setAdminDeviceRegistrationRequired(true);
      setAdminDeviceRegistrationChecked(true);
      setAdminDeviceRegistrationStatus("No se pudo comprobar el registro de este teléfono: " + detail);
    });
    return () => { active = false; };
  }, [authUser]);

  useEffect(() => {
    if (WEB_PASSENGER_ONLY || !Capacitor.isNativePlatform() || authUser?.uid !== ADMIN_UID || !adminDeviceRegistrationChecked || adminDeviceRegistrationRequired) return;

    let active = true;
    const listeners: Array<{ remove: () => Promise<void> }> = [];
    const setupPush = async () => {
      try {
        // Instalar primero los listeners de FCM. La escritura auxiliar de Firestore
        // no debe impedir que Android registre el token si la red/reglas fallan.
        const installationId = getAdminInstallationId();
        listeners.push(await PushNotifications.addListener("registration", async token => {
          if (!active || auth.currentUser?.uid !== ADMIN_UID || !token.value) return;
          try {
            // Cada instalación Android conserva su propio documento; nunca se usa el token como ID.
            const installationId = getAdminInstallationId();
            await setDoc(doc(db, "adminDevices", installationId), {
              uid: ADMIN_UID,
              deviceId: installationId,
              token: token.value,
              platform: Capacitor.getPlatform(),
              tokenUpdatedAt: serverTimestamp(),
              lastSeenAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            }, { merge: true });

            // Conserva todos los registros históricos de adminDevices.
            // No borrar fichas antiguas: pueden servir para auditoría o recuperación.
            console.info("Dispositivo administrador registrado para push", installationId.slice(0, 8));
          } catch (error) {
            console.error("No se pudo guardar el dispositivo administrador para notificaciones", error);
          }
        }));
        listeners.push(await PushNotifications.addListener("registrationError", error => {
          console.error("Error al registrar notificaciones push", error);
        }));
        listeners.push(await PushNotifications.addListener("pushNotificationReceived", notification => {
          const message = notification.body || "Tienes una nueva reserva";
          setNewReservationAlert({ passenger: message, seat: "", route: "", date: "" });
          setReservationNoticeCount(count => count + 1);
          // El servicio nativo reproduce una sola vez el claxon y el anuncio,
          // tanto en primer plano como en segundo plano. Aquí solo actualizamos la interfaz.
        }));

        // Registrar datos básicos del equipo sin bloquear el registro FCM.
        // El listener registration guardará el token real apenas Firebase lo entregue.
        try {
          await setDoc(doc(db, "adminDevices", installationId), {
            uid: ADMIN_UID,
            deviceId: installationId,
            platform: Capacitor.getPlatform(),
            lastLoginAt: serverTimestamp(),
            lastSeenAt: serverTimestamp(),
            updatedAt: serverTimestamp()
          }, { merge: true });
        } catch (error) {
          console.warn("No se pudo actualizar la ficha del dispositivo; se continuará con el registro FCM", error);
        }

        // El canal Android lo crea el servicio nativo con el MP3 y el patrón de vibración.
        const permission = await PushNotifications.checkPermissions();
        const result = permission.receive === "granted"
          ? permission
          : await PushNotifications.requestPermissions();
        if (active && result.receive === "granted") await PushNotifications.register();
      } catch (error) {
        console.error("No se pudieron activar las notificaciones push", error);
      }
    };
    void setupPush();
    return () => {
      active = false;
      listeners.forEach(listener => { void listener.remove(); });
    };
  }, [authUser, adminDeviceRegistrationChecked, adminDeviceRegistrationRequired]);

  useEffect(() => {
    if (WEB_PASSENGER_ONLY) {
      setAuthReady(true);
      setAuthUser(null);
      setAdminOpen(false);
      setLoginOpen(false);
      return;
    }
    return onAuthStateChanged(auth, user => {
      setAuthUser(user);
      setAuthReady(true);
      if (user?.uid === ADMIN_UID) {
        setAdminOpen(true);
        setLoginOpen(false);
      } else {
        setAdminOpen(false);
      }
    });
  }, []);
  const [fares, setFares] = useState<FareMap>(() => {
    try { return { ...initialFares, ...JSON.parse(localStorage.getItem("rutas-fares") || "{}") }; }
    catch { return initialFares; }
  });

  useEffect(() => {
    const unsubscribe = onSnapshot(collection(db, "fares"), snapshot => {
      if (snapshot.empty) return;
      const sharedFares: FareMap = { ...initialFares };
      snapshot.docs.forEach(item => {
        const data = item.data();
        if (typeof data.origin === "string" && typeof data.destination === "string" && typeof data.amount === "number") {
          sharedFares[`${data.origin}|${data.destination}`] = String(data.amount);
        }
      });
      setFares(sharedFares);
      localStorage.setItem("rutas-fares", JSON.stringify(sharedFares));
    }, () => setFareMessage("No se pudieron sincronizar las tarifas. Se muestran los últimos precios guardados en este dispositivo."));
    return unsubscribe;
  }, []);
  useEffect(() => {
    // Horarios compartidos: los cambios del administrador llegan en tiempo real a web y APK.
    return onSnapshot(doc(db, "fares", "reservationSchedule"), snapshot => {
      if (!snapshot.exists()) return;
      const data = snapshot.data();
      setReservationSchedule(current => ({
        idaCloseTime: typeof data.idaCloseTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(data.idaCloseTime) ? data.idaCloseTime : current.idaCloseTime,
        returnOpenTime: typeof data.returnOpenTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(data.returnOpenTime) ? data.returnOpenTime : current.returnOpenTime,
        returnCloseTime: typeof data.returnCloseTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(data.returnCloseTime) ? data.returnCloseTime : current.returnCloseTime
      }));
    }, error => console.error("No se pudo sincronizar el horario de reservas", error));
  }, []);

  useEffect(() => {
    const verseTimer = window.setInterval(() => setScriptureIndex(index => (index + 1) % welcomeVerses.length), 5200);
    return () => window.clearInterval(verseTimer);
  }, []);

  useEffect(() => {
    const clock = window.setInterval(() => setClockNow(new Date()), 1000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    // Todos los dispositivos escuchan las salidas publicadas en tiempo real.
    // La PWA consulta solo salidas activas para cumplir las reglas públicas.
    const departuresQuery = authUser?.uid === ADMIN_UID
      ? collection(db, "departures")
      : query(collection(db, "departures"), where("active", "==", true));
    return onSnapshot(departuresQuery, { includeMetadataChanges: true }, snapshot => {
      const nextDepartures = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
      // Una caché vacía al abrir la app no debe borrar las fechas ya conocidas.
      if (snapshot.metadata.fromCache && snapshot.empty) return;
      setDepartures(nextDepartures);
      if (!snapshot.metadata.fromCache) {
        try { localStorage.setItem("niquin-departures-cache-v1", JSON.stringify(nextDepartures)); } catch {}
      }
    }, error => {
      console.error("No se pudieron sincronizar las salidas:", error);
      setBookingMessage("No se pudo sincronizar con Firebase. Se conserva la última información disponible; revisa tu conexión.");
    });
  }, [authUser]);

  useEffect(() => {
    // Mantener la última disponibilidad conocida mientras Firestore sincroniza.
    return onSnapshot(collection(db, "seatLocks"), { includeMetadataChanges: true }, snapshot => {
      const next: Record<string, any> = {};
      snapshot.docs.forEach(item => { next[item.id] = item.data(); });
      // Nunca reemplazar la última disponibilidad guardada por una lectura local/cache
      // que puede estar vacía o incompleta. Solo la respuesta del servidor es autoritativa.
      if (!snapshot.metadata.fromCache) {
        // En la PWA, una colección vacía no debe borrar la última disponibilidad
        // conocida: las reservas originales están protegidas para lectura pública
        // y el APK administrador es quien puede reconstruir sus bloqueos.
        if (WEB_PASSENGER_ONLY && snapshot.empty) {
          try {
            const cached = JSON.parse(localStorage.getItem("niquin-seat-locks-cache-v1") || "{}");
            if (cached && typeof cached === "object" && Object.keys(cached).length) {
              setSeatLocks(cached);
            }
          } catch {}
          // No permitir nuevas separaciones hasta que el servidor confirme los bloqueos.
          setSeatLocksReady(false);
          setBookingMessage("Estamos recuperando la disponibilidad de los asientos. No se borraron tus reservas; espera la sincronización.");
          return;
        }
        setSeatLocks(next);
        try { localStorage.setItem("niquin-seat-locks-cache-v1", JSON.stringify(next)); } catch {}
        setSeatLocksReady(true);
      }
    }, error => {
      console.error("No se pudo sincronizar la disponibilidad de asientos:", error);
      setBookingMessage("Conexión inestable. Mostramos la última disponibilidad guardada y seguiremos actualizando los asientos.");
    });
  }, []);

  useEffect(() => {
    if (!authReady) return;
    if (authUser?.uid !== ADMIN_UID) {
      setAdminReservations([]);
      setReservationLoadError("");
      return;
    }
    // Remove passenger names left in older public seat-lock documents.
    getDocs(collection(db, "seatLocks")).then(snapshot => Promise.all(
      snapshot.docs.filter(item => Object.prototype.hasOwnProperty.call(item.data(), "passenger"))
        .map(item => updateDoc(doc(db, "seatLocks", item.id), { passenger: deleteField() }))
    )).catch(() => {});
    // Respaldo local privado del administrador: permite mostrar las últimas reservas
    // ya sincronizadas si Firebase devuelve temporalmente una colección vacía o falla.
    // Este respaldo nunca se escribe de vuelta a Firebase ni modifica caja.
    const adminReservationsCacheKey = "niquin-admin-reservations-cache-v1";
    try {
      const cachedReservations = JSON.parse(localStorage.getItem(adminReservationsCacheKey) || "[]");
      if (Array.isArray(cachedReservations) && cachedReservations.length) {
        setAdminReservations(current => current.length ? current : cachedReservations);
      }
    } catch {}
    firstReservationSnapshot.current = true;
    const stopReservations = onSnapshot(collection(db, "reservations"), { includeMetadataChanges: true }, snapshot => {
      const nextReservations = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
      // Una respuesta vacía del servidor no debe borrar la última lista conocida.
      // Se conserva el respaldo local para revisión; no se recrean ni se duplican reservas.
      if (!snapshot.metadata.fromCache && snapshot.empty) {
        try {
          const cachedReservations = JSON.parse(localStorage.getItem(adminReservationsCacheKey) || "[]");
          if (Array.isArray(cachedReservations) && cachedReservations.length) {
            setAdminReservations(cachedReservations);
            setReservationLoadError("Firebase respondió sin reservas. Se muestra una copia local de las últimas reservas sincronizadas; no se ha modificado la caja. Verifica el proyecto y la sesión antes de realizar cambios.");
            return;
          }
        } catch {}
      }
      if (firstReservationSnapshot.current) {
        firstReservationSnapshot.current = false;
      } else {
        const added = snapshot.docChanges().filter(change => change.type === "added")
          .map(change => ({ id: change.doc.id, ...change.doc.data() }));
        if (added.length) {
          const latest = added.sort((a: any, b: any) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))[0];
          setNewReservationAlert(latest);
          setReservationNoticeCount(count => count + added.length);
          // El servicio nativo gestiona el sonido y la voz del aviso push;
          // evitamos duplicar el claxon desde el listener de Firestore.
        }
      }
      if (!(snapshot.metadata.fromCache && snapshot.empty)) {
        setAdminReservations(nextReservations);
      }
      if (!snapshot.metadata.fromCache && !snapshot.empty) {
        try { localStorage.setItem(adminReservationsCacheKey, JSON.stringify(nextReservations)); } catch {}
      }
      if (!snapshot.metadata.fromCache && !snapshot.empty) {
        setReservationLoadError("");
        // Reconstruir únicamente los bloqueos que falten usando reservas originales.
        // Solo corre en la sesión del administrador; nunca sobrescribe bloqueos existentes.
        void (async () => {
          try {
            const locksSnapshot = await getDocs(collection(db, "seatLocks"));
            const existingLockIds = new Set(locksSnapshot.docs.map(lock => lock.id));
            const missing = nextReservations.filter((item: any) =>
              item.status !== "cancelled" &&
              typeof item.date === "string" &&
              typeof item.origin === "string" &&
              typeof item.destination === "string" &&
              Number.isInteger(Number(item.seat)) &&
              Number(item.seat) >= 1 && Number(item.seat) <= 15
            ).map((item: any) => {
              const lockId = item.lockId || `${journeyLockPrefix(item.origin, item.destination, item.date)}-seat-${Number(item.seat)}`;
              return { item, lockId };
            }).filter(({ lockId }: any) => !existingLockIds.has(lockId));
            for (let offset = 0; offset < missing.length; offset += 400) {
              const batch = writeBatch(db);
              missing.slice(offset, offset + 400).forEach(({ item, lockId }: any) => {
                batch.set(doc(db, "seatLocks", lockId), {
                  route: item.route || `${item.origin} → ${item.destination}`,
                  origin: item.origin, destination: item.destination, date: item.date,
                  seat: Number(item.seat),
                  status: item.status === "confirmed" ? "confirmed" : "reserved_unpaid",
                  reservationId: item.id, createdAt: item.createdAt || serverTimestamp()
                });
              });
              await batch.commit();
            }
            if (missing.length) console.info(`Se restauraron ${missing.length} bloqueos de asientos desde reservas existentes.`);
          } catch (error) {
            console.error("No se pudieron reconstruir los bloqueos de asientos:", error);
          }
        })();
      }
    }, error => {
      console.error("No se pudieron cargar las reservas del administrador:", error);
      setReservationLoadError("No se pudieron cargar las reservas desde Firebase. Comprueba la conexión y la sesión de administrador; los datos no se han eliminado.");
    });
    const stopCash = onSnapshot(collection(db, "cashMovements"), snapshot => setCashMovements(snapshot.docs.map(item => ({ id: item.id, ...item.data() })).sort((a: any,b: any) => (b.date || "").localeCompare(a.date || ""))));
    const stopClosures = onSnapshot(collection(db, "cashClosures"), snapshot => setCashClosures(snapshot.docs.map(item => ({ id: item.id, ...item.data() })).sort((a: any,b: any) => (b.date || "").localeCompare(a.date || ""))));
    const stopMessages = onSnapshot(collection(db, "contactMessages"), snapshot => {
      setAdminMessages(snapshot.docs.map(item => ({ id: item.id, ...item.data() } as any)).sort((a: any,b: any) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0)));
    });
    return () => { stopReservations(); stopMessages(); stopCash(); stopClosures(); };
  }, [authUser, authReady]);

  const currentFare = fares[`${origin}|${destination}`];
  const limaNow = getLimaDateTime(clockNow);
  // El mapa avanza segundo a segundo según el reloj de Perú (sin GPS del celular).
  const routeClockSeconds = Number(limaNow.time.slice(0, 2)) * 3600 + Number(limaNow.time.slice(3, 5)) * 60 + Number(limaNow.time.slice(6, 8));
  const idaStartSeconds = 3 * 3600 + 30 * 60;
  const idaEndSeconds = 6 * 3600;
  const retornoStartSeconds = 13 * 3600;
  const retornoEndSeconds = 15 * 3600 + 30 * 60;
  const combiIsReturning = routeClockSeconds >= retornoStartSeconds && routeClockSeconds < retornoEndSeconds;
  const combiMapStatus: "IDA" | "RETORNO" | "ESTACIONADA" = routeClockSeconds >= idaStartSeconds && routeClockSeconds < idaEndSeconds
    ? "IDA"
    : routeClockSeconds >= retornoStartSeconds && routeClockSeconds < retornoEndSeconds
      ? "RETORNO"
      : "ESTACIONADA";
  const combiProgress = routeClockSeconds < idaStartSeconds
    ? 0
    : routeClockSeconds < idaEndSeconds
      ? ((routeClockSeconds - idaStartSeconds) / (idaEndSeconds - idaStartSeconds)) * 100
      : routeClockSeconds < retornoStartSeconds
        ? 100
        : routeClockSeconds < retornoEndSeconds
          ? 100 - ((routeClockSeconds - retornoStartSeconds) / (retornoEndSeconds - retornoStartSeconds)) * 100
          : 0;
  const combiTrackY = 69 - Math.sin((combiProgress / 100) * Math.PI) * 44;
  // Todas las reservas del día permanecen en la lista principal hasta las 4:00 p. m.
  // Después pasan al historial; nunca se eliminan de Firestore por este cambio.
  const isPastReservation = (item: any) => {
    if (!item.date) return false;
    return item.date < limaNow.date ||
      (item.date === limaNow.date && limaNow.time >= "16:00");
  };
  const isCompletedReservation = (item: any) => item.boardingStatus === "boarded" && item.paymentStatus === "paid";
  const activeReservations = adminReservations.filter(item => !isPastReservation(item) && !isCompletedReservation(item));
  const expiredReservations = adminReservations.filter(item => isPastReservation(item) && !isCompletedReservation(item));
  const completedReservations = adminReservations.filter(isCompletedReservation);
  const routeDepartures = departures.filter(item => item.active === true &&
    item.date &&
    ((direction === "ida" && item.origin === "Turushmalca" && item.destination === "Huamachuco") ||
     (direction === "vuelta" && item.origin === "Huamachuco" && item.destination === "Turushmalca"))
  ).sort((a,b) => a.date.localeCompare(b.date));
  const isReservationWindowOpen = (departureDateValue: string, now = limaNow, reservationDirection: Direction = direction) => {
    if (reservationDirection === "ida") {
      const [year, month, day] = now.date.split("-").map(Number);
      const tomorrow = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
      // Ida: disponible desde el día anterior y hasta antes de las 5:00 a. m. del día de salida.
      return departureDateValue === tomorrow || (departureDateValue === now.date && now.time < reservationSchedule.idaCloseTime);
    }
    // Retorno: solo el mismo día publicado, entre las 5:00 a. m. y las 3:30 p. m.
    return departureDateValue === now.date && now.time >= reservationSchedule.returnOpenTime && now.time <= reservationSchedule.returnCloseTime;
  };
  const hasIdaReservations = departures.some(item =>
    item.active === true &&
    routePairs.some(route => route.direction === "Ida" && route.origin === item.origin && route.destination === item.destination) &&
    isReservationWindowOpen(item.date, limaNow, "ida")
  );
  const hasReturnReservations = departures.some(item =>
    item.active === true &&
    routePairs.some(route => route.direction === "Retorno" && route.origin === item.origin && route.destination === item.destination) &&
    isReservationWindowOpen(item.date, limaNow, "vuelta")
  );
  // Si coinciden una ida para mañana y un retorno para hoy, se prioriza el retorno
  // durante su horario para que solo haya una modalidad visible a la vez.
  const showIdaOption = RESERVATION_TEST_MODE
    ? departures.some(item => item.active === true && routePairs.some(route => route.direction === "Ida" && route.origin === item.origin && route.destination === item.destination))
    : hasIdaReservations && !hasReturnReservations;
  const showReturnOption = RESERVATION_TEST_MODE
    ? departures.some(item => item.active === true && routePairs.some(route => route.direction === "Retorno" && route.origin === item.origin && route.destination === item.destination))
    : hasReturnReservations;
  const availableDepartures = routeDepartures.filter(item => RESERVATION_TEST_MODE || isReservationWindowOpen(item.date));
  const nextPublishedDeparture = routeDepartures.find(item => item.date >= limaNow.date);
  const selectedDeparture = availableDepartures.find(item => item.date === date) || availableDepartures[0];
  const bookingDate = selectedDeparture?.date || date;
  const tripKey = journeyLockPrefix(origin, destination, bookingDate);

  const routeOptions = useMemo(() => direction === "ida" ? stops : ["Huamachuco"], [direction]);
  const destinationOptions = useMemo(() => direction === "ida" ? ["Huamachuco"] : stops, [direction]);

  useEffect(() => {
    if (showReturnOption && direction !== "vuelta") {
      setDirection("vuelta");
      setOrigin("Huamachuco");
      setDestination("Turushmalca");
    } else if (showIdaOption && direction !== "ida") {
      setDirection("ida");
      setOrigin("Turushmalca");
      setDestination("Huamachuco");
    }
    const automaticDate = availableDepartures[0]?.date || "";
    if (date !== automaticDate) {
      // La sincronización automática de fecha/modalidad no debe borrar
      // una selección recién realizada. Los cambios manuales ya limpian
      // el asiento desde changeDirection y los controles de ruta.
      setDate(automaticDate);
    }
  }, [availableDepartures.map(item => item.id).join("|"), limaNow.date, limaNow.time, direction, showIdaOption, showReturnOption]);

  function changeDirection(next: Direction) {
    setDirection(next);
    setOrigin(next === "ida" ? "Turushmalca" : "Huamachuco");
    setDestination(next === "ida" ? "Huamachuco" : "Turushmalca");
    setSelectedSeats([]);
    setBookingStep("seats");
    playUiTapSound(); playDepartureNoticeSound();
    void speakPassengerNotice(next === "ida"
      ? "Has elegido la ruta de ida. Salimos desde Turushmalca hacia Huamachuco."
      : "Has elegido la ruta de retorno. Salimos desde Huamachuco hacia Turushmalca.");
  }

  async function loginWithEmail(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setAuthError("");
    try {
      const credential = await signInWithEmailAndPassword(auth, adminEmail.trim(), adminPassword);
      if (credential.user.uid !== ADMIN_UID) {
        await signOut(auth);
        setAuthError("Esta cuenta no está autorizada para administrar.");
        return;
      }
      setLoginOpen(false);
      setAdminOpen(true);
      setAdminPassword("");
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "auth/user-not-found" || code === "auth/invalid-credential" || code === "auth/wrong-password") {
        setAuthError("Correo o contraseña incorrectos. Verifica que uses la cuenta creada en Firebase Authentication.");
      } else if (code === "auth/too-many-requests") {
        setAuthError("Firebase bloqueó temporalmente los intentos. Espera unos minutos y vuelve a probar.");
      } else if (code === "auth/network-request-failed") {
        setAuthError("No hay conexión estable. Comprueba Internet e inténtalo otra vez.");
      } else if (code === "auth/operation-not-allowed") {
        setAuthError("Firebase tiene deshabilitado el acceso por correo y contraseña. Actívalo en Authentication > Métodos de acceso > Correo electrónico/Contraseña.");
      } else if (code === "auth/invalid-api-key" || code === "auth/api-key-not-valid") {
        setAuthError("La clave web de Firebase no es válida para este proyecto. Hay que revisar la configuración de la aplicación web.");
      } else if (code === "auth/user-disabled") {
        setAuthError("Esta cuenta está deshabilitada en Firebase Authentication. Actívala desde la lista de usuarios.");
      } else if (code === "auth/invalid-email") {
        setAuthError("El formato del correo electrónico no es válido. Revísalo e inténtalo otra vez.");
      } else {
        setAuthError(`Firebase rechazó el inicio de sesión (código: ${code || "desconocido"}). Revisa Authentication y vuelve a intentar.`);
      }
    }
  }

  async function loginWithGoogle() {
    setAuthError("");
    try {
      const credential = await signInWithPopup(auth, googleProvider);
      if (credential.user.uid !== ADMIN_UID) {
        await signOut(auth);
        setAuthError("Esta cuenta de Google no está autorizada para administrar.");
        return;
      }
      setLoginOpen(false);
      setAdminOpen(true);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "auth/unauthorized-domain") {
        setAuthError("Este dominio todavía no está autorizado en Firebase Authentication. Para entrar desde la APK, utiliza correo y contraseña.");
      } else if (code === "auth/popup-blocked" || code === "auth/operation-not-supported-in-this-environment") {
        setAuthError("El acceso emergente de Google no está disponible en este dispositivo. Ingresa con correo y contraseña.");
      } else {
        setAuthError("No se pudo iniciar sesión con Google. Comprueba que Google esté habilitado en Firebase Authentication.");
      }
    }
  }

  async function logoutAdmin() {
    await signOut(auth);
    setAdminOpen(false);
    setLoginOpen(false);
  }

  async function saveReservationSchedule() {
    const validTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
    if (!validTime(reservationSchedule.idaCloseTime) || !validTime(reservationSchedule.returnOpenTime) || !validTime(reservationSchedule.returnCloseTime) || reservationSchedule.returnOpenTime >= reservationSchedule.returnCloseTime) {
      setScheduleMessage("Revisa los horarios: usa horas válidas y el retorno debe abrir antes de cerrar.");
      return;
    }
    setScheduleSaving(true);
    setScheduleMessage("");
    try {
      await setDoc(doc(db, "fares", "reservationSchedule"), { ...reservationSchedule, updatedAt: serverTimestamp() });
      setScheduleMessage("Horario guardado. La web y las APK conectadas lo reciben automáticamente.");
    } catch {
      setScheduleMessage("No se pudo guardar. Verifica que hayas iniciado sesión como administrador.");
    } finally {
      setScheduleSaving(false);
    }
  }

  async function saveFares() {
    setFareSaving(true);
    setFareMessage("");
    try {
      await Promise.all(routePairs.map(route => {
        const amount = Number(fares[route.key] || 0);
        return setDoc(doc(db, "fares", route.key.replaceAll("|", "-").toLowerCase()), {
          origin: route.origin,
          destination: route.destination,
          direction: route.direction,
          amount,
          updatedAt: serverTimestamp()
        });
      }));
      localStorage.setItem("rutas-fares", JSON.stringify(fares));
      setFareMessage("Tarifas guardadas y sincronizadas. Los pasajeros verán los precios actualizados al abrir la aplicación.");
    } catch {
      setFareMessage("No se pudieron guardar las tarifas. Verifica que hayas iniciado sesión como administrador y vuelve a intentarlo.");
    } finally {
      setFareSaving(false);
    }
  }

  async function saveDeparture() {
    if (!departureDate) { setDepartureMessage("Selecciona la fecha de salida."); return; }
    const [departureOrigin, departureDestination] = departureRoute.split("|");
    const isReturn = departureOrigin === "Huamachuco";
    const journeyOrigin = isReturn ? "Huamachuco" : "Turushmalca";
    const journeyDestination = isReturn ? "Turushmalca" : "Huamachuco";
    const id = journeyDepartureId(journeyOrigin, journeyDestination, departureDate);
    setDepartureSaving(true); setDepartureMessage("");
    try {
      await setDoc(doc(db, "departures", id), { origin: journeyOrigin, destination: journeyDestination, route: `${journeyOrigin} → ${journeyDestination}`, date: departureDate, time: isReturn ? "13:00" : "03:30", active: true, stops: isReturn ? ["Huamachuco", ...[...stops].reverse()] : [...stops, "Huamachuco"], updatedAt: serverTimestamp() });
      setDepartureMessage(isReturn
        ? "Retorno publicado. Huamachuco, San Juan, Mullate, Llanten y Turushmalca comparten los mismos 15 asientos."
        : "Ida publicada. Turushmalca, Llanten, Mullate y San Juan hacia Huamachuco comparten los mismos 15 asientos.");
      setDepartureDate("");
    } catch (error) { setDepartureMessage(`No se pudo publicar la salida: ${(error as {code?:string}).code || "error"}.`); }
    finally { setDepartureSaving(false); }
  }

  async function removeDeparture(item: any) {
    if (!window.confirm(`¿Desactivar la salida del ${item.date}?`)) return;
    try { await updateDoc(doc(db, "departures", item.id), { active: false, updatedAt: serverTimestamp() }); }
    catch { alert("No se pudo desactivar la salida."); }
  }

  async function lookupMyTrip() {
    const search = myTripSearch.trim();
    const phoneDigits = search.replace(/\D/g, "");
    const isPhone = /^[+\d\s().-]+$/.test(search) && phoneDigits.length >= 6;
    if (!search || (!isPhone && search.split(/\s+/).length < 2)) {
      setMyTripError("Escribe tu nombre completo tal como lo registraste o tu número completo de celular.");
      setMyTripReservations([]); return;
    }
    const workerUrl = import.meta.env.VITE_NOTIFICATION_WORKER_URL;
    if (!workerUrl) { setMyTripError("La consulta de viajes no está disponible por el momento."); return; }
    setMyTripLoading(true); setMyTripError(""); setMyTripReservations([]);
    try {
      const response = await fetch(workerUrl, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "lookupReservations", ...(isPhone ? { phone: phoneDigits } : { passenger: search }) })
      });
      const result = await response.json();
      if (!response.ok || !Array.isArray(result.reservations)) throw new Error(result.error || "No encontramos reservas con esos datos.");
      if (!result.reservations.length) throw new Error("No encontramos reservas. Verifica tu nombre completo o celular completo.");
      setMyTripReservations(result.reservations);
    } catch (error) { setMyTripError(error instanceof Error ? error.message : "No se pudo consultar tu viaje. Intenta nuevamente."); }
    finally { setMyTripLoading(false); }
  }


  async function enablePassengerPush() {
    const confirmedTrip = bookingTickets[0];
    const passengerPhone = confirmedTrip?.phone || phone.trim();
    const tripOrigin = confirmedTrip?.origin || origin;
    const tripDestination = confirmedTrip?.destination || destination;
    const tripDate = confirmedTrip?.date || bookingDate;
    if (!passengerPhone || !tripDate || !confirmedTrip) {
      setPassengerPushStatus("Primero confirma tu reserva para activar los avisos de ese viaje.");
      return false;
    }
    const nativePassenger = Capacitor.isNativePlatform() && import.meta.env.VITE_NATIVE_PASSENGER_APP === "true";
    if (!nativePassenger && (!("Notification" in window) || !("serviceWorker" in navigator))) {
      setPassengerPushStatus("Este navegador no admite notificaciones web. Puedes seguir reservando normalmente.");
      return false;
    }
    const workerUrl = import.meta.env.VITE_NOTIFICATION_WORKER_URL;
    if (!workerUrl) {
      setPassengerPushStatus("Los avisos todavía no están configurados. Intenta más tarde.");
      return false;
    }
    setPassengerPushSaving(true);
    setPassengerPushStatus("");
    try {
      const installationId = getPassengerInstallationId();
      let token = "";
      if (nativePassenger) {
        const permission = await PushNotifications.checkPermissions();
        const result = permission.receive === "granted" ? permission : await PushNotifications.requestPermissions();
        if (result.receive !== "granted") throw new Error("Debes permitir las notificaciones para recibir avisos de llegada.");
        token = await new Promise<string>(async (resolve, reject) => {
          let settled = false;
          let registrationListener: { remove: () => Promise<void> } | undefined;
          let errorListener: { remove: () => Promise<void> } | undefined;
          registrationListener = await PushNotifications.addListener("registration", async registered => {
            if (settled) return;
            settled = true;
            await registrationListener?.remove();
            await errorListener?.remove();
            resolve(registered.value);
          });
          errorListener = await PushNotifications.addListener("registrationError", async error => {
            if (settled) return;
            settled = true;
            await registrationListener?.remove();
            await errorListener?.remove();
            reject(new Error("No se pudo registrar el celular en Firebase: " + JSON.stringify(error)));
          });
          try {
            await PushNotifications.register();
            window.setTimeout(async () => {
              if (settled) return;
              settled = true;
              await registrationListener?.remove();
              await errorListener?.remove();
              reject(new Error("Firebase tardó demasiado en registrar este celular. Intenta nuevamente."));
            }, 20000);
          } catch (error) {
            if (!settled) {
              settled = true;
              await registrationListener?.remove();
              await errorListener?.remove();
              reject(error);
            }
          }
        });
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") throw new Error("No autorizaste las notificaciones. Puedes cambiarlo en los ajustes del navegador.");
        if (!(await isSupported())) throw new Error("Este navegador no es compatible con Firebase Web Push.");
        const swPath = `${import.meta.env.BASE_URL}firebase-messaging-sw.js`;
        const registration = await navigator.serviceWorker.register(swPath);
        await navigator.serviceWorker.ready;
        const messaging = getMessaging(firebaseApp);
        token = await getToken(messaging, { vapidKey: "BIuT0Z3YqFVTMRDyrIjczQPPkQ49FuSfbuaSmebYjfDH6C8ER_oXSRCXSFYP0MSxzcRxK_TVkJ9aOqBvb2KBCLY", serviceWorkerRegistration: registration });
      }
      if (!token) throw new Error("No se pudo registrar este celular para recibir avisos.");
      const response = await fetch(workerUrl, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "registerPassenger", token, installationId, platform: nativePassenger ? "android" : "web", phone: passengerPhone, origin: tripOrigin, destination: tripDestination, date: tripDate })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "No se pudo guardar tu registro de avisos.");
      setPassengerPushStatus("¡Avisos activados! Te notificaremos sobre tu recorrido.");
      return true;
    } catch (error) {
      setPassengerPushStatus(error instanceof Error ? error.message : "No se pudieron activar los avisos.");
      return false;
    } finally {
      setPassengerPushSaving(false);
    }
  }

  async function sendStopNotice(stop: string) {
    if (!authUser || authUser.uid !== ADMIN_UID) return;
    setStopNoticeSaving(true);
    setStopNoticeFeedback("");
    try {
      const workerUrl = import.meta.env.VITE_NOTIFICATION_WORKER_URL;
      if (!workerUrl) throw new Error("No está configurado el servicio de notificaciones.");
      const adminIdToken = await authUser.getIdToken();
      const response = await fetch(workerUrl, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "sendStopNotice", adminIdToken, stop, date: stopNoticeDate, direction: "ida" })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.error || "No se pudo enviar el aviso.");
      const errorDetails = Array.isArray(result.errors) && result.errors.length
        ? " Errores de Firebase: " + result.errors.map((item: any) => typeof item === "string" ? item : item?.error || JSON.stringify(item)).join(" | ")
        : "";
      setStopNoticeFeedback(`Firebase aceptó ${result.sent ?? 0} envío(s). ${result.skipped ?? 0} dispositivo(s) omitido(s). ${result.cleaned ?? 0} token(s) inválido(s) eliminado(s).${errorDetails}`);
    } catch (error) {
      setStopNoticeFeedback(error instanceof Error ? error.message : "No se pudo enviar el aviso.");
    } finally {
      setStopNoticeSaving(false);
    }
  }

  async function submitBooking() {
    if (!passenger.trim() || !phone.trim() || !bookingDate || selectedSeats.length === 0) {
      alert("Completa el nombre de la familia, teléfono de contacto, fecha y elige al menos un asiento.");
      return;
    }
    const bookingCheckTime = getLimaDateTime(new Date());
    if (!selectedDeparture || (!RESERVATION_TEST_MODE && !isReservationWindowOpen(bookingDate, bookingCheckTime))) {
      alert(direction === "ida"
        ? `Las reservas de ida se pueden hacer desde el día anterior y cierran a las ${reservationSchedule.idaCloseTime} del día de salida.`
        : `Las reservas de retorno se habilitan a las ${reservationSchedule.returnOpenTime} y cierran a las ${reservationSchedule.returnCloseTime} del día publicado.`);
      return;
    }
    if (!currentFare || Number(currentFare) <= 0) {
      alert("Este trayecto todavía no tiene una tarifa configurada. Comunícate con la empresa.");
      return;
    }
    const occupiedSeats = RESERVATION_TEST_MODE ? [] : selectedSeats.filter(seat => {
      const lockId = `${tripKey}-seat-${seat}`;
      return seatLocks[lockId] || findJourneySeatLock(seat, bookingDate, origin, destination);
    });
    if (occupiedSeats.length) {
      setBookingMessage(`Los asientos ${occupiedSeats.join(", ")} ya fueron ocupados. Actualiza tu selección.`);
      setSelectedSeats(current => current.filter(seat => !occupiedSeats.includes(seat)));
      return;
    }
    if (RESERVATION_TEST_MODE) {
      const previewTickets = selectedSeats.map(seat => ({
        id: `PRUEBA-${Date.now()}-${seat}`,
        passenger: passenger.trim(), phone: phone.trim(), origin, destination,
        route: `${origin} → ${destination}`, date: bookingDate, seat,
        amount: Number(currentFare), paymentStatus: "unpaid", testMode: true
      }));
      setBookingTickets(previewTickets);
      setBookingMessage("Modo prueba: se mostró la confirmación, pero NO se guardó ninguna reserva ni se ocupó ningún asiento.");
      setReservationCelebration(true);
      playReservationCelebration();
      setSelectedSeats([]);
      setPassenger("");
      setPhone("");
      setBookingStep("seats");
      return;
    }
    setBookingSaving(true);
    setBookingMessage("");
    try {
      const batch = writeBatch(db);
      const createdTickets: any[] = [];
      selectedSeats.forEach((seat) => {
        const reservationId = doc(collection(db, "reservations")).id;
        const lockId = `${tripKey}-seat-${seat}`;
        const passengerName = passenger.trim();
        batch.set(doc(db, "seatLocks", lockId), {
          route: `${origin} → ${destination}`, origin, destination, date: bookingDate,
          seat, status: "reserved_unpaid", reservationId, createdAt: serverTimestamp()
        });
        createdTickets.push({ id: reservationId, passenger: passengerName, phone: phone.trim(), origin, destination, route: `${origin} → ${destination}`, date: bookingDate, seat, amount: Number(currentFare), paymentStatus: "unpaid" });
        batch.set(doc(db, "reservations", reservationId), {
          passenger: passengerName, bookingContact: passenger.trim() || passengerName, phone: phone.trim(), origin, destination,
          route: `${origin} → ${destination}`, date: bookingDate, seat,
          amount: Number(currentFare), status: "reserved_unpaid", paymentStatus: "unpaid", paymentMethod: "on_board", lockId,
          groupBooking: selectedSeats.length > 1, groupSize: selectedSeats.length, createdAt: serverTimestamp()
        });
      });
      await batch.commit();
      // Reflejar la separación inmediatamente en este dispositivo, sin esperar
      // el siguiente ciclo del listener en tiempo real de Firestore.
      setSeatLocks(current => {
        const next = { ...current };
        createdTickets.forEach(ticket => {
          const lockId = `${tripKey}-seat-${ticket.seat}`;
          next[lockId] = {
            route: `${origin} → ${destination}`, origin, destination,
            date: bookingDate, seat: ticket.seat, status: "reserved_unpaid",
            reservationId: ticket.id
          };
        });
        try { localStorage.setItem("niquin-seat-locks-cache-v1", JSON.stringify(next)); } catch {}
        return next;
      });
      const notificationWorkerUrl = import.meta.env.VITE_NOTIFICATION_WORKER_URL;
      if (notificationWorkerUrl) {
        // Esperar la respuesta de Cloudflare para evitar perder el aviso si el pasajero
        // cierra la página justo después de separar sus asientos.
        try {
          const notificationResponse = await fetch(notificationWorkerUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            keepalive: true,
            body: JSON.stringify({ reservationIds: createdTickets.map(ticket => ticket.id) })
          });
          const notificationResult = await notificationResponse.json().catch(() => ({}));
          if (!notificationResponse.ok || notificationResult.sent === 0) {
            console.warn("No se confirmó el envío de la notificación al administrador:", notificationResult);
          } else {
            console.info("Notificación enviada al administrador:", notificationResult);
          }
        } catch (error) {
          console.warn("No se pudo contactar el servicio de notificaciones:", error);
        }
      }
      setBookingTickets(createdTickets);
      setBookingMessage(`¡Se separaron correctamente ${selectedSeats.length} asiento(s)! Total: S/ ${(Number(currentFare) * selectedSeats.length).toFixed(2)}. No se realizó ningún pago.`);
      setReservationCelebration(true);
      playReservationCelebration();
      // El pasajero cierra el comprobante cuando termine de descargar sus boletos.
      setSelectedSeats([]);
      setPassenger("");
      setPhone("");
      setBookingStep("seats");
    } catch (error) {
      const firebaseError = error as { code?: string; message?: string };
      const code = firebaseError.code || "error-local";
      const detail = firebaseError.message || "No se recibió detalle del error.";
      console.error("Error al guardar la reserva:", code, detail);
      setBookingMessage(`No se pudo separar el asiento (${code}). ${detail}`);
    } finally {
      setBookingSaving(false);
    }
  }

  async function sendContactMessage() {
    if (!contactText.trim()) {
      setContactFeedback("Escribe tu mensaje antes de enviarlo.");
      return;
    }
    setContactSaving(true);
    setContactFeedback("");
    try {
      const messageId = doc(collection(db, "contactMessages")).id;
      await setDoc(doc(db, "contactMessages", messageId), {
        senderName: contactName.trim().slice(0, 100),
        phone: contactPhone.trim().slice(0, 20),
        message: contactText.trim().slice(0, 1500),
        status: "new",
        createdAt: serverTimestamp()
      });
      setContactFeedback("¡Mensaje enviado! La empresa lo recibirá en su panel de administración.");
      setContactText("");
      setContactName("");
      setContactPhone("");
    } catch (error) {
      const code = (error as { code?: string }).code || "error";
      setContactFeedback(`No se pudo enviar el mensaje (${code}). Intenta nuevamente o utiliza WhatsApp.`);
    } finally {
      setContactSaving(false);
    }
  }

  async function markMessageRead(item: any) {
    try {
      await updateDoc(doc(db, "contactMessages", item.id), { status: "read", readAt: serverTimestamp() });
    } catch {
      alert("No se pudo actualizar el mensaje.");
    }
  }


  async function addCashMovement() {
    const amount = Number(cashAmount);
    if (!cashDescription.trim() || !Number.isFinite(amount) || amount <= 0) { setCashFeedback("Escribe el concepto y un importe válido mayor que cero."); return; }
    setCashSaving(true); setCashFeedback("");
    try {
      await setDoc(doc(collection(db, "cashMovements")), { type: cashType, category: cashCategory, description: cashDescription.trim(), amount, date: limaNow.date, source: "manual", createdAt: serverTimestamp(), createdBy: authUser?.uid || "" });
      setCashDescription(""); setCashAmount(""); setCashFeedback("Movimiento registrado correctamente.");
    } catch { setCashFeedback("No se pudo guardar. Verifica los permisos de Firestore."); }
    finally { setCashSaving(false); }
  }

  async function downloadReservationTicket(item: any, shareImage = false) {
    const payload = "NIQUIN:" + item.id;
    try {
      const qrDataUrl = await QRCode.toDataURL(payload, { width: 420, margin: 1, errorCorrectionLevel: "H" });
      const qr = new Image();
      await new Promise<void>((resolve, reject) => { qr.onload = () => resolve(); qr.onerror = () => reject(new Error("No se pudo preparar el QR")); qr.src = qrDataUrl; });
      const canvas = document.createElement("canvas");
      canvas.width = 1024;
      canvas.height = 1536;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas no disponible");
      const navy = "#061f61", blue = "#073eaa", royal = "#0752c5", gold = "#f4c43e";
      const ink = "#071f60", pale = "#f3f7ff", line = "#8bb2ee", green = "#08712a";
      const rounded = (x:number,y:number,w:number,h:number,r:number,fill:string,stroke?:string,sw=3) => {
        ctx.beginPath(); ctx.roundRect(x,y,w,h,r); ctx.fillStyle=fill; ctx.fill();
        if (stroke) { ctx.strokeStyle=stroke; ctx.lineWidth=sw; ctx.stroke(); }
      };
      const text = (s:any,x:number,y:number,size:number,color=ink,weight="normal",align:CanvasTextAlign="left",max=900,font="Arial") => {
        const label = String(s ?? "");
        ctx.save();
        ctx.font=weight+" "+size+"px "+font;
        ctx.textAlign=align;
        ctx.textBaseline="middle";
        ctx.fillStyle=color;
        ctx.shadowColor="transparent";
        ctx.shadowBlur=0;
        ctx.shadowOffsetX=0;
        ctx.shadowOffsetY=0;
        ctx.lineWidth=1;
        ctx.strokeStyle="transparent";
        ctx.fillText(label,x,y,max);
        ctx.restore();
      };
      const brandText = (s:any,x:number,y:number,size:number,color=ink,weight="normal",align:CanvasTextAlign="left",max=900,font="Arial") => {
        const label = String(s ?? "");
        ctx.font=weight+" "+size+"px "+font; ctx.textAlign=align; ctx.textBaseline="middle";
        // Relieve 3D biselado redondeado: canto profundo, extrusión suave y cara esmaltada.
        ctx.save();
        ctx.lineJoin="round";
        ctx.miterLimit=2;
        const edge=Math.max(1.4,size*.045);
        const depth=Math.max(2,Math.round(size*.075));
        ctx.shadowColor="rgba(1,12,39,.34)";
        ctx.shadowBlur=Math.max(3,size*.13);
        ctx.shadowOffsetX=1;
        ctx.shadowOffsetY=Math.max(2,size*.11);
        ctx.lineWidth=edge+1;
        ctx.strokeStyle="#061a49";
        ctx.strokeText(label,x,y,max);
        ctx.shadowColor="transparent"; ctx.shadowBlur=0; ctx.shadowOffsetX=0; ctx.shadowOffsetY=0;
        // Canto lateral redondeado en varias capas para dar profundidad sin endurecer la letra.
        for(let layer=depth;layer>=1;layer--){
          ctx.lineWidth=edge;
          ctx.strokeStyle=layer>depth*.55?"#102c68":"#49618e";
          ctx.strokeText(label,x,y+layer,max);
        }
        // Bisel superior luminoso y fino.
        ctx.lineWidth=Math.max(1,size*.022);
        ctx.strokeStyle="rgba(255,255,255,.78)";
        ctx.strokeText(label,x,y-1.2,max);
        const grad=ctx.createLinearGradient(0,y-size*.58,0,y+size*.48);
        grad.addColorStop(0,"#ffffff");
        grad.addColorStop(.12,"#fff8df");
        grad.addColorStop(.24,color);
        grad.addColorStop(.76,color);
        grad.addColorStop(1,"#9aa9c5");
        ctx.fillStyle=grad;
        ctx.fillText(label,x,y,max);
        // Reflejo interior discreto para acabado pulido.
        ctx.save();
        ctx.globalAlpha=.24;
        ctx.lineWidth=Math.max(.7,size*.009);
        ctx.strokeStyle="#ffffff";
        ctx.strokeText(label,x,y-size*.018,max);
        ctx.restore();
        ctx.restore();
      };
      const fit = (s:any,n:number) => { const v=String(s ?? ""); return v.length>n ? v.slice(0,n-1)+"…" : v; };
      const circleIcon = (x:number,y:number,r:number) => { ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fillStyle=blue; ctx.fill(); };
      const divider = (y:number,x1=160,x2=585) => { ctx.beginPath(); ctx.moveTo(x1,y); ctx.lineTo(x2,y); ctx.strokeStyle="#dce8fb"; ctx.lineWidth=2; ctx.stroke(); };
      const paid = item.paymentStatus === "paid";
      const origin = String(item.origin || "TURUSHMALCA").toUpperCase();
      const destination = String(item.destination || "HUAMACHUCO").toUpperCase();
      const date = String(item.date || "Por confirmar");
      const passenger = String(item.passenger || "Pasajero");
      const seat = String(item.seat ?? "—").padStart(2,"0");
      // Los horarios oficiales dependen del sentido del viaje, no de valores antiguos guardados en la reserva.
      const isReturnTrip = origin === "HUAMACHUCO";
      const departure = isReturnTrip ? "1:00 p. m." : "3:30 a. m.";
      const arrival = isReturnTrip ? "3:30 p. m." : "6:00 a. m.";
      // Versículos reales de la Reina-Valera 1909 (dominio público).
      // Se elige uno al azar cada vez que se genera un boleto.
      const bibleVerses = [
        { text: "Jehová guardará tu salida y tu entrada, desde ahora y para siempre.", ref: "Salmos 121:8" },
        { text: "Jehová es mi pastor; nada me faltará.", ref: "Salmos 23:1" },
        { text: "Fíate de Jehová de todo tu corazón.", ref: "Proverbios 3:5" },
        { text: "Pues que á sus ángeles mandará acerca de ti, que te guarden en todos tus caminos.", ref: "Salmos 91:11" },
        { text: "No temas, que yo soy contigo; no desmayes, que yo soy tu Dios.", ref: "Isaías 41:10" }
      ];
      const bibleVerse = bibleVerses[Math.floor(Math.random() * bibleVerses.length)];

      // Fondo claro con textura geométrica sutil.
      const bg=ctx.createLinearGradient(0,0,0,1536); bg.addColorStop(0,"#e8f1ff"); bg.addColorStop(.48,"#ffffff"); bg.addColorStop(1,"#eaf2ff");
      ctx.fillStyle=bg; ctx.fillRect(0,0,1024,1536);
      ctx.save(); ctx.globalAlpha=.22; ctx.strokeStyle="#b7cfee"; ctx.lineWidth=2;
      for(let i=-500;i<1500;i+=48){ctx.beginPath();ctx.moveTo(i,690);ctx.lineTo(i+500,1190);ctx.stroke();}
      ctx.restore();

      // Cabecera panorámica azul: marca centrada y cita bíblica aleatoria.
      const head=ctx.createLinearGradient(0,0,1024,370); head.addColorStop(0,"#063b89"); head.addColorStop(.52,"#0874ce"); head.addColorStop(1,"#061d5c");
      ctx.fillStyle=head; ctx.fillRect(0,0,1024,370);
      ctx.fillStyle="#8bc9f2"; ctx.globalAlpha=.65;
      ctx.beginPath(); ctx.moveTo(0,160); ctx.lineTo(120,55); ctx.lineTo(215,142); ctx.lineTo(340,35); ctx.lineTo(480,160); ctx.lineTo(620,45); ctx.lineTo(780,170); ctx.lineTo(900,55); ctx.lineTo(1024,150); ctx.lineTo(1024,0); ctx.lineTo(0,0); ctx.closePath(); ctx.fill();
      ctx.globalAlpha=1;
      ctx.fillStyle="#173e78"; ctx.beginPath(); ctx.moveTo(0,205); ctx.lineTo(150,100); ctx.lineTo(260,190); ctx.lineTo(430,85); ctx.lineTo(570,210); ctx.lineTo(735,95); ctx.lineTo(900,210); ctx.lineTo(1024,125); ctx.lineTo(1024,330); ctx.lineTo(0,330); ctx.closePath(); ctx.fill();
      // Nombre de la empresa centrado con relieve 3D dorado y blanco.
      brandText("TRANSPORTES",512,83,49,"#ffffff","bold","center",900);
      brandText("NIQUIN",512,180,112,gold,"bold","center",850);
      text("“"+bibleVerse.text+"”",512,260,23,"#ffffff","italic","center",930,"Georgia");
      text(bibleVerse.ref,512,296,17,"#f8d978","bold","center",900);
      // Cinta curva dorada inferior.
      ctx.fillStyle=gold; ctx.beginPath(); ctx.moveTo(0,316); ctx.quadraticCurveTo(230,390,480,332); ctx.quadraticCurveTo(760,275,1024,318); ctx.lineTo(1024,342); ctx.quadraticCurveTo(760,300,480,355); ctx.quadraticCurveTo(230,415,0,344); ctx.closePath(); ctx.fill();
      ctx.fillStyle=navy; ctx.fillRect(0,350,1024,20);

      // Franja de título y estado.
      rounded(18,374,988,137,34,navy,"#ffffff",5); rounded(22,378,980,129,30,"rgba(0,0,0,0) ",gold,5);
      text("▰",78,443,74,"#ffffff","bold","center");
      text("BOLETO DE RESERVA",180,438,48,"#ffffff","bold");
      text("Transporte Seguro y Confiable",182,479,29,"#ffffff");
      rounded(694,402,290,88,26,gold,"#fff1b5",4);
      ctx.beginPath();ctx.arc(748,446,32,0,Math.PI*2);ctx.fillStyle=navy;ctx.fill();
      text("✓",748,447,49,gold,"bold","center");
      text(paid ? "PAGADO" : "RESERVADO",865,447,32,"#111111","bold","center",220);

      // Origen y destino, en tarjetas gemelas.
      rounded(22,530,458,141,38,"#f8fbff",line,4); rounded(566,530,436,141,38,"#f8fbff",line,4);
      const pin=(x:number,y:number)=>{ctx.beginPath();ctx.arc(x,y,29,Math.PI,0);ctx.lineTo(x,y+43);ctx.lineTo(x-29,y);ctx.fillStyle=blue;ctx.fill();ctx.beginPath();ctx.arc(x,y-1,11,0,Math.PI*2);ctx.fillStyle="#ffffff";ctx.fill();};
      pin(91,600); pin(640,600);
      text(fit(origin,18),145,584,39,ink,"bold","left",315);
      text("Salida: "+departure,145,633,30,ink,"normal","left",315);
      text(fit(destination,18),692,584,39,ink,"bold","left",295);
      text("Llegada: "+arrival,692,633,27,ink,"normal","left",295);
      text("↔",523,602,58,blue,"bold","center");

      // Área de datos, a la izquierda, con iconos redondos como la referencia.
      const dataRow=(cy:number,label:string,value:string,icon:string,size=35)=>{
        circleIcon(91,cy,47); text(icon,91,cy+2,43,"#ffffff","bold","center");
        text(label,161,cy-19,33,ink,"normal","left",430);
        text(value,161,cy+27,size,"#080d19","bold","left",430);
      };
      dataRow(746,"Pasajero:",fit(passenger,26),"●",34); divider(805);
      circleIcon(91,876,47); text("♟",91,879,48,"#ffffff","bold","center");
      text("Asiento:",161,866,33,ink); rounded(329,824,186,98,25,blue);
      text(seat,422,875,75,"#ffffff","bold","center",170);
      divider(940);
      dataRow(1010,"Fecha de viaje:",fit(date,20),"▦",39); divider(1074);

      // QR grande con marco azul y leyenda.
      rounded(622,697,358,358,30,"#ffffff",blue,6);
      ctx.imageSmoothingEnabled=false; ctx.drawImage(qr,640,715,322,322); ctx.imageSmoothingEnabled=true;
      rounded(622,1070,358,112,28,navy);
      text("▯",687,1126,64,"#ffffff","bold","center");
      text("Verifica tu boleto",830,1110,29,"#ffffff","bold","center",255);
      text("con este QR",830,1147,29,"#ffffff","bold","center",255);

      // Confirmación y capacidad.
      rounded(22,1200,980,145,30,"#f8fbff",line,4);
      ctx.beginPath();ctx.arc(91,1260,31,0,Math.PI*2);ctx.fillStyle=navy;ctx.fill();text("✓",91,1261,45,"#ffffff","bold","center");
      text("Reserva Confirmada",149,1255,39,green,"bold");
      text("¡Gracias por viajar con Transportes Niquin!",61,1310,26,navy,"bold","left",575,"Georgia");
      ctx.beginPath();ctx.moveTo(655,1218);ctx.lineTo(655,1328);ctx.strokeStyle=navy;ctx.lineWidth=4;ctx.stroke();
      text("▣",720,1272,67,blue,"bold","center");
      text("Capacidad:",790,1250,31,navy,"bold");
      text("16 Pasajeros",790,1294,31,navy,"bold");

      // Pie azul con ondas doradas y montañas.
      const foot=ctx.createLinearGradient(0,1350,1024,1536);foot.addColorStop(0,"#06184f");foot.addColorStop(.55,"#06358c");foot.addColorStop(1,"#071b60");
      ctx.fillStyle=foot;ctx.fillRect(0,1360,1024,176);
      ctx.fillStyle=gold;ctx.beginPath();ctx.moveTo(0,1374);ctx.quadraticCurveTo(260,1305,510,1370);ctx.quadraticCurveTo(770,1425,1024,1355);ctx.lineTo(1024,1380);ctx.quadraticCurveTo(770,1450,510,1394);ctx.quadraticCurveTo(260,1330,0,1400);ctx.closePath();ctx.fill();
      text("Seguro  •  Cómodo  •  Puntual",65,1460,52,"#ffffff","italic","left",640,"Georgia");
      ctx.strokeStyle="#ffffff";ctx.lineWidth=7;ctx.lineJoin="round";ctx.beginPath();ctx.moveTo(720,1495);ctx.lineTo(800,1430);ctx.lineTo(842,1460);ctx.lineTo(890,1405);ctx.lineTo(948,1475);ctx.lineTo(1002,1440);ctx.stroke();
      ctx.beginPath();ctx.moveTo(800,1430);ctx.lineTo(818,1450);ctx.lineTo(842,1460);ctx.lineTo(860,1434);ctx.moveTo(890,1405);ctx.lineTo(902,1442);ctx.lineTo(925,1460);ctx.stroke();

      const dataUrl=canvas.toDataURL("image/png");
      const filename="boleto-niquin-asiento-"+String(item.seat).padStart(2,"0")+".png";
      if (shareImage) {
        const shareText = "Boleto Transportes Niquin · " + String(item.passenger || "Pasajero") + " · " + String(item.phone || "");
        if (Capacitor.isNativePlatform()) {
          const saved=await Filesystem.writeFile({path:filename,data:dataUrl.split(",")[1],directory:Directory.Cache});
          await Share.share({title:"Enviar boleto a mi WhatsApp",text:shareText,files:[saved.uri],dialogTitle:"Compartir boleto como imagen"});
        } else {
          const imageBlob = await (await fetch(dataUrl)).blob();
          const imageFile = new File([imageBlob], filename, { type: "image/png" });
          if (navigator.canShare?.({ files: [imageFile] }) && navigator.share) {
            await navigator.share({ title:"Boleto Transportes Niquin", text:shareText, files:[imageFile] });
          } else {
            alert("Este navegador no permite compartir imágenes directamente. Abre Transportes Niquin desde Chrome en tu celular para enviar el boleto por WhatsApp.");
          }
        }
      } else if (Capacitor.isNativePlatform()) {
        const saved=await Filesystem.writeFile({path:filename,data:dataUrl.split(",")[1],directory:Directory.Cache});
        await Share.share({title:"Boleto Transportes Niquin",text:"Boleto digital · Asiento "+item.seat,files:[saved.uri],dialogTitle:"Guardar o compartir boleto"});
      } else {
        const link=document.createElement("a"); link.download=filename; link.href=dataUrl; link.click();
      }
    } catch(error) {
      console.error("Error al generar/compartir boleto:",error);
      alert("No se pudo guardar la boleta. Comprueba el espacio disponible y vuelve a intentarlo.");
    }
  }

  function findTicketFromCode(raw: string) {
    const code = raw.trim().replace(/^NIQUIN:/i, "");
    const item = adminReservations.find(reservation => reservation.id === code);
    if (!code) {
      setScannedReservation(null);
      setScannerResult("invalid");
      setScannerFeedback("No se detectó ningún código. Inténtalo nuevamente.");
      speakScannerMessage("No se detectó ningún código. Inténtelo nuevamente.", scannerVoiceProfile);
      return;
    }
    if (!item) {
      setScannedReservation(null);
      setScannerResult("invalid");
      setScannerFeedback("No encontramos una reserva asociada a este código.");
      speakScannerMessage("Atención. Boleto no válido. Verifique la reserva.", scannerVoiceProfile);
      return;
    }
    setScannedReservation(item);
    if (item.status === "cancelled") {
      setScannerResult("cancelled");
      setScannerFeedback("Reserva cancelada. No permitir el abordaje.");
      speakScannerMessage("Atención. Esta reserva está cancelada. No permita el abordaje.", scannerVoiceProfile);
    } else if (item.boardingStatus === "boarded") {
      setScannerResult("used");
      setScannerFeedback("Este pasajero ya fue registrado. No volver a admitir este boleto.");
      speakScannerMessage("Atención. El boleto del asiento " + item.seat + " ya fue utilizado.", scannerVoiceProfile);
    } else {
      setScannerResult("valid");
      setScannerFeedback(item.paymentStatus === "paid"
        ? "Pago registrado. Verifica al pasajero y confirma el abordaje."
        : "Pago pendiente. Cobra al pasajero y confirma el abordaje.");
      speakScannerMessage("Boleto válido. Asiento " + item.seat + (item.paymentStatus === "paid" ? ". Pago registrado. Confirme el abordaje." : ". Pago pendiente. Verifique el pago y confirme el abordaje."), scannerVoiceProfile);
    }
  }

  async function handleTicketQrFromGallery(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setScannerFeedback("Leyendo el QR de la imagen seleccionada...");
    setScannerResult("idle");
    setScannedReservation(null);
    const imageUrl = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = imageUrl;
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("No se pudo abrir la imagen."));
      });
      const reader = new BrowserMultiFormatReader();
      const result = await reader.decodeFromImageElement(image);
      findTicketFromCode(result.getText());
    } catch (error) {
      console.error("No se pudo leer el QR de la galería:", error);
      setScannerResult("invalid");
      setScannerFeedback("No se encontró un QR legible en esa imagen. Selecciona una captura clara del boleto.");
      speakScannerMessage("No se encontró un código QR legible. Inténtelo nuevamente.", scannerVoiceProfile);
    } finally {
      URL.revokeObjectURL(imageUrl);
    }
  }

  async function confirmPassengerBoarding() {
    if (!scannedReservation || scannedReservation.status === "cancelled" || scannedReservation.boardingStatus === "boarded" || boardingSaving) return;
    const confirmationMessage = scannedReservation.paymentStatus === "paid"
      ? `¿Confirmas que ${scannedReservation.passenger} ya abordó? El pago ya figura registrado.`
      : `¿Confirmas que ${scannedReservation.passenger} abordó y que recibiste S/ ${Number(scannedReservation.amount || 0).toFixed(2)}?`;
    if (!window.confirm(confirmationMessage)) return;
    setBoardingSaving(true);
    try {
      const batch = writeBatch(db);
      const reservationRef = doc(db, "reservations", scannedReservation.id);
      const lockRef = scannedReservation.lockId ? doc(db, "seatLocks", scannedReservation.lockId) : null;
      if (scannedReservation.paymentStatus !== "paid") {
        // Comparte el mismo ID que el cobro manual para impedir ingresos duplicados.
        const movementRef = doc(db, "cashMovements", `reservation-${scannedReservation.id}`);
        batch.set(movementRef, {
          type: "income", category: "Pasaje",
          description: `Cobro al abordar · ${scannedReservation.passenger} · ${scannedReservation.route} · Asiento ${scannedReservation.seat}`,
          amount: Number(scannedReservation.amount || 0), date: limaNow.date, source: "boarding_payment",
          reservationId: scannedReservation.id, passenger: scannedReservation.passenger,
          route: scannedReservation.route, seat: scannedReservation.seat,
          createdAt: serverTimestamp(), createdBy: authUser?.uid || ""
        });
      }
      batch.update(reservationRef, {
        status: "confirmed", paymentStatus: "paid", paymentRecordedAt: serverTimestamp(),
        boardingStatus: "boarded", boardedAt: serverTimestamp(), boardedBy: authUser?.uid || "",
        updatedAt: serverTimestamp()
      });
      if (lockRef) batch.update(lockRef, { status: "confirmed", boardingStatus: "boarded", updatedAt: serverTimestamp() });
      await batch.commit();
      setScannedReservation((current: any) => current ? { ...current, status: "confirmed", paymentStatus: "paid", boardingStatus: "boarded" } : current);
      setScannerResult("confirmed");
      setScannerFeedback("Pago y abordaje registrados correctamente. Este boleto ya no podrá reutilizarse.");
      speakScannerMessage("¡Asiento " + scannedReservation.seat + " confirmado! Pago registrado. ¡Buen viaje!", scannerVoiceProfile);
    } catch { setScannerResult("error"); setScannerFeedback("No se pudo registrar el abordaje y el cobro. Comprueba la conexión."); }
    finally { setBoardingSaving(false); }
  }

  useEffect(() => {
    if (!scannerActive || WEB_PASSENGER_ONLY) return;
    let stopped = false;
    let controls: { stop: () => void } | undefined;
    const reader = new BrowserMultiFormatReader();
    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setScannerFeedback("Este dispositivo no permite acceder a la cámara desde la app. Ingresa el código manualmente.");
          return;
        }
        if (!scannerVideoRef.current) return;
        const result = await reader.decodeFromVideoDevice(undefined, scannerVideoRef.current, (scanResult) => {
          if (scanResult && !stopped) {
            stopped = true;
            controls?.stop();
            setScannerActive(false);
            findTicketFromCode(scanResult.getText());
          }
        });
        controls = result;
        if (stopped) controls.stop();
      } catch (error) {
        console.error("No se pudo iniciar el lector QR:", error);
        setScannerFeedback("No se pudo abrir la cámara. Autoriza el permiso de cámara para Transportes Niquin e inténtalo otra vez. También puedes ingresar el código manualmente.");
      }
    };
    void start();
    return () => { stopped = true; controls?.stop(); };
  }, [scannerActive]);

  async function closeTripDeparture() {
    const [tripOrigin, tripDestination] = adminAvailabilityRoute.split("|");
    const tripId = journeyDepartureId(tripOrigin, tripDestination, adminAvailabilityDate);
    const tripRows = adminReservations.filter(item =>
      item.date === adminAvailabilityDate &&
      item.origin && item.destination &&
      journeyDirection(item.origin, item.destination) === journeyDirection(tripOrigin, tripDestination)
    );
    const activeRows = tripRows.filter(item => item.status !== "cancelled");
    const pendingBoarding = activeRows.filter(item => item.boardingStatus !== "boarded");
    if (pendingBoarding.length) {
      alert(`No se puede cerrar todavía. Hay ${pendingBoarding.length} pasajero(s) registrado(s) que aún no tienen abordaje verificado. Revisa la lista antes de cerrar.`);
      return;
    }
    const expectedTotal = activeRows.reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const receivedTotal = activeRows.filter(item => item.paymentStatus === "paid").reduce((sum, item) => sum + Number(item.amount || 0), 0);
    const pendingTotal = Math.max(0, expectedTotal - receivedTotal);
    const boardedCount = activeRows.filter(item => item.boardingStatus === "boarded").length;
    if (!window.confirm(`¿Cerrar la salida ${tripOrigin} → ${tripDestination} del ${adminAvailabilityDate}?\\n\\nPasajeros: ${activeRows.length}\\nAbordaron: ${boardedCount}\\nEsperado: S/ ${expectedTotal.toFixed(2)}\\nCobrado: S/ ${receivedTotal.toFixed(2)}\\nPendiente: S/ ${pendingTotal.toFixed(2)}\\n\\nEl resumen quedará guardado en el historial.`)) return;
    try {
      const departure = departures.find(item => item.id === tripId);
      if (!departure) {
        alert("No se encontró la salida publicada para esa fecha. Publica primero el viaje en Salidas y rutas.");
        return;
      }
      await updateDoc(doc(db, "departures", tripId), {
        active: false, closedAt: serverTimestamp(),
        closureSummary: {
          reservationCount: activeRows.length,
          boardedCount,
          expectedTotal,
          receivedTotal,
          pendingTotal,
          difference: pendingTotal,
          paidCount: activeRows.filter(item => item.paymentStatus === "paid").length,
          unpaidCount: activeRows.filter(item => item.paymentStatus !== "paid").length
        }
      });
      alert(`Salida cerrada. Resumen guardado: cobrado S/ ${receivedTotal.toFixed(2)} · pendiente S/ ${pendingTotal.toFixed(2)}.`);
    } catch {
      alert("No se pudo cerrar la salida. Comprueba la conexión y los permisos de Firestore.");
    }
  }

  async function registerReservationPayment(item: any) {
    if (item.paymentStatus === "paid" || item.status === "cancelled") return;
    if (!window.confirm(`¿Confirmas que recibiste S/ ${Number(item.amount || 0).toFixed(2)} de ${item.passenger}? Se registrará el ingreso en caja y el viaje quedará marcado como realizado, sin necesidad de escanear el QR.`)) return;
    try {
      const batch = writeBatch(db);
      // ID estable por reserva: evita duplicar el ingreso si se repite la operación.
      const movementRef = doc(db, "cashMovements", `reservation-${item.id}`);
      batch.set(movementRef, { type:"income", category:"Pasaje", description:`Cobro al abordar · ${item.passenger} · ${item.route} · Asiento ${item.seat}`, amount:Number(item.amount||0), date:limaNow.date, source:"reservation_payment", reservationId:item.id, passenger:item.passenger, route:item.route, seat:item.seat, createdAt:serverTimestamp(), createdBy:authUser?.uid||"" });
      if (item.lockId) batch.update(doc(db,"seatLocks",item.lockId), { status:"confirmed", boardingStatus:"boarded", updatedAt:serverTimestamp() });
      batch.update(doc(db,"reservations",item.id), { paymentStatus:"paid", status:"confirmed", paymentRecordedAt:serverTimestamp(), boardingStatus:"boarded", boardedAt:serverTimestamp(), boardedBy:authUser?.uid||"", updatedAt:serverTimestamp() });
      await batch.commit();
      alert("Pago ingresado a caja y viaje registrado correctamente. No fue necesario escanear el QR.");
    } catch { alert("No se pudo registrar el pago y el viaje. Comprueba la conexión y los permisos."); }
  }

  async function markReservationPaidFromCash(item: any) {
    if (item.paymentStatus === "paid" || item.status === "cancelled") return;
    if (!window.confirm(`¿Confirmas que recibiste S/ ${Number(item.amount || 0).toFixed(2)} de ${item.passenger}? El importe ingresará a caja y la reserva dejará de aparecer en pendientes.`)) return;
    try {
      const batch = writeBatch(db);
      // ID estable compartido con el escáner y el cobro manual: nunca crea un segundo ingreso.
      const movementRef = doc(db, "cashMovements", `reservation-${item.id}`);
      batch.set(movementRef, {
        type: "income", category: "Pasaje",
        description: `Pago al abordar · ${item.passenger} · ${item.route} · Asiento ${item.seat}`,
        amount: Number(item.amount || 0), date: limaNow.date, source: "reservation_payment",
        reservationId: item.id, passenger: item.passenger, route: item.route, seat: item.seat,
        createdAt: serverTimestamp(), createdBy: authUser?.uid || ""
      });
      batch.update(doc(db, "reservations", item.id), {
        paymentStatus: "paid", status: "confirmed", paymentRecordedAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      if (item.lockId) batch.update(doc(db, "seatLocks", item.lockId), { status: "confirmed", updatedAt: serverTimestamp() });
      await batch.commit();
      alert("¡Pago registrado! El dinero ya ingresó a caja y el asiento quedó marcado como pagado.");
    } catch {
      alert("No se pudo registrar el pago. Comprueba la conexión e inténtalo nuevamente.");
    }
  }

  async function markReservationTraveled(item: any) {
    if (item.paymentStatus !== "paid" || item.boardingStatus === "boarded") return;
    if (!window.confirm(`¿Confirmas que ${item.passenger} ya realizó el viaje ${item.route} del ${item.date}? La reserva pasará al historial.`)) return;
    try {
      await updateDoc(doc(db, "reservations", item.id), {
        boardingStatus: "boarded", boardedAt: serverTimestamp(),
        boardedBy: authUser?.uid || "", updatedAt: serverTimestamp()
      });
    } catch {
      alert("No se pudo registrar el viaje realizado. Comprueba la conexión.");
    }
  }

  async function registerWalkInSale() {
    const amount=Number(cashSaleAmount || fares[cashSaleRoute] || 0), seat=Number(cashSaleSeat);
    const [saleOrigin,saleDestination]=cashSaleRoute.split("|");
    const tripKey=journeyLockPrefix(saleOrigin,saleDestination,cashSaleDate);
    const lockId=`${tripKey}-seat-${seat}`;
    if(!cashSaleDate || !cashSalePassenger.trim() || !Number.isInteger(seat) || seat<1 || seat>14 || !Number.isFinite(amount) || amount<=0){setCashSaleFeedback("Completa fecha, pasajero, asiento e importe válido.");return;}
    if(seatLocks[lockId] || findJourneySeatLock(seat,cashSaleDate,saleOrigin,saleDestination)){setCashSaleFeedback("Ese asiento ya está ocupado o reservado en este viaje y fecha.");return;}
    if(!window.confirm(`¿Registrar la venta del asiento ${seat} a ${cashSalePassenger.trim()} por S/ ${amount.toFixed(2)}?`))return;
    setCashSaleSaving(true);setCashSaleFeedback("");
    try{
      const reservationRef=doc(collection(db,"reservations")), movementRef=doc(collection(db,"cashMovements")), batch=writeBatch(db);
      batch.set(doc(db,"seatLocks",lockId),{route:`${saleOrigin} → ${saleDestination}`,origin:saleOrigin,destination:saleDestination,date:cashSaleDate,seat,status:"confirmed",reservationId:reservationRef.id,source:"walk_in",createdAt:serverTimestamp()});
      batch.set(reservationRef,{passenger:cashSalePassenger.trim(),phone:cashSalePhone.trim(),origin:saleOrigin,destination:saleDestination,route:`${saleOrigin} → ${saleDestination}`,date:cashSaleDate,seat,amount,status:"confirmed",paymentStatus:"paid",lockId,source:"walk_in",createdAt:serverTimestamp(),paymentRecordedAt:serverTimestamp()});
      batch.set(movementRef,{type:"income",category:"Pasaje",description:`Venta directa · ${cashSalePassenger.trim()} · ${saleOrigin} → ${saleDestination} · Asiento ${seat}`,amount,date:limaNow.date,source:"walk_in",reservationId:reservationRef.id,passenger:cashSalePassenger.trim(),route:`${saleOrigin} → ${saleDestination}`,seat,createdAt:serverTimestamp(),createdBy:authUser?.uid||""});
      await batch.commit();setCashSalePassenger("");setCashSalePhone("");setCashSaleAmount("");setCashSaleFeedback("Venta directa registrada. El asiento quedó ocupado y el dinero ingresó a caja.");
    }catch{setCashSaleFeedback("No se pudo registrar. Verifica permisos de Firestore.");}finally{setCashSaleSaving(false);}
  }

  async function closeCashDay() {
    const rows=cashMovements.filter(item=>item.date===limaNow.date), income=rows.filter(item=>item.type==="income").reduce((n,item)=>n+Number(item.amount||0),0), expense=rows.filter(item=>item.type==="expense").reduce((n,item)=>n+Number(item.amount||0),0);
    if(!window.confirm(`¿Cerrar caja? Ingresos S/ ${income.toFixed(2)} · Egresos S/ ${expense.toFixed(2)} · Saldo S/ ${(income-expense).toFixed(2)}`))return;
    try{await setDoc(doc(db,"cashClosures",limaNow.date),{date:limaNow.date,income,expense,balance:income-expense,movementCount:rows.length,closedAt:serverTimestamp(),closedBy:authUser?.uid||""});setCashFeedback("Cierre diario guardado.");}catch{setCashFeedback("No se pudo guardar el cierre. Revisa permisos.");}
  }

  function exportCashCsv() {
    const rows=[["Fecha","Tipo","Categoría","Concepto","Importe (S/)","Origen"],...cashMovements.map(item=>[item.date||"",item.type==="income"?"Ingreso":"Egreso",item.category||"",item.description||"",Number(item.amount||0).toFixed(2),item.source||"manual"])];
    const csv="\uFEFF"+rows.map(row=>row.map(value=>`"${String(value).replace(/"/g,'""')}"`).join(";")).join("\r\n");
    const url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8;"})),a=document.createElement("a");a.href=url;a.download=`caja-transportes-niquin-${limaNow.date}.csv`;a.click();URL.revokeObjectURL(url);
  }
  async function deleteCashMovement(item:any){if(!window.confirm("¿Eliminar este movimiento? El saldo se recalculará."))return;try{await deleteDoc(doc(db,"cashMovements",item.id));}catch{alert("No se pudo eliminar el movimiento.");}}

  async function deleteReservation(item: any) {
    const passengerName = item.passenger || "este pasajero";
    if (!window.confirm(`¿Eliminar definitivamente la reserva de ${passengerName}, asiento ${item.seat}? Esta acción no se puede deshacer.`)) return;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, "reservations", item.id));
      if (item.lockId) batch.delete(doc(db, "seatLocks", item.lockId));
      await batch.commit();
    } catch {
      alert("No se pudo eliminar la reserva. Comprueba que has iniciado sesión como administrador.");
    }
  }

  async function changeReservationStatus(item: any, status: string) {
    try {
      if (status === "cancelled") {
        const batch = writeBatch(db);
        batch.delete(doc(db, "seatLocks", item.lockId));
        batch.update(doc(db, "reservations", item.id), { status: "cancelled", updatedAt: serverTimestamp() });
        await batch.commit();
      } else {
        const batch = writeBatch(db);
        batch.update(doc(db, "seatLocks", item.lockId), { status, updatedAt: serverTimestamp() });
        batch.update(doc(db, "reservations", item.id), { status, updatedAt: serverTimestamp() });
        await batch.commit();
      }
    } catch {
      alert("No se pudo actualizar la reserva. Comprueba que has iniciado sesión como administrador.");
    }
  }


  // Crear un índice una sola vez por actualización de Firestore.
  // Antes, cada asiento recorría toda la colección de reservas repetidamente.
  const seatLocksIndex = useMemo(() => {
    const index = new Map<string, any>();
    Object.values(seatLocks).forEach((lock: any) => {
      if (!lock || typeof lock.date !== "string" || !Number.isFinite(Number(lock.seat))) return;
      if (typeof lock.origin !== "string" || typeof lock.destination !== "string") return;
      const key = `${lock.date}|${journeyDirection(lock.origin, lock.destination)}|${Number(lock.seat)}`;
      if (!index.has(key)) index.set(key, lock);
    });
    return index;
  }, [seatLocks]);

  const findJourneySeatLock = (seat: number, tripDate: string, tripOrigin: string, tripDestination: string) => {
    const key = `${tripDate}|${journeyDirection(tripOrigin, tripDestination)}|${seat}`;
    return seatLocksIndex.get(key);
  };

  const handleSeatSelection = (seatNumber: number, isBlocked: boolean) => {
    if (!seatLocksReady && !RESERVATION_TEST_MODE) {
      setBookingMessage("Estamos sincronizando los asientos con el servidor. Espera un momento antes de elegir.");
      return;
    }
    if (isBlocked) return;
    const alreadySelected = selectedSeats.includes(seatNumber);
    if (alreadySelected) {
      // Quitar únicamente este asiento; conservar los demás de la reserva familiar.
      setSelectedSeats(current => current.filter(seat => seat !== seatNumber));
      setBookingMessage("");
      playUiTapSound("tap");
      void speakPassengerNotice(`Asiento número ${seatNumber.toString().padStart(2, "0")} quitado de la selección.`);
      return;
    }
    // Permitir acumular varios asientos para una sola reserva familiar.
    setSelectedSeats(current => [...current, seatNumber].sort((a, b) => a - b));
    setBookingMessage("");
    setBookingStep("details");
    playUiTapSound("seat");
    void speakPassengerNotice(`¡Excelente elección! Asiento ${seatNumber.toString().padStart(2, "0")} agregado a tu selección familiar. Puedes agregar más asientos antes de confirmar.`);
  };

  const renderSeat = (n: number, position: string) => {
    const lockId = `${tripKey}-seat-${n}`;
    const lock = RESERVATION_TEST_MODE ? null : (seatLocks[lockId] || findJourneySeatLock(n, bookingDate, origin, destination));
    const blocked = !!lock;
    const syncing = !seatLocksReady && !RESERVATION_TEST_MODE;
    return <button
      type="button"
      key={n}
      className={selectedSeats.includes(n) ? "seat selected" : blocked ? "seat occupied" : syncing ? "seat syncing" : "seat"}
      onClick={() => handleSeatSelection(n, blocked)}
      disabled={blocked || syncing}
      aria-label={`Asiento ${n}, ${position}, ${blocked ? "ocupado" : syncing ? "sincronizando disponibilidad" : selectedSeats.includes(n) ? "seleccionado" : "disponible"}`}
    >
      <small>{blocked ? (lock.status === "confirmed" ? "CONFIRMADO" : "SEPARADO") : syncing ? "CARGANDO" : selectedSeats.includes(n) ? "ELEGIDO" : position}</small>
      <b>{n.toString().padStart(2,"0")}</b>
    </button>;
  };

  const closeInstallInvite = () => {
    setShowInstallInvite(false);
    try { localStorage.setItem("niquin-pwa-install-invite-v1", "closed"); } catch {}
  };
  const installPassengerPwa = async () => {
    if (installEvent) {
      try {
        await installEvent.prompt();
        await installEvent.userChoice;
      } catch (error) {
        console.info("No se pudo abrir la instalación de la PWA", error);
      }
      closeInstallInvite();
      setInstallEvent(null);
      return;
    }
    setShowInstallHelp(true);
  };

  if (showWelcome && !adminOpen && !loginOpen) return (
    <main className={`welcome-screen web-passenger-welcome ${Capacitor.isNativePlatform() ? "native-passenger-welcome" : ""}`}>\n      <div className="christmas-3d-scene" aria-hidden="true">
        <span className="xmas-tree xmas-tree-left">🎄</span>
        <span className="xmas-santa">🎅</span>
        <span className="xmas-gift xmas-gift-left">🎁</span>
        <span className="xmas-snowman">⛄</span>
        <span className="xmas-tree xmas-tree-right">🎄</span>
        <span className="xmas-gift xmas-gift-right">🎁</span>
        <span className="xmas-star xmas-star-one">⭐</span>
        <span className="xmas-star xmas-star-two">✨</span>
        <span className="xmas-star xmas-star-three">❄️</span>
      </div>
      <header className="welcome-top"><div className="welcome-logo"><BusFront size={28}/><span className="seasonal-brand-badge">{getSeasonDecoration(getSeasonalTheme(clockNow))}</span></div><strong>TRANSPORTES NIQUIN</strong><small>HUAMACHUCO</small>{!WEB_PASSENGER_ONLY && <button className="welcome-admin-button" onClick={() => { setAuthError(""); setLoginOpen(true); }}>ADMINISTRACIÓN</button>}</header>
      <section className="welcome-content">
        <div className="welcome-scripture" key={scriptureIndex} aria-live="polite"><span className="scripture-ornament">✦</span><p>“{currentVerse.text}”</p><strong>{currentVerse.reference}</strong><span className="scripture-subtitle">QUE DIOS ACOMPAÑE CADA CAMINO</span></div>
        {!Capacitor.isNativePlatform() && showInstallInvite && <section role="dialog" aria-label="Instalar Transportes Niquin" style={{position:"relative", width:"min(100% - 28px, 460px)", margin:"0 auto 18px", padding:"17px", borderRadius: "20px", background:"rgba(8,25,42,.94)", border:"1px solid rgba(255,255,255,.22)", boxShadow:"0 16px 38px rgba(0,0,0,.28)", color:"#fff", textAlign:"center"}}>
          <button type="button" aria-label="Cerrar invitación de instalación" onClick={closeInstallInvite} style={{position:"absolute", top:7, right:9, width:32, height:32, border:0, borderRadius:"50%", background:"rgba(255,255,255,.13)", color:"#fff", fontSize:22, cursor:"pointer"}}>×</button>
          <div style={{fontSize:28, marginBottom:5}}>📲</div>
          <strong style={{display:"block", fontSize:16, letterSpacing:".04em"}}>LLEVA NIQUIN EN TU CELULAR</strong>
          <p style={{fontSize:13, lineHeight:1.45, margin:"7px 0 13px", opacity:.9}}>Instala la aplicación una sola vez y abre tus reservas desde el ícono, sin volver a buscar la página.</p>
          {!showInstallHelp ? <>
            <button onClick={installPassengerPwa} style={{width:"100%", border:0, borderRadius:12, padding:"13px 16px", background:"#f5b942", color:"#172638", fontWeight:900, fontSize:14, cursor:"pointer"}}>⬇ INSTALAR PWA</button>
            <button onClick={closeInstallInvite} style={{marginTop:9, border:0, background:"transparent", color:"#d8e3ed", fontSize:12, padding:7, cursor:"pointer"}}>Ahora no</button>
          </> : <>
            <p style={{fontSize:13, lineHeight:1.5, margin:"8px 0 12px"}}>{/iphone|ipad|ipod/i.test(navigator.userAgent) ? "En Safari, toca Compartir y luego «Agregar a pantalla de inicio»." : "En Chrome, abre el menú ⋮ y elige «Instalar aplicación» o «Agregar a pantalla de inicio»."}</p>
            <button onClick={closeInstallInvite} style={{width:"100%", border:0, borderRadius:12, padding:"11px", background:"#f5b942", color:"#172638", fontWeight:800, cursor:"pointer"}}>ENTENDIDO</button>
          </>}
        </section>}
        {!Capacitor.isNativePlatform() && !showInstallInvite && <button type="button" onClick={() => { setShowInstallHelp(false); setShowInstallInvite(true); }} style={{display:"block", margin:"0 auto 14px", padding:"9px 14px", border:"1px solid rgba(255,255,255,.45)", borderRadius:999, background:"rgba(255,255,255,.10)", color:"#fff", fontWeight:800, fontSize:12, cursor:"pointer"}}>📲 INSTALAR TRANSPORTES NIQUIN</button>}
        <button className="welcome-start" onClick={() => { unlockDepartureNoticeAudio(); playUiTapSound(); playChristmasWelcomeSound(); setShowWelcome(false); }}>COMENZAR MI VIAJE <span>→</span></button>
        <small className="welcome-thanks">Gracias por elegirnos. ¡Buen viaje!</small>
      </section>
      <footer>© {new Date().getFullYear()} Transportes Niquin – Huamachuco</footer>
    </main>
  );

  if (loginOpen) return (
    <main className="app-shell">\n      <div className="christmas-3d-scene" aria-hidden="true">
        <span className="xmas-tree xmas-tree-left">🎄</span>
        <span className="xmas-santa">🎅</span>
        <span className="xmas-gift xmas-gift-left">🎁</span>
        <span className="xmas-snowman">⛄</span>
        <span className="xmas-tree xmas-tree-right">🎄</span>
        <span className="xmas-gift xmas-gift-right">🎁</span>
        <span className="xmas-star xmas-star-one">⭐</span>
        <span className="xmas-star xmas-star-two">✨</span>
        <span className="xmas-star xmas-star-three">❄️</span>
      </div>
      <header className="topbar">
        <button className="back-button" onClick={() => setLoginOpen(false)}><ArrowLeft size={18}/> Volver</button>
        <div className="admin-heading"><strong>ACCESO PRIVADO</strong><span>Solo para el dueño</span></div>
        <div className="brand-mark"><ShieldCheck size={22}/><span className="seasonal-brand-badge">{getSeasonDecoration(getSeasonalTheme(clockNow))}</span></div>
      </header>
      <section className="admin-intro">
        <div className="eyebrow">ÁREA RESTRINGIDA</div>
        <h1>Bienvenido, <em>administrador</em></h1>
        <p>Inicia sesión con la cuenta autorizada del propietario. Los pasajeros no necesitan registrarse.</p>
      </section>
      <section className="booking-card login-card">
        <form onSubmit={loginWithEmail}>
          <label className="passenger-field"><span>Correo electrónico</span><input type="email" autoComplete="username" required value={adminEmail} onChange={e => setAdminEmail(e.target.value)} placeholder="Tu correo de administrador"/></label>
          <label className="passenger-field" style={{marginTop:14}}><span>Contraseña</span><input type="password" autoComplete="current-password" required value={adminPassword} onChange={e => setAdminPassword(e.target.value)} placeholder="Tu contraseña"/></label>
          <button className="continue-button" type="submit" disabled={!authReady}>Ingresar al panel <span>→</span></button>
        </form>
        <div className="login-divider">O también puedes</div>
        <button className="google-login" onClick={loginWithGoogle}>Continuar con Google</button>
        {authError && <p className="login-error" role="alert">{authError}</p>}
        <p className="demo-note">Acceso exclusivo del administrador. No existe registro público de pasajeros.</p>
      </section>
      <footer>Transportes Niquin – Huamachuco</footer>
    </main>
  );

  if (adminOpen && authUser?.uid === ADMIN_UID && Capacitor.isNativePlatform() && (!adminDeviceRegistrationChecked || adminDeviceRegistrationRequired)) return (
    <main className="app-shell">
      <header className="topbar">
        <div className="admin-heading"><strong>TRANSPORTES NIQUIN</strong><span>Preparación del teléfono administrador</span></div>
        <div className="brand-mark"><ShieldCheck size={22}/></div>
      </header>
      <section className="booking-card login-card" style={{margin:"24px auto",maxWidth:480,padding:24}}>
        <div className="eyebrow">REGISTRO ÚNICO DEL DISPOSITIVO</div>
        <h1 style={{marginTop:8}}>Registrar este <em>teléfono</em></h1>
        <p style={{lineHeight:1.6}}>Antes de entrar al panel, registra este Android para que pueda recibir las notificaciones de nuevas reservas, incluso cuando la aplicación esté cerrada.</p>
        {!adminDeviceRegistrationChecked
          ? <p role="status">Comprobando si este teléfono ya está registrado…</p>
          : <>
              <button type="button" className="continue-button" onClick={registerAdminDeviceManually} disabled={adminDeviceRegistrationBusy}>
                {adminDeviceRegistrationBusy ? "Registrando teléfono…" : "Registrar este teléfono"}
              </button>
              {adminDeviceRegistrationStatus && <p role="status" aria-live="polite" style={{margin:"14px 0 0",fontSize:13,lineHeight:1.5,overflowWrap:"anywhere",color:adminDeviceRegistrationStatus.startsWith("¡") ? "#17633b" : "#40536a"}}>{adminDeviceRegistrationStatus}</p>}
            </>}
        <button type="button" className="back-button" style={{marginTop:18}} onClick={logoutAdmin}>Cerrar sesión</button>
      </section>
      <footer>Transportes Niquin – Huamachuco</footer>
    </main>
  );

  if (adminOpen && authUser?.uid === ADMIN_UID) return (
    <main className="app-shell">
      <header className="topbar">
        <button className="back-button" onClick={logoutAdmin}><ArrowLeft size={18}/> Cerrar sesión</button>
        <div className="admin-heading"><strong>ADMINISTRACIÓN</strong><span>Tarifas de pasajes</span></div>

        <div className="brand-mark"><Settings size={22}/><span className="seasonal-brand-badge">{getSeasonDecoration(getSeasonalTheme(clockNow))}</span></div>
      </header>
      {newReservationAlert && <button className="booking-card" style={{display:"flex",alignItems:"center",gap:12,width:"100%",textAlign:"left",border:"1px solid #d7a84b",background:"#fff8e8",color:"#14243a",padding:14,cursor:"pointer"}} onClick={() => { setActiveAdminSection("pasajeros"); setNewReservationAlert(null); }}><span style={{fontSize:24}}>🔔</span><span style={{flex:1}}><strong>Nueva reserva recibida</strong><br/><small>{newReservationAlert.passenger} · Asiento {newReservationAlert.seat} · {newReservationAlert.route} · {newReservationAlert.date} · {reservationNoticeCount} aviso(s) nuevo(s)</small></span><strong>VER</strong></button>}
      {activeAdminSection !== "inicio" && <button className="admin-back-home" onClick={() => setActiveAdminSection("inicio")}><ArrowLeft size={16}/> Volver al panel principal</button>}
      <section className="admin-module-home" style={{display: activeAdminSection === "inicio" ? "block" : "none"}}>
        <div className="admin-home-heading"><span className="eyebrow">CENTRO DE OPERACIONES</span><h1>Panel de <em>control</em></h1><p>Selecciona un módulo para administrar tu empresa.</p></div>
        <div className="admin-module-groups">
          <section className="admin-module-group">
            <div className="admin-group-heading"><span className="admin-group-mark"><Route size={16}/></span><div><h2>Operaciones</h2><p>Organiza los viajes y atiende a tus pasajeros.</p></div></div>
            <div className="admin-module-grid">
              <button className="admin-module-card module-routes" onClick={() => setActiveAdminSection("salidas")}><span className="admin-module-icon"><Route size={25}/></span><strong>Salidas y rutas</strong><small>Programar viajes y horarios</small><ChevronRight size={17} className="module-arrow"/></button>
              <button className="admin-module-card module-passengers" onClick={() => setActiveAdminSection("pasajeros")}><span className="admin-module-icon"><Users size={25}/></span><strong>Pasajeros y reservas</strong><small>Consultar y gestionar reservas</small><ChevronRight size={17} className="module-arrow"/></button>
              <button className="admin-module-card module-routes" onClick={() => setActiveAdminSection("disponibilidad")}><span className="admin-module-icon"><BusFront size={25}/></span><strong>Asientos disponibles</strong><small>Ver lugares libres por salida</small><ChevronRight size={17} className="module-arrow"/></button>
              <button className="admin-module-card module-cash" onClick={() => setActiveAdminSection("control-salida")}><span className="admin-module-icon"><ShieldCheck size={25}/></span><strong>Control de salida</strong><small>Abordaje y cierre del viaje</small><ChevronRight size={17} className="module-arrow"/></button>
              <button className="admin-module-card module-qr" onClick={() => { setScannedReservation(null); setScannerFeedback(""); setActiveAdminSection("scanner"); }}><span className="admin-module-icon"><QrCode size={25}/></span><strong>Escanear boleto</strong><small>Verificar reserva y abordaje</small><ChevronRight size={17} className="module-arrow"/></button>
            </div>
          </section>
          <section className="admin-module-group">
            <div className="admin-group-heading"><span className="admin-group-mark"><Wallet size={16}/></span><div><h2>Finanzas</h2><p>Controla tarifas, cobros, gastos e ingresos.</p></div></div>
            <div className="admin-module-grid">
              <button className="admin-module-card module-cash" onClick={() => setActiveAdminSection("caja")}><span className="admin-module-icon"><Banknote size={25}/></span><strong>Caja e ingresos</strong><small>Pagos, gastos y cierres</small><ChevronRight size={17} className="module-arrow"/></button>
              <button className="admin-module-card module-fares" onClick={() => setActiveAdminSection("tarifas")}><span className="admin-module-icon"><Tags size={25}/></span><strong>Tarifas</strong><small>Precios por recorrido</small><ChevronRight size={17} className="module-arrow"/></button>
            </div>
          </section>
          <section className="admin-module-group">
            <div className="admin-group-heading"><span className="admin-group-mark"><History size={16}/></span><div><h2>Seguimiento</h2><p>Consulta la actividad y los avisos del servicio.</p></div></div>
            <div className="admin-module-grid">
              <button className="admin-module-card module-history" onClick={() => setActiveAdminSection("historial")}><span className="admin-module-icon"><History size={25}/></span><strong>Historial de viajes</strong><small>Salidas y pasajeros anteriores</small><ChevronRight size={17} className="module-arrow"/></button>
              <button className="admin-module-card module-messages" onClick={() => setActiveAdminSection("mensajes")}><span className="admin-module-icon"><MessageSquareText size={25}/></span><strong>Mensajes</strong><small>Consultas de pasajeros</small><ChevronRight size={17} className="module-arrow"/></button>
              <button className="admin-module-card module-routes" onClick={() => setActiveAdminSection("avisos-viaje")}><span className="admin-module-icon"><Send size={25}/></span><strong>Avisos de viaje</strong><small>Cuatro avisos del recorrido de ida</small><ChevronRight size={17} className="module-arrow"/></button>
              <button className="admin-module-card module-cash" onClick={() => setActiveAdminSection("alertas")}><span className="admin-module-icon"><ShieldCheck size={25}/></span><strong>Alertas inteligentes</strong><small>Salidas, pagos y asientos</small><ChevronRight size={17} className="module-arrow"/></button>
            </div>
          </section>
          <section className="admin-module-group">
            <div className="admin-group-heading"><span className="admin-group-mark"><QrCode size={16}/></span><div><h2>Herramientas</h2><p>Accesos rápidos para compartir el servicio.</p></div></div>
            <div className="admin-module-grid">
              <button className="admin-module-card module-qr" onClick={() => setActiveAdminSection("qr")}><span className="admin-module-icon"><QrCode size={25}/></span><strong>Compartir por QR</strong><small>Acceso a reservas web</small><ChevronRight size={17} className="module-arrow"/></button>
            </div>
          </section>
        </div>
        <div className="admin-home-footer"><ShieldCheck size={16}/> Administración privada · Transportes Niquin</div>
      </section>
      <section className="booking-card" style={{display: activeAdminSection === "alertas" ? "block" : "none"}}>
        {(() => {
          const todayRows = adminReservations.filter(item => item.date === limaNow.date && item.status !== "cancelled");
          const unpaidRows = adminReservations.filter(item => item.paymentStatus !== "paid" && item.status !== "cancelled" && !isPastReservation(item));
          const todayMovements = cashMovements.filter(item => item.date === limaNow.date);
          const todayIncome = todayMovements.filter(item => item.type === "income").reduce((sum,item) => sum + Number(item.amount || 0),0);
          const todayExpense = todayMovements.filter(item => item.type === "expense").reduce((sum,item) => sum + Number(item.amount || 0),0);
          const upcoming = departures.filter(item => item.active === true && item.date >= limaNow.date).map(item => {
            const time = item.time || (item.origin === "Huamachuco" ? "13:00" : "03:30");
            const departureAt = new Date(item.date + "T" + time + ":00-05:00");
            const minutes = Math.round((departureAt.getTime() - clockNow.getTime()) / 60000);
            const rows = adminReservations.filter(row => row.date === item.date && row.status !== "cancelled" && row.origin && row.destination &&
              journeyDirection(row.origin,row.destination) === journeyDirection(item.origin,item.destination));
            return { item, time, minutes, rows, free: Math.max(0,14-rows.length) };
          }).filter(item => item.minutes >= 0 && item.minutes <= 24*60).sort((a,b) => a.minutes-b.minutes);
          const alerts: Array<{icon:string,title:string,detail:string,level:string}> = [];
          if (upcoming.some(item => item.minutes <= 60)) {
            const next = upcoming.find(item => item.minutes <= 60)!;
            alerts.push({icon:"⏰",title:"Salida próxima",detail:`La ruta ${next.item.origin} → ${next.item.destination} sale a las ${next.time}. Faltan ${next.minutes} minuto(s).`,level:"warning"});
          }
          if (unpaidRows.length) alerts.push({icon:"💰",title:"Pagos pendientes",detail:`${unpaidRows.length} reserva(s) todavía por cobrar · S/ ${unpaidRows.reduce((sum,item)=>sum+Number(item.amount||0),0).toFixed(2)}.`,level:"warning"});
          if (upcoming.some(item => item.free <= 3)) {
            const next = upcoming.find(item => item.free <= 3)!;
            alerts.push({icon:"🪑",title:"Pocos asientos disponibles",detail:`Quedan ${next.free} asiento(s) para ${next.item.origin} → ${next.item.destination} del ${next.item.date}.`,level:"info"});
          }
          if (!alerts.length) alerts.push({icon:"✅",title:"Todo bajo control",detail:"No hay salidas próximas, pagos pendientes ni alertas de disponibilidad que requieran atención inmediata.",level:"success"});
          return <>
            <div className="section-heading"><div><span className="step">11</span><h2><ShieldCheck size={20}/> Alertas inteligentes</h2></div><span className="muted">Actualización en tiempo real</span></div>
            <div className="cash-summary-grid">
              <article><span>Reservas de hoy</span><strong>{todayRows.length}</strong></article>
              <article><span>Por cobrar</span><strong>{unpaidRows.length}</strong></article>
              <article><span>Ingresos de hoy</span><strong>S/ {todayIncome.toFixed(2)}</strong></article>
              <article><span>Gastos de hoy</span><strong>S/ {todayExpense.toFixed(2)}</strong></article>
              <article><span>Saldo del día</span><strong>S/ {(todayIncome-todayExpense).toFixed(2)}</strong></article>
            </div>
            <h3 className="departure-list-title">Avisos que requieren atención</h3>
            {alerts.map((alert,index)=><article className="reservation-row" key={index} style={{borderLeft:`4px solid ${alert.level==="warning"?"#d69b28":alert.level==="success"?"#27956b":"#4786c7"}`}}>
              <div className="reservation-top"><strong>{alert.icon} {alert.title}</strong><span className={alert.level==="warning"?"status-pending":"history-status"}>{alert.level==="warning"?"ATENCIÓN":alert.level==="success"?"AL DÍA":"AVISO"}</span></div>
              <p>{alert.detail}</p>
            </article>)}
            <h3 className="departure-list-title">Próximas salidas publicadas</h3>
            {upcoming.length===0?<p className="demo-note">No hay salidas publicadas dentro de las próximas 24 horas.</p>:upcoming.slice(0,5).map((entry,index)=><article className="cash-movement-row" key={entry.item.id||index}><div><strong>{entry.item.origin} → {entry.item.destination}</strong><span>{entry.item.date} · {entry.time} · {entry.free} asiento(s) libres</span></div><b>{entry.minutes<60?`${entry.minutes} min`:`${Math.floor(entry.minutes/60)} h`}</b></article>)}
            <p className="demo-note">Estas alertas se actualizan mientras la administración está abierta. Los avisos push de reservas nuevas siguen funcionando con la aplicación cerrada; para programar avisos de horario cuando la APK esté cerrada se necesita activar una tarea programada en Cloudflare.</p>
          </>;
        })()}
      </section>

      <section className="booking-card" style={{display: activeAdminSection === "avisos-viaje" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">12</span><h2><Send size={20}/> Avisos de viaje</h2></div><span className="muted">Notificaciones de ida</span></div>
        <p className="demo-note">Selecciona la fecha del viaje. Estos cuatro avisos corresponden únicamente a la ida. La salida desde Turushmalca avisa a todos los pasajeros registrados; las llegadas avisan según el tramo reservado.</p>
        <label className="passenger-field"><span>Fecha del viaje</span><input type="date" value={stopNoticeDate} onChange={e=>setStopNoticeDate(e.target.value)}/></label>
        <h3 className="departure-list-title">Salida Turushmalca → Huamachuco</h3>
        <div className="admin-actions" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(145px,1fr))",gap:9}}>
          {[{stop:"Turushmalca",label:"Saliendo de Turushmalca"},{stop:"Llanten",label:"Llegando a Llanten"},{stop:"Mullate",label:"Llegando a Mullate"},{stop:"San Juan",label:"Llegando a San Juan"}].map(item=><button key={item.stop} type="button" className="small-action" disabled={stopNoticeSaving || !stopNoticeDate} onClick={()=>sendStopNotice(item.stop)}><MapPin size={15}/> {item.label}</button>)}
        </div>
        {stopNoticeSaving && <p className="demo-note">Enviando notificaciones...</p>}
        {stopNoticeFeedback && <p className="booking-feedback" role="status">{stopNoticeFeedback}</p>}
        <p className="demo-note">Los avisos llegan a los pasajeros que activaron las notificaciones en la web o en la app. La salida se envía a todos los registrados para la ida; cada llegada respeta el tramo reservado.</p>
      </section>
      <section className="admin-intro" style={{display: activeAdminSection === "tarifas" ? "block" : "none"}}>
        <div className="eyebrow">PANEL DE CONTROL</div>
        <h1>Tarifas de <em>viaje</em></h1>
        <p>Ingresa el precio que corresponde a cada recorrido. Puedes modificarlo cuando cambien tus tarifas.</p>
      </section>
      <section className="booking-card fare-card" style={{display: activeAdminSection === "tarifas" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">01</span><h2>Pasajes de ida</h2></div><span className="muted">4 trayectos</span></div>
        {routePairs.filter(r => r.direction === "Ida").map(route => <label className="fare-row" key={route.key}><span>{route.origin} <b>→</b> {route.destination}</span><div className="money-input"><span>S/</span><input aria-label={`Precio ${route.origin} a ${route.destination}`} type="number" min="0" step="0.50" placeholder="0.00" value={fares[route.key]} onChange={e => setFares(old => ({...old,[route.key]:e.target.value}))}/></div></label>)}
        <div className="section-heading fare-subheading"><div><span className="step">02</span><h2>Pasajes de retorno</h2></div><span className="muted">4 trayectos</span></div>
        {routePairs.filter(r => r.direction === "Retorno").map(route => <label className="fare-row" key={route.key}><span>{route.origin} <b>→</b> {route.destination}</span><div className="money-input"><span>S/</span><input aria-label={`Precio ${route.origin} a ${route.destination}`} type="number" min="0" step="0.50" placeholder="0.00" value={fares[route.key]} onChange={e => setFares(old => ({...old,[route.key]:e.target.value}))}/></div></label>)}
        <button className="continue-button save-fares" onClick={saveFares} disabled={fareSaving}><Save size={17}/> {fareSaving ? "Guardando..." : "Guardar y sincronizar tarifas"}</button>
        {fareMessage && <p className="demo-note" role="status">{fareMessage}</p>}
      </section>
      <section className="booking-card fare-card admin-departures" style={{display: activeAdminSection === "salidas" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">03</span><h2>Programar salidas</h2></div><span className="muted">Fechas de servicio</span></div>
        <p className="demo-note">{`Publica una sola vez la salida principal Turushmalca → Huamachuco o el retorno Huamachuco → Turushmalca. Automáticamente se habilitan Llanten, Mullate y San Juan como puntos intermedios, compartiendo los mismos 15 asientos. La ida se reserva desde el día anterior hasta las ${reservationSchedule.idaCloseTime}; el retorno, ese mismo día desde las ${reservationSchedule.returnOpenTime} hasta las ${reservationSchedule.returnCloseTime}.`}</p>
        <label className="passenger-field"><span>Ruta de salida</span><select value={departureRoute} onChange={e => setDepartureRoute(e.target.value)}>{[{key:"Turushmalca|Huamachuco",origin:"Turushmalca",destination:"Huamachuco",time:"3:30 a. m."},{key:"Huamachuco|Turushmalca",origin:"Huamachuco",destination:"Turushmalca",time:"1:00 p. m."}].map(route => <option key={route.key} value={route.key}>{route.origin} → {route.destination} · {route.time}</option>)}</select></label>
        <label className="passenger-field departure-date"><span>Fecha en que habrá servicio</span><input type="date" min={limaNow.date} value={departureDate} onChange={e => setDepartureDate(e.target.value)}/></label>
        <button className="continue-button" onClick={saveDeparture} disabled={departureSaving}>{departureSaving ? "Publicando..." : "Publicar fecha de salida"}</button>
        {departureMessage && <p className="booking-feedback">{departureMessage}</p>}
        <h3 className="departure-list-title">Salidas programadas</h3>
        {departures.filter(item => item.active === true).sort((a,b) => a.date.localeCompare(b.date)).map(item => <div className="departure-row" key={item.id}><div><strong>{item.route}</strong><span>{item.date} · {item.time === "13:00" ? "1:00 p. m." : "3:30 a. m."}</span></div><button className="small-action danger" onClick={() => removeDeparture(item)}>Desactivar</button></div>)}
        {departures.filter(item => item.active === true).length === 0 && <p className="demo-note">Todavía no hay salidas publicadas.</p>}
      </section>
      <section className="booking-card fare-card" style={{display: activeAdminSection === "salidas" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">04</span><h2>Horarios de reservas</h2></div><span className="muted">Sin actualizar la APK</span></div>
        <p className="demo-note">Cambia estos horarios cuando lo necesites. Al guardar, la web y las APK conectadas reciben el cambio automáticamente desde Firebase.</p>
        <label className="passenger-field"><span>Cierre de reservas de ida (día de salida)</span><input type="time" value={reservationSchedule.idaCloseTime} onChange={e => setReservationSchedule(old => ({...old, idaCloseTime:e.target.value}))}/></label>
        <label className="passenger-field"><span>Hora de apertura del retorno</span><input type="time" value={reservationSchedule.returnOpenTime} onChange={e => setReservationSchedule(old => ({...old, returnOpenTime:e.target.value}))}/></label>
        <label className="passenger-field"><span>Cierre de reservas de retorno</span><input type="time" value={reservationSchedule.returnCloseTime} onChange={e => setReservationSchedule(old => ({...old, returnCloseTime:e.target.value}))}/></label>
        <button className="continue-button" onClick={saveReservationSchedule} disabled={scheduleSaving}><Save size={17}/> {scheduleSaving ? "Guardando horario..." : "Guardar y sincronizar horario"}</button>
        {scheduleMessage && <p className="booking-feedback" role="status">{scheduleMessage}</p>}
      </section>

      <section className="booking-card" style={{display: activeAdminSection === "control-salida" ? "block" : "none"}}>
        {(() => {
          const [tripOrigin, tripDestination] = adminAvailabilityRoute.split("|");
          const tripRows = adminReservations.filter(item => item.date === adminAvailabilityDate &&
            item.origin && item.destination &&
            journeyDirection(item.origin, item.destination) === journeyDirection(tripOrigin, tripDestination));
          const activeRows = tripRows.filter(item => item.status !== "cancelled");
          const boardedRows = activeRows.filter(item => item.boardingStatus === "boarded");
          const pendingRows = activeRows.filter(item => item.boardingStatus !== "boarded");
          const expectedTotal = activeRows.reduce((sum, item) => sum + Number(item.amount || 0), 0);
          const paidRows = activeRows.filter(item => item.paymentStatus === "paid");
          const paidTotal = paidRows.reduce((sum, item) => sum + Number(item.amount || 0), 0);
          const pendingTotal = Math.max(0, expectedTotal - paidTotal);
          const expenses = cashMovements.filter(item => item.date === adminAvailabilityDate && item.type === "expense").reduce((sum, item) => sum + Number(item.amount || 0), 0);
          const freeSeats = Math.max(0, 15 - activeRows.length);
          return <>
            <div className="section-heading"><div><span className="step">10</span><h2><ShieldCheck size={20}/> Control de salida</h2></div><span className="muted">Antes de iniciar el viaje</span></div>
            <div className="cash-form-grid">
              <label className="passenger-field"><span>Salida</span><select value={adminAvailabilityRoute} onChange={e => setAdminAvailabilityRoute(e.target.value)}><option value="Turushmalca|Huamachuco">Turushmalca → Huamachuco · Ida</option><option value="Huamachuco|Turushmalca">Huamachuco → Turushmalca · Retorno</option></select></label>
              <label className="passenger-field"><span>Fecha del viaje</span><input type="date" value={adminAvailabilityDate} onChange={e => setAdminAvailabilityDate(e.target.value)}/></label>
            </div>
            <div className="cash-summary-grid">
              <article><span>Asientos ocupados</span><strong>{activeRows.length} / 15</strong></article>
              <article><span>Disponibles</span><strong>{freeSeats} / 15</strong></article>
              <article><span>Pasajeros abordados</span><strong>{boardedRows.length}</strong></article>
              <article><span>Faltan verificar</span><strong>{pendingRows.length}</strong></article>
              <article><span>Total esperado</span><strong>S/ {expectedTotal.toFixed(2)}</strong></article>
              <article><span>Dinero cobrado</span><strong>S/ {paidTotal.toFixed(2)}</strong><small>{paidRows.length} pasajero(s) pagaron</small></article>
              <article><span>Por cobrar / diferencia</span><strong>S/ {pendingTotal.toFixed(2)}</strong><small>{activeRows.length - paidRows.length} pasajero(s) pendientes</small></article>
              <article><span>Gastos generales del día</span><strong>S/ {expenses.toFixed(2)}</strong></article>
            </div>
            <h3 className="departure-list-title">Lista de pasajeros</h3>
            {activeRows.length === 0 ? <p className="demo-note">No hay pasajeros registrados para esta salida.</p> : activeRows.map(item => <article className="reservation-row" key={item.id}>
              <div className="reservation-top"><strong>{item.passenger}</strong><span className={item.boardingStatus === "boarded" ? "history-status" : "status-pending"}>{item.boardingStatus === "boarded" ? "ABORDÓ" : "FALTA VERIFICAR"}</span></div>
              <p>Asiento {item.seat} · {item.phone} · {item.paymentStatus === "paid" ? "PAGADO" : "PENDIENTE DE PAGO"}</p>
            </article>)}
            <button className="continue-button" onClick={closeTripDeparture} disabled={activeRows.length === 0}>Cerrar salida y pasar al historial</button>
            <p className="demo-note">El cierre es manual. Para evitar cerrar por error, primero deben verificarse todos los pasajeros activos. Los gastos mostrados corresponden a los movimientos de caja registrados en esa fecha.</p>
          </>;
        })()}
      </section>
      <section className="booking-card admin-availability" style={{display: activeAdminSection === "disponibilidad" ? "block" : "none"}}>
        {(() => {
          const [availabilityOrigin, availabilityDestination] = adminAvailabilityRoute.split("|");
          const locks = seats.map(seat => ({ seat, lock: findJourneySeatLock(seat, adminAvailabilityDate, availabilityOrigin, availabilityDestination) }));
          const occupied = locks.filter(item => !!item.lock).length;
          const free = seats.length - occupied;
          const seatButton = (seat: number) => {
            const lock = locks.find(item => item.seat === seat)?.lock;
            const status = !lock ? "DISPONIBLE" : lock.status === "in_process" ? "EN PROCESO" : lock.status === "confirmed" ? "CONFIRMADO" : "RESERVADO";
            return <div key={seat} className={`seat admin-seat ${!lock ? "admin-seat-free" : "occupied"}`} aria-label={`Asiento ${seat}: ${status}`}>
              <small>{status}</small><b>{String(seat).padStart(2,"0")}</b>
            </div>;
          };
          return <>
            <div className="section-heading"><div><span className="step">09</span><h2><BusFront size={20}/> Asientos disponibles</h2></div><span className="muted">Control de la combi</span></div>
            <p className="demo-note">Consulta en tiempo real qué asientos están libres, reservados o confirmados. La disponibilidad se comparte entre todos los puntos intermedios del mismo viaje.</p>
            <div className="cash-form-grid">
              <label className="passenger-field"><span>Salida</span><select value={adminAvailabilityRoute} onChange={e => setAdminAvailabilityRoute(e.target.value)}><option value="Turushmalca|Huamachuco">Turushmalca → Huamachuco · Ida</option><option value="Huamachuco|Turushmalca">Huamachuco → Turushmalca · Retorno</option></select></label>
              <label className="passenger-field"><span>Fecha del viaje</span><input type="date" value={adminAvailabilityDate} onChange={e => setAdminAvailabilityDate(e.target.value)}/></label>
            </div>
            <div className="cash-summary-grid admin-seat-summary"><article><span>Disponibles</span><strong>{free} / 15</strong></article><article><span>Ocupados o reservados</span><strong>{occupied} / 15</strong></article></div>
            <div className="seat-legend"><span><i className="free"/> Disponible</span><span><i className="taken"/> Reservado / confirmado</span></div>
            <div className="bus-layout admin-bus-layout">
              <div className="driver-row"><span>FRENTE DE LA COMBI</span><span className="window-label">PARABRISAS</span></div>
              <div className="front-seat-row"><div className="driver-seat-card"><BusFront size={20}/><strong>CONDUCTOR</strong><small>No reservable</small></div>{seatButton(1)}{seatButton(2)}</div>
              <div className="window-rails"><span>VENTANAS</span><span>VENTANAS</span></div>
              <div className="rear-seating">
                <div className="seat-row-label">FILA 1 · 3 ASIENTOS</div><div className="seat-grid-three">{seatButton(3)}{seatButton(4)}{seatButton(5)}</div>
                <div className="seat-row-label">FILA 2 · 3 ASIENTOS</div><div className="seat-grid-three">{seatButton(6)}{seatButton(7)}{seatButton(8)}</div>
                <div className="seat-row-label">FILA 3 · 3 ASIENTOS</div><div className="seat-grid-three">{seatButton(9)}{seatButton(10)}{seatButton(11)}</div>
                <div className="seat-row-label">ÚLTIMA FILA · 4 ASIENTOS</div><div className="seat-grid-four">{seatButton(12)}{seatButton(13)}{seatButton(14)}{seatButton(15)}</div>
              </div>
              <div className="rear-label">PARTE POSTERIOR</div>
            </div>
            <p className="demo-note">Los asientos se actualizan automáticamente cuando entra una reserva, una venta directa o se libera un asiento. No se muestran nombres ni teléfonos en este resumen.</p>
          </>;
        })()}
      </section>
      <section className="booking-card" style={{display: activeAdminSection === "scanner" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">07</span><h2>Escanear boleto digital</h2></div><span className="muted">Control de abordaje</span></div>
        <p className="demo-note">Escanea el QR del boleto o escribe el código de reserva. La consulta se valida contra las reservas privadas de Firebase. El sistema anunciará el resultado en voz alta.</p>
        <div className="passenger-field" style={{marginBottom:14}}>
          <span>Voz para anunciar los asientos</span>
          <div style={{display:"flex",gap:8,flexWrap:"wrap",marginTop:8}}>
            {([{id:"femenina",label:"Femenina"},{id:"masculina",label:"Masculina"},{id:"juvenil",label:"Juvenil"}] as const).map(option => <button key={option.id} type="button" className="small-action" aria-pressed={scannerVoiceProfile === option.id} onClick={() => { setScannerVoiceProfile(option.id); try { localStorage.setItem("niquin-scanner-voice", option.id); } catch {} }} style={{background:scannerVoiceProfile === option.id ? "#172b43" : undefined,color:scannerVoiceProfile === option.id ? "#fff" : undefined,border:scannerVoiceProfile === option.id ? "2px solid #d7a84b" : undefined}}>{scannerVoiceProfile === option.id ? "✓ " : ""}{option.label}</button>)}
          </div>
          <button type="button" className="small-action" style={{marginTop:9}} onClick={() => speakScannerMessage("Prueba de voz de Transportes Niquin. Escaneo de asiento listo.", scannerVoiceProfile)}><Volume2 size={15}/> Probar voz seleccionada</button>
          <small style={{display:"block",marginTop:6}}>La voz femenina queda seleccionada por defecto. Las opciones disponibles dependen de las voces instaladas en Android.</small>
        </div>
        <button className="continue-button" onClick={() => { setScannerFeedback(""); setScannerResult("idle"); setScannedReservation(null); setScannerActive(value => !value); }}><QrCode size={18}/>{scannerActive ? "Detener cámara" : "Abrir escáner con cámara"}</button>
        {scannerActive && <video ref={scannerVideoRef} playsInline muted style={{width:"100%",maxHeight:360,objectFit:"cover",borderRadius:16,marginTop:14,background:"#101820"}}/>}
        <label className="continue-button" style={{marginTop:12,cursor:"pointer",display:"flex",justifyContent:"center",alignItems:"center",gap:9}}>
          <QrCode size={18}/> Seleccionar QR desde galería
          <input type="file" accept="image/*" onChange={handleTicketQrFromGallery} style={{display:"none"}}/>
        </label>
        <p className="muted" style={{marginTop:6}}>Puedes elegir una foto o captura del boleto guardada en tu celular. El QR se verificará automáticamente.</p>
        <label className="passenger-field" style={{marginTop:16}}><span>Código manual (opcional)</span><input value={ticketCodeInput} onChange={e => setTicketCodeInput(e.target.value)} placeholder="NIQUIN:..."/></label>
        <button className="small-action" onClick={() => findTicketFromCode(ticketCodeInput)}>Verificar código manual</button>
        {scannerResult !== "idle" && <div role="status" aria-live="assertive" style={{marginTop:18,padding:"22px 16px",borderRadius:18,textAlign:"center",border:"3px solid",borderColor:scannerResult === "valid" || scannerResult === "confirmed" ? "#16834a" : scannerResult === "used" || scannerResult === "cancelled" || scannerResult === "invalid" ? "#bd3030" : "#c47a12",background:scannerResult === "valid" || scannerResult === "confirmed" ? "#e8f8ee" : scannerResult === "used" || scannerResult === "cancelled" || scannerResult === "invalid" ? "#fff0ef" : "#fff6e5",color:"#142235"}}>
          <div style={{fontSize:58,lineHeight:1.1,fontWeight:900}}>{scannerResult === "valid" || scannerResult === "confirmed" ? "✓" : scannerResult === "used" || scannerResult === "cancelled" || scannerResult === "invalid" ? "!" : "⚠"}</div>
          <div style={{fontSize:22,fontWeight:900,letterSpacing:".02em",marginTop:8}}>{scannerResult === "valid" ? "BOLETO VÁLIDO" : scannerResult === "used" ? "BOLETO YA UTILIZADO" : scannerResult === "cancelled" ? "RESERVA CANCELADA" : scannerResult === "invalid" ? "BOLETO NO VÁLIDO" : scannerResult === "confirmed" ? "ABORDAJE CONFIRMADO" : "NO SE PUDO REGISTRAR"}</div>
          {scannedReservation && <div style={{fontSize:34,fontWeight:900,marginTop:8}}>ASIENTO {scannedReservation.seat}</div>}
          {scannedReservation && <div style={{fontSize:18,fontWeight:800,marginTop:5}}>{scannedReservation.passenger}</div>}
          <div style={{fontSize:16,fontWeight:700,marginTop:9}}>{scannerFeedback}</div>
          {scannedReservation && <div style={{display:"flex",justifyContent:"center",gap:8,flexWrap:"wrap",marginTop:12}}>
            <span style={{padding:"7px 12px",borderRadius:999,background:"#ffffff",fontWeight:800}}>PAGO: {scannedReservation.paymentStatus === "paid" ? "REGISTRADO" : "PENDIENTE"}</span>
            <span style={{padding:"7px 12px",borderRadius:999,background:"#ffffff",fontWeight:800}}>ABORDAJE: {scannedReservation.boardingStatus === "boarded" ? "COMPLETADO" : "PENDIENTE"}</span>
          </div>}
        </div>}
        {scannedReservation && <article className="reservation-row" style={{marginTop:14}}><strong>{scannedReservation.passenger}</strong><p>{scannedReservation.route} · {scannedReservation.date} · Asiento {scannedReservation.seat}</p><p>Pago: {scannedReservation.paymentStatus === "paid" ? "PAGADO" : "PENDIENTE · PAGA AL ABORDAR"}</p><p>Reserva: {scannedReservation.status === "cancelled" ? "CANCELADA" : scannedReservation.boardingStatus === "boarded" ? "YA ABORDÓ" : "VÁLIDA"}</p>{scannedReservation.status !== "cancelled" && scannedReservation.boardingStatus !== "boarded" && <button className="continue-button" disabled={boardingSaving} onClick={confirmPassengerBoarding}>{boardingSaving ? "Registrando..." : scannedReservation.paymentStatus === "paid" ? "Confirmar abordaje" : "Cobrar y confirmar abordaje"}</button>}</article>}
      </section>
      <section className="booking-card share-qr-card" style={{display: activeAdminSection === "qr" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">04</span><h2>Compartir reservas por QR</h2></div><span className="muted">Acceso para pasajeros</span></div>
        <div className="share-qr-content">
          <img src="https://api.qrserver.com/v1/create-qr-code/?size=240x240&margin=12&data=https%3A%2F%2Fleoniquin.github.io%2FTransportes-Niquin%2F" alt="Código QR para abrir las reservas de Transportes Niquin" loading="lazy"/>
          <div><strong>Escanea y reserva tu asiento</strong><p>Este código abre directamente la página web de Transportes Niquin. Puedes mostrarlo en el terminal, imprimirlo o compartirlo.</p><a href="https://leoniquin.github.io/Transportes-Niquin/" target="_blank" rel="noreferrer">Abrir página de reservas</a></div>
        </div>
      </section>
      <section className="booking-card cash-dashboard" id="cash-report" style={{display: activeAdminSection === "caja" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">04</span><h2><Wallet size={20}/> Caja y movimientos</h2></div><span className="muted">Control diario</span></div>
        {(() => {
          const today=cashMovements.filter(item=>item.date===limaNow.date);
          const income=today.filter(item=>item.type==="income").reduce((n,item)=>n+Number(item.amount||0),0);
          const expense=today.filter(item=>item.type==="expense").reduce((n,item)=>n+Number(item.amount||0),0);
          const allIncome=cashMovements.filter(item=>item.type==="income").reduce((n,item)=>n+Number(item.amount||0),0);
          const allExpense=cashMovements.filter(item=>item.type==="expense").reduce((n,item)=>n+Number(item.amount||0),0);
          // Las reservas sin pago se muestran como cuentas por cobrar, nunca como efectivo recibido.
          const pendingReservations=adminReservations.filter(item=>item.paymentStatus!=="paid" && item.status!=="cancelled");
          const pendingReservationsTotal=pendingReservations.reduce((n,item)=>n+Number(item.amount||0),0);
          return <>
            <div className="cash-summary-grid"><article><span>Ingresos de hoy</span><strong>S/ {income.toFixed(2)}</strong></article><article><span>Egresos de hoy</span><strong>S/ {expense.toFixed(2)}</strong></article><article><span>Saldo de hoy</span><strong>S/ {(income-expense).toFixed(2)}</strong></article><article><span>Saldo acumulado</span><strong>S/ {(allIncome-allExpense).toFixed(2)}</strong></article><article><span>Reservas por cobrar</span><strong>S/ {pendingReservationsTotal.toFixed(2)}</strong><small>{pendingReservations.length} asiento(s) pendientes</small></article></div>
            <div className="cash-subpanel"><h3><Users size={17}/> Reservas por cobrar</h3><p className="demo-note">Todas las reservas reales aparecen aquí desde que se separan. Cuando registres el cobro por QR o manualmente, desaparecerán de pendientes y el importe pasará a ingresos reales. Las reservas canceladas no se cuentan.</p>
              {pendingReservations.length===0?<p className="demo-note">No hay reservas pendientes de cobro.</p>:pendingReservations.sort((a,b)=>String(a.date||"").localeCompare(String(b.date||""))).map(item=><article className="cash-movement-row" key={item.id} style={{alignItems:"center",gap:12,flexWrap:"wrap"}}><div style={{flex:"1 1 190px"}}><strong>{item.passenger||"Pasajero"} · Asiento {String(item.seat).padStart(2,"0")}</strong><span>{item.route} · Viaje: {item.date} · Pendiente de pago</span></div><b className="cash-positive">S/ {Number(item.amount||0).toFixed(2)}</b><button type="button" className="small-action" style={{background:"#e8f7ee",border:"1px solid #a8d9b8",color:"#17653b",fontWeight:800}} onClick={()=>markReservationPaidFromCash(item)}><CheckCheck size={15}/> Marcar pagado e ingresar a caja</button></article>)}
            </div>
            <div className="cash-subpanel"><h3><PlusCircle size={17}/> Registrar ingreso o egreso</h3>
              <div className="cash-form-grid">
                <label className="passenger-field"><span>Movimiento</span><select value={cashType} onChange={e=>{const v=e.target.value as "income"|"expense";setCashType(v);setCashCategory(v==="income"?"Otros ingresos":"Combustible");}}><option value="income">Ingreso</option><option value="expense">Egreso</option></select></label>
                <label className="passenger-field"><span>Categoría</span><select value={cashCategory} onChange={e=>setCashCategory(e.target.value)}>{(cashType==="income"?["Otros ingresos","Pasaje","Encomiendas","Otros cobros"]:["Combustible","Mantenimiento","Alimentación","Peajes","Repuestos","Otros gastos"]).map(v=><option key={v}>{v}</option>)}</select></label>
                <label className="passenger-field"><span>Concepto / detalle</span><input value={cashDescription} onChange={e=>setCashDescription(e.target.value)} placeholder="Ej. compra de aceite"/></label>
                <label className="passenger-field"><span>Importe (S/)</span><input type="number" min="0.01" step="0.01" value={cashAmount} onChange={e=>setCashAmount(e.target.value)} placeholder="0.00"/></label>
              </div><button className="continue-button" onClick={addCashMovement} disabled={cashSaving}>{cashSaving?"Guardando...":"Guardar movimiento"}</button>{cashFeedback&&<p className="booking-feedback" role="status">{cashFeedback}</p>}
            </div>
            <div className="cash-subpanel"><h3><BusFront size={17}/> Venta directa de pasaje (sin reserva web)</h3><p className="demo-note">Registra al pasajero que llegó directamente. El pago entra a caja y el asiento queda ocupado para evitar una doble venta.</p>
              <div className="cash-form-grid">
                <label className="passenger-field"><span>Ruta</span><select value={cashSaleRoute} onChange={e=>{setCashSaleRoute(e.target.value);setCashSaleAmount(fares[e.target.value]||"");}}>{routePairs.map(route=><option key={route.key} value={route.key}>{route.origin} → {route.destination}</option>)}</select></label>
                <label className="passenger-field"><span>Fecha del viaje</span><input type="date" value={cashSaleDate} onChange={e=>setCashSaleDate(e.target.value)}/></label>
                <label className="passenger-field"><span>Asiento</span><select value={cashSaleSeat} onChange={e=>setCashSaleSeat(e.target.value)}>{seats.map(n=><option key={n} value={n}>Asiento {n}</option>)}</select></label>
                <label className="passenger-field"><span>Nombre del pasajero</span><input value={cashSalePassenger} onChange={e=>setCashSalePassenger(e.target.value)} placeholder="Nombre completo"/></label>
                <label className="passenger-field"><span>Teléfono (opcional)</span><input value={cashSalePhone} onChange={e=>setCashSalePhone(e.target.value)} placeholder="Celular"/></label>
                <label className="passenger-field"><span>Pasaje cobrado (S/)</span><input type="number" min="0.01" step="0.01" value={cashSaleAmount} onChange={e=>setCashSaleAmount(e.target.value)} placeholder={fares[cashSaleRoute]||"0.00"}/></label>
              </div><button className="continue-button" onClick={registerWalkInSale} disabled={cashSaleSaving}>{cashSaleSaving?"Registrando...":"Registrar venta e ingresar a caja"}</button>{cashSaleFeedback&&<p className="booking-feedback" role="status">{cashSaleFeedback}</p>}
            </div>
            <div className="cash-toolbar"><button className="small-action" onClick={closeCashDay}><Wallet size={14}/> Cerrar caja del día</button><button className="small-action secondary" onClick={exportCashCsv}><FileSpreadsheet size={14}/> Exportar Excel (CSV)</button><button className="small-action secondary" onClick={()=>window.print()}><Printer size={14}/> Imprimir / PDF</button></div>
            <h3 className="departure-list-title">Historial de movimientos</h3>
            {cashMovements.length===0?<p className="demo-note">Todavía no hay movimientos en caja.</p>:cashMovements.map(item=><article className="cash-movement-row" key={item.id}><div><strong>{item.description||item.category}</strong><span>{item.date} · {item.category} · {item.type==="income"?"Ingreso":"Egreso"}</span></div><b className={item.type==="income"?"cash-positive":"cash-negative"}>{item.type==="income"?"+":"−"} S/ {Number(item.amount||0).toFixed(2)}</b><button className="small-action danger" onClick={()=>deleteCashMovement(item)} aria-label="Eliminar movimiento"><Trash2 size={14}/></button></article>)}
            <h3 className="departure-list-title">Cierres diarios</h3>
            {cashClosures.length===0?<p className="demo-note">Todavía no se ha cerrado ninguna caja.</p>:cashClosures.map(item=><div className="cash-closure-row" key={item.id}><strong>{item.date}</strong><span>Ingresos S/ {Number(item.income||0).toFixed(2)} · Egresos S/ {Number(item.expense||0).toFixed(2)} · Saldo S/ {Number(item.balance||0).toFixed(2)}</span></div>)}
          </>;
        })()}
      </section>
      <section className="booking-card admin-bookings" style={{display: activeAdminSection === "pasajeros" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">05</span><h2>Pasajeros y reservas</h2></div><span className="muted">{activeReservations.length} pendientes</span></div>
        {reservationLoadError && <p className="demo-note" role="alert">{reservationLoadError}</p>}
        {!reservationLoadError && adminReservations.length === 0 && <p className="demo-note">Todavía no hay reservas registradas.</p>}
        {activeReservations.map(item => <article className="reservation-row" key={item.id}>
          <div className="reservation-top"><strong>{item.passenger}</strong><span className="status-pending">{item.status === "confirmed" ? "CONFIRMADO" : item.status === "in_process" ? "EN PROCESO" : item.status === "cancelled" ? "CANCELADO" : "SEPARADO · SIN PAGO"}</span></div>
          <p>{item.route} · {item.date} · Asiento {item.seat}</p>
          <p>{item.phone} · Tarifa: S/ {Number(item.amount || 0).toFixed(2)} · {item.paymentStatus === "paid" ? "PAGADO" : "PENDIENTE · PAGA AL ABORDAR"}</p>
          <div className="admin-actions">
            {item.status !== "cancelled" && <button className="small-action" onClick={() => downloadReservationTicket(item)}><QrCode size={14}/> Generar / descargar boleta</button>}
            {item.paymentStatus !== "paid" && <button className="small-action" onClick={() => registerReservationPayment(item)}>Cobrar y registrar viaje (sin QR)</button>}{item.paymentStatus === "paid" && item.boardingStatus !== "boarded" && <button className="small-action" onClick={() => markReservationTraveled(item)}>Registrar viaje realizado</button>}<button className="small-action" onClick={() => changeReservationStatus(item, "confirmed")}>Confirmar asiento</button>
            <button className="small-action secondary" onClick={() => changeReservationStatus(item, "in_process")}>En proceso</button>
            <button className="small-action danger" onClick={() => changeReservationStatus(item, "cancelled")}>Cancelar y liberar</button>
            <button className="small-action danger" onClick={() => deleteReservation(item)}>Eliminar reserva</button>
          </div>
        </article>)}
      </section>
      <section className="booking-card admin-bookings admin-messages" style={{display: activeAdminSection === "mensajes" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">06</span><h2>Mensajes de pasajeros</h2></div><span className="muted">{adminMessages.filter(item => item.status !== "read").length} nuevos</span></div>
        {adminMessages.length === 0 && <p className="demo-note">Todavía no hay mensajes recibidos.</p>}
        {adminMessages.map(item => <article className="message-row" key={item.id}>
          <div className="reservation-top"><strong>{item.senderName || "Pasajero"}</strong><span className={item.status === "read" ? "message-read" : "status-pending"}>{item.status === "read" ? "LEÍDO" : "NUEVO"}</span></div>
          {item.phone && <p>Contacto: {item.phone}</p>}
          <p className="message-body">{item.message}</p>
          <div className="admin-actions">{item.phone && <a className="small-action" href={`https://wa.me/51${item.phone.replace(/\D/g, "").replace(/^51/, "")}`} target="_blank" rel="noreferrer">Responder por WhatsApp</a>}{item.status !== "read" && <button className="small-action secondary" onClick={() => markMessageRead(item)}><CheckCheck size={14}/> Marcar leído</button>}</div>
        </article>)}
      </section>
      <section className="booking-card admin-history-card" style={{display: activeAdminSection === "historial" ? "block" : "none"}}>
        <div className="section-heading"><div><span className="step">08</span><h2><History size={20}/> Historial de viajes</h2></div><span className="muted">{completedReservations.length + expiredReservations.length} pasajeros · {departures.filter(item => item.active !== true).length} salidas</span></div>
        <h3 className="departure-list-title">Pasajeros que viajaron y pagaron</h3>
        {completedReservations.length === 0
          ? <p className="demo-note">Todavía no hay pasajeros con viaje realizado y pago registrado.</p>
          : completedReservations.sort((a,b) => String(b.date||"").localeCompare(String(a.date||""))).map(item => <article className="reservation-row" key={item.id}>
            <div className="reservation-top"><strong>{item.passenger}</strong><span className="history-status">VIAJÓ Y PAGÓ</span></div>
            <p>{item.route} · {item.date} · Asiento {item.seat}</p>
            <p>{item.phone || "Sin teléfono"} · Importe: S/ {Number(item.amount || 0).toFixed(2)}</p>
          </article>)}
        <h3 className="departure-list-title">Reservas de fechas anteriores</h3>
        {expiredReservations.length === 0
          ? <p className="demo-note">No hay reservas de fechas anteriores pendientes de clasificar.</p>
          : expiredReservations.sort((a,b) => String(b.date||"").localeCompare(String(a.date||""))).map(item => <article className="reservation-row" key={item.id}>
            <div className="reservation-top"><strong>{item.passenger}</strong><span className="history-status">{item.status === "cancelled" ? "CANCELADA" : item.paymentStatus === "paid" ? "PAGADA · VIAJE SIN CONFIRMAR" : "FECHA VENCIDA · PAGO PENDIENTE"}</span></div>
            <p>{item.route} · {item.date} · Asiento {item.seat}</p>
            <p>{item.phone || "Sin teléfono"} · Importe: S/ {Number(item.amount || 0).toFixed(2)}</p>
          </article>)}
        <h3 className="departure-list-title">Salidas anteriores</h3>
        {departures.filter(item => item.active !== true).sort((a,b) => b.date.localeCompare(a.date)).length === 0
          ? <p className="demo-note">Todavía no hay salidas anteriores. Las salidas desactivadas aparecerán aquí.</p>
          : departures.filter(item => item.active !== true).sort((a,b) => b.date.localeCompare(a.date)).map(item => <article className="departure-row" key={item.id}><div><strong>{item.route || `${item.origin} → ${item.destination}`}</strong><span>{item.date} · {item.time === "13:00" ? "1:00 p. m." : "3:30 a. m."}</span>{item.closureSummary && <small style={{display:"block",marginTop:6}}>Pasajeros: {item.closureSummary.reservationCount ?? 0} · Abordaron: {item.closureSummary.boardedCount ?? 0} · Esperado: S/ {Number(item.closureSummary.expectedTotal || 0).toFixed(2)} · Cobrado: S/ {Number(item.closureSummary.receivedTotal || 0).toFixed(2)} · Pendiente: S/ {Number(item.closureSummary.pendingTotal || 0).toFixed(2)}</small>}</div><span className="history-status">FINALIZADO / DESACTIVADO</span></article>)}
      </section>
      <footer>Transportes Niquin – Huamachuco</footer>
    </main>
  );

  return (
    <main className="app-shell passenger-app">\n      <div className="christmas-3d-scene" aria-hidden="true">
        <span className="xmas-tree xmas-tree-left">🎄</span>
        <span className="xmas-santa">🎅</span>
        <span className="xmas-gift xmas-gift-left">🎁</span>
        <span className="xmas-snowman">⛄</span>
        <span className="xmas-tree xmas-tree-right">🎄</span>
        <span className="xmas-gift xmas-gift-right">🎁</span>
        <span className="xmas-star xmas-star-one">⭐</span>
        <span className="xmas-star xmas-star-two">✨</span>
        <span className="xmas-star xmas-star-three">❄️</span>
      </div>
      <header className="topbar">
        <div className="brand-mark"><BusFront size={25} /><span className="seasonal-brand-badge">{getSeasonDecoration(getSeasonalTheme(clockNow))}</span></div>
        <div><strong>TRANSPORTES NIQUIN</strong><span>Turushmalca – Huamachuco</span></div>
        {WEB_PASSENGER_ONLY && <button className="sound-toggle" onClick={() => { if (!soundEnabled) unlockDepartureNoticeAudio(); else if (departureNoticeAudio) { departureNoticeAudio.pause(); departureNoticeAudio.currentTime = 0; } setSoundEnabled(value => !value); }} aria-label={soundEnabled ? "Desactivar sonidos" : "Activar sonidos"} title={soundEnabled ? "Sonidos activados" : "Activar sonidos"}>{soundEnabled ? <Volume2 size={17}/> : <VolumeX size={17}/>}<span>{soundEnabled ? "SONIDO" : "MUDO"}</span></button>}
        {!WEB_PASSENGER_ONLY && <button className="admin-button" onClick={() => { setAuthError(""); setLoginOpen(true); }}><Settings size={15}/> Admin</button>}
      </header>
      {RESERVATION_TEST_MODE && <div role="status" style={{margin:"12px 16px",padding:"12px 16px",borderRadius:14,border:"1px solid #d5a84b",background:"#fff7df",color:"#704d12",fontWeight:800,textAlign:"center"}}>MODO PRUEBA ACTIVADO · Las confirmaciones son simuladas. No se guarda nada ni se bloquean asientos reales.</div>}
      <section className="hero">
        <div className="eyebrow">VIAJA CÓMODO, VIAJA SEGURO</div>
        <div className="seasonal-signature" aria-label="Transportes Niquin">
          <span className="seasonal-signature-icon">{getSeasonDecoration(getSeasonalTheme(clockNow))}</span>
          <span>TRANSPORTES NIQUIN</span>
          <span className="seasonal-signature-spark">✧</span>
        </div>
        <h1>Tu próximo viaje<br/><em>comienza aquí.</em></h1>
        <p>Elige tu ruta y reserva el asiento que prefieras.</p>
        <div className="hero-route"><RouteMap progress={combiProgress} returning={combiIsReturning} status={combiMapStatus}/></div>
      </section>
      <details className="passenger-my-trip-option">
        <summary><span className="my-trip-option-icon"><QrCode size={18}/></span><span><strong>Mi viaje</strong><small>Consultar reserva y boleto QR</small></span><span className="my-trip-chevron">⌄</span></summary>
      <section id="passenger-my-trip" className="booking-card passenger-feature-card" style={{marginTop:22,border:"1px solid rgba(193,151,76,.35)",background:"linear-gradient(145deg,#fff 0%,#f7f8fc 100%)"}}>
        <div className="section-heading"><div><span className="step"><QrCode size={15}/></span><h2>Mi viaje</h2></div><span className="muted">Busca tus asientos</span></div>
        <p style={{color:"#66758a",fontSize:14,lineHeight:1.55,margin:"0 0 14px"}}>Escribe tu nombre completo tal como lo registraste o tu número completo de celular para ver todas tus reservas y asientos.</p>
        <label className="passenger-field"><span>Nombre completo o celular</span><input value={myTripSearch} onChange={e=>setMyTripSearch(e.target.value)} placeholder="Nombre y apellidos o número celular" autoComplete="name"/></label>
        <button className="continue-button" onClick={lookupMyTrip} disabled={myTripLoading}>{myTripLoading ? "Buscando..." : "Buscar mis reservas"} <span>→</span></button>
        {myTripError && <p className="booking-feedback" role="status">{myTripError}</p>}
        {myTripReservations.length > 0 && <div style={{display:"grid",gap:12,marginTop:16}}>
          <strong style={{color:"#172b43"}}>Encontramos {myTripReservations.length} asiento(s) reservado(s)</strong>
          {myTripReservations.map((reservation:any) => <div key={reservation.id} style={{padding:16,borderRadius:16,background:"#eef3f9",border:"1px solid #d9e2ef",color:"#172b43"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginBottom:12}}><strong style={{fontSize:16}}>{reservation.passenger}</strong><span style={{fontSize:11,fontWeight:800,letterSpacing:1,color:"#8b641e"}}>NIQUIN</span></div>
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12,fontSize:13}}>
              <div><small style={{display:"block",color:"#68788d"}}>Ruta</small><b>{reservation.origin} → {reservation.destination}</b></div>
              <div><small style={{display:"block",color:"#68788d"}}>Fecha</small><b>{reservation.date}</b></div>
              <div><small style={{display:"block",color:"#68788d"}}>Asiento</small><b>{String(reservation.seat).padStart(2,"0")}</b></div>
              <div><small style={{display:"block",color:"#68788d"}}>Código</small><b style={{overflowWrap:"anywhere"}}>{reservation.id}</b></div>
            </div>
            <button className="small-action" style={{marginTop:14,width:"100%"}} onClick={()=>downloadReservationTicket(reservation, true)}><MessageCircle size={16}/> Enviar imagen por WhatsApp</button>
            <a className="contact-whatsapp" style={{justifyContent:"center",textDecoration:"none",marginTop:9}} href={"https://wa.me/?text="+encodeURIComponent("Mi boleto de Transportes Niquin\n"+reservation.origin+" → "+reservation.destination+"\nFecha: "+reservation.date+"\nAsiento: "+String(reservation.seat).padStart(2,"0")+"\nCódigo: "+reservation.id)} target="_blank" rel="noreferrer"><MessageCircle size={17}/> Compartir por WhatsApp</a>
          </div>)}
        </div>}
      </section>
      </details>
      <section id="passenger-booking" className="booking-card passenger-booking-card">
        <div className="section-heading"><div><span className="step">01</span><h2>Elige tu asiento</h2></div><span className="muted">Selecciona tu ruta y lugar</span></div>
        <div className="direction-switch">
          {showIdaOption && <button className={direction === "ida" ? "active" : ""} onClick={() => changeDirection("ida")}>IDA</button>}
          {showReturnOption && <button className={direction === "vuelta" ? "active" : ""} onClick={() => changeDirection("vuelta")}>RETORNO</button>}
          {!showIdaOption && !showReturnOption && <span className="demo-note">Las reservas están temporalmente cerradas.</span>}
        </div>
        <div className="field-grid">
          <label><span><MapPin size={15}/> Origen</span><select value={origin} onChange={e => {const value=e.target.value;setOrigin(value);setSelectedSeats([]);playUiTapSound(); playDepartureNoticeSound();void speakPassengerNotice(`Origen seleccionado: ${value}.`);}}>{routeOptions.map(s => <option key={s}>{s}</option>)}</select></label>
          <div className="swap"><ArrowLeftRight size={18}/></div>
          <label><span><MapPin size={15}/> Destino</span><select value={destination} onChange={e => {const value=e.target.value;setDestination(value);setSelectedSeats([]);playUiTapSound(); playDepartureNoticeSound();void speakPassengerNotice(`Destino seleccionado: ${value}.`);}}>{destinationOptions.map(s => <option key={s}>{s}</option>)}</select></label>
          <div className="date-field departure-notice">
            <span><CalendarDays size={15}/> Fecha programada por la empresa</span>
            {nextPublishedDeparture ? <>
              <div className="departure-notice-card">
                <span className="departure-notice-kicker">PRÓXIMA SALIDA PROGRAMADA</span>
                <strong>{new Date(nextPublishedDeparture.date + "T12:00:00").toLocaleDateString("es-PE", { day: "numeric", month: "long" })}</strong>
                <b>{direction === "ida" ? "¡Este día tendremos salida de ruta!" : "¡Este día tendremos viaje de retorno!"}</b>
                <small>Hora de salida: {nextPublishedDeparture.time === "13:00" ? "1:00 p. m." : "3:30 a. m."}</small>
              </div>
            </> : <div className="departure-notice-card no-departure"><strong>No hay reservas disponibles</strong><small>La empresa todavía no ha publicado una nueva fecha de salida.</small></div>}
          </div>
        </div>
        {availableDepartures.length === 0 && <p className="demo-note">{direction === "ida"
          ? "No hay reservas disponibles por ahora. Cuando la empresa publique una nueva fecha, aparecerá aquí automáticamente."
          : limaNow.time < reservationSchedule.returnOpenTime
            ? "No hay reservas disponibles por ahora. Cuando la empresa publique una fecha de retorno, aparecerá aquí automáticamente."
            : limaNow.time > reservationSchedule.returnCloseTime
              ? "No hay reservas disponibles por ahora. La empresa anunciará aquí la próxima fecha de retorno."
              : "No hay reservas disponibles. La empresa todavía no ha publicado una fecha de retorno."}</p>}
        {selectedDeparture && <div className="fare-display"><span>Hora de salida</span><strong>{selectedDeparture.time === "13:00" ? "1:00 p. m." : "3:30 a. m."}</strong></div>}
        <div className="fare-display"><span>Precio del pasaje</span><strong>{currentFare && Number(currentFare) > 0 ? `S/ ${Number(currentFare).toFixed(2)}` : "Tarifa por confirmar"}</strong></div>
        <div className="booking-progress" aria-label={bookingStep === "seats" ? "Paso 1 de 2" : "Paso 2 de 2"}>
          <div className={bookingStep === "seats" ? "booking-progress-step active" : "booking-progress-step complete"}><span>1</span><b>Asiento</b></div>
          <i className={bookingStep === "details" ? "filled" : ""}/>
          <div className={bookingStep === "details" ? "booking-progress-step active" : "booking-progress-step"}><span>2</span><b>Tus datos</b></div>
        </div>
        {bookingStep === "seats" ? <>
          <div className="booking-step-banner"><span className="booking-step-number">01</span><div><strong>Elige tu asiento</strong><small>Toca un asiento libre para continuar con tu reserva.</small></div><span className="booking-step-count">15 asientos</span></div>
          <div className="seat-legend"><span><i className="free"/> Libre</span><span><i className="chosen"/> Tu elección</span><span><i className="taken"/> Ocupado</span></div>
          {!seatLocksReady && !RESERVATION_TEST_MODE && <p className="seat-sync-note" role="status">⌛ Sincronizando disponibilidad… puedes ver los asientos mientras actualizamos las reservas.</p>}
          <div className="bus-layout passenger-floorplan">
            <div className="floorplan-end floorplan-front"><span>FRENTE DE LA COMBI</span><small>PARABRISAS</small></div>
            <div className="floorplan-body">
              <div className="floorplan-front-row">
                <div className="floorplan-driver"><BusFront size={22}/><strong>CONDUCTOR</strong><small>No reservable</small></div>
                <div className="floorplan-seat">{renderSeat(1, "VENTANA")}</div>
                <div className="floorplan-seat">{renderSeat(2, "VENTANA")}</div>
              </div>
              <div className="floorplan-passenger-row"><span>FILA 1</span><div className="floorplan-seat-group">{renderSeat(3, "VENTANA")}{renderSeat(4, "CENTRO")}{renderSeat(5, "PASILLO")}</div></div>
              <div className="floorplan-passenger-row"><span>FILA 2</span><div className="floorplan-seat-group">{renderSeat(6, "VENTANA")}{renderSeat(7, "CENTRO")}{renderSeat(8, "PASILLO")}</div></div>
              <div className="floorplan-passenger-row"><span>FILA 3</span><div className="floorplan-seat-group">{renderSeat(9, "VENTANA")}{renderSeat(10, "CENTRO")}{renderSeat(11, "PASILLO")}</div></div>
              <div className="floorplan-last-row"><span>ÚLTIMA FILA · 4 ASIENTOS</span><div className="floorplan-seat-group four">{renderSeat(12, "VENTANA")}{renderSeat(13, "CENTRO")}{renderSeat(14, "CENTRO")}{renderSeat(15, "VENTANA")}</div></div>
            </div>
            <div className="floorplan-end floorplan-rear"><span>PARTE POSTERIOR</span><small>15 ASIENTOS DE PASAJEROS</small></div>
          </div>
          <p className="demo-note">Toca un asiento disponible. Tu selección se abrirá en la siguiente pantalla para completar tus datos.</p>
        </> : <>
          <div className="booking-step-banner details-step-banner"><button className="booking-step-back" type="button" onClick={() => setBookingStep("seats")}><ArrowLeft size={17}/> Asientos</button><div><strong>Completa tu reserva</strong><small>Ya casi tienes tu viaje separado.</small></div><span className="booking-step-number">02</span></div>
          <div className="selected-seat-showcase"><span>ASIENTO{selectedSeats.length > 1 ? "S" : ""} SELECCIONADO{selectedSeats.length > 1 ? "S" : ""}</span><strong>{selectedSeats.map(seat => seat.toString().padStart(2,"0")).join(" · ")}</strong><small>{origin} → {destination} · {bookingDate || "Fecha por confirmar"}</small></div>
          <div className="booking-details-fields"><label className="passenger-field"><span>Nombre y apellido</span><input value={passenger} onChange={e => setPassenger(e.target.value)} placeholder="Escribe tu nombre completo" autoComplete="name"/></label><label className="passenger-field phone-field"><span>Teléfono de contacto</span><input type="tel" value={phone} onChange={e => { setPhone(e.target.value); setPassengerPushStatus(""); }} placeholder="Tu número de celular" autoComplete="tel"/></label></div>
          
          <div className="selection-summary"><div><span>Asientos</span><strong>{selectedSeats.length ? selectedSeats.map(seat => seat.toString().padStart(2,"0")).join(", ") : "Ninguno"}</strong></div><div><span>Trayecto</span><strong>{origin} → {destination}</strong></div><div><span>Total del viaje</span><strong>{currentFare && Number(currentFare) > 0 && selectedSeats.length ? "S/ " + (Number(currentFare) * selectedSeats.length).toFixed(2) : "Por confirmar"}</strong></div></div>
          <button className="booking-add-seat" type="button" onClick={() => setBookingStep("seats")}><PlusCircle size={17}/> Agregar otro asiento para mi familia</button>
          <button type="button" className="continue-button" onClick={submitBooking} disabled={bookingSaving || selectedSeats.length === 0}>{bookingSaving ? "Separando..." : "Confirmar reserva · " + selectedSeats.length + " asiento(s)"} <span>→</span></button>
          {bookingMessage && <p className="booking-feedback" role="status">{bookingMessage}</p>}
        </>}
        {reservationCelebration && createPortal(<div className="reservation-celebration" role="status" aria-live="polite">
          <div className="celebration-content">
            <div className="celebration-glow"></div><div className="celebration-check">✓</div>
            <span className="celebration-kicker">¡RESERVA EXITOSA!</span>
            <h2>¡Muchas gracias!</h2>
            <p>Gracias por separar tu asiento con <strong>Transportes Niquin</strong>. Tu reserva quedó registrada. ¡Te esperamos para viajar!</p>
            <div className="celebration-ticket">ASIENTO SEPARADO · BUEN VIAJE</div>
            <div className="digital-ticket-list"><strong>TU BOLETO DIGITAL</strong>{bookingTickets.map(ticket => <article className="digital-ticket-preview" key={ticket.id}>
              <div className="digital-ticket-top"><span>TRANSPORTES NIQUIN</span><QrCode size={20}/></div>
              <div className="digital-ticket-route"><small>RUTA</small><b>{ticket.origin} <span>→</span> {ticket.destination}</b></div>
              <div className="digital-ticket-meta"><div><small>FECHA</small><b>{ticket.date}</b></div><div><small>ASIENTO</small><b>{String(ticket.seat).padStart(2,"0")}</b></div></div>
              <div className="digital-ticket-passenger">{ticket.passenger}</div>
              <button type="button" className="digital-ticket-download" onClick={() => downloadReservationTicket(ticket, true)}><MessageCircle size={17}/> Enviar a mi WhatsApp</button>
            </article>)}</div>
            <div className="passenger-push-optin"><button type="button" className="small-action" onClick={() => enablePassengerPush()} disabled={passengerPushSaving}>{passengerPushSaving ? "Activando avisos..." : "🔔 Activar avisos de mi viaje"}</button><small>Recibirás avisos cuando la combi pase por los puntos de tu recorrido. No necesitas WhatsApp ni instalar otra app.</small>{passengerPushStatus && <p className="booking-feedback" role="status">{passengerPushStatus}</p>}</div>
            <button type="button" onClick={() => setReservationCelebration(false)}>Continuar</button>
          </div>
        </div>, document.body)}
        <div id="passenger-help" className="driver-contact">
          <strong>¿Necesitas ayuda o quieres consultar algo?</strong>
          <p>Comunícate con el conductor por tu medio preferido.</p>
          <a className="contact-whatsapp" href="https://wa.me/51973036808?text=Hola%2C%20necesito%20informaci%C3%B3n%20sobre%20mi%20viaje." target="_blank" rel="noreferrer"><MessageCircle size={18}/> Contactar por WhatsApp</a>
          <button className="contact-inapp" onClick={() => { playUiTapSound(); setContactFeedback(""); setContactOpen(true); }}><MessageSquare size={18}/> Enviar mensaje desde la app</button>
        </div>
        {contactOpen && <div className="contact-modal-backdrop" role="presentation" onClick={() => setContactOpen(false)}>
          <section className="contact-modal" role="dialog" aria-modal="true" aria-labelledby="contact-title" onClick={e => e.stopPropagation()}>
            <button className="contact-close" onClick={() => { playUiTapSound(); setContactOpen(false); }} aria-label="Cerrar">×</button>
            <div className="contact-modal-icon"><MessageSquare size={24}/></div>
            <h2 id="contact-title">Escríbenos</h2>
            <p>Tu mensaje llegará directamente al panel privado de la empresa.</p>
            <label className="passenger-field"><span>Tu nombre (opcional)</span><input value={contactName} onChange={e => setContactName(e.target.value)} placeholder="Nombre"/></label>
            <label className="passenger-field"><span>Teléfono (opcional)</span><input type="tel" value={contactPhone} onChange={e => setContactPhone(e.target.value)} placeholder="Número para responderte"/></label>
            <label className="passenger-field"><span>Mensaje</span><textarea rows={4} maxLength={1500} value={contactText} onChange={e => setContactText(e.target.value)} placeholder="Escribe aquí tu consulta..."/></label>
            <button className="continue-button" onClick={sendContactMessage} disabled={contactSaving}>{contactSaving ? "Enviando..." : "Enviar mensaje"} <Send size={16}/></button>
            {contactFeedback && <p className="booking-feedback" role="status">{contactFeedback}</p>}
          </section>
        </div>}
        <p className="terms">Al continuar, tu asiento quedará separado sin pago.</p>
      </section>
      <footer>© {new Date().getFullYear()} Transportes Niquin – Huamachuco</footer>
    </main>
  );
}