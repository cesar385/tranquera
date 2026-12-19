# Tranquera — cómo publicarla en GitHub Pages

## Archivos
- `index.html`: la app completa.
- `manifest.webmanifest`, `sw.js` y la carpeta `icons/`: permiten instalarla en el celular y usarla sin señal.
- **`vendedor.html` NO va en este repositorio.** Tiene la clave que firma los códigos de activación. Guardalo solo en tu computadora.

## Publicar
1. Creá un repositorio en GitHub (por ejemplo `tranquera`) y subí todos los archivos de esta carpeta, respetando la carpeta `icons/`.
2. En el repositorio: **Settings → Pages → Build and deployment → Deploy from a branch**, elegí `main` y la carpeta `/ (root)`, y guardá.
3. En uno o dos minutos la app queda en `https://TU-USUARIO.github.io/tranquera/`.

## Antes de vender: configurá precios y contacto
Abrí `index.html`, buscá `const VENTA=` y completá:
- `prueba`: días de prueba gratis (hoy 15).
- `contacto.whatsapp` (con código de país, sin +: `549345…`) y `contacto.email`.
- En cada plan: `precio` (los actuales son de ejemplo) y `link`, el link de suscripción del plan que creás en Mercado Pago (Tu negocio → Suscripciones → Crear plan).
- Si cambiás los nombres o ids de los planes, cambialos igual en `vendedor.html` (`const PLANES=`).

## Cobro mensual, paso a paso
1. El cliente crea su cuenta y usa la app gratis durante la prueba.
2. Se suscribe con el link de Mercado Pago de su plan y te avisa con el email de su cuenta.
3. Vos abrís `vendedor.html`, generás el código (por 1 mes, con días de gracia) y se lo mandás por WhatsApp con el mensaje armado.
4. El cliente lo pega en **Preferencias → Plan y suscripción**.
5. Cada mes, cuando Mercado Pago te avisa el cobro, tocás **Renovar +1 mes** en `vendedor.html` y le mandás el código nuevo.

Si no renueva, la cuenta pasa a solo lectura: puede ver y exportar sus datos, pero no cargar nuevos.

## Límites de esta versión
- Los datos y las cuentas se guardan en el navegador de cada cliente. Recomendales hacer copias de seguridad (Preferencias → Copia de seguridad).
- Los códigos se verifican en el navegador. Alcanzan para empezar con pocos clientes, pero alguien con conocimientos técnicos podría saltearlos. Para cobrar a escala conviene pasar a Firebase con los avisos automáticos de Mercado Pago.
- Era responde en Telegram mientras la app esté abierta en algún dispositivo.

## Bot de Telegram con audios (versión en la nube)
El bot único (@EraTranqueraBot) vive en Supabase, en la carpeta `supabase/` de este paquete (`schema.sql` y la función `era`).
Secretos que se cargan en Supabase → Edge Functions → Secrets:
- `TELEGRAM_TOKEN`: el token que te dio BotFather.
- `GROQ_API_KEY`: para que Era entienda audios. Se saca gratis en https://console.groq.com → API Keys. Usa el modelo de transcripción whisper-large-v3-turbo, que es muy barato (unos centavos de dólar por hora de audio) y tiene un cupo gratuito diario.
  Alternativa: `OPENAI_API_KEY` (si no está la de Groq, usa la de OpenAI).

Después de cargar o cambiar secretos, abrí una vez `https://<tu-proyecto>.supabase.co/functions/v1/era`: tiene que decir `"ok":true` y `"audios":"Groq"`.

Cómo funciona: el productor manda una nota de voz → Era la pasa a texto (con los nombres de sus potreros e insumos como pista) → la registra igual que un mensaje escrito → responde «🎙️ Escuché: …» con el registro y un botón «Deshacer este registro». Audios de hasta 2 minutos. Entiende números dichos en palabras («doscientos veinte terneros», «veinticinco milímetros»).

## Novedades de diciembre 2026

### Clima, pasto e informes (funcionan ya, sin configurar nada)
- **Clima:** el Resumen muestra el pronóstico de 7 días del campo (Open-Meteo, gratis y sin clave) con alertas de helada, lluvia fuerte, viento y calor. La ubicación sale de los potreros dibujados en el satélite o, si no hay, de la localidad en Preferencias. Era responde «¿va a llover?» en la app y en Telegram.
- **Pasto:** en Mapa → «Pasto», cada potrero se pinta según el índice verde (NDVI) de la última imagen sin nubes del satélite Sentinel-2 (Microsoft Planetary Computer, gratis). Compara con la imagen anterior y se actualiza sola cada pocos días. Necesita los contornos dibujados en el satélite.
- **Informes:** menú Informes (o «Informe PDF» en el Resumen). Elegís período y secciones y lo guardás como PDF desde la ventana de impresión.

