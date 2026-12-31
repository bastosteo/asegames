// Instantané de la semaine ASE Airdrop, calculé UNE fois pour tous les visiteurs.
// Lancé par .github/workflows/instantane.yml toutes les 10 min. Le site (page Airdrop) lit
// instantane/semaine.json au lieu de relire toute la semaine sur la chaîne dans chaque navigateur.
// Les grilles / tirages terminés ne changent plus : ils sont gardés dans instantane/cache.json,
// donc chaque passage ne relit que ce qui est encore ouvert.
//
// Usage : node outils/instantane-semaine.mjs <dossier des config.js en ligne> <dossier de sortie>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildWeek } from '../airdrop/js/liste.mjs';

const [cfgDir, outDir] = process.argv.slice(2);
const load = async (f) => (await import(pathToFileURL(path.resolve(cfgDir, f)).href)).default;
const DROP = await load('airdrop.mjs'), LOTO = await load('loto.mjs'), RAFFLE = await load('raffle.mjs'), TREASURE = await load('treasure.mjs');
const RPC = Array.isArray(DROP.RPC) ? DROP.RPC : [DROP.RPC];

let reads = 0;
async function rawView(contract, method, args) {
  let last;
  for (let tour = 0; tour < 4; tour++) {
    if (tour) await new Promise((ok) => setTimeout(ok, 2000 * tour));
    for (const u of RPC) {
      try {
        reads++;
        const r = await fetch(u + '/view', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ contract, method, args }), signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = JSON.parse(await r.text());
        if (!j.ok) throw new Error(j.reason || 'read rejected');
        return j.returnValue;
      } catch (e) { last = e; }
    }
  }
  throw last;
}

// Cache des lectures définitives (même règle que la page Airdrop)
const cacheFile = path.join(outDir, 'cache.json');
let disk = new Map();
try { disk = new Map(JSON.parse(fs.readFileSync(cacheFile, 'utf8'))); } catch {}
const FINAL = (m, v) => v && ((m === 'getGrid' && v.status && v.status !== 'open') || (m === 'getRound' && ['done', 'cancelled'].includes(v.status)));
async function view(contract, method, args = []) {
  const key = contract + '|' + method + '|' + JSON.stringify(args);
  if (disk.has(key)) return disk.get(key);
  const parent = method === 'getDigs' ? contract + '|getGrid|' + JSON.stringify([args[0]]) : method === 'getPurchases' ? contract + '|getRound|' + JSON.stringify([args[0]]) : '';
  const v = await rawView(contract, method, args);
  if (FINAL(method, v) || (parent && disk.has(parent))) disk.set(key, v);
  return v;
}

const both = (x, y) => [x, y].flatMap((v) => String(v || '').split(',')).map((v) => v.trim()).filter(Boolean);
const info = await rawView(DROP.CONTRACT, 'info', []);
const prev = info.round > 1 ? await rawView(DROP.CONTRACT, 'getRound', [info.round - 1]) : null;
const fromTs = prev && prev.status !== 'cancelled' ? prev.drawTs : info.fromTs;
const week = await buildWeek({ view, loto: both(LOTO.CONTRACT, DROP.OLD_LOTO), raffle: both(RAFFLE.CONTRACT, DROP.OLD_RAFFLE), treasure: both(TREASURE.CONTRACT, DROP.OLD_TREASURE), fromTs, toTs: info.drawTs, now: Number(info.now), par: 3 });

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'semaine.json'), JSON.stringify({ made: Date.now(), round: info.round, fromTs: String(fromTs), toTs: String(info.drawTs), week }));
fs.writeFileSync(cacheFile, JSON.stringify([...disk.entries()]));
console.log(`Semaine #${info.round} : ${week.entries.length} joueurs, ${week.entries.reduce((a, e) => a + e[1], 0)} chances, ${reads} lectures RPC, ${disk.size} lectures en cache`);
