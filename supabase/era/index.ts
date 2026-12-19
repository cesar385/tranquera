// Servidor de Era para Tranquera: bot único de Telegram para todas las empresas, activación de planes,
// cobro automático con Mercado Pago, IA de respaldo, clima y botones de arrepentimiento y baja.
import { createClient } from "npm:@supabase/supabase-js@2.118.0";
import { crearEra } from "./era-core.js";

const URL_SB = Deno.env.get("SUPABASE_URL")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const TOKEN = Deno.env.get("TELEGRAM_TOKEN") ?? "";
const GROQ = Deno.env.get("GROQ_API_KEY") ?? "";     // transcripción de audios (recomendado: rápido y barato)
const OPENAI = Deno.env.get("OPENAI_API_KEY") ?? ""; // alternativa si no hay GROQ_API_KEY
const AUDIO_MAX_SEG = 120;
const db = createClient(URL_SB, SERVICE, { auth: { persistSession: false } });
const FN_URL = `${URL_SB}/functions/v1/era`;
const PRUEBA_DIAS = 15;
const LIC_PUB = {"kty": "EC", "crv": "P-256", "x": "jPHuV6w2HiDa9YWkq8XUZ0pZqlxCh32mKijVTtMFhcw", "y": "A2x3H3zF3GWvbP1nNaSnZSm8EBy7hnu5CNfZnJT3RWs"};
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };

async function secreto(): Promise<string> {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("era-webhook:" + TOKEN));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 48);
}
async function tg(metodo: string, params: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${metodo}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(params) });
  return await r.json();
}
const enviar = (chat: number, text: string, extra: Record<string, unknown> = {}) => tg("sendMessage", { chat_id: chat, text: text.slice(0, 4000), disable_web_page_preview: true, ...extra });
const BOTON_DESHACER = { reply_markup: { inline_keyboard: [[{ text: "↩️ Deshacer este registro", callback_data: "undo" }]] } };