### Era con IA de respaldo (versión en la nube)
Cuando Era no entiende un mensaje («che, pasé las gordas al de la laguna»), un modelo de IA de Groq lo reescribe en el formato que Era entiende, usando los nombres reales del campo. Era muestra «🤖 Entendí: …» y deja el botón Deshacer. Si falta un dato, pregunta.
- Usa el mismo secreto `GROQ_API_KEY` de los audios. Costo aproximado: menos de 1 centavo de dólar por mensaje.
- Tope por empresa y por día: secreto opcional `IA_MAX_DIA` (por defecto 300).

### Cobro automático con Mercado Pago (versión en la nube)
1. En Mercado Pago entrá a **Tus integraciones** → crear aplicación (tipo «Suscripciones») → **Credenciales de producción** → copiá el **Access Token**.
2. En la misma aplicación, **Webhooks** → URL `https://<tu-proyecto>.supabase.co/functions/v1/era/mp` → eventos **Planes y suscripciones** → guardar. Copiá la **clave secreta**.
3. En Supabase → Edge Functions → Secrets cargá `MP_ACCESS_TOKEN` y `MP_WEBHOOK_SECRET`.
4. Opcional: `COTIZACION_USD` con un valor fijo de pesos por dólar. Si no lo cargás, se usa el dólar oficial del día (dolarapi.com).
5. Opcional: `AVISOS_TG` con tu número de chat (mandale `/miid` a @EraTranqueraBot) para recibir por Telegram cada suscripción nueva, cada baja y cada pedido de arrepentimiento.

Desde ahí, en «Plan y suscripción» el botón **Suscribirme** lleva al cliente a Mercado Pago. El plan se activa solo cuando se aprueba el pago, se renueva solo y queda en solo lectura si deja de pagar. El cliente puede cancelar desde la app. Los precios están en `VENTA.bandas` (index.html) y en `supabase/era/index.ts`: si los cambiás, cambialos en los dos.

Los códigos de activación de `vendedor.html` siguen funcionando para quien prefiera pagar por transferencia.

### Legales (Ley 24.240, Ley 25.326 y Disposiciones 954/2025 y 3/2026)
- Páginas **Términos y condiciones** y **Política de privacidad** (pie de la página de inicio); el registro pide aceptarlas.
- **Botón de arrepentimiento** y **Botón de baja**, a la vista en la página de inicio y en Plan y suscripción, sin necesidad de iniciar sesión. Dan un código de trámite. En la versión en la nube, la baja cancela el débito automático en el momento y te avisa por Telegram. El arrepentimiento te avisa para que devuelvas el pago dentro de los 10 días.
- **Antes de vender completá** en `index.html` → `VENTA.titular` tu nombre, CUIT, domicilio, email y jurisdicción, y `VENTA.contacto`. Hasta entonces los textos muestran los datos faltantes resaltados.
- Los textos son un modelo razonable, no asesoramiento legal: conviene que los revise un abogado.

### Dominio propio (opcional, recomendado)
1. Comprá el dominio, por ejemplo `tranquera.com.ar` en nic.ar (necesitás clave fiscal).
2. En el DNS del dominio creá un registro **CNAME** `www` → `cesar385.github.io`. Para el dominio sin www, cuatro registros **A** a 185.199.108.153, 185.199.109.153, 185.199.110.153 y 185.199.111.153.
3. En GitHub → repo tranquera → Settings → Pages → **Custom domain**: `www.tranquera.com.ar` → Save, y tildá **Enforce HTTPS** cuando aparezca.
4. Si usás la nube, cambiá `APP_URL` en los secretos de Supabase y la Site URL de Supabase Auth al dominio nuevo.

### Facturación
Por cada cobro tenés que emitir factura. Si sos monotributista, es **factura C** desde ARCA (ex AFIP) → «Comprobantes en línea» o la app «Facturador». Mercado Pago no factura por vos: el aviso de cada pago te sirve de recordatorio. Revisá con tu contador la categoría del monotributo según lo que factures por año.
