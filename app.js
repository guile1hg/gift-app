/* GIFT - MVP funcional
   Registro de atividade com GPS do navegador, mapa (Leaflet + OpenStreetMap/CARTO)
   e armazenamento local no aparelho (IndexedDB). Sem servidor. */
'use strict';
{
const $ = id => document.getElementById(id);
const PESO_KG = 100;          // usado na estimativa de calorias
const META_SEMANA_KM = 5;     // meta semanal
const PRECISAO_MAX = 35;      // metros: leituras piores são descartadas
const VEL_MAX = 9;            // m/s: saltos acima disso são descartados
const DIST_MIN = 3;           // metros: ignora "tremidas" do GPS parado
const KEY_PROGRESS = 'gift-andamento';
const KEY_CONSENT = 'gift-consentimento';
const KEY_UNIT = 'gift-unidade';
const KEY_VOICE = 'gift-voz';

const ls = {
  get(k, d){ try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch(e){ return d; } },
  set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch(e){} },
  del(k){ try { localStorage.removeItem(k); } catch(e){} }
};

let unit = ls.get(KEY_UNIT, 'km');
let voice = ls.get(KEY_VOICE, true);
let activities = [];

/* ---------------- Banco de dados (IndexedDB) ---------------- */
const DB = {
  db: null,
  open(){
    return new Promise((res, rej) => {
      const r = indexedDB.open('gift', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('atividades', { keyPath: 'id' });
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(mode){ return this.db.transaction('atividades', mode).objectStore('atividades'); },
  all(){ return new Promise((res, rej) => { const r = this.tx('readonly').getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); }); },
  put(a){ return new Promise((res, rej) => { const r = this.tx('readwrite').put(a); r.onsuccess = () => res(); r.onerror = () => rej(r.error); }); },
  clear(){ return new Promise((res, rej) => { const r = this.tx('readwrite').clear(); r.onsuccess = () => res(); r.onerror = () => rej(r.error); }); }
};

/* ---------------- Formatação ---------------- */
const dec = (v, n) => v.toFixed(n).replace('.', ',');
const distVal = m => unit === 'mi' ? m / 1609.344 : m / 1000;
const fmtDist = (m, n = 2) => dec(distVal(m), n);
function fmtDur(ms){
  const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60;
  const p = x => String(x).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
}
function fmtPace(ms, m){
  if (m < 50 || ms < 10000) return '--:--';
  let sec = (ms / 1000) / distVal(m);
  if (sec > 5999) return '--:--';
  let mm = Math.floor(sec / 60), ss = Math.round(sec % 60);
  if (ss === 60){ mm++; ss = 0; }
  return `${mm}:${String(ss).padStart(2, '0')}`;
}
function kcal(ms, m){
  const h = ms / 3600000; if (h <= 0) return 0;
  const kmh = (m / 1000) / h;
  const met = kmh < 3 ? 2.5 : kmh < 5 ? 3.3 : kmh < 6.5 ? 4.3 : kmh < 8 ? 6 : kmh < 10 ? 8.3 : 9.8;
  return Math.round(met * PESO_KG * h);
}
const pontos = m => Math.round(m / 10) + 10;   // 10 pts por atividade + 1 pt a cada 10 m
function haversine(a, b){
  const R = 6371000, toR = x => x * Math.PI / 180;
  const dLat = toR(b[0] - a[0]), dLon = toR(b[1] - a[1]);
  const h = Math.sin(dLat/2)**2 + Math.cos(toR(a[0])) * Math.cos(toR(b[0])) * Math.sin(dLon/2)**2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function fmtData(ts){
  const d = new Date(ts), hoje = new Date(), ontem = new Date(); ontem.setDate(hoje.getDate() - 1);
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === hoje.toDateString()) return `Hoje, ${hora}`;
  if (d.toDateString() === ontem.toDateString()) return `Ontem, ${hora}`;
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}, ${hora}`;
}

/* ---------------- Voz ---------------- */
function speak(t){
  if (!voice || !('speechSynthesis' in window)) return;
  try { const u = new SpeechSynthesisUtterance(t); u.lang = 'pt-BR'; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch(e){}
}

/* ---------------- Diálogo ---------------- */
function dialog(title, text, buttons){
  $('m-title').textContent = title;
  $('m-text').textContent = text;
  const box = $('m-btns'); box.innerHTML = '';
  buttons.forEach(b => {
    const el = document.createElement('button');
    el.className = b.kind || 'ghost-btn'; el.textContent = b.label;
    el.onclick = () => { $('modal').classList.remove('show'); b.action && b.action(); };
    box.appendChild(el);
  });
  $('modal').classList.add('show');
}

/* ---------------- Navegação ---------------- */
function showScreen(name){
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.dataset.screen === name));
  document.querySelectorAll('.navitem').forEach(n => n.classList.toggle('active', n.dataset.nav === name));
  if (name === 'atividade') enterActivity();
}
document.querySelectorAll('[data-nav]').forEach(b => b.onclick = () => showScreen(b.dataset.nav));
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => showScreen(b.dataset.go));
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => $(b.dataset.close).classList.remove('show'));
$('btn-notif').onclick = () => $('notif-panel').classList.add('show');

/* ---------------- Mapa ---------------- */
const TILES = 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
const ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> &copy; <a href="https://carto.com/attributions">CARTO</a>';
let map = null, meMarker = null, accCircle = null, routeLines = [];
function initMap(){
  if (map || !window.L) return;
  map = L.map('map', { zoomControl: false }).setView([-26.9906, -48.6348], 15);
  L.tileLayer(TILES, { attribution: ATTR, maxZoom: 19, subdomains: 'abcd' }).addTo(map);
}
function drawRoute(){
  if (!map || !act) return;
  routeLines.forEach(l => map.removeLayer(l)); routeLines = [];
  act.segs.forEach(seg => { if (seg.length > 1) routeLines.push(L.polyline(seg.map(p => [p[0], p[1]]), { color: '#FF7A00', weight: 5, opacity: .95 }).addTo(map)); });
}
function updateMe(lat, lng, acc){
  if (!map) return;
  if (!meMarker){
    accCircle = L.circle([lat, lng], { radius: acc, color: '#FF7A00', weight: 1, fillOpacity: .12 }).addTo(map);
    meMarker = L.circleMarker([lat, lng], { radius: 7, color: '#fff', weight: 2, fillColor: '#FF7A00', fillOpacity: 1 }).addTo(map);
    map.setView([lat, lng], 17);
  } else {
    meMarker.setLatLng([lat, lng]); accCircle.setLatLng([lat, lng]).setRadius(acc);
    if (act && !act.paused) map.panTo([lat, lng], { animate: true });
  }
}

/* ---------------- GPS ---------------- */
let watchId = null, lastFix = null;
function setGps(cls, text){ $('gps-pill').className = 'gps-pill ' + cls; $('gps-text').textContent = text; }
function startGps(){
  if (watchId !== null) return;
  if (!('geolocation' in navigator) || !window.isSecureContext){
    setGps('bad', 'GPS indisponível neste navegador'); return;
  }
  setGps('', 'Buscando sinal de GPS…');
  watchId = navigator.geolocation.watchPosition(onPos, onGpsError, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
function onGpsError(e){
  if (e.code === 1){
    setGps('bad', 'Localização negada');
    $('a-hint').textContent = 'A permissão de localização foi negada. Libere a localização para este site nas configurações do navegador e recarregue a página.';
    watchId = null;
  } else setGps('mid', 'Buscando sinal de GPS…');
}
function onPos(p){
  const { latitude: lat, longitude: lng, accuracy: acc } = p.coords;
  lastFix = { lat, lng, acc, t: p.timestamp || Date.now() };
  const a = Math.round(acc);
  if (acc <= 20) setGps('ok', `GPS pronto · ±${a} m`);
  else if (acc <= PRECISAO_MAX) setGps('mid', `GPS razoável · ±${a} m`);
  else setGps('bad', `Sinal fraco · ±${a} m`);
  if (!act || acc <= PRECISAO_MAX) updateMe(lat, lng, acc);
  if (!act){
    const ok = acc <= PRECISAO_MAX;
    $('btn-begin').disabled = !ok;
    $('btn-begin').textContent = ok ? 'Iniciar atividade' : 'Aguardando GPS…';
    return;
  }
  if (act.paused || acc > PRECISAO_MAX) return;
  const seg = act.segs[act.segs.length - 1];
  const pt = [lat, lng, lastFix.t];
  const prev = seg[seg.length - 1];
  if (!prev){ seg.push(pt); return; }
  const d = haversine(prev, pt), dt = (pt[2] - prev[2]) / 1000;
  if (d < DIST_MIN) return;
  if (dt > 0 && d / dt > VEL_MAX) return;
  seg.push(pt);
  act.dist += d;
  drawRoute();
  const km = Math.floor(act.dist / 1000);
  if (km > act.kmAnunciado){
    act.kmAnunciado = km;
    const pc = fmtPace(elapsed(), act.dist);
    speak(`${km} quilômetro${km > 1 ? 's' : ''}` + (pc !== '--:--' ? `. Ritmo médio ${pc.replace(':', ' minutos e ')} segundos.` : ''));
  }
  renderLive();
}

/* ---------------- Tela de atividade ---------------- */
let act = null, tick = null, wakeLock = null;
const elapsed = () => !act ? 0 : act.acumulado + (act.paused ? 0 : Date.now() - act.retomadaEm);

function enterActivity(){
  if (!ls.get(KEY_CONSENT, false)){
    dialog('Usar sua localização?',
      'Para registrar o trajeto, o GIFT usa o GPS do aparelho durante a atividade. O trajeto e os dados ficam salvos só neste celular e você pode apagá-los quando quiser, no Perfil.',
      [{ label: 'Permitir', kind: 'cta', action: () => { ls.set(KEY_CONSENT, true); enterActivity(); } },
       { label: 'Agora não', action: () => showScreen('dashboard') }]);
    return;
  }
  setTimeout(() => { initMap(); map && map.invalidateSize(); drawRoute(); startGps(); }, 260);
}
function renderLive(){
  const ms = elapsed();
  $('a-time').textContent = fmtDur(ms);
  $('a-dist').textContent = fmtDist(act ? act.dist : 0);
  $('a-pace').textContent = act ? fmtPace(ms, act.dist) : '--:--';
  $('a-kcal').textContent = (act ? kcal(ms, act.dist) : 0) + ' kcal';
}
function setControls(){
  const running = !!act;
  $('btn-begin').style.display = running ? 'none' : 'block';
  $('dual-btns').classList.toggle('show', running);
  $('btn-pause').textContent = act && act.paused ? 'Retomar' : 'Pausar';
  $('live-dot').classList.toggle('paused', !act || act.paused);
  $('timer-label').textContent = act && act.paused ? 'Pausado' : 'Duração';
}
async function keepAwake(){
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); } } catch(e){}
}
function releaseAwake(){ try { wakeLock && wakeLock.release(); } catch(e){} wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (act && document.visibilityState === 'visible') keepAwake(); });
function saveProgress(){ if (act) ls.set(KEY_PROGRESS, { ...act, acumulado: elapsed(), paused: true, salvoEm: Date.now() }); }
function startTick(){ clearInterval(tick); tick = setInterval(() => { renderLive(); }, 1000); }
let saveTimer = setInterval(saveProgress, 5000);

$('btn-begin').onclick = () => {
  const now = Date.now();
  act = { id: now, inicio: now, segs: [[]], dist: 0, acumulado: 0, retomadaEm: now, paused: false, kmAnunciado: 0 };
  if (lastFix && lastFix.acc <= PRECISAO_MAX) act.segs[0].push([lastFix.lat, lastFix.lng, now]);
  setControls(); startTick(); keepAwake(); saveProgress(); renderLive();
  speak('Atividade iniciada');
};
$('btn-pause').onclick = () => {
  if (!act) return;
  if (!act.paused){
    act.acumulado = elapsed(); act.paused = true; speak('Atividade pausada');
  } else {
    act.paused = false; act.retomadaEm = Date.now(); act.segs.push([]);
    if (lastFix && lastFix.acc <= PRECISAO_MAX) act.segs[act.segs.length - 1].push([lastFix.lat, lastFix.lng, Date.now()]);
    speak('Atividade retomada');
  }
  setControls(); saveProgress(); renderLive();
};
$('btn-finish').onclick = () => {
  if (!act) return;
  dialog('Encerrar atividade?',
    `Duração ${fmtDur(elapsed())} · ${fmtDist(act.dist)} ${unit}. Depois de encerrada, a atividade é salva e não pode ser retomada.`,
    [{ label: 'Encerrar e salvar', kind: 'cta', action: finish },
     { label: 'Continuar atividade' },
     { label: 'Descartar atividade', kind: 'link-btn', action: () =>
        dialog('Descartar atividade?', 'O trajeto e os dados desta atividade serão apagados.',
          [{ label: 'Descartar', kind: 'cta', action: resetActivity }, { label: 'Voltar' }]) }]);
};
async function finish(){
  const ms = elapsed();
  const rec = {
    id: act.id, inicio: act.inicio, fim: Date.now(), duracao: ms, distancia: Math.round(act.dist),
    kcal: kcal(ms, act.dist), pontos: pontos(act.dist),
    rota: act.segs.filter(s => s.length).map(s => s.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]))
  };
  try { await DB.put(rec); } catch(e){ dialog('Erro ao salvar', 'Não foi possível salvar a atividade neste aparelho.', [{ label: 'OK' }]); return; }
  speak(`Atividade encerrada. ${fmtDist(rec.distancia)} ${unit === 'km' ? 'quilômetros' : 'milhas'}.`.replace(',', ' vírgula '));
  resetActivity();
  await loadAll();
  openSummary(rec, true);
}
function resetActivity(){
  act = null; clearInterval(tick); ls.del(KEY_PROGRESS); releaseAwake();
  drawRoute(); routeLines.forEach(l => map && map.removeLayer(l)); routeLines = [];
  setControls(); renderLive();
  if (lastFix) onPos({ coords: { latitude: lastFix.lat, longitude: lastFix.lng, accuracy: lastFix.acc }, timestamp: Date.now() });
}

/* ---------------- Resumo ---------------- */
let sMap = null, sLayer = null;
function openSummary(rec, isNew){
  $('s-title').textContent = isNew ? 'Atividade concluída!' : 'Atividade';
  $('s-date').textContent = fmtData(rec.inicio);
  $('s-time').textContent = fmtDur(rec.duracao);
  $('s-dist').textContent = fmtDist(rec.distancia);
  $('s-pace').textContent = fmtPace(rec.duracao, rec.distancia);
  $('s-kcal').textContent = rec.kcal + ' kcal';
  $('s-points').textContent = rec.pontos;
  $('btn-summary-close').textContent = isNew ? 'Concluir' : 'Voltar';
  $('summary-panel').classList.add('show');
  setTimeout(() => {
    if (!window.L) return;
    if (!sMap){ sMap = L.map('summary-map', { zoomControl: false }); L.tileLayer(TILES, { attribution: ATTR, maxZoom: 19, subdomains: 'abcd' }).addTo(sMap); }
    sMap.invalidateSize();
    if (sLayer) sMap.removeLayer(sLayer);
    const lines = rec.rota.filter(s => s.length > 1);
    sLayer = L.featureGroup(lines.map(s => L.polyline(s, { color: '#FF7A00', weight: 5 })));
    const pts = rec.rota.flat();
    if (pts.length){
      sLayer.addLayer(L.circleMarker(pts[0], { radius: 6, color: '#fff', weight: 2, fillColor: '#8FE39B', fillOpacity: 1 }));
      sLayer.addLayer(L.circleMarker(pts[pts.length - 1], { radius: 6, color: '#fff', weight: 2, fillColor: '#FF6B5A', fillOpacity: 1 }));
      sLayer.addTo(sMap);
      pts.length > 1 ? sMap.fitBounds(sLayer.getBounds(), { padding: [24, 24], maxZoom: 17 }) : sMap.setView(pts[0], 17);
    } else sMap.setView([-26.9906, -48.6348], 13);
  }, 60);
}
$('btn-summary-close').onclick = () => {
  const wasNew = $('btn-summary-close').textContent === 'Concluir';
  $('summary-panel').classList.remove('show');
  if (wasNew) showScreen('dashboard');
};

/* ---------------- Estatísticas e gamificação ---------------- */
const dayKey = ts => { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
function weekStart(){ const d = new Date(); d.setHours(0,0,0,0); const wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); return d.getTime(); }
function streaks(){
  const days = new Set(activities.map(a => dayKey(a.inicio)));
  let cur = 0; const d = new Date();
  if (!days.has(dayKey(d))) d.setDate(d.getDate() - 1);
  while (days.has(dayKey(d))){ cur++; d.setDate(d.getDate() - 1); }
  const sorted = [...new Set(activities.map(a => { const x = new Date(a.inicio); x.setHours(0,0,0,0); return x.getTime(); }))].sort((a, b) => a - b);
  let best = 0, run = 0, prev = null;
  sorted.forEach(t => { run = prev !== null && Math.round((t - prev) / 86400000) === 1 ? run + 1 : 1; best = Math.max(best, run); prev = t; });
  return { cur, best };
}
const LEVELS = [['Bronze', 0], ['Prata', 500], ['Ouro', 2000], ['Platina', 5000]];
function level(pts){
  let i = 0; while (i < LEVELS.length - 1 && pts >= LEVELS[i + 1][1]) i++;
  return { name: LEVELS[i][0], next: LEVELS[i + 1], from: LEVELS[i][1] };
}
const ICONS = {
  medal: '<path d="M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM8.5 13.5 7 22l5-3 5 3-1.5-8.5"/>',
  bolt: '<path d="M13 2 3 14h7l-1 8 11-14h-7l1-6Z"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
  trophy: '<path d="M8 21h8M12 17v4M17 4h2a2 2 0 0 1 2 2c0 2.5-2 4-4 4M7 4H5a2 2 0 0 0-2 2c0 2.5 2 4 4 4M7 4h10v4a5 5 0 0 1-10 0V4Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  route: '<path d="M3 20 9 8l4 7 3-5 5 10Z"/>',
  up: '<path d="M12 2v20M5 9l7-7 7 7"/>'
};
const svg = (k, c) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="1.8">${ICONS[k]}</svg>`;

function render(){
  const total = activities.reduce((s, a) => s + a.distancia, 0);
  const pts = activities.reduce((s, a) => s + a.pontos, 0);
  const ws = weekStart();
  const week = activities.filter(a => a.inicio >= ws);
  const wDist = week.reduce((s, a) => s + a.distancia, 0);
  const wTime = week.reduce((s, a) => s + a.duracao, 0);
  const st = streaks();
  const lv = level(pts);
  const meta = META_SEMANA_KM * 1000;
  const pct = Math.min(100, Math.round(wDist / meta * 100));

  document.querySelectorAll('.unit-suffix').forEach(el => el.textContent = (el.tagName === 'SMALL' ? ' ' : '') + unit);
  $('unit-label').textContent = unit;
  $('sw-unit').classList.toggle('on', unit === 'mi');
  $('sw-voice').classList.toggle('on', voice);

  // Início
  $('d-week').textContent = fmtDist(wDist, 1);
  $('d-level').textContent = 'Nível ' + lv.name;
  $('d-count').textContent = week.length;
  $('d-pace').textContent = fmtPace(wTime, wDist);
  $('d-points').textContent = pts.toLocaleString('pt-BR');
  $('d-streak').textContent = `${st.cur} ${st.cur === 1 ? 'dia' : 'dias'}`;
  $('d-goal-done').textContent = fmtDist(wDist, 1);
  $('d-goal-total').textContent = fmtDist(meta, unit === 'mi' ? 1 : 0);
  $('d-goal-pct').textContent = pct + '%';
  $('d-goal-fill').style.width = pct + '%';
  const last = activities[0];
  $('d-last').innerHTML = last ? `<div class="card list-card">${actItem(last)}</div>` : `<div class="card"><p class="empty-note">Nenhuma atividade registrada ainda. Toque em "Iniciar atividade" para começar.</p></div>`;

  // Conquistas
  $('c-level').textContent = 'Nível ' + lv.name;
  if (lv.next){
    $('c-next').textContent = 'Próximo nível: ' + lv.next[0];
    $('c-points').textContent = `${pts.toLocaleString('pt-BR')} / ${lv.next[1].toLocaleString('pt-BR')} pts`;
    $('c-level-fill').style.width = Math.min(100, (pts - lv.from) / (lv.next[1] - lv.from) * 100) + '%';
  } else { $('c-next').textContent = 'Nível máximo'; $('c-points').textContent = pts.toLocaleString('pt-BR') + ' pts'; $('c-level-fill').style.width = '100%'; }
  const badges = [
    ['medal', '#E8B84B', 'Primeira atividade', activities.length >= 1],
    ['bolt', '#FF7A00', 'Primeiro km', activities.some(a => a.distancia >= 1000)],
    ['flame', '#FF7A00', '3 dias seguidos', st.best >= 3],
    ['target', '#8FE39B', 'Meta semanal', wDist >= meta],
    ['route', '#B9C0CC', '5 km no total', total >= 5000],
    ['sun', '#E8B84B', 'Antes das 7h', activities.some(a => new Date(a.inicio).getHours() < 7)],
    ['trophy', '#E8B84B', '10 atividades', activities.length >= 10],
    ['up', '#B9C0CC', '42 km no total', total >= 42195]
  ];
  $('c-badges').innerHTML = badges.map(([i, c, n, ok]) => `<div class="badge-cell${ok ? '' : ' locked'}"><div class="badge-icon">${svg(i, ok ? c : '#8B93A1')}</div><span>${n}</span></div>`).join('');
  $('c-history').innerHTML = activities.length ? activities.map(actItem).join('') : '<p class="empty-note">As atividades salvas aparecem aqui.</p>';
  const sample = [['Marina Souza', 9200], ['Rafael Lima', 7400], ['Bruna Castro', 5100], ['Diego Farias', 2300], ['Você', wDist]]
    .sort((a, b) => b[1] - a[1]);
  $('c-rank').innerHTML = sample.map(([n, d], i) => `<li class="leader-item${n === 'Você' ? ' me' : ''}"><span class="pos">${i + 1}</span><span class="nm">${esc(n)}</span><span class="km">${fmtDist(d, 1)} ${unit}</span></li>`).join('');

  // Perfil
  $('p-level').textContent = 'Nível ' + lv.name;
  $('p-total').textContent = fmtDist(total, 1);
  $('p-count').textContent = activities.length;
  $('p-points').textContent = pts.toLocaleString('pt-BR');
}
function actItem(a){
  return `<button class="act-item" data-id="${a.id}"><span class="act-icon">${svg('route', '#FF7A00')}</span>
    <span class="act-text"><span class="t" style="display:block">Caminhada · ${fmtDist(a.distancia)} ${unit}</span>
    <span class="d" style="display:block">${esc(fmtData(a.inicio))} · ${fmtDur(a.duracao)} · ritmo ${fmtPace(a.duracao, a.distancia)}</span></span>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#8B93A1" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg></button>`;
}
document.addEventListener('click', e => {
  const b = e.target.closest('.act-item'); if (!b) return;
  const a = activities.find(x => String(x.id) === b.dataset.id); if (a) openSummary(a, false);
});
async function loadAll(){
  try { activities = (await DB.all()).sort((a, b) => b.inicio - a.inicio); } catch(e){ activities = []; }
  render();
}

/* ---------------- Configurações ---------------- */
$('sw-unit').onclick = () => { unit = unit === 'km' ? 'mi' : 'km'; ls.set(KEY_UNIT, unit); render(); renderLive(); };
$('sw-voice').onclick = () => { voice = !voice; ls.set(KEY_VOICE, voice); render(); if (voice) speak('Alertas por voz ativados'); };
$('btn-erase').onclick = () => dialog('Apagar seus dados?',
  'Todas as atividades e trajetos salvos neste aparelho serão apagados. Essa ação não pode ser desfeita.',
  [{ label: 'Apagar tudo', kind: 'cta', action: async () => { try { await DB.clear(); } catch(e){} ls.del(KEY_PROGRESS); ls.del(KEY_CONSENT); await loadAll(); } },
   { label: 'Cancelar' }]);

/* ---------------- Início ---------------- */
(async () => {
  try { await DB.open(); } catch(e){
    dialog('Armazenamento indisponível', 'Este navegador não permite salvar dados localmente (modo anônimo?). As atividades não serão guardadas.', [{ label: 'OK' }]);
  }
  await loadAll();
  setControls(); renderLive();
  const pend = ls.get(KEY_PROGRESS, null);
  if (pend && pend.segs){
    dialog('Atividade não finalizada',
      `Há uma atividade em andamento (${fmtDur(pend.acumulado)} · ${fmtDist(pend.dist)} ${unit}). Deseja continuar de onde parou?`,
      [{ label: 'Continuar', kind: 'cta', action: () => { act = pend; act.paused = true; setControls(); startTick(); renderLive(); showScreen('atividade'); } },
       { label: 'Descartar', action: () => ls.del(KEY_PROGRESS) }]);
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
}
