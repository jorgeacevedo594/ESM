// Pruebas en navegador del ingreso de Verificaciones SSMA. La puerta se simula: no se llama a ninguna base.
// Uso: node pruebas.mjs <carpeta del sitio>
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const carpeta = path.resolve(process.argv[2] || '.');
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
const servidor = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(carpeta, p);
  if (!f.startsWith(carpeta) || !fs.existsSync(f)) { res.writeHead(404); return res.end('no'); }
  res.writeHead(200, { 'content-type': tipos[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
}).listen(0);
const URL0 = `http://localhost:${servidor.address().port}/`;
const PRUEBA = 'https://zjeocwndtzxlxwljwmvz.supabase.co';
const PERSONA = { id: 7, rut: '11111111-1', nombre: 'Persona Inventada', cargo: 'Jefe de Turno', turno: 'A', activo: true, perfil: 'jefe_turno', roles: [] };

const navegador = await chromium.launch();
let n = 0;
async function prueba(nombre, fn) { await fn(); n++; console.log('ok  ' + nombre); }
// Crea un contexto con una puerta simulada. estado.modo: 'ok' | 'sin_red' | 'caida'; estado.sesion: respuesta de puerta_sesion.
async function contexto(sw = 'block') {
  const ctx = await navegador.newContext({ serviceWorkers: sw });
  const estado = { modo: 'ok', llamadas: [], ingresar: null, sesion: null, config: { inactividad_min: 60, sesion_horas: 24 } };
  await ctx.route('**/rest/v1/rpc/**', async ruta => {
    const fn = ruta.request().url().split('/').pop(); const args = ruta.request().postDataJSON();
    estado.llamadas.push({ fn, args, url: ruta.request().url(), apikey: ruta.request().headers()['apikey'] });
    if (estado.modo === 'sin_red') return ruta.abort('internetdisconnected');
    if (estado.modo === 'caida') return ruta.fulfill({ status: 503, body: 'caida' });
    let r = { ok: true };
    if (fn === 'puerta_ingresar') r = estado.ingresar || (args.p_pin === '1234'
      ? { ok: true, token: 'a'.repeat(48), app: 'ssma', persona: PERSONA, acciones: ['verificar'], primera_vez: false, config: estado.config }
      : { ok: false, error: 'PIN_INCORRECTO', restantes: 4, mensaje: 'PIN incorrecto. Te quedan 4 intentos.' });
    if (fn === 'puerta_sesion') r = estado.sesion || { ok: true, app: 'ssma', persona: PERSONA, acciones: ['verificar'], config: estado.config };
    if (fn === 'prueba_cuentas_lista') r = [{ descripcion: 'Cuenta 22', nota: 'ssma.verificar', rut: '11111111-1', pin: '1234' }];
    return ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(r) });
  });
  return { ctx, estado };
}
async function abrir(ctx) {
  const pag = await ctx.newPage(); const errores = [];
  pag.on('pageerror', e => errores.push(String(e)));
  await pag.goto(URL0); await pag.waitForFunction(() => document.querySelector('#lrut') || !document.body.classList.contains('sin-sesion'));
  return { pag, errores };
}
const dentro = pag => pag.evaluate(() => !document.body.classList.contains('sin-sesion'));
const visible = (pag, sel) => pag.locator(sel).first().isVisible();
async function ingresar(pag, { rut = '11.111.111-1', pin = '1234', personal = false } = {}) {
  await pag.fill('#lrut', rut);
  if (personal !== await pag.isChecked('#lpersonal')) await pag.click('#lpersonal');
  await pag.fill('#lpin', pin); await pag.click('#lbtn');
}