// Audios: Telegram guarda el archivo; lo bajamos y lo pasamos a texto con Whisper (Groq u OpenAI).
async function transcribir(fileId: string, pista: string): Promise<string> {
  const f = await tg("getFile", { file_id: fileId });
  if (!f.ok) throw new Error("No pude bajar el audio de Telegram.");
  const audio = await (await fetch(`https://api.telegram.org/file/bot${TOKEN}/${f.result.file_path}`)).blob();
  const nombre = (f.result.file_path.split("/").pop() || "audio.ogg").replace(/\.oga$/, ".ogg");
  const prov = GROQ ? { url: "https://api.groq.com/openai/v1/audio/transcriptions", key: GROQ, model: "whisper-large-v3-turbo" } : { url: "https://api.openai.com/v1/audio/transcriptions", key: OPENAI, model: "whisper-1" };
  const fd = new FormData();
  fd.append("file", audio, nombre);
  fd.append("model", prov.model);
  fd.append("language", "es");
  fd.append("temperature", "0");
  fd.append("response_format", "json");
  fd.append("prompt", pista.slice(0, 800));
  const r = await fetch(prov.url, { method: "POST", headers: { Authorization: `Bearer ${prov.key}` }, body: fd });
  if (!r.ok) { console.error("transcripción", r.status, await r.text()); throw new Error("No pude pasar el audio a texto."); }
  return String((await r.json()).text || "").trim();
}
// vocabulario del campo para que la transcripción escriba bien los nombres
function pistaCampo(data: any): string {
  const pots = (data?.potreros || []).map((p: any) => p.nombre).slice(0, 40);
  const ins = (data?.insumos || []).map((i: any) => i.nombre).slice(0, 30);
  return `Registro de campo en Argentina. Potreros: ${pots.join(", ")}. Insumos: ${ins.join(", ")}. Vacas, vaquillonas, terneros, terneras, novillos, toros, milímetros, hectáreas, pulverización, siembra, cosecha.`;
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

function aTexto(html: string): string {
  let t = String(html)
    .replace(/<p><a [^>]*class="btn[^"]*"[^>]*>.*?<\/a><\/p>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n").replace(/<(div|table|ul|p)\b/gi, "\n<$1")
    .replace(/<\/(p|li|tr|h\d|ul|table|div)>/gi, "\n").replace(/<li>/gi, "• ").replace(/<\/t[dh]>/gi, " · ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  return t.split("\n").map((l) => l.replace(/(\s·\s*)+$/, "").replace(/\s+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
const hoyAR = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const masDias = (f: string, n: number) => { const d = new Date(f.slice(0, 10) + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fD = (s: string) => s.split("-").reverse().join("/");

function estadoPlan(org: { lic: any; created_at: string }) {
  const h = hoyAR(), L = org.lic;
  if (L && L.h >= h) return { activo: true, telegram: true, nombre: L.p === "pro" ? "Tranquera Pro" : "Tranquera" };
  const fin = masDias(org.created_at, PRUEBA_DIAS);
  if (!L && h <= fin) return { activo: true, telegram: true, nombre: "Prueba" };
  return { activo: false, telegram: false, nombre: "" };
}

const AYUDA_TG = (campo: string, pots: string[]) => `Soy Era, la asistente de ${campo}. Escribime o mandame un audio con lo que pasó en el campo y lo registro en Tranquera. Por ejemplo:
• Llovieron 25 mm ayer
• Nacieron 6 terneros en ${pots[0] || "Lote 1"}
• Moví 20 vacas de ${pots[0] || "Lote 1"} a ${pots[1] || "Lote 2"}
• Usé 20 litros de glifosato en ${pots[1] || "Lote 2"}
• Tarea: vacunar terneros el viernes

También podés preguntarme:
• ¿Cuánta lluvia cayó este año?
• ¿Qué potreros están en descanso?
• ¿Qué insumos están bajo mínimo?

Comandos: /resumen · /deshacer · /campo · /ayuda`;


// ───────────── Configuración extra (secretos en Supabase → Edge Functions → Secrets) ─────────────
const MP_TOKEN = Deno.env.get("MP_ACCESS_TOKEN") ?? "";        // Mercado Pago → Tus integraciones → Credenciales de producción
const MP_SECRET = Deno.env.get("MP_WEBHOOK_SECRET") ?? "";     // Mercado Pago → Webhooks → Clave secreta
const APP_URL = Deno.env.get("APP_URL") ?? "https://cesar385.github.io/tranquera/";
const AVISOS_TG = Deno.env.get("AVISOS_TG") ?? "";             // tu chat de Telegram para recibir avisos (mandale /miid al bot)
const COTIZACION = +(Deno.env.get("COTIZACION_USD") ?? 0);     // opcional: pesos por dólar fijos; si no, se usa el dólar oficial del día
const IA_MODELO = Deno.env.get("IA_MODELO") ?? "llama-3.3-70b-versatile";
const IA_MAX_DIA = +(Deno.env.get("IA_MAX_DIA") ?? 300);       // tope de consultas a la IA por empresa y por día

// Precios: los mismos de VENTA en index.html. Si los cambiás allá, cambialos acá también.
const VENTA = {
  anualDesc: 20, moneda: "US$",
  bandas: [[250, 29.99, 44.99], [500, 49.99, 69.99], [1000, 69.99, 99.99], [1500, 94.99, 134.99], [2500, 129.99, 184.99], [4000, 159.99, 224.99], [6000, 194.99, 269.99], [10000, 219.99, 309.99], [15000, 254.99, 359.99], [20000, 284.99, 399.99], [25000, 319.99, 449.99], [30000, 354.99, 499.99]],
  nombres: { base: "Tranquera", pro: "Tranquera Pro" } as Record<string, string>,
};
function precioUSD(plan: string, ciclo: string, unidades: number) {
  const i = VENTA.bandas.findIndex((b) => unidades <= b[0]);
  if (i < 0) return null;
  const mes = VENTA.bandas[i][plan === "pro" ? 2 : 1];
  const m = ciclo === "anual" ? Math.round(mes * (1 - VENTA.anualDesc / 100) * 100) / 100 : mes;
  return { banda: i, desde: i ? VENTA.bandas[i - 1][0] + 1 : 0, hasta: VENTA.bandas[i][0], mensual: m, cobro: ciclo === "anual" ? Math.round(m * 12 * 100) / 100 : m };
}
async function cotizacion(): Promise<number> {
  if (COTIZACION > 0) return COTIZACION;
  const r = await fetch("https://dolarapi.com/v1/dolares/oficial");
  if (!r.ok) throw new Error("No se pudo obtener la cotización del dólar.");
  const j = await r.json();
  return +j.venta;
}
const avisar = (t: string) => AVISOS_TG ? enviar(+AVISOS_TG, "🔔 " + t).catch(() => {}) : Promise.resolve();

async function usuarioDe(req: Request) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!jwt) return null;
  const { data } = await db.auth.getUser(jwt);
  return data?.user ?? null;
}
async function rolEn(org: string, uid: string) {
  const { data } = await db.from("miembros").select("rol,nombre").eq("org_id", org).eq("user_id", uid).maybeSingle();
  return data;
}
const ADMIN = ["Administrador", "Administrador con finanzas"];

// ───────────── Era con IA de respaldo ─────────────
// Cuando Era no entiende un mensaje, un modelo de lenguaje lo reescribe en frases que Era sí entiende.
const FRASES_EJ = ["Nacieron 6 terneros en Lote 1", "Moví 20 vacas de Lote 1 a Lote 3", "Vendimos 30 terneros a $650.000 c/u", "Se murió una vaca en Lote 1 por empaste", "Pasaron 20 terneras a vaquillonas en Lote 1", "Destetamos 40 terneros y 35 terneras de Lote 1 a Corral 3", "Pesamos 30 terneros en Lote 1, promedio 180 kg", "Tacto en Lote 1: 95 preñadas y 12 vacías", "Vacunamos 50 terneros con aftosa en Lote 1", "Ajuste +1 toro en Corral 2", "Salieron 10 novillos hacia el campo La Loma", "Sembramos 30 ha de soja en Lote 4", "Pulverizamos Lote 4 con glifosato 2 l/ha y 2,4 D 0,8 l/ha", "Cosechamos 40 ha de soja en Lote 4 a 32 qq/ha", "Monitoreo Lote 3: pulgón en brotes, nivel medio", "Regamos 20 mm en Lote 2", "Usé 20 litros de glifosato en Lote 2", "Llegaron 200 litros de glifosato a $1.200.000", "Gasté $85.000 en gasoil", "Pagamos 2.500 dólares de arrendamiento", "Cobramos $3.000.000 por venta de soja", "Llovieron 25 mm ayer", "Helada de -3 grados", "Tarea: vacunar terneros el viernes", "Nota: se rompió el molino del Lote 5", "¿Qué insumos se usaron más en los últimos 3 meses?", "¿Cuánta lluvia cayó este año?", "¿Qué potreros están en descanso?", "¿Cuántos animales hay?", "¿Cuál es la carga del campo?", "¿Cómo dio el tacto?", "¿Cuánto glifosato queda?", "¿Qué insumos están bajo mínimo?", "¿Cómo vamos con los gastos?", "¿Qué tareas hay pendientes?"];
async function iaUsos(org: string) {
  const { count } = await db.from("ia_uso").select("id", { count: "exact", head: true }).eq("org_id", org).gte("creado", hoyAR() + "T03:00:00Z");
  return count ?? 0;
}
async function iaInterpretar(texto: string, data: any): Promise<{ frases: string[]; aclaracion?: string }> {
  if (!GROQ) return { frases: [] };
  const voc = {
    potreros: (data?.potreros || []).map((p: any) => p.nombre).slice(0, 60),
    categorias: data?.categorias || [],
    insumos: (data?.insumos || []).map((i: any) => i.nombre).slice(0, 60),
    cultivos: data?.cultivos || [],
    pluviometros: data?.pluviometros || [],
  };
  const sys = `Sos el intérprete de Era, la asistente de un sistema de gestión agropecuaria argentino. Un sistema de reglas registra datos y responde preguntas solo si el mensaje está escrito como las frases de ejemplo. Tu trabajo: reescribir el mensaje del productor en una o varias frases con ese formato exacto, usando los nombres reales del campo.

Frases de ejemplo (formato que entiende el sistema):
${FRASES_EJ.map((f) => "- " + f).join("\n")}

Nombres de este campo:
${JSON.stringify(voc)}

Reglas:
- Usá exactamente los nombres de potreros, categorías e insumos de la lista. Si dicen «el de la laguna», «el 3» o un apodo, elegí el potrero de la lista que corresponda; si no podés saber cuál es, pedí aclaración.
- Una frase por cada hecho o pregunta. Números con cifras. Fechas relativas como las dijo el productor («ayer», «el lunes»).
- No inventes datos que el mensaje no dice. Si falta algo imprescindible (por ejemplo, cuántos animales o de qué potrero a cuál), pedí aclaración.
- Si el mensaje no tiene nada que ver con el campo, devolvé frases vacías y una aclaración amable.
Respondé SOLO con JSON: {"frases":["..."],"aclaracion":"pregunta breve o vacío"}`;
  const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST", headers: { Authorization: `Bearer ${GROQ}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: IA_MODELO, temperature: 0, max_tokens: 400, response_format: { type: "json_object" }, messages: [{ role: "system", content: sys }, { role: "user", content: texto.slice(0, 1000) }] }),
  });
  if (!r.ok) { console.error("ia", r.status, await r.text()); return { frases: [] }; }
  try {
    const j = JSON.parse((await r.json()).choices[0].message.content);
    return { frases: (Array.isArray(j.frases) ? j.frases : []).map((x: unknown) => String(x).trim()).filter(Boolean).slice(0, 6), aclaracion: String(j.aclaracion || "").trim() };
  } catch (_) { return { frases: [] }; }
}
// corre las frases de la IA sobre una Era ya cargada; devuelve el texto y el primer «deshacer»
function correrFrases(E: any, frases: string[]) {
  let undo: string | null = null; const partes: string[] = [];
  for (const f of frases) {
    const a = E.responder(f);
    if (a.html === E.AYUDA) { partes.push(`«${f}»: no pude registrarlo.`); continue; }
    if (a.undo && !undo) undo = a.undo;
    partes.push(aTexto(a.html));
  }
  return { texto: partes.join("\n\n"), undo };
}
async function interpretarApp(req: Request) {
  const u = await usuarioDe(req); if (!u) return json({ error: "Iniciá sesión." }, 401);
  const { org, campo, texto } = await req.json().catch(() => ({}));
  if (!(await rolEn(org, u.id))) return json({ error: "No sos parte de esa empresa." }, 403);
  const { data: o } = await db.from("orgs").select("lic,created_at").eq("id", org).single();
  if (!estadoPlan(o).activo) return json({ frases: [], aclaracion: "" });
  if (!GROQ) return json({ frases: [], aclaracion: "" });
  if ((await iaUsos(org)) >= IA_MAX_DIA) return json({ frases: [], aclaracion: "" });
  const { data: cp } = await db.from("campos").select("data").eq("id", campo).eq("org_id", org).maybeSingle();
  const res = await iaInterpretar(String(texto || ""), cp?.data);
  await db.from("ia_uso").insert({ org_id: org, via: "app" });
  return json(res);
}

