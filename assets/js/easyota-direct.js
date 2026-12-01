// TOT WA: online transfer search. Our own transfer forms
// ([data-easyota-direct]) post a one-way search straight to EasyOTA's
// itinerary API and redirect to the results on book.tot-wa.com. This
// replaces EasyOTA's widget, which forces the drop-off to the supplier's
// base location and so cannot book HKIA to Windhoek. EasyOTA's API takes
// any pickup and drop-off pair.
//
// Gated on BOOKING_CONFIG.easyota (booking.js). Anything we cannot book
// online, or any failure, falls back to the WhatsApp / inquiry handoff.
// Loaded after transfers.js and before booking.js.

(function () {
  const { TotWa } = window;
  const CACHE_KEY = 'totwa:easyota-config';
  const CACHE_MS = 10 * 60 * 1000;
  const HINT = "You'll add your exact address on the next page.";
  const TIME_ERROR = 'Choose a pickup time';
  const TIME_RE = /^\d{2}:\d{2}$/;
  const WARNING = 'EasyOTA search unavailable, using the WhatsApp / inquiry handoff';
  const AIRPORTS = new Set(['hkia', 'eros']);

  const config = () => BOOKING_CONFIG.easyota;
  const apiUrl = (path) => `https://${config().host}/api/${path}`;

  // Off on production hosts until productionEnabled is flipped.
  const isActive = () => {
    const { onlineBooking, productionEnabled, productionHosts } = config();
    if (!onlineBooking) return false;
    return productionEnabled || !productionHosts.includes(window.location.hostname);
  };

  // ---- config: supplier, transfer product and locations ----
  const readCache = () => {
    try {
      const cached = JSON.parse(window.sessionStorage.getItem(CACHE_KEY));
      if (cached && Date.now() - cached.savedAt < CACHE_MS) return cached.value;
    } catch (error) {
      // Storage blocked or the entry is corrupt: load from the API instead.
    }
    return null;
  };

  const writeCache = (value) => {
    try {
      window.sessionStorage.setItem(CACHE_KEY, JSON.stringify({ savedAt: Date.now(), value }));
    } catch (error) {
      // Storage blocked or full: the config just loads again next time.
    }
  };

  const fetchJson = async (url) => {
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error(`${url} returned ${response.status}`);
    return response.json();
  };

  // Our places, matched to EasyOTA's supplier locations by name, never by
  // ID. The supplier's base location ("Tot Wa Tours and Tranfers") shares
  // Eros Airport's location.id but never matches a name here, so it is
  // never offered.
  const LOCATION_NAMES = {
    hkia: (name) => /hosea kutako/i.test(name),
    eros: (name) => name === 'Eros Airport',
    windhoek: (name) => name === 'Windhoek',
    dordabis: (name) => name === 'Dordabis',
  };

  const mapLocations = (list) => {
    const usable = (Array.isArray(list) ? list : [])
      .filter((entry) => entry && entry.id && entry.location && entry.location.id && typeof entry.name === 'string');
    const mapped = {};
    Object.entries(LOCATION_NAMES).forEach(([key, matches]) => {
      const entry = usable.find((candidate) => matches(candidate.name.trim()));
      if (entry) mapped[key] = { id: entry.id, location: { id: entry.location.id } };
    });
    return mapped;
  };

  const fetchConfig = async () => {
    const supplier = await fetchJson(apiUrl(`suppliers/${config().host}`));
    // Plugin 1.80 sends cosmetics.supplierId; the record's own id is the
    // same supplier.
    const supplierId = (supplier && supplier.cosmetics && supplier.cosmetics.supplierId) || (supplier && supplier.id);
    const tab = supplier && Array.isArray(supplier.tabs)
      ? supplier.tabs.find((t) => t && t.productType && t.productType.productName === 'Transfer')
      : null;
    const transferProductId = tab && tab.productType.id;
    if (!supplierId || !transferProductId) throw new Error('supplier has no Transfer product');
    const list = await fetchJson(apiUrl(`supplierlocations/${encodeURIComponent(supplierId)}/true`));
    return { supplierId, transferProductId, locations: mapLocations(list) };
  };

  let pendingConfig = null;
  const loadConfig = () => {
    const cached = readCache();
    if (cached) return Promise.resolve(cached);
    if (!pendingConfig) {
      pendingConfig = fetchConfig()
        .then((value) => {
          writeCache(value);
          return value;
        })
        .finally(() => { pendingConfig = null; });
    }
    return pendingConfig;
  };

  // ---- reading our form ----
  // A form names its two ends with [data-field="from"] and [data-field="to"]:
  // airport selects, the pickup select, or the suburb typeahead.
  const placeFromText = (text) => {
    const value = String(text || '').trim();
    if (!value) return null;
    if (/hosea kutako|\bhkia\b/i.test(value)) return 'hkia';
    if (/^eros airport$/i.test(value)) return 'eros';
    if (/^dordabis$/i.test(value)) return 'dordabis';
    // "Windhoek" itself or any Windhoek suburb, aliases included.
    if (TotWa.canonicalSuburb && TotWa.canonicalSuburb(value)) return 'windhoek';
    return null;
  };

  const placeOf = (field) => {
    if (!field) return null;
    if (field.tagName === 'SELECT') {
      const option = field.selectedOptions[0];
      if (!option) return null;
      return option.dataset.place || option.dataset.airport || placeFromText(option.textContent);
    }
    return placeFromText(field.value);
  };

  const endsOf = (form) => {
    const from = form.querySelector('[data-field="from"]');
    const to = form.querySelector('[data-field="to"]');
    return { from, to, pickup: placeOf(from), dropoff: placeOf(to) };
  };

  // The field a route error belongs to: the one the guest typed, which is
  // the one they can fix.
  const routeErrorField = ({ from, to }) => (to && to.tagName !== 'SELECT' ? to : from && from.tagName !== 'SELECT' ? from : to);

  // Inline route errors, only while online booking is on. Windhoek to
  // Dordabis and unknown places are not errors: they go to the handoff.
  const validate = (form) => {
    if (!isActive()) return null;
    const ends = endsOf(form);
    if (!ends.pickup || !ends.dropoff) return null;
    if (ends.pickup === ends.dropoff) {
      return { field: routeErrorField(ends), message: "Pickup and drop-off can't be the same place" };
    }
    if (AIRPORTS.has(ends.pickup) && AIRPORTS.has(ends.dropoff)) {
      return { field: routeErrorField(ends), message: 'Choose Windhoek or Dordabis. For airport to airport trips, send us an inquiry' };
    }
    return null;
  };

  // Online only for one airport end and one Windhoek or Dordabis end.
  const bookableRoute = (form) => {
    const { pickup, dropoff } = endsOf(form);
    if (!pickup || !dropoff || pickup === dropoff) return null;
    if (AIRPORTS.has(pickup) === AIRPORTS.has(dropoff)) return null;
    return { pickup, dropoff };
  };

  const valueOf = (form, name) => {
    const field = form.querySelector(`[data-field="${name}"]`);
    return field ? field.value.trim() : '';
  };

  // Mirrors plugin 1.80's getSearchPayloadTransfer, one way only: no
  // toDate and no return leg (EasyOTA priced returns at NAD 0).
  const buildPayload = (form, route, easyotaConfig) => {
    const pickup = easyotaConfig.locations[route.pickup];
    const dropoff = easyotaConfig.locations[route.dropoff];
    const date = valueOf(form, 'date');
    // Required while online booking is on (see decorate), so never a
    // made-up default: submit() checks it before calling this.
    const time = valueOf(form, 'time');
    // The "Z" does not mean UTC here. EasyOTA reads this as the local
    // Namibian wall-clock time and shows it unchanged (14:30 shows as
    // 14:30), exactly as its own plugin sends it. Converting to real UTC
    // would shift the pickup by two hours.
    const fromDate = `${date}T${time}:00.000Z`;
    return {
      supplierId: easyotaConfig.supplierId,
      fromDate,
      items: [{
        fromDate,
        productType: { id: easyotaConfig.transferProductId },
        origin: { id: pickup.location.id },
        destination: { id: dropoff.location.id },
        originSupplierLocation: { id: pickup.id, location: { id: pickup.location.id } },
        destinationSupplierLocation: { id: dropoff.id, location: { id: dropoff.location.id } },
        adults: Number(valueOf(form, 'pax')),
        children: 0,
        passengers: [],
      }],
    };
  };

  const createSearch = async (payload) => {
    const response = await fetch(apiUrl('itineraries/create'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(`itineraries/create returned ${response.status}`);
    const result = await response.json();
    if (!result || !result.id) throw new Error('itineraries/create returned no id');
    return result.id;
  };

  // ---- submit ----
  // A form with a search in flight, or redirecting, ignores more submits.
  const BUSY = 'easyotaBusy';
  const release = (form, button) => {
    delete form.dataset[BUSY];
    TotWa.booking.setBusy(button, false);
  };

  // Called by booking.js with a valid form. Resolves true once the search
  // redirect has started; calls handOff() for everything else.
  const submit = async (form, button, handOff) => {
    if (form.dataset[BUSY]) return false;
    const route = bookableRoute(form);
    if (!route || !TIME_RE.test(valueOf(form, 'time'))) {
      handOff();
      return false;
    }
    form.dataset[BUSY] = 'true';
    TotWa.booking.setBusy(button, true);
    try {
      const easyotaConfig = await loadConfig();
      if (!easyotaConfig.locations[route.pickup] || !easyotaConfig.locations[route.dropoff]) {
        // EasyOTA does not list this place (yet): not bookable online.
        release(form, button);
        handOff();
        return false;
      }
      const id = await createSearch(buildPayload(form, route, easyotaConfig));
      window.location.assign(`https://${config().host}/search/${encodeURIComponent(id)}`);
      return true;
    } catch (error) {
      console.warn(WARNING, error);
      release(form, button);
      handOff();
      return false;
    }
  };

  // Coming back from book.tot-wa.com restores this page from the back/forward
  // cache, mid-redirect: make its forms usable again.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    document.querySelectorAll('form[data-easyota-busy]').forEach((form) => {
      release(form, form.querySelector('[type="submit"]'));
    });
  });

  // While online booking is on, each online-capable form needs a pickup
  // time (EasyOTA prices by it) and shows the address hint underneath.
  const decorate = (form) => {
    if (!isActive() || form.querySelector('.form-hint[data-easyota-hint]')) return;
    const time = form.querySelector('[data-field="time"]');
    if (time) {
      time.required = true;
      time.dataset.error = TIME_ERROR;
    }
    const hint = document.createElement('p');
    hint.className = 'form-hint';
    hint.dataset.easyotaHint = '';
    hint.textContent = HINT;
    form.appendChild(hint);
  };

  const handles = (form) => isActive() && form.matches('[data-easyota-direct]');

  TotWa.easyotaDirect = { isActive, handles, validate, submit, decorate };
})();
