// /api/upbphotos: public photos for the ready-now sheds on /sheds (Dec 3 2026).
// ShedSuite keeps the dealer-portal photo files private, so links from the inventory export show "Access Denied"
// to the public. UPB's own public storefront (goupb.shedsuite.com) serves the same buildings with public photo links.
// This reads that storefront's public inventory feed (same feed the storefront itself uses; same method as the old
// Stor-Mor page) and returns {serial-last-6 → photo URL} for the page. Nothing about the lots is shown on our page
// beyond the town. ?debug=1 shows the feed's field names on one item so the mapping can be checked.
// Long term: the official ShedSuite API token from UPB replaces this.
const API = 'https://production-ecommerce.shedsuite.com/api/v1/inventory/available';
const STORE = 'https://goupb.shedsuite.com';
const FB_KEY = process.env.SHEDSUITE_FB_KEY || 'AIzaSyAKKAbN32WvGziAlwwA_D5mL7Aq5UndM6E';   // ShedSuite storefront's public web key
const CENTERS = [['31.1,-97.3', 'TX'], ['32.3,-90.2', 'MS'], ['31.3,-91.4', 'MS'], ['31.2,-88.0', 'AL'], ['32.4,-86.3', 'AL'], ['29.2,-82.1', 'FL'], ['30.4,-86.6', 'FL']];
const PAGE = 100, MAXPAGES = 9;
let tok = null, tokAt = 0, company = null, cache = null, cacheAt = 0;

async function token(){
  if (tok && Date.now() - tokAt < 45 * 60e3) return tok;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${FB_KEY}`,
    {method: 'POST', headers: {'content-type': 'application/json', referer: STORE + '/'}, body: JSON.stringify({returnSecureToken: true})});
  const j = await r.json();
  if (!j.idToken) throw new Error('sign-in failed: ' + ((j.error && j.error.message) || r.status));
  tok = j.idToken; tokAt = Date.now(); return tok;
}
async function companyId(){
  if (company) return company;
  if (process.env.UPB_COMPANY_ID) return (company = process.env.UPB_COMPANY_ID);
  const h = await (await fetch(STORE + '/shop-inventory')).text();
  const m = h.match(/\\?"companyId\\?"\s*:\s*\\?"?(\d+)/) || h.match(/companyId=(\d+)/);
  if (!m) throw new Error('could not find UPB company id on the storefront');
  return (company = m[1]);
}
async function page(t, cid, coords, state, skip){
  const q = new URLSearchParams({companyId: cid, coords, state, order: 'distance ASC', skip, limit: PAGE});
  const r = await fetch(`${API}?${q}`, {headers: {Authorization: 'Bearer ' + t, 'Cache-Control': 'no-cache', origin: STORE}});
  if (r.status === 401) { tok = null; throw new Error('token rejected'); }
  if (!r.ok) throw new Error('feed HTTP ' + r.status);
  return (await r.json()).results || [];
}
const serialOf = x => String(x.serialNumber || x.serial || x.serialNo || x.stockNumber || '').trim();
const photoOf = x => x.productImageUrl || (x.images && x.images[0] && (x.images[0].url || x.images[0])) || '';

async function pull(debug){
  const t = await token(), cid = await companyId(), photos = {}, seen = {};
  let sample = null, total = 0;
  for (const [coords, state] of CENTERS){
    for (let p = 0; p < MAXPAGES; p += 3){
      const batch = await Promise.all([0, 1, 2].map(k => page(t, cid, coords, state, (p + k) * PAGE)));
      for (const R of batch) for (const x of R){
        if (seen[x.inventoryId]) continue; seen[x.inventoryId] = 1; total++;
        if (!sample) sample = x;
        const s = serialOf(x), img = photoOf(x);
        if (s && img && !x.soldAt) photos[s.split('-').pop()] = img;
      }
      if (batch.some(R => R.length < PAGE)) break;
    }
  }
  const out = {at: Date.now(), total, photos};
  if (debug) out.sample = sample && Object.fromEntries(Object.entries(sample).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, 160) : v]));
  return out;
}

exports.handler = async (event) => {
  const debug = event.queryStringParameters && event.queryStringParameters.debug;
  try {
    if (debug) { const d = await pull(true); return {statusCode: 200, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}, body: JSON.stringify({total: d.total, matched: Object.keys(d.photos).length, sample: d.sample})}; }
    if (!cache || Date.now() - cacheAt > 30 * 60e3){ cache = await pull(false); cacheAt = Date.now(); }
    return {statusCode: 200, headers: {'content-type': 'application/json', 'cache-control': 'public, max-age=300',
      'netlify-cdn-cache-control': 'public, durable, s-maxage=3600, stale-while-revalidate=86400'}, body: JSON.stringify(cache)};
  } catch (e) {
    if (cache) return {statusCode: 200, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}, body: JSON.stringify(Object.assign({stale: true}, cache))};
    return {statusCode: 502, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}, body: JSON.stringify({error: String(e.message || e).slice(0, 200)})};
  }
};
