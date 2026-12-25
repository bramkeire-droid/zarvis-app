// B-289 (baan SCHERM): de service worker van Zarvis op de gsm. Hij doet maar twee dingen:
// een pushmelding tonen en bij een tik Zarvis openen, bij die ene melding. Hij bewaart niets.
// De push draagt (versleuteld) {id, tekst}: tekst is de veilige versie (tekst_veilig), nooit de volle tekst.
// Zonder inhoud (een oud toestel, een proef) toont hij de neutrale zin en opent de lijst met meldingen.
const NEUTRAAL = 'Zarvis heeft een melding voor je.';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (e) => {
  let inhoud = {};
  try { inhoud = e.data ? e.data.json() : {}; } catch { /* geen of onleesbare inhoud */ }
  const id = typeof inhoud.id === 'string' && UUID.test(inhoud.id) ? inhoud.id : '';
  const tekst = typeof inhoud.tekst === 'string' && inhoud.tekst.trim() ? inhoud.tekst.trim().slice(0, 300) : NEUTRAAL;
  e.waitUntil(self.registration.showNotification('Zarvis', {
    body: tekst,
    icon: 'icon-192.png',
    badge: 'icon-192.png',
    tag: id || 'zarvis',
    renotify: true,
    data: { id },
    actions: [{ action: 'open', title: 'Open' }], // alleen openen; alles met gevolg gaat via het scherm
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const id = (e.notification.data && e.notification.data.id) || '';
  const melding = UUID.test(id) ? id : 'alle'; // zonder id: de lijst
  e.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of open) {
      if (!('focus' in c)) continue;
      c.postMessage({ zarvisMelding: melding });
      return c.focus();
    }
    return self.clients.openWindow('./?melding=' + melding);
  })());
});
