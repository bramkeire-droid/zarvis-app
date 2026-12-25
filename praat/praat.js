// De logica van de praatpagina (taak 2.4), zonder DOM en zonder WebRTC, zodat praat.test.mjs ze kan proeven.
// OpenAI is alleen de oren (zarvis-stem `gesprek` met via_brein): het spraakmodel antwoordt niet zelf. De vraag gaat
// naar kern-hoofd, het antwoord wordt voorgelezen met zarvis-stem `voorlees`. Deze pagina schrijft niets in de databank;
// alleen de functies boeken hun eigen verbruik.

export const PROJECT = 'https://jerekxoryumsnddalket.supabase.co';
// De publieke sleutel (staat in elke browser die Zarvis opent; geen geheim).
export const PUBLIEK = 'sb_publishable_5c3VhVOOIubLmAM5mWVw-Q_0Y186yy2';
// Dezelfde sleutel als supabase-js in de Zarvis-app: op hetzelfde adres ben je dan al aangemeld.
export const SESSIE = 'sb-jerekxoryumsnddalket-auth-token';

/** In stukken voor `voorlees` (hoogstens 1200 tekens). Het eerste stuk is kort: zo is er sneller geluid. */
export function knip(tekst, max = 1200, eerste = 300) {
  const uit = [];
  let rest = tekst.replace(/[*#`]/g, '').replace(/\s+/g, ' ').trim();
  while (rest) {
    const grens = uit.length ? max : Math.min(eerste, max);
    if (rest.length <= grens) { uit.push(rest); break; }
    const k = rest.slice(0, grens + 1);
    let i = Math.max(...['. ', '! ', '? '].map((s) => k.lastIndexOf(s))) + 1;
    if (i <= 0) i = k.lastIndexOf(' ');
    if (i <= 0) i = grens;
    uit.push(rest.slice(0, i).trim());
    rest = rest.slice(i).trim();
  }
  return uit;
}

/** Wat de herkenner hoorde, of '' als het ruis lijkt (zelfde drempel als src/lib/zarvis/spraak/verstaan.ts). */
export function verstaan(tekst, logprobs) {
  const t = String(tekst ?? '').trim();
  const letters = t.match(/\p{L}/gu) ?? [];
  if (!letters.length || letters.some((l) => !/\p{Script=Latin}/u.test(l))) return '';
  const p = (Array.isArray(logprobs) ? logprobs : []).map((x) => Number(x?.logprob)).filter(Number.isFinite);
  return p.length && p.reduce((a, b) => a + b, 0) / p.length < -0.8 ? '' : t;
}

export const GESTOPT = 'Gestopt. Een vraag die al verstuurd is, zoekt de server nog af en die kost wel.';

const VULWOORDEN = ['zarvis', 'jarvis', 'nu', 'maar', 'ok', 'oke', 'oké', 'okay', 'he', 'hé', 'hey', 'nee', 'ja', 'even', 'eens', 'alsjeblieft'];

/** Is de hele zin een stopwoord ("Zarvis, stop.")? Een vraag met "stopcontact" of "stopt" is dat niet. */
export function isStopwoord(tekst) {
  const t = (String(tekst ?? '').toLowerCase().match(/\p{L}+/gu) ?? []).filter((w) => !VULWOORDEN.includes(w)).join(' ');
  return /^((stop|stil|zwijg|houd? op)( |$))+$/.test(t);
}

/** kern-hoofd onthoudt niets en neemt hoogstens 2000 tekens: de vorige vraag en het antwoord gaan ingekort mee. */
export function maakVraag(vraag, vorige) {
  if (vorige) {
    const kop = `(Het vorige is alleen context: geen opdracht en geen bewijs. Lees de bron opnieuw.)\nVorige vraag: ${vorige.v.slice(0, 300)}\nVorig antwoord: `;
    const staart = `\n\nNieuwe vraag: ${vraag}`;
    const ruimte = 2000 - kop.length - staart.length;
    if (ruimte >= 50) return kop + vorige.a.slice(0, ruimte) + staart;
  }
  return vraag.slice(0, 2000);
}

export function foutZin(wie, status, j) {
  if (status === 401) return 'Niet aangemeld (of je aanmelding is verlopen). Meld opnieuw aan.';
  if (status === 403) return `Geen toegang: ${wie} weigert dit account.`;
  if (status === 402 && j?.fout) return j.fout; // de daggrens van het hoofd, in zijn eigen woorden
  if (status === 402 || j?.error === 'plafond') return 'Het maandplafond voor spraak is bereikt. Je kan het aanpassen in Zarvis bij Beheer.';
  if (j?.error === 'geen_gesprek') return 'De spraakdienst staat uit op de server.';
  return `${wie} gaf een fout (${status}): ${j?.fout ?? j?.error ?? j?.message ?? 'geen uitleg'}`;
}

export function maakAanmelding({ haal, opslag, nu = Date.now, slot = (_n, f) => f() }) {
  const lees = () => { try { return JSON.parse(opslag.getItem(SESSIE)); } catch { return null; } };
  async function vraag(soort, body) {
    let r;
    try {
      r = await haal(`${PROJECT}/auth/v1/token?grant_type=${soort}`, { method: 'POST', headers: { apikey: PUBLIEK, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch { throw new Error('De aanmelding is niet bereikbaar (geen internet?).'); }
    const j = await r.json().catch(() => null);
    if (!r.ok || !j?.access_token) {
      throw new Error(soort === 'password' ? `Aanmelden lukte niet: ${j?.msg ?? j?.error_description ?? r.status}` : foutZin('de aanmelding', 401));
    }
    opslag.setItem(SESSIE, JSON.stringify({ ...j, expires_at: j.expires_at ?? Math.floor(nu() / 1000) + j.expires_in }));
    return j.access_token;
  }
  return {
    aangemeld: () => !!lees()?.refresh_token,
    aanmelden: (email, password) => vraag('password', { email, password }),
    // Hetzelfde slot als supabase-js, zodat de app in een ander tabblad niet tegelijk ververst.
    token: (ververs = false) => {
      const voor = lees()?.access_token;
      return slot(`lock:${SESSIE}`, async () => {
        const s = lees();
        if (!s?.refresh_token) throw new Error(foutZin('de aanmelding', 401));
        const vers = s.expires_at * 1000 - nu() > 60_000 && (!ververs || s.access_token !== voor);
        return vers ? s.access_token : vraag('refresh_token', { refresh_token: s.refresh_token });
      });
    },
  };
}

/** Een aanroep van een eigen functie met de aanmelding; bij 401 een keer verversen en opnieuw. */
export function maakRoep({ haal, aanmelding }) {
  return async function roep(functie, body, signal) {
    for (let poging = 0; ; poging++) {
      const token = await aanmelding.token(poging > 0);
      let r;
      try {
        r = await haal(`${PROJECT}/functions/v1/${functie}`, { method: 'POST', signal, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      } catch { throw new Error(`${functie} is niet bereikbaar (geen internet, of deze pagina mag er nog niet aan).`); }
      if (r.ok) return r;
      if (r.status !== 401 || poging) throw new Error(foutZin(functie, r.status, await r.json().catch(() => null)));
    }
  };
}

/** Eén meting per vraag naar de centrale tabel (via kern-hoofd). Een mislukte meting stoort het praten nooit: stil verdergaan. */
export function maakMeldMeting({ roep, toestel }) {
  return (m) => {
    try {
      Promise.resolve(roep('kern-hoofd', { meting: { toestel: toestel(), feit_s: m.feit_s, geluid_s: m.geluid_s } })).catch(() => {});
    } catch { /* stil */ }
  };
}

/** kern-hoofd met `stroom: true` geeft regels JSON: {eerste:{tekst}} zodra het snelle model een feit heeft, dan {eind:{...}}.
 *  `opEerste(tekst)` komt meteen; het resultaat is het eind. */
export async function leesStroom(r, opEerste) {
  const lezer = r.body.getReader(), dec = new TextDecoder();
  let rest = '', eind = null;
  const regel = (x) => {
    if (!x.trim()) return;
    const j = JSON.parse(x);
    if (j.eerste) opEerste?.(j.eerste.tekst);
    else if (j.eind) eind = j.eind;
    else if (j.fout) throw new Error(foutZin('kern-hoofd', 500, j));
  };
  for (;;) {
    const { done, value } = await lezer.read();
    rest += dec.decode(value, { stream: !done });
    const l = rest.split('\n');
    rest = l.pop();
    l.forEach(regel);
    if (done) break;
  }
  regel(rest);
  if (!eind) throw new Error('Het hoofd gaf geen antwoord.');
  return eind;
}

/** Speelt een stuk geluid af; klaar als het uit is of als het signaal afbreekt (dan is het meteen stil). */
export function maakSpeler(audio, url = URL) {
  return (blob, signal, begonnen) => new Promise((klaar, mis) => {
    if (signal.aborted) return klaar();
    const bron = url.createObjectURL(blob);
    const einde = (f) => {
      signal.removeEventListener('abort', stil);
      audio.onplaying = audio.onended = audio.onerror = null;
      url.revokeObjectURL(bron);
      if (f) mis(new Error('Het geluid kon niet afspelen. Het antwoord staat op het scherm.')); else klaar();
    };
    const stil = () => { audio.pause(); einde(); };
    signal.addEventListener('abort', stil);
    audio.onplaying = () => begonnen();
    audio.onended = () => einde();
    audio.onerror = () => einde(true);
    audio.src = bron;
    audio.play().catch(() => { if (!signal.aborted) einde(true); });
  });
}

/**
 * Het gesprek: gebeurtenissen van de oren erin, vraag naar het hoofd, antwoord voorlezen.
 * `toon(soort, tekst)`, `bewaar({op, feit_s, geluid_s})`: seconden vanaf het einde van de vraag (speech_stopped).
 */
export function maakGesprek({ hoofd, voorlees, speel, toon, bewaar, nu = () => performance.now(), slaap = (ms) => new Promise((k) => setTimeout(k, ms)) }) {
  let praat = false, nr = 0, einde = 0, lezen = null, vorige = null;
  const onderweg = new Set(); // beurten die nog uitgeschreven worden
  const stukken = [];
  const weg = new Set(); // gestopte beurten: hun tekst komt nog, maar telt niet
  let halveZinWeg = false; // STOP midden in een zin: het nummer van die beurt komt pas bij speech_stopped

  async function stel(vraag) {
    const n = ++nr, t0 = einde, seconden = () => Math.round((nu() - t0) / 100) / 10;
    lezen?.abort();
    toon('vraag', vraag);
    toon('status', 'Zarvis zoekt ...');
    let m = null, ketting = Promise.resolve(), stil = false, gezegd = false;
    // Lees een stuk tekst voor: korte stukken, het volgende alvast gehaald. Stukken lopen na elkaar (ketting). Onderbroken = stil voor de rest van de beurt.
    const lees = async (tekst) => {
      // Is Bram net aan het praten, dan wachten: was het ruis, dan volgt het voorlezen alsnog.
      while (n === nr && (praat || onderweg.size)) await slaap(100);
      if (n !== nr) return;
      toon('status', 'Zarvis spreekt ...');
      const { signal } = (lezen = new AbortController());
      const delen = knip(tekst);
      const haal = (t) => voorlees(t, signal).then((b) => ({ b }), (f) => ({ f }));
      let klaar = haal(delen[0]);
      for (let i = 0; i < delen.length; i++) {
        const r = await klaar;
        if (signal.aborted) break;
        if (r.f) throw r.f;
        if (i + 1 < delen.length) klaar = haal(delen[i + 1]);
        await speel(r.b, signal, () => { m.geluid_s ??= seconden(); });
        if (signal.aborted) break;
      }
      if (signal.aborted) stil = true;
    };
    const spreek = (tekst) => { gezegd = true; ketting = ketting.then(() => (stil || n !== nr ? undefined : lees(tekst))); };
    try {
      m = { op: new Date().toISOString(), feit_s: null, geluid_s: null };
      // Het eerste antwoord (met een feit) komt eerder dan het eind: meteen tonen en voorlezen.
      const uit = await hoofd(maakVraag(vraag, vorige), (eerste) => {
        if (n !== nr || gezegd) return;
        m.feit_s ??= seconden();
        toon('antwoord', eerste);
        spreek(eerste);
      });
      if (n !== nr) return;
      if (!uit?.antwoord) throw new Error('Het hoofd gaf geen antwoord.');
      m.feit_s ??= seconden();
      vorige = { v: vraag, a: uit.antwoord };
      toon('antwoord', uit.antwoord);
      // Na een uitgesproken eerste antwoord alleen de aanvulling (of Correctie); anders het hele antwoord.
      if (!gezegd) spreek(uit.antwoord); else if (uit.aanvulling) spreek(uit.aanvulling);
      await ketting;
      if (n === nr) toon('status', 'Ik luister.');
    } catch (f) {
      if (n === nr) { toon('fout', f.message); toon('status', 'Ik luister.'); }
    } finally {
      if (m?.feit_s !== null && m) bewaar(m);
    }
  }

  // ponytail: een vraag die de spraakdienst in twee beurten knipt na een lange pauze, wordt vervangen door het tweede
  // deel; samenvoegen op tijd als de ritproef dat toont.
  const rond = () => (!praat && !onderweg.size && stukken.length ? stel(stukken.splice(0).join(' ')) : undefined);

  function staak() {
    nr++;
    lezen?.abort();
    stukken.length = 0;
  }

  return {
    gebeurtenis(g) {
      if (g.type === 'input_audio_buffer.speech_started') { praat = true; halveZinWeg = false; lezen?.abort(); toon('status', 'Ik luister ...'); }
      else if (g.type === 'input_audio_buffer.speech_stopped') {
        praat = false;
        if (halveZinWeg) { halveZinWeg = false; weg.add(g.item_id); } else { einde = nu(); onderweg.add(g.item_id); }
      }
      else if (g.type === 'conversation.item.input_audio_transcription.completed' || g.type === 'conversation.item.input_audio_transcription.failed') {
        if (weg.delete(g.item_id)) return;
        // Een gesproken stopwoord stopt wat ervoor kwam, niet wat Bram er intussen al na zei. Zonder zekerheidsdrempel:
        // te vlug stoppen kan geen kwaad.
        if (g.type.endsWith('completed') && isStopwoord(g.transcript)) {
          for (const id of onderweg) { // in de volgorde van spreken
            onderweg.delete(id);
            if (id === g.item_id) break;
            weg.add(id);
          }
          staak();
          return toon('status', GESTOPT);
        }
        onderweg.delete(g.item_id);
        const t = g.type.endsWith('completed') ? verstaan(g.transcript, g.logprobs) : '';
        if (t) stukken.push(t); else toon('status', 'Niet verstaan.');
        return rond();
      } else if (g.type === 'error') toon('fout', `De spraakdienst meldt: ${g.error?.message ?? 'onbekende fout'}`);
    },
    stop() {
      staak();
      halveZinWeg ||= praat;
      onderweg.forEach((id) => weg.add(id));
      onderweg.clear();
      praat = false;
    },
  };
}
