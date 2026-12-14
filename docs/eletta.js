/**
 * eletta.js — Script embeddabile Eletta
 * Uso: <script src="https://app.eletta-ai.it/eletta.js?id=SITE_ID" async></script>
 */
(function () {
  'use strict';

  const SUPABASE_URL = 'https://yyauvoqjdzrbmebeafit.supabase.co';
  const SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inl5YXV2b3FqZHpyYm1lYmVhZml0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzk3OTM2MDAsImV4cCI6MjA5NTM2OTYwMH0.M6kD56PEO_UcJ68Vjquo03vuORjv62MflIzGLzYKN9w';
  const HEARTBEAT_INTERVAL = 30 * 60 * 1000;
  const AI_PROFILE_URL = SUPABASE_URL + '/functions/v1/ai-profile';

  function getSiteId() {
    try {
      const scripts = document.querySelectorAll('script[src*="eletta.js"]');
      for (const s of scripts) {
        const u = new URL(s.src);
        const id = u.searchParams.get('id');
        if (id) return id;
      }
    } catch (_) {}
    return null;
  }

  async function fetchSite(siteId) {
    // La lettura passa da una funzione protetta (eletta_get_site): restituisce UN solo hotel
    // (quello del suo id) con i soli campi che servono al widget. Niente più lettura in blocco
    // della tabella dalla chiave pubblica.
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/eletta_get_site`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_site_id: siteId }),
    });
    if (!res.ok) return null;
    const row = await res.json();
    return row || null;
  }

  function computeGeoScores(site) {
    const sd = site.schema_data || {};
    const hp = site.hotel_profile || {};
    const faqItems = ((site.faq_data || {}).items || [])
      .filter(function(i) { return i.status === 'publish' || i.status === 'published' || (!i.status && i.solo_ai !== true); });

    var checks = [
      sd.name || hp.nome_hotel,
      sd.description || hp.descrizione,
      sd.telephone || hp.telefono,
      sd.email || hp.email,
      sd.city || hp.citta,
      sd.street || hp.via,
      sd.official_rating || hp.stelle,
      sd.checkin_time || hp.checkin_dalle,
      sd.checkout_time || hp.checkout_dalle,
      sd.latitude || hp.latitudine,
    ];
    var filled = checks.filter(Boolean).length;
    var completeness_score = Math.round(filled / checks.length * 100);
    var coverage_pct = faqItems.length >= 10 ? 100 : faqItems.length >= 5 ? 75 : faqItems.length >= 1 ? 40 : 0;
    var has_ai_profile = hp.ai_layer_disabled !== true;
    var ai_readiness = Math.round(completeness_score * 0.5 + coverage_pct * 0.3 + (has_ai_profile ? 20 : 0));

    return { completeness_score: completeness_score, coverage_pct: coverage_pct, has_ai_profile: has_ai_profile, ai_readiness: ai_readiness };
  }

  function detectGscSignals() {
    var s = {};
    // google-site-verification meta tag
    if (document.querySelector('meta[name="google-site-verification"]')) s.gsc_verified = true;
    // Google Site Kit
    if (document.querySelector('[id*="googlesitekit"]') ||
        document.querySelector('script[src*="googlesitekit"]') ||
        window.googlesitekit) s.site_kit = true;
    // Yoast SEO
    if (document.querySelector('meta[name="generator"][content*="Yoast"]') ||
        document.querySelector('#yoast-schema-graph') ||
        document.querySelector('#yoast-schema-graph-tag')) s.yoast = true;
    // RankMath
    if (document.querySelector('meta[name="generator"][content*="Rank Math"]') ||
        document.querySelector('#rank-math-schema')) s.rank_math = true;
    // SEOPress
    if (document.querySelector('script[src*="seopress"]')) s.seopress = true;
    // Google Tag Manager
    if (document.querySelector('script[src*="googletagmanager.com/gtm"]') ||
        window.google_tag_manager) s.gtm = true;
    // Google Analytics (GA4 / Universal)
    if (document.querySelector('script[src*="googletagmanager.com/gtag"]') ||
        document.querySelector('script[src*="google-analytics.com"]') ||
        typeof window.gtag === 'function' || typeof window.ga === 'function') s.ga = true;
    // Google Ads
    if (document.querySelector('script[src*="googleadservices.com"]')) s.google_ads = true;
    return Object.keys(s).length ? s : null;
  }

  async function sendHeartbeat(siteId, siteName, site) {
    // Il battito passa da una funzione protetta (eletta_heartbeat): la chiave pubblica
    // può aggiornare SOLO i 4 campi del battito e SOLO per il proprio hotel. Niente più
    // scrittura diretta sulla tabella.
    var scores = site ? computeGeoScores(site) : null;
    var body = { p_site_id: siteId, p_site_url: location.origin };
    if (scores) body.p_geo_scores = scores;
    var gscSignals = detectGscSignals();
    if (gscSignals) body.p_gsc_signals = gscSignals;
    await fetch(`${SUPABASE_URL}/rest/v1/rpc/eletta_heartbeat`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON,
        Authorization: `Bearer ${SUPABASE_ANON}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }).catch(function() {});
  }

  function injectAiLayerLink(siteId) {
    if (document.querySelector('link[data-eletta-ai]')) return;
    const link = document.createElement('link');
    link.rel = 'alternate';
    link.type = 'application/ld+json';
    link.href = AI_PROFILE_URL + '?site_id=' + encodeURIComponent(siteId);
    link.setAttribute('data-eletta-ai', '1');
    document.head.appendChild(link);
  }

  // Cerca, dentro un singolo nodo JSON-LD (anche annidato o in @graph), un @type tra quelli indicati.
  function schemaTreeHasType(node, types) {
    if (!node) return false;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) if (schemaTreeHasType(node[i], types)) return true;
      return false;
    }
    if (typeof node === 'object') {
      var t = node['@type'];
      if (t) {
        var arr = Array.isArray(t) ? t : [t];
        for (var j = 0; j < arr.length; j++) if (types.indexOf(String(arr[j])) >= 0) return true;
      }
      for (var k in node) {
        if (Object.prototype.hasOwnProperty.call(node, k) && schemaTreeHasType(node[k], types)) return true;
      }
    }
    return false;
  }

  // true se la pagina ha GIÀ uno schema JSON-LD con uno dei @type indicati.
  // Serve a non duplicare uno schema che il sito possiede già. Robusto: un blocco non valido viene ignorato.
  function pageHasSchemaType(types) {
    try {
      var nodes = document.querySelectorAll('script[type="application/ld+json"]');
      for (var i = 0; i < nodes.length; i++) {
        var data;
        try { data = JSON.parse(nodes[i].textContent); } catch (_) { continue; }
        if (schemaTreeHasType(data, types)) return true;
      }
    } catch (_) {}
    return false;
  }

  var HOTEL_SCHEMA_TYPES = ['Hotel', 'LodgingBusiness', 'Resort', 'BedAndBreakfast', 'Motel', 'Hostel'];

  // Raccoglie i nodi Hotel (o simili) che il SITO ha già nella pagina, ignorando i blocchi messi da Eletta.
  function collectSiteHotelNodes() {
    var out = [];
    function walk(n) {
      if (!n) return;
      if (Array.isArray(n)) { for (var i = 0; i < n.length; i++) walk(n[i]); return; }
      if (typeof n !== 'object') return;
      var t = n['@type'];
      var arr = Array.isArray(t) ? t : (t ? [t] : []);
      for (var j = 0; j < arr.length; j++) { if (HOTEL_SCHEMA_TYPES.indexOf(String(arr[j])) >= 0) { out.push(n); break; } }
      for (var k in n) { if (Object.prototype.hasOwnProperty.call(n, k) && k !== '@type') walk(n[k]); }
    }
    try {
      var nodes = document.querySelectorAll('script[type="application/ld+json"]:not([data-eletta])');
      for (var i = 0; i < nodes.length; i++) {
        try { walk(JSON.parse(nodes[i].textContent)); } catch (_) {}
      }
    } catch (_) {}
    return out;
  }

  function normHost(h) { return String(h || '').toLowerCase().replace(/^www\./, ''); }

  // Integrazione dello schema del sito: Eletta aggiunge SOLO i campi che mancano, agganciandosi all'@id del sito.
  // Regole di sicurezza (una per ogni rischio):
  //  1) mai un campo che il sito ha già → nessun conflitto di valori;
  //  2) solo se il sito ha UN solo nodo Hotel con un @id del suo stesso dominio, copiato identico → niente doppioni;
  //  4) la verifica si rifà a ogni caricamento: se il sito aggiunge un campo, Eletta smette da sola di metterlo;
  //     il blocco è marcato data-eletta + data-eletta-fields, così chiunque vede cosa ha aggiunto Eletta;
  //  5) solo dati validi (email, url, orari) e aggiornati da meno di 12 mesi;
  //  6) attivo per tutti; si spegne per un singolo sito con schema_data.schema_merge === false.
  // Restituisce l'elenco dei campi aggiunti (vuoto se non ha aggiunto nulla).
  function mergeIntoSiteSchema(site, sd, hotels) {
    if (sd.schema_merge === false) return [];
    var updated = Date.parse(sd.updated_at || '');
    if (!updated || Date.now() - updated > 365 * 864e5) return [];
    if (hotels.length !== 1) return [];
    var node = hotels[0];
    var id = node['@id'];
    if (typeof id !== 'string' || !id.trim()) return [];
    try { if (normHost(new URL(id, location.href).hostname) !== normHost(location.hostname)) return []; } catch (_) { return []; }

    function missing(key) {
      if (!Object.prototype.hasOwnProperty.call(node, key)) return true;
      var v = node[key];
      return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
    }
    var add = {};
    var desc = typeof sd.description === 'string' ? sd.description.trim() : '';
    if (desc.length >= 50 && desc.length <= 5000 && missing('description')) add.description = desc;
    var email = typeof sd.email === 'string' ? sd.email.trim() : '';
    if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email) && missing('email')) add.email = email;
    if (sd.url && missing('url')) {
      try { var u = new URL(sd.url); if (/^https?:$/.test(u.protocol) && normHost(u.hostname) === normHost(location.hostname)) add.url = u.href; } catch (_) {}
    }
    var timeRe = /^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
    if (timeRe.test(String(sd.checkin_time || '').trim()) && missing('checkinTime')) add.checkinTime = String(sd.checkin_time).trim();
    if (timeRe.test(String(sd.checkout_time || '').trim()) && missing('checkoutTime')) add.checkoutTime = String(sd.checkout_time).trim();
    if (typeof sd.pets_allowed === 'boolean' && missing('petsAllowed')) add.petsAllowed = sd.pets_allowed;

    var fields = Object.keys(add);
    if (!fields.length) return [];
    var block = { '@context': 'https://schema.org', '@id': id, '@type': node['@type'] };
    fields.forEach(function (k) { block[k] = add[k]; });
    var el = document.createElement('script');
    el.type = 'application/ld+json';
    el.setAttribute('data-eletta', 'schema-merge');
    el.setAttribute('data-eletta-fields', fields.join(','));
    el.textContent = JSON.stringify(block);
    document.head.appendChild(el);
    return fields;
  }

  // Riassunto (solo testo, corto) dello schema Hotel che il SITO ha già: Eletta lo mostra nella pagina Schema.org.
  function siteSchemaSummary(node) {
    function txt(v) {
      if (v && typeof v === 'object' && !Array.isArray(v)) v = v['@value'] || v.name || v.url || '';
      if (Array.isArray(v)) v = v[0];
      if (v === null || v === undefined || typeof v === 'object') return '';
      return String(v).trim().slice(0, 300);
    }
    var a = node.address && typeof node.address === 'object' ? (Array.isArray(node.address) ? node.address[0] || {} : node.address) : {};
    var g = node.geo && typeof node.geo === 'object' ? node.geo : {};
    var r = node.starRating && typeof node.starRating === 'object' ? node.starRating.ratingValue : node.starRating;
    var act = node.potentialAction && typeof node.potentialAction === 'object' ? (Array.isArray(node.potentialAction) ? node.potentialAction[0] || {} : node.potentialAction) : {};
    var out = {
      type: txt(Array.isArray(node['@type']) ? node['@type'][0] : node['@type']),
      name: txt(node.name), description: txt(node.description), telephone: txt(node.telephone), email: txt(node.email), url: txt(node.url),
      street: txt(a.streetAddress), city: txt(a.addressLocality), region: txt(a.addressRegion), postal_code: txt(a.postalCode), country: txt(a.addressCountry),
      latitude: txt(g.latitude), longitude: txt(g.longitude), rating: txt(r), price_range: txt(node.priceRange), image: txt(node.image),
      booking: txt(act.target || act.url), checkin_time: txt(node.checkinTime), checkout_time: txt(node.checkoutTime), pets_allowed: txt(node.petsAllowed)
    };
    Object.keys(out).forEach(function (k) { if (!out[k]) delete out[k]; });
    return out;
  }

  // Dice a Eletta quale schema legge Google su questo sito (una volta per visita, non a ogni pagina).
  function sendSchemaReport(report) {
    try {
      var key = 'eletta_schema_seen_' + getSiteId();
      var sig = JSON.stringify(report);
      if (sessionStorage.getItem(key) === sig) return;
      sessionStorage.setItem(key, sig);
    } catch (_) {}
    fetch(`${SUPABASE_URL}/rest/v1/rpc/eletta_heartbeat`, {
      method: 'POST',
      headers: { apikey: SUPABASE_ANON, Authorization: `Bearer ${SUPABASE_ANON}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_site_id: getSiteId(), p_schema_seen: report }),
    }).catch(function () {});
  }

  // Aspetta che la pagina sia caricata del tutto: così vede anche lo schema che il sito aggiunge via JavaScript.
  function injectSchema(site) {
    function run() { try { var rep = injectSchemaNow(site); if (rep) sendSchemaReport(rep); } catch (_) {} }
    if (document.readyState === 'complete') run();
    else window.addEventListener('load', run, { once: true });
  }

  function injectSchemaNow(site) {
    const sd = site.schema_data || {};
    // Se il sito ha GIÀ una carta d'identità Hotel, non ne aggiungiamo una seconda (niente doppioni):
    // al massimo la completiamo con i campi mancanti, alle condizioni di mergeIntoSiteSchema.
    if (pageHasSchemaType(HOTEL_SCHEMA_TYPES)) {
      var hotels = collectSiteHotelNodes();
      var added = mergeIntoSiteSchema(site, sd, hotels);
      return { mode: added.length ? 'site_plus' : 'site', site: hotels.length ? siteSchemaSummary(hotels[0]) : {}, added: added, page: location.pathname.slice(0, 200) };
    }
    // Inietta lo Schema.org SOLO se la configurazione è completa (nome + descrizione + indirizzo + città + telefono).
    // Evita snippet incompleti che generano avvisi in Google Search Console / lamentele delle agenzie SEO.
    var schemaComplete = !!(sd.name && sd.description && sd.street && sd.city && sd.telephone);
    if (!schemaComplete) return { mode: 'none', page: location.pathname.slice(0, 200) };
    const name = sd.name || site.site_name || document.title;
    const url = sd.url || site.site_url || location.origin;
    const schema = {
      '@context': 'https://schema.org',
      '@type': sd.type || 'Hotel',
      name,
      url,
    };
    if (sd.description) schema.description = sd.description;
    if (sd.telephone) schema.telephone = sd.telephone;
    if (sd.email) schema.email = sd.email;
    if (sd.street || sd.city) schema.address = {
      '@type': 'PostalAddress',
      streetAddress: sd.street || '',
      addressLocality: sd.city || '',
      addressRegion: sd.region || '',
      postalCode: sd.postal_code || '',
      addressCountry: sd.country || 'IT',
    };
    if (sd.official_rating) schema.starRating = { '@type': 'Rating', ratingValue: sd.official_rating };
    if (sd.latitude && sd.longitude) schema.geo = { '@type': 'GeoCoordinates', latitude: sd.latitude, longitude: sd.longitude };
    if (sd.checkin_time) schema.checkinTime = sd.checkin_time;
    if (sd.checkout_time) schema.checkoutTime = sd.checkout_time;
    if (sd.pets_allowed !== undefined && sd.pets_allowed !== '') schema.petsAllowed = sd.pets_allowed;
    const el = document.createElement('script');
    el.type = 'application/ld+json';
    el.setAttribute('data-eletta', 'schema');
    el.textContent = JSON.stringify(schema);
    document.head.appendChild(el);
    return { mode: 'eletta', page: location.pathname.slice(0, 200) };
  }

  function renderFaqWidget(site) {
    const faqData = site.faq_data || {};
    const items = (faqData.items || []).filter(i => i.status === 'publish' || i.status === 'published' || (!i.status && i.solo_ai !== true));
    if (!items.length) return;

    const hp = site.hotel_profile || {};
    const settings = hp.faq_settings || {};
    const colorPrimary = safeColor(settings.color_primary, '#d82d6b');
    const colorText = safeColor(settings.color_text, '#171b33');
    const colorBg = safeColor(settings.color_bg, '#ffffff');
    const title = settings.page_title || 'Domande frequenti';
    const openFirst = settings.open_first !== false;

    let container = document.getElementById('eletta-faq');
    // Auto-render su pagine /faq anche senza div esplicito
    if (!container && /\/faq\/?(\?|#|$)/.test(window.location.pathname)) {
      container = document.createElement('div');
      container.id = 'eletta-faq';
      document.body.appendChild(container);
    }
    if (!container) return;

    // Lo schema FAQ si aggiunge solo se la pagina non ne ha già uno (niente doppioni). Il box FAQ visibile resta comunque.
    if (!pageHasSchemaType(['FAQPage'])) {
      const faqSchema = {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: items.map(i => ({
          '@type': 'Question',
          name: i.question,
          acceptedAnswer: { '@type': 'Answer', text: i.answer },
        })),
      };
      const schemaEl = document.createElement('script');
      schemaEl.type = 'application/ld+json';
      schemaEl.textContent = JSON.stringify(faqSchema);
      document.head.appendChild(schemaEl);
    }

    const sorted = [...items].sort((a, b) => (a.menu_order ?? a.order ?? 0) - (b.menu_order ?? b.order ?? 0));

    container.innerHTML = `
      <div class="eletta-faq-widget" style="font-family:inherit;color:${colorText};background:${colorBg}">
        <h2 style="font-size:1.3em;font-weight:800;margin:0 0 16px;color:${colorPrimary}">${esc(title)}</h2>
        ${sorted.map((item, idx) => `
          <div class="eletta-faq-item" style="border:1px solid #e4e4ec;border-radius:8px;margin-bottom:8px;overflow:hidden">
            <button class="eletta-faq-q" data-idx="${idx}" style="width:100%;text-align:left;background:none;border:none;padding:14px 16px;cursor:pointer;font-size:1em;font-weight:600;color:${colorText};display:flex;align-items:center;justify-content:space-between;gap:12px">
              <span>${esc(item.question)}</span>
              <span class="eletta-faq-arrow" style="flex-shrink:0;transition:transform .2s;font-size:.9em;color:${colorPrimary}">${openFirst && idx === 0 ? '▲' : '▼'}</span>
            </button>
            <div class="eletta-faq-a" style="padding:${openFirst && idx === 0 ? '0 16px 14px' : '0 16px'};max-height:${openFirst && idx === 0 ? '1000px' : '0'};overflow:hidden;transition:max-height .3s ease,padding .3s ease;font-size:.95em;line-height:1.6;color:${colorText}">
              ${esc(item.answer)}
            </div>
          </div>`).join('')}
      </div>`;

    container.querySelectorAll('.eletta-faq-q').forEach(btn => {
      btn.addEventListener('click', function () {
        const item = this.closest('.eletta-faq-item');
        const answer = item.querySelector('.eletta-faq-a');
        const arrow = item.querySelector('.eletta-faq-arrow');
        const isOpen = answer.style.maxHeight !== '0px' && answer.style.maxHeight !== '0';
        if (isOpen) {
          answer.style.maxHeight = '0';
          answer.style.padding = '0 16px';
          arrow.textContent = '▼';
          arrow.style.transform = '';
        } else {
          answer.style.maxHeight = '1000px';
          answer.style.padding = '0 16px 14px';
          arrow.textContent = '▲';
        }
      });
    });
  }

  function esc(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Accetta SOLO valori colore validi (hex, rgb/rgba, hsl/hsla, nome colore).
  // Qualsiasi altra cosa viene scartata e si usa il default → nessuna evasione dall'attributo style.
  function safeColor(val, fallback) {
    var v = String(val == null ? '' : val).trim();
    if (/^#[0-9a-fA-F]{3,8}$/.test(v)) return v;
    if (/^(?:rgb|rgba|hsl|hsla)\([0-9.,%\s\/]+\)$/i.test(v)) return v;
    if (/^[a-zA-Z]{1,20}$/.test(v)) return v;
    return fallback;
  }

  async function init() {
    const siteId = getSiteId();
    if (!siteId) return;

    const site = await fetchSite(siteId);
    if (!site) return;

    injectSchema(site);
    if (!(site.hotel_profile || {}).ai_layer_disabled) injectAiLayerLink(siteId);
    renderFaqWidget(site);
    await sendHeartbeat(siteId, site.site_name, site);
    setInterval(function() { sendHeartbeat(siteId, site.site_name, site); }, HEARTBEAT_INTERVAL);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