await prueba('al abrir sin sesión se ve solo el ingreso, con la franja de prueba y sin errores', async () => {
  const { ctx, estado } = await contexto(); const { pag, errores } = await abrir(ctx);
  assert.equal(await dentro(pag), false);
  assert.equal(await visible(pag, '#inspector'), false); assert.equal(await visible(pag, '.btn-generate'), false);
  assert.equal(await visible(pag, '#lrut'), true); assert.equal(await visible(pag, '.header'), true);
  assert.match(await pag.textContent('.franja-prueba'), /BASE DE PRUEBA/);
  assert.equal(await pag.isChecked('#lpersonal'), false);
  assert.deepEqual(errores, []); assert.equal(estado.llamadas.length, 0);
  await ctx.close();
});
await prueba('casilla sin marcar: el PIN no es una casilla de contraseña; marcada: sí, dentro de un formulario con usuario', async () => {
  const { ctx } = await contexto(); const { pag } = await abrir(ctx);
  assert.equal(await pag.getAttribute('#lpin', 'type'), 'text'); assert.equal(await pag.getAttribute('#lpin', 'autocomplete'), 'off');
  assert.match(await pag.getAttribute('#lpin', 'class'), /pin-oculto/); assert.equal(await pag.getAttribute('#lform', 'autocomplete'), 'off');
  assert.equal(await pag.evaluate(() => getComputedStyle(document.querySelector('#lpin')).webkitTextSecurity), 'disc');
  await pag.click('#lpersonal');
  assert.equal(await pag.getAttribute('#lpin', 'type'), 'password'); assert.equal(await pag.getAttribute('#lpin', 'autocomplete'), 'current-password');
  assert.equal(await pag.getAttribute('#lrut', 'autocomplete'), 'username'); assert.equal(await pag.getAttribute('#lrut', 'name'), 'username');
  assert.equal(await pag.getAttribute('#lform', 'autocomplete'), 'on');
  assert.equal(await pag.evaluate(() => document.querySelector('#lpin').form.id), 'lform');
  await pag.click('#lpersonal'); assert.equal(await pag.getAttribute('#lpin', 'type'), 'text');
  await ctx.close();
});
await prueba('textos del ingreso iguales a las demás apps ESM, y el PIN escrito no se borra al marcar o desmarcar la casilla', async () => {
  const { ctx } = await contexto(); const { pag } = await abrir(ctx);
  const t = await pag.textContent('#ingreso');
  assert.ok(t.includes('¿Primera vez, o te restablecieron el PIN? Inventa un PIN de 4 a 6 números y guárdalo. Es el mismo para todas las apps ESM que te aplican por tu cargo.'));
  assert.ok(t.includes('Este equipo es solo mío') && t.includes('Déjala sin marcar si este computador o teléfono es compartido.'));
  assert.ok(!/dispositivo|app de EPP|Acceso solo/i.test(t) && t.includes('Verificaciones SSMA'));
  assert.equal(await pag.getAttribute('#lpin', 'placeholder'), '4 a 6 números'); assert.equal((await pag.textContent('#lbtn')).trim(), 'Ingresar');
  await pag.fill('#lpin', '2580'); await pag.click('#lpersonal');
  assert.equal(await pag.inputValue('#lpin'), '2580'); assert.equal(await pag.getAttribute('#lpin', 'type'), 'password');
  await pag.click('#lpersonal');
  assert.equal(await pag.inputValue('#lpin'), '2580'); assert.match(await pag.getAttribute('#lpin', 'class'), /pin-oculto/);
  await ctx.close();
});
await prueba('primer ingreso o PIN restablecido: ya dentro avisa que el PIN creado es el mismo para todas las apps; en un ingreso normal no', async () => {
  const { ctx, estado } = await contexto(); const { pag, errores } = await abrir(ctx);
  estado.ingresar = { ok: true, token: 'c'.repeat(48), app: 'ssma', persona: PERSONA, acciones: ['verificar'], primera_vez: true, config: estado.config };
  await ingresar(pag); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  assert.equal((await pag.textContent('.ing-toast')).trim(), 'PIN creado. Es el mismo para todas las apps ESM que te aplican por tu cargo.');
  await pag.click('.ing-toast'); assert.equal(await pag.locator('.ing-toast').count(), 0);
  assert.match(await pag.textContent('#userbox'), /Equipo compartido/);
  await pag.click('#bsalir'); await pag.waitForSelector('#lrut');
  estado.ingresar = null;
  await ingresar(pag, { personal: true }); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  assert.equal(await pag.locator('.ing-toast').count(), 0); assert.match(await pag.textContent('#userbox'), /Equipo personal/);
  assert.deepEqual(errores, []); await ctx.close();
});
await prueba('el RUT se ordena solo y uno mal escrito no llega a la puerta', async () => {
  const { ctx, estado } = await contexto(); const { pag } = await abrir(ctx);
  await pag.fill('#lrut', '11.111.111-1'); assert.equal(await pag.inputValue('#lrut'), '11111111-1');
  await ingresar(pag, { rut: '11111111-2' });
  assert.match(await pag.textContent('#lmsg'), /El RUT no es válido/); assert.equal(estado.llamadas.length, 0);
  await ctx.close();
});
await prueba('PIN incorrecto: se muestra el mensaje de la puerta tal cual y no se entra', async () => {
  const { ctx, estado } = await contexto(); const { pag } = await abrir(ctx);
  await ingresar(pag, { pin: '0000' }); await pag.waitForSelector('#lmsg.error');
  assert.equal((await pag.textContent('#lmsg')).trim(), 'PIN incorrecto. Te quedan 4 intentos.'); assert.equal(await dentro(pag), false);
  assert.equal(estado.llamadas[0].fn, 'puerta_ingresar'); assert.deepEqual(estado.llamadas[0].args, { p_rut: '11111111-1', p_pin: '0000', p_app: 'ssma' });
  assert.ok(estado.llamadas[0].url.startsWith(PRUEBA), 'fuera de la dirección oficial debe usar la base de prueba');
  await ctx.close();
});
await prueba('ingreso en equipo compartido: entra, muestra el nombre arriba, guarda el pase solo en la pestaña y el inspector sigue a mano', async () => {
  const { ctx, estado } = await contexto(); const { pag, errores } = await abrir(ctx);
  await ingresar(pag); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  assert.match(await pag.textContent('#userbox'), /Persona Inventada/); assert.match(await pag.textContent('#userbox'), /Equipo compartido · se cierra tras 60 min sin uso/);
  assert.equal(await visible(pag, '#inspector'), true); assert.equal(await pag.inputValue('#inspector'), '');
  assert.equal(await pag.evaluate(() => sessionStorage.getItem('ssma_token')), 'a'.repeat(48));
  assert.equal(await pag.evaluate(() => localStorage.getItem('ssma_token')), null); assert.equal(await pag.evaluate(() => localStorage.getItem('ssma_personal')), null);
  assert.equal(await pag.evaluate(() => window.ESM_PERSONA.perfil), 'jefe_turno'); assert.equal(await pag.evaluate(() => typeof generatePPTX), 'function');
  await pag.reload(); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  assert.equal(estado.llamadas.at(-1).fn, 'puerta_sesion'); assert.deepEqual(estado.llamadas.at(-1).args, { p_token: 'a'.repeat(48), p_app: 'ssma' });
  const otra = await abrir(ctx); assert.equal(await dentro(otra.pag), false, 'una pestaña nueva de un equipo compartido pide ingresar');
  assert.deepEqual(errores, []); await ctx.close();
});
await prueba('ingreso en dispositivo personal: el equipo recuerda la casilla y la sesión sigue en una pestaña nueva', async () => {
  const { ctx } = await contexto(); const { pag } = await abrir(ctx);
  await ingresar(pag, { personal: true }); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  assert.match(await pag.textContent('#userbox'), /Equipo personal/);
  assert.equal(await pag.evaluate(() => localStorage.getItem('ssma_token')), 'a'.repeat(48)); assert.equal(await pag.evaluate(() => localStorage.getItem('ssma_personal')), '1');
  const otra = await abrir(ctx); assert.equal(await dentro(otra.pag), true);
  await otra.pag.click('#bsalir'); await otra.pag.waitForSelector('#lrut');
  assert.equal(await otra.pag.isChecked('#lpersonal'), true, 'la casilla queda recordada');
  assert.equal(await otra.pag.getAttribute('#lpin', 'type'), 'password');
  assert.equal(await otra.pag.evaluate(() => localStorage.getItem('ssma_token')), null);
  await ctx.close();
});
await prueba('sin señal después del primer ingreso: la app abre igual; sin haber ingresado antes, no', async () => {
  const { ctx, estado } = await contexto(); const { pag } = await abrir(ctx);
  await ingresar(pag, { personal: true }); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  estado.modo = 'sin_red';
  const otra = await abrir(ctx); assert.equal(await dentro(otra.pag), true); assert.match(await otra.pag.textContent('#userbox'), /Persona Inventada/);
  estado.modo = 'caida';
  const tercera = await abrir(ctx); assert.equal(await dentro(tercera.pag), true, 'si la puerta no responde, tampoco se cierra');
  const nuevo = await contexto(); nuevo.estado.modo = 'sin_red'; const p2 = (await abrir(nuevo.ctx)).pag;
  await ingresar(p2); await p2.waitForSelector('#lmsg.error');
  assert.match(await p2.textContent('#lmsg'), /Sin conexión/); assert.equal(await dentro(p2), false);
  await ctx.close(); await nuevo.ctx.close();
});
await prueba('si la puerta dice que la sesión ya no vale (vencida, persona desactivada o sin permiso), vuelve al ingreso', async () => {
  const { ctx, estado } = await contexto(); const { pag } = await abrir(ctx);
  await ingresar(pag, { personal: true }); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  estado.sesion = { ok: false, error: 'SESION_INVALIDA', mensaje: 'Tu sesión expiró.' };
  await pag.reload(); await pag.waitForSelector('#lrut');
  assert.equal(await dentro(pag), false); assert.match(await pag.textContent('#lmsg'), /Vuelve a ingresar/);
  assert.equal(await pag.evaluate(() => localStorage.getItem('ssma_token')), null);
  await ctx.close();
});
await prueba('con la app abierta, al volver la señal se comprueba la sesión y se cierra si ya no vale', async () => {
  const { ctx, estado } = await contexto(); const { pag } = await abrir(ctx);
  await ingresar(pag, { personal: true }); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  estado.modo = 'sin_red'; await pag.reload(); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  estado.modo = 'ok'; estado.sesion = { ok: false, error: 'SIN_ACCESO', mensaje: 'No tienes acceso a esta aplicación.' };
  await pag.evaluate(() => window.dispatchEvent(new Event('online'))); await pag.waitForSelector('#lrut');
  assert.match(await pag.textContent('#lmsg'), /No tienes acceso/);
  await ctx.close();
});
await prueba('equipo compartido: se cierra tras el tiempo sin uso y lo escrito sigue al volver a ingresar la misma persona', async () => {
  const { ctx } = await contexto(); const { pag } = await abrir(ctx);
  await ingresar(pag); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  await pag.fill('#inspector', 'Texto a medias');
  await pag.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  assert.equal(await dentro(pag), true);
  // Simula 61 minutos sin uso adelantando el reloj de la página
  await pag.evaluate(() => { const real = Date.now; Date.now = () => real() + 61 * 60000; document.dispatchEvent(new Event('visibilitychange')); });
  await pag.waitForSelector('#lrut'); assert.match(await pag.textContent('#lmsg'), /60 minutos sin uso/);
  assert.equal(await visible(pag, '#inspector'), false);
  await ingresar(pag); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  assert.equal(await pag.inputValue('#inspector'), 'Texto a medias');
  await ctx.close();
});
await prueba('si después ingresa otra persona en la misma pantalla, parte con el formulario limpio', async () => {
  const { ctx, estado } = await contexto(); const { pag } = await abrir(ctx);
  await ingresar(pag); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  await pag.fill('#inspector', 'De la primera persona'); await pag.click('#bsalir'); await pag.waitForSelector('#lrut');
  assert.equal(estado.llamadas.some(l => l.fn === 'puerta_salir'), true);
  const otra = { ...PERSONA, id: 8, nombre: 'Otra Persona' };
  estado.ingresar = { ok: true, token: 'b'.repeat(48), app: 'ssma', persona: otra, acciones: ['verificar'], primera_vez: false, config: estado.config };
  estado.sesion = { ok: true, app: 'ssma', persona: otra, acciones: ['verificar'], config: estado.config };
  await ingresar(pag); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion') && document.querySelector('#userbox').textContent.includes('Otra Persona'));
  assert.equal(await pag.inputValue('#inspector'), '');
  await ctx.close();
});
await prueba('la franja de prueba lista las cuentas y deja usar una', async () => {
  const { ctx } = await contexto(); const { pag } = await abrir(ctx);
  await pag.click('.franja-prueba button'); await pag.click('.modal-prueba button[data-i="0"]');
  assert.equal(await pag.inputValue('#lrut'), '11111111-1'); assert.equal(await pag.inputValue('#lpin'), '1234');
  await ctx.close();
});
await prueba('el archivo que guarda la app en el teléfono se instala con nombre nuevo y no toca las llamadas a la puerta', async () => {
  const { ctx, estado } = await contexto('allow'); const { pag } = await abrir(ctx);
  await pag.evaluate(() => navigator.serviceWorker.ready);
  await pag.waitForFunction(async () => (await caches.keys()).includes('ssma-esm-v3'));
  await pag.reload(); await pag.waitForSelector('#lrut');
  await ingresar(pag); await pag.waitForFunction(() => !document.body.classList.contains('sin-sesion'));
  assert.equal(estado.llamadas.filter(l => l.fn === 'puerta_ingresar').length, 1);
  await ctx.close();
});
console.log(`\n${n} de ${n} pruebas del ingreso de SSMA correctas`);
await navegador.close(); servidor.close();