// ───────────── Clima en el bot ─────────────
const esClima = (t: string) => { const l = t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""); return /\b(pronostico|clima|va a llover|llovera|va a (hacer|helar|caer)|helara|temperatura|hara (frio|calor))\b/.test(l) && !/\b(llovieron|llovio|cayeron|cayo|registr|hubo)\b/.test(l); };
function ubicacion(data: any): [number, number] | null {
  const all = (data?.potreros || []).filter((p: any) => p.geo?.length >= 3).flatMap((p: any) => p.geo);
  if (all.length) return [all.reduce((a: number, b: number[]) => a + b[0], 0) / all.length, all.reduce((a: number, b: number[]) => a + b[1], 0) / all.length];
  if (data?.config?.ubicLL) return [data.config.ubicLL.lat, data.config.ubicLL.lng];
  return null;
}
const WMO = (c: number) => c === 0 ? "☀️ despejado" : c <= 2 ? "🌤️ algo nublado" : c === 3 ? "☁️ nublado" : c <= 48 ? "🌫️ niebla" : c <= 57 ? "🌦️ llovizna" : c <= 67 ? "🌧️ lluvia" : c <= 77 ? "🌨️ nieve" : c <= 82 ? "🌦️ chaparrones" : "⛈️ tormentas";
async function climaBot(data: any, campo: string): Promise<string> {
  const u = ubicacion(data);
  if (!u) return "Para darte el pronóstico necesito saber dónde está el campo: dibujá los potreros en el mapa satelital de Tranquera o cargá la localidad en Preferencias.";
  const q = new URLSearchParams({ latitude: u[0].toFixed(4), longitude: u[1].toFixed(4), timezone: "America/Argentina/Buenos_Aires", forecast_days: "7", daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max" });
  const r = await fetch("https://api.open-meteo.com/v1/forecast?" + q);
  if (!r.ok) return "No pude consultar el pronóstico ahora. Probá en un rato.";
  const d = (await r.json()).daily;
  const dia = (f: string, i: number) => i === 0 ? "Hoy" : i === 1 ? "Mañana" : ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"][new Date(f + "T12:00:00Z").getUTCDay()] + " " + +f.slice(8);
  const L = d.time.map((f: string, i: number) => `${dia(f, i)}: ${WMO(d.weather_code[i])}, ${Math.round(d.temperature_2m_min[i])} a ${Math.round(d.temperature_2m_max[i])} °C${d.precipitation_sum[i] >= 0.5 ? `, ${d.precipitation_sum[i].toFixed(1).replace(".", ",")} mm (${d.precipitation_probability_max[i]}%)` : ""}`);
  const hel = d.time.map((f: string, i: number) => d.temperature_2m_min[i] <= 3 ? `❄️ ${dia(f, i)}: mínima de ${d.temperature_2m_min[i].toFixed(1).replace(".", ",")} °C` : "").filter(Boolean);
  return `Pronóstico para ${campo}:\n${L.join("\n")}${hel.length ? "\n\nOjo con las heladas:\n" + hel.join("\n") : ""}`;
}

// ───────────── Cobro automático con Mercado Pago (suscripciones) ─────────────
async function mp(metodo: string, ruta: string, body?: unknown) {
  const r = await fetch("https://api.mercadopago.com" + ruta, { method: metodo, headers: { Authorization: `Bearer ${MP_TOKEN}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { console.error("mp", ruta, r.status, JSON.stringify(j)); throw new Error(j.message || "Mercado Pago rechazó la operación."); }
  return j;
}
async function suscribir(req: Request) {
  if (!MP_TOKEN) return json({ error: "El cobro automático todavía no está configurado." }, 400);
  const u = await usuarioDe(req); if (!u) return json({ error: "Iniciá sesión." }, 401);
  const { org, plan, ciclo, unidades, email_mp } = await req.json().catch(() => ({}));
  const mi = await rolEn(org, u.id);
  if (!mi || !ADMIN.includes(mi.rol)) return json({ error: "Solo un administrador de la empresa puede suscribirse." }, 403);
  if (!["base", "pro"].includes(plan) || !["mensual", "anual"].includes(ciclo)) return json({ error: "Plan no válido." }, 400);
  const pr = precioUSD(plan, ciclo, Math.max(0, Math.round(+unidades || 0)));
  if (!pr) return json({ error: "Para tu tamaño de operación armamos un precio a medida: escribinos." }, 400);
  const cot = await cotizacion();
  const monto = Math.round(pr.cobro * cot);
  const { data: o } = await db.from("orgs").select("nombre,lic").eq("id", org).single();
  if (o?.lic?.origen === "mp" && o.lic.estado === "authorized") { try { await mp("PUT", `/preapproval/${o.lic.mp}`, { status: "cancelled" }); } catch (_) { /* la anterior ya no existe */ } }
  const s = await mp("POST", "/preapproval", {
    reason: `${VENTA.nombres[plan]} ${ciclo} · ${o?.nombre || "Tranquera"}`.slice(0, 120),
    external_reference: [org, plan, ciclo, pr.banda].join("|"),
    payer_email: String(email_mp || u.email).trim().toLowerCase(),
    back_url: APP_URL + "#preferencias",
    status: "pending",
    auto_recurring: { frequency: ciclo === "anual" ? 12 : 1, frequency_type: "months", transaction_amount: monto, currency_id: "ARS" },
  });
  return json({ ok: true, url: s.init_point, monto, cotizacion: cot, usd: pr.cobro });
}
async function aplicarSuscripcion(id: string) {
  const s = await mp("GET", `/preapproval/${id}`);
  const [org, plan, ciclo] = String(s.external_reference || "").split("|");
  if (!org) return;
  const { data: o } = await db.from("orgs").select("nombre,lic").eq("id", org).maybeSingle();
  if (!o) return;
  const L = o.lic || {};
  if (s.status === "authorized") {
    const prox = String(s.next_payment_date || "").slice(0, 10);
    const h = prox ? masDias(prox, 3) : masDias(hoyAR(), ciclo === "anual" ? 368 : 33);
    const lic = { p: plan, h: L.h && L.h > h ? L.h : h, origen: "mp", mp: s.id, ciclo, estado: "authorized", monto: s.auto_recurring?.transaction_amount, email: s.payer_email };
    await db.from("orgs").update({ lic }).eq("id", org);
    if (L.mp !== s.id || L.estado !== "authorized") await avisar(`Nueva suscripción: ${o.nombre} · ${VENTA.nombres[plan]} ${ciclo} · $${lic.monto}`);
  } else if (["cancelled", "paused"].includes(s.status) && L.mp === s.id) {
    await db.from("orgs").update({ lic: { ...L, estado: s.status } }).eq("id", org);
    await avisar(`Suscripción ${s.status === "paused" ? "pausada" : "cancelada"}: ${o.nombre}. Sigue activa hasta el ${fD(L.h)}.`);
  }
}
async function firmaMP(req: Request, url: URL, dataId: string) {
  if (!MP_SECRET) return true;
  const sig = req.headers.get("x-signature") || "", rid = req.headers.get("x-request-id") || "";
  const ts = sig.match(/ts=([^,]+)/)?.[1], v1 = sig.match(/v1=([^,]+)/)?.[1];
  if (!ts || !v1) return false;
  const id = /^[a-z0-9]+$/i.test(dataId) ? dataId.toLowerCase() : dataId;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(MP_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const h = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(`id:${id};request-id:${rid};ts:${ts};`));
  const hex = [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return hex === v1;
}
async function webhookMP(req: Request, url: URL) {
  const body = await req.json().catch(() => ({}));
  const tipo = url.searchParams.get("type") || url.searchParams.get("topic") || body.type || body.topic || "";
  const id = String(url.searchParams.get("data.id") || body.data?.id || url.searchParams.get("id") || "");
  if (!id) return new Response("ok");
  if (!(await firmaMP(req, url, id))) return new Response("firma", { status: 401 });
  if (/preapproval/.test(tipo)) await aplicarSuscripcion(id);
  else if (/authorized_payment/.test(tipo)) { const p = await mp("GET", `/authorized_payments/${id}`); if (p.preapproval_id) await aplicarSuscripcion(p.preapproval_id); }
  return new Response("ok");
}
async function cancelar(req: Request) {
  const u = await usuarioDe(req); if (!u) return json({ error: "Iniciá sesión." }, 401);
  const { org } = await req.json().catch(() => ({}));
  const mi = await rolEn(org, u.id);
  if (!mi || !ADMIN.includes(mi.rol)) return json({ error: "Solo un administrador puede cancelar la suscripción." }, 403);
  const { data: o } = await db.from("orgs").select("lic").eq("id", org).single();
  if (o?.lic?.origen !== "mp" || !o.lic.mp) return json({ error: "No hay una suscripción automática activa." }, 400);
  await mp("PUT", `/preapproval/${o.lic.mp}`, { status: "cancelled" });
  const lic = { ...o.lic, estado: "cancelled" };
  await db.from("orgs").update({ lic }).eq("id", org);
  await avisar(`Baja desde la app: ${org}. Sigue activa hasta el ${fD(lic.h)}.`);
  return json({ ok: true, lic });
}

// ───────────── Botón de arrepentimiento y de baja ─────────────
async function tramite(req: Request) {
  const { tipo, email, nombre, motivo, codigo } = await req.json().catch(() => ({}));
  if (!["arrepentimiento", "baja"].includes(tipo) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email))) return json({ error: "Datos incompletos." }, 400);
  const em = String(email).toLowerCase();
  let resultado = "pendiente";
  // si el email es administrador de una empresa con débito automático, se cancela en el momento
  const { data: us } = await db.from("miembros").select("org_id,rol,email").eq("email", em);
  for (const m of us || []) {
    if (!ADMIN.includes(m.rol)) continue;
    const { data: o } = await db.from("orgs").select("lic").eq("id", m.org_id).single();
    if (o?.lic?.origen === "mp" && o.lic.mp && o.lic.estado === "authorized" && MP_TOKEN) {
      try { await mp("PUT", `/preapproval/${o.lic.mp}`, { status: "cancelled" }); await db.from("orgs").update({ lic: { ...o.lic, estado: "cancelled" } }).eq("id", m.org_id); resultado = "suscripcion cancelada"; } catch (_) { /* queda pendiente para revisión manual */ }
    }
  }
  await db.from("tramites").insert({ codigo: String(codigo).slice(0, 40), tipo, email: em, nombre: String(nombre || "").slice(0, 120), motivo: String(motivo || "").slice(0, 500), resultado });
  await avisar(`${tipo === "baja" ? "Pedido de BAJA" : "Pedido de ARREPENTIMIENTO (devolver el pago)"} · ${em} · código ${codigo} · ${resultado}. Tenés 24 horas para procesarlo.`);
  return json({ ok: true, resultado });
}

async function boton(cb: any) {
  const chat = cb.message?.chat?.id;
  if (!chat || cb.data !== "undo") { await tg("answerCallbackQuery", { callback_query_id: cb.id }); return; }
  await tg("answerCallbackQuery", { callback_query_id: cb.id, text: "Deshaciendo…" });
  await tg("editMessageReplyMarkup", { chat_id: chat, message_id: cb.message.message_id, reply_markup: { inline_keyboard: [] } });
  await procesar({ chat: cb.message.chat, from: cb.from, text: "/deshacer" });
}

async function procesar(m: any) {
  if (!m?.chat || m.chat.type !== "private") return;
  const chat = m.chat.id as number;
  let texto = String(m.text || m.caption || "").trim();
  const audio = m.voice || m.audio || m.video_note;
  let oido = "";
  const quien = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || m.from?.username || "Usuario";

  // vincular: /start CODIGO
  const mStart = texto.match(/^\/start(?:@\w+)?\s+([A-Z0-9]{6,})/i);
  if (mStart) {
    const { data: c } = await db.from("tg_codigos").select("*").eq("codigo", mStart[1].toUpperCase()).maybeSingle();
    if (!c || new Date(c.expira) < new Date()) { await enviar(chat, "Ese código venció o no es válido. Generá uno nuevo en Tranquera → Preferencias → Era en Telegram."); return; }
    const { data: mi } = await db.from("miembros").select("nombre").eq("org_id", c.org_id).eq("user_id", c.user_id).maybeSingle();
    let campo = c.campo_id;
    if (!campo) { const { data: cs } = await db.from("campos").select("id").eq("org_id", c.org_id).order("updated_at", { ascending: false }).limit(1); campo = cs?.[0]?.id ?? null; }
    await db.from("tg_links").upsert({ chat_id: chat, org_id: c.org_id, campo_id: campo, user_id: c.user_id, nombre: mi?.nombre || quien, tg_usuario: m.from?.username || "", undo: null });
    await db.from("tg_codigos").delete().eq("codigo", c.codigo);
    const { data: cp } = await db.from("campos").select("nombre,data").eq("id", campo).maybeSingle();
    const pots = (cp?.data?.potreros || []).map((p: any) => p.nombre);
    await enviar(chat, `¡Listo, ${mi?.nombre || quien}! Ya estás conectado a ${cp?.nombre || "tu campo"}.\n\n` + AYUDA_TG(cp?.nombre || "tu campo", pots));
    return;
  }

  if (/^\/miid\b/i.test(texto)) { await enviar(chat, `Tu número de chat es ${chat}. Para recibir los avisos de Tranquera (suscripciones, bajas), cargalo en Supabase como secreto AVISOS_TG.`); return; }
  const { data: link } = await db.from("tg_links").select("*").eq("chat_id", chat).maybeSingle();
  if (!link) {
    await enviar(chat, `Hola ${quien}, soy Era, la asistente de campo de Tranquera. Para usarme, entrá a Tranquera → Preferencias → Era en Telegram y tocá «Conectar mi Telegram».`);
    return;
  }
  const { data: org } = await db.from("orgs").select("id,nombre,lic,created_at").eq("id", link.org_id).single();
  const plan = estadoPlan(org);
  const log = (resp: string) => db.from("tg_log").insert({ org_id: link.org_id, chat_id: chat, quien: link.nombre || quien, texto: (audio && !m.text ? "🎙️ " : "") + (texto || (audio ? "(audio)" : "(sin texto)")), resp: resp.slice(0, 600) });
  if (!plan.telegram) {
    const r = plan.activo ? "Era en Telegram no está incluida en el plan de tu empresa." : "La suscripción de tu empresa no está activa, así que no puedo registrar datos por acá. Pedile al administrador que la renueve.";
    await enviar(chat, r); await log(r); return;
  }

  // elegir campo
  const { data: campos } = await db.from("campos").select("id,nombre").eq("org_id", link.org_id).order("nombre");
  const mCampo = texto.match(/^\/campo(?:@\w+)?\s*(\d+)?/i);
  if (mCampo) {
    if (!campos?.length) { await enviar(chat, "Tu empresa todavía no tiene campos."); return; }
    if (mCampo[1]) {
      const c = campos[+mCampo[1] - 1];
      if (!c) { await enviar(chat, "No encontré ese número de campo."); return; }
      await db.from("tg_links").update({ campo_id: c.id, undo: null }).eq("chat_id", chat);
      await enviar(chat, `Listo, ahora trabajo con ${c.nombre}.`); return;
    }
    await enviar(chat, "Tus campos:\n" + campos.map((c: any, i: number) => `${i + 1}. ${c.nombre}${c.id === link.campo_id ? " (actual)" : ""}`).join("\n") + "\n\nPara cambiar, mandá por ejemplo /campo 2");
    return;
  }
  let campoId = link.campo_id && campos?.some((c: any) => c.id === link.campo_id) ? link.campo_id : campos?.[0]?.id;
  if (!campoId) { await enviar(chat, "Tu empresa todavía no tiene campos cargados."); return; }

  if (audio && !texto) {
    if (!GROQ && !OPENAI) { const r = "Todavía no puedo escuchar audios: falta configurar la transcripción. Mientras tanto, escribime lo que pasó."; await enviar(chat, r); await log(r); return; }
    if ((audio.duration || 0) > AUDIO_MAX_SEG) { const r = `El audio es muy largo. Mandame audios de hasta ${AUDIO_MAX_SEG / 60} minutos, mejor uno por cada cosa que pasó.`; await enviar(chat, r); await log(r); return; }
    tg("sendChatAction", { chat_id: chat, action: "typing" });
    const { data: cpp } = await db.from("campos").select("data").eq("id", campoId).single();
    try { oido = await transcribir(audio.file_id, pistaCampo(cpp?.data)); }
    catch (e) { const r = (e as Error).message + " Probá de nuevo o escribímelo."; await enviar(chat, r); await log(r); return; }
    if (!oido) { const r = "No llegué a entender el audio. Probá de nuevo hablando cerca del celular, o escribímelo."; await enviar(chat, r); await log(r); return; }
    texto = oido;
  }

  for (let intento = 0; intento < 3; intento++) {
    const { data: cp } = await db.from("campos").select("id,nombre,data,version").eq("id", campoId).single();
    const E = crearEra();
    E.cargar(cp.data || {});
    E.usuario = link.nombre || quien;
    E.via = "telegram";
    E.permitir = plan.activo;
    const pots = (E.S.potreros || []).map((p: any) => p.nombre);
    let q = texto;
    if (!q) { const r = "Mandame un mensaje de texto o un audio contándome qué pasó, por ejemplo: «Llovieron 25 mm»."; await enviar(chat, r); await log(r); return; }
    if (/^\/(start|ayuda|help)\b/i.test(q)) { const r = AYUDA_TG(cp.nombre, pots); await enviar(chat, r); await log("(ayuda)"); return; }
    if (/^\/deshacer\b/i.test(q)) {
      if (!link.undo || link.undo.campo !== campoId) { const r = "No tengo nada tuyo para deshacer."; await enviar(chat, r); await log(r); return; }
      const data = { ...cp.data };
      for (const k of E.DATA) data[k] = link.undo.snap[k];
      const { data: ok } = await db.from("campos").update({ data, version: cp.version + 1, updated_at: new Date().toISOString(), updated_by: (link.nombre || quien) + " (Telegram)" }).eq("id", cp.id).eq("version", cp.version).select("id");
      if (!ok?.length) continue;
      await db.from("tg_links").update({ undo: null }).eq("chat_id", chat);
      const r = "Listo, deshice tu último registro."; await enviar(chat, r); await log(r); return;
    }
    if (/^\/resumen\b/i.test(q)) q = "resumen";
    q = q.replace(/^\/\w+(@\w+)?\s*/, "") || q;
    if (esClima(q)) { let r = await climaBot(cp.data, cp.nombre); if (oido) r = `🎙️ Escuché: «${oido}»\n\n` + r; await enviar(chat, r); await log(r); return; }
    let a = E.responder(q);
    let r = aTexto(a.html).replace(/^Listo, quedó registrado\.\s*/, "✅ Listo, quedó registrado.\n");
    let entendi = "";
    if (a.html === E.AYUDA) {
      r = "No llegué a entender eso. Mandá /ayuda para ver ejemplos de lo que puedo registrar y responder.";
      if (GROQ && (await iaUsos(link.org_id)) < IA_MAX_DIA) {
        tg("sendChatAction", { chat_id: chat, action: "typing" });
        const res = await iaInterpretar(q, cp.data);
        await db.from("ia_uso").insert({ org_id: link.org_id, via: "telegram" });
        if (res.frases.length) {
          const c = correrFrases(E, res.frases);
          a = { html: "", undo: c.undo };
          entendi = res.frases.join(" · ");
          r = c.texto.replace(/^Listo, quedó registrado\.\s*/gm, "✅ Listo, quedó registrado.\n");
        } else if (res.aclaracion) r = res.aclaracion;
      }
    }
    if (a.undo) {
      const { data: ok } = await db.from("campos").update({ data: E.S, version: cp.version + 1, updated_at: new Date().toISOString(), updated_by: (link.nombre || quien) + " (Telegram)" }).eq("id", cp.id).eq("version", cp.version).select("id");
      if (!ok?.length) continue; // otro dispositivo guardó justo antes: reintento con los datos nuevos
      await db.from("tg_links").update({ undo: { campo: cp.id, snap: JSON.parse(a.undo) } }).eq("chat_id", chat);
    }
    if ((campos?.length || 0) > 1 && a.undo) r = `[${cp.nombre}] ` + r;
    if (entendi) r = `🤖 Entendí: «${entendi}»\n\n` + r;
    if (oido) r = `🎙️ Escuché: «${oido}»\n\n` + r;
    await enviar(chat, r, a.undo ? BOTON_DESHACER : {}); await log(r); return;
  }
  await enviar(chat, "Hubo muchos cambios al mismo tiempo en este campo. Probá de nuevo en un momento.");
}

// activar plan con un código firmado por el vendedor
const b64dec = (t: string) => { t = t.replace(/-/g, "+").replace(/_/g, "/"); while (t.length % 4) t += "="; return Uint8Array.from(atob(t), (c) => c.charCodeAt(0)); };
async function licencia(req: Request) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u?.user) return json({ error: "Iniciá sesión para activar un plan." }, 401);
  const { org, code } = await req.json().catch(() => ({}));
  const { data: mi } = await db.from("miembros").select("rol").eq("org_id", org).eq("user_id", u.user.id).maybeSingle();
  if (!mi || !["Administrador", "Administrador con finanzas"].includes(mi.rol)) return json({ error: "Solo un administrador de la empresa puede activar el plan." }, 403);
  const m = String(code || "").trim().replace(/\s+/g, "").match(/^TQ1\.([\w-]+)\.([\w-]+)$/);
  if (!m) return json({ error: "El código no tiene el formato correcto. Copialo completo, empieza con TQ1." }, 400);
  const key = await crypto.subtle.importKey("jwk", { ...LIC_PUB, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64dec(m[2]), new TextEncoder().encode(m[1]));
  if (!ok) return json({ error: "El código no es válido." }, 400);
  const P = JSON.parse(new TextDecoder().decode(b64dec(m[1])));
  if (String(P.e).toLowerCase() !== String(u.user.email).toLowerCase()) return json({ error: `Este código es para ${P.e}. Tu cuenta es ${u.user.email}.` }, 400);
  if (P.h < hoyAR()) return json({ error: `Este código venció el ${fD(P.h)}. Pedí uno nuevo.` }, 400);
  const lic = { p: P.p, h: P.h, i: P.i, e: P.e };
  await db.from("orgs").update({ lic }).eq("id", org);
  return json({ ok: true, lic });
}

async function configurarWebhook() {
  if (!TOKEN) return { ok: false, error: "Falta cargar el secreto TELEGRAM_TOKEN en Supabase." };
  const me = await tg("getMe", {});
  if (!me.ok) return { ok: false, error: "Telegram rechazó el token: " + (me.description || "") };
  const info = await tg("getWebhookInfo", {});
  const quiero = ["message", "callback_query"];
  if (info.result?.url !== FN_URL || quiero.some((u) => !(info.result?.allowed_updates || ["message"]).includes(u))) {
    const r = await tg("setWebhook", { url: FN_URL, secret_token: await secreto(), allowed_updates: quiero, drop_pending_updates: false, max_connections: 20 });
    if (!r.ok) return { ok: false, error: r.description };
    await tg("setMyCommands", { commands: [{ command: "ayuda", description: "Qué puedo registrar y preguntar" }, { command: "resumen", description: "Resumen del campo" }, { command: "deshacer", description: "Deshacer tu último registro" }, { command: "campo", description: "Cambiar de campo" }, { command: "miid", description: "Ver tu número de chat" }] });
  }
  return { ok: true, bot: me.result.username, webhook: FN_URL, audios: GROQ ? "Groq" : OPENAI ? "OpenAI" : "sin configurar (falta GROQ_API_KEY)", ia: GROQ ? IA_MODELO : "sin configurar (falta GROQ_API_KEY)", mercadopago: MP_TOKEN ? (MP_SECRET ? "configurado" : "configurado (falta MP_WEBHOOK_SECRET para verificar avisos)") : "sin configurar (falta MP_ACCESS_TOKEN)", webhook_mp: FN_URL + "/mp", avisos: AVISOS_TG ? "configurados" : "sin configurar (mandá /miid al bot)" };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  try {
    if (req.method === "GET") return json(await configurarWebhook());
    if (url.pathname.endsWith("/licencia")) return await licencia(req);
    if (url.pathname.endsWith("/interpretar")) return await interpretarApp(req);
    if (url.pathname.endsWith("/suscribir")) return await suscribir(req);
    if (url.pathname.endsWith("/cancelar")) return await cancelar(req);
    if (url.pathname.endsWith("/tramite")) return await tramite(req);
    if (url.pathname.endsWith("/mp")) return await webhookMP(req, url);
    if (req.headers.get("x-telegram-bot-api-secret-token") !== (await secreto())) return new Response("no", { status: 401 });
    const upd = await req.json();
    if (upd.callback_query) await boton(upd.callback_query);
    else await procesar(upd.message);
    return new Response("ok");
  } catch (e) {
    console.error("era", e);
    if (/\/(licencia|interpretar|suscribir|cancelar|tramite)$/.test(url.pathname)) return json({ error: (e as Error).message || "Error del servidor." }, 500);
    return url.pathname.endsWith("/mp") ? new Response("error", { status: 500 }) : new Response("ok");
  }
});
