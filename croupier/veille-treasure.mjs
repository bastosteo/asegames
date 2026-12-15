// Veille ASE Treasure (lecture seule) : prévient sur Telegram si une carte est terminée depuis plus de
// 10 minutes sans que la suivante soit ouverte (croupier bloqué ou en panne).
//   TREASURE_CONTRACT=ase1… TELEGRAM_TOKEN=… TELEGRAM_CHAT_ID=… node croupier/veille-treasure.mjs
// Sans mémoire entre deux passages : une alerte part quand l'attente est dans l'une de ces fenêtres
// (10-16 min, 30-36 min, 1 h, 2 h, 4 h, 8 h), ce qui évite de répéter le même message à chaque passage.
import { toHex } from '../site/js/lotomath.js';
const RPC = (process.env.RPC_URL || 'https://testnet.asentum.com').replace(/\/$/, '');
const T = process.env.TREASURE_CONTRACT || '';
const SLOTS = (process.env.VEILLE_SLOTS_MIN || '10,30,60,120,240,480').split(',').map(Number);
const WINDOW_MIN = Number(process.env.VEILLE_WINDOW_MIN || 6);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function view(method, args = []) {
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(RPC + '/view', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contract: toHex(T), method, args }), signal: AbortSignal.timeout(20000) });
      const j = JSON.parse(await r.text());
      if (!j.ok) throw new Error(method + ' : ' + (j.reason || 'échec'));
      return j.returnValue;
    } catch (e) { if (i >= 3) throw e; await sleep(2000 * (i + 1)); }
  }
}
async function send(text) {
  console.log(text);
  if (!process.env.TELEGRAM_TOKEN || !process.env.TELEGRAM_CHAT_ID) { console.log('(Telegram non configuré : message affiché seulement)'); return; }
  const r = await fetch(`https://api.telegram.org/bot${process.env.TELEGRAM_TOKEN}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) console.log('Telegram a refusé :', r.status, await r.text());
}

// Décide du message à envoyer (ou null). Séparé pour pouvoir être testé.
export function verdict({ info, grid, now }) {
  if (!info || info.paused) return null;                       // jeu en pause : choix de l'admin
  if (!grid || grid.status !== 'found') return null;           // une carte est ouverte : tout va bien
  const end = Number(grid.endTs);
  if (!end) return null;
  const min = (now - end) / 60000;
  if (min < SLOTS[0]) return null;
  if (!SLOTS.some((s) => min >= s && min < s + WINDOW_MIN)) return null;
  const heure = new Date(end).toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
  const duree = min >= 120 ? `${Math.round(min / 60)} h` : `${Math.round(min)} min`;
  return `⚠️ ASE Treasure : aucune nouvelle carte depuis ${duree}.\nLa grille n°${grid.id} s'est terminée à ${heure} (heure de Paris) et la suivante n'est pas ouverte.\nÀ vérifier : GitHub → Actions → « Croupier ASE Treasure ».`;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split(/[\\/]/).pop())) {
  if (!T) { console.log('TREASURE_CONTRACT manquant'); process.exit(0); }
  const info = await view('info');
  const grid = await view('getGrid', [info.grid]);
  const msg = verdict({ info, grid, now: Number(info.now) || Date.now() });
  if (msg) await send(msg); else console.log(`Veille Treasure : rien à signaler (grille ${info.grid}, ${grid && grid.status}).`);
}
