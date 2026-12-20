document.addEventListener('DOMContentLoaded', () => {
  initNavActive();
  initDesktopNav();
  initMobileMenu();
  initHeaderScroll();
  initFadeIn();
  initSmoothScroll();
  initMobileBookBar();
  initBookingTerms();
  initFormspreeLeads();
});

function initNavActive() {
  const page = document.body.dataset.page;
  if (!page) return;
  document.querySelectorAll(`[data-nav="${page}"]`).forEach((el) => el.classList.add('is-active'));
  const groups = {
    services: ['oxford', 'rates', 'business', 'share', 'vehicles', 'student', 'corporate', 'long-distance', 'local'],
    airport: ['airport', 'heathrow', 'heathrow-in', 'heathrow-oxon', 'pickup', 'gatwick', 'stansted', 'luton', 'birmingham', 'london-city', 'bristol'],
    events: ['events', 'twickenham', 'silverstone', 'silverstone-gp', 'lords', 'oval', 'edgbaston', 'trent-bridge', 'utilita-bowl', 'wembley', 'cheltenham-races', 'ascot', 'alexandra-palace', 'o2'],
    about: ['about', 'reviews']
  };
  document.querySelectorAll('[data-nav-group]').forEach((el) => {
    const names = groups[el.getAttribute('data-nav-group')] || [];
    if (names.indexOf(page) !== -1) el.classList.add('is-active');
  });
}

function initDesktopNav() {
  const items = Array.prototype.slice.call(document.querySelectorAll('.site-nav__details'));
  if (!items.length) return;
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
  const desktop = () => fine.matches && window.innerWidth >= 1440;

  const finishClose = (item) => {
    window.clearTimeout(item._navTimer);
    const panel = item.querySelector('.site-nav__panel');
    if (panel) panel.classList.remove('is-leaving');
    item.open = false;
  };

  const openItem = (item) => {
    window.clearTimeout(item._navTimer);
    items.forEach((other) => { if (other !== item) finishClose(other); });
    const panel = item.querySelector('.site-nav__panel');
    if (panel) panel.classList.remove('is-leaving');
    item.open = true;
  };

  const scheduleClose = (item) => {
    window.clearTimeout(item._navTimer);
    if (!item.open) return;
    if (reduce.matches) {
      finishClose(item);
      return;
    }
    const panel = item.querySelector('.site-nav__panel');
    if (panel) panel.classList.add('is-leaving');
    item._navTimer = window.setTimeout(() => finishClose(item), 220);
  };

  items.forEach((item) => {
    const summary = item.querySelector('summary');
    const panel = item.querySelector('.site-nav__panel');
    item.addEventListener('toggle', () => {
      if (item.open) items.forEach((other) => { if (other !== item) finishClose(other); });
    });
    item.addEventListener('mouseenter', () => {
      if (!desktop()) return;
      window.clearTimeout(item._navTimer);
      const panel = item.querySelector('.site-nav__panel');
      if (panel) panel.classList.remove('is-leaving');
      item._navTimer = window.setTimeout(() => openItem(item), 70);
    });
    item.addEventListener('mouseleave', () => {
      if (!desktop()) return;
      window.clearTimeout(item._navTimer);
      item._navTimer = window.setTimeout(() => scheduleClose(item), 120);
    });
    item.addEventListener('focusout', (event) => {
      if (event.relatedTarget && item.contains(event.relatedTarget)) return;
      // Defer until after focus has settled; a single rAF can still see
      // document.body when focus is moving into the panel or summary.
      window.setTimeout(() => {
        if (!item.contains(document.activeElement)) finishClose(item);
      }, 0);
    });
    if (summary) {
      summary.addEventListener('click', (event) => {
        if (!desktop()) return;
        // Own open/close on desktop so the native details toggle cannot
        // race this handler (open becomes true before click runs).
        event.preventDefault();
        if (item.open) scheduleClose(item);
        else openItem(item);
      });
      summary.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowDown' && panel) {
          event.preventDefault();
          openItem(item);
          const first = panel.querySelector('a');
          if (first) first.focus();
        }
      });
    }
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        finishClose(item);
        if (summary) summary.focus();
      }
    });
  });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('.site-nav__details')) items.forEach(finishClose);
  });
}

function initMobileMenu() {
  const toggle = document.querySelector('.site-menu-toggle');
  const close = document.querySelector('.site-menu__close');
  const menu = document.querySelector('.site-menu');
  const overlay = document.querySelector('.site-menu-overlay');
  if (!toggle || !menu || !overlay) return;

  const open = () => {
    menu.classList.add('is-open');
    overlay.classList.add('is-open');
    overlay.hidden = false;
    toggle.setAttribute('aria-expanded', 'true');
    menu.setAttribute('aria-hidden', 'false');
    document.body.classList.add('is-menu-open');
    document.body.style.overflow = 'hidden';
    if (close) close.focus();
  };

  const shut = () => {
    menu.classList.remove('is-open');
    overlay.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    menu.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('is-menu-open');
    document.body.style.overflow = '';
    setTimeout(() => { overlay.hidden = true; }, 280);
  };

  toggle.addEventListener('click', () => {
    if (menu.classList.contains('is-open')) shut();
    else open();
  });
  close?.addEventListener('click', shut);
  overlay.addEventListener('click', shut);
  menu.querySelectorAll('a').forEach((a) => a.addEventListener('click', shut));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menu.classList.contains('is-open')) {
      shut();
      toggle.focus();
    }
  });
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || !menu.classList.contains('is-open')) return;
    const focusable = menu.querySelectorAll('a, button, summary');
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  window.addEventListener('resize', () => { if (window.innerWidth >= 1440) shut(); });
}

function initHeaderScroll() {
  const header = document.querySelector('.site-header');
  if (!header) return;
  const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 8);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
}

function initFadeIn() {
  const els = document.querySelectorAll('.fade-in');
  if (!els.length) return;

  const show = (el) => el.classList.add('is-visible');

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    els.forEach(show);
    return;
  }

  const inView = (el) => {
    const r = el.getBoundingClientRect();
    return r.top < window.innerHeight * 0.92 && r.bottom > 0;
  };

  els.forEach((el) => {
    if (el.closest('.hero') || el.classList.contains('trust-strip') || inView(el)) {
      show(el);
    }
  });

  if (!('IntersectionObserver' in window)) {
    els.forEach(show);
    return;
  }

  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          show(e.target);
          io.unobserve(e.target);
        }
      });
    },
    { threshold: 0.08, rootMargin: '0px 0px 0px 0px' }
  );

  els.forEach((el) => {
    if (!el.classList.contains('is-visible')) io.observe(el);
  });
}

function initSmoothScroll() {
  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener('click', (e) => {
      const id = anchor.getAttribute('href');
      if (!id || id === '#') return;
      const target = document.querySelector(id);
      if (!target) return;
      e.preventDefault();
      const header = document.querySelector('.site-header, header');
      const offset = header ? header.offsetHeight + 12 : 0;
      const top = target.getBoundingClientRect().top + window.scrollY - offset;
      window.scrollTo({ top, behavior: 'smooth' });
    });
  });
}

// Legacy mobile menu (old header on unmigrated pages)
document.addEventListener('DOMContentLoaded', () => {
  const legacyToggle = document.querySelector('.mobile-menu-toggle');
  const legacyOverlay = document.querySelector('.mobile-nav-overlay');
  const legacyPanel = document.querySelector('.mobile-nav-panel');
  if (!legacyToggle || !legacyOverlay || !legacyPanel || document.querySelector('.site-header')) return;

  const close = () => {
    legacyOverlay.classList.remove('active');
    legacyPanel.classList.remove('active');
    legacyToggle.classList.remove('active');
    document.body.style.overflow = '';
  };
  const open = () => {
    legacyOverlay.classList.add('active');
    legacyPanel.classList.add('active');
    legacyToggle.classList.add('active');
    document.body.style.overflow = 'hidden';
  };
  legacyToggle.addEventListener('click', (e) => {
    e.preventDefault();
    legacyPanel.classList.contains('active') ? close() : open();
  });
  legacyOverlay.addEventListener('click', close);
  legacyPanel.querySelectorAll('a').forEach((a) => a.addEventListener('click', close));
});

function routeWhatsAppHref() {
  if (window.SpiresWhatsApp && typeof window.SpiresWhatsApp.hrefFromDocument === 'function') {
    const href = window.SpiresWhatsApp.hrefFromDocument();
    if (href) return href;
  }
  return 'https://wa.me/447776897772?text=Hi%20Spires%20Taxis%2C%20I%27d%20like%20a%20quote%20please';
}

function initMobileBookBar() {
  if (document.querySelector('.mobile-book-bar')) return;
  const path = window.location.pathname;
  if (path.indexOf('office-jobs') !== -1) return;
  const bar = document.createElement('nav');
  bar.className = 'mobile-book-bar no-print';
  bar.setAttribute('aria-label', 'Book a journey');
  bar.innerHTML =
    '<a class="btn btn--primary" href="https://customer.spires-taxis.com" target="_blank" rel="noopener noreferrer">Book online</a>' +
    '<a class="btn btn--whatsapp" href="' + routeWhatsAppHref() + '" target="_blank" rel="noopener noreferrer">WhatsApp</a>';
  document.body.appendChild(bar);
}

function enquiryCopy() {
  var lang = String((document.documentElement && document.documentElement.lang) || "en").toLowerCase();
  var packs = {
    "zh-hans": ["上车时间", "我同意", "提交前请同意条款和条件。", "我们未能发送您的请求。请致电或通过 WhatsApp 联系我们。"],
    ar: ["وقت الانطلاق", "أوافق على", "يُرجى الموافقة على الشروط والأحكام قبل الإرسال.", "تعذر إرسال طلبك. يُرجى الاتصال بنا أو مراسلتنا على WhatsApp."],
    es: ["Hora de recogida", "Acepto los", "Acepte los términos y condiciones antes de enviar.", "No pudimos enviar su solicitud. Llame o escríbanos por WhatsApp."],
    fr: ["Heure de prise en charge", "J'accepte les", "Veuillez accepter les conditions générales avant d'envoyer.", "Nous n'avons pas pu envoyer votre demande. Appelez-nous ou écrivez-nous sur WhatsApp."],
    hi: ["पिकअप समय", "मैं सहमत हूँ", "भेजने से पहले नियम और शर्तों से सहमत हों।", "हम आपका अनुरोध नहीं भेज सके। कृपया कॉल करें या WhatsApp करें।"],
    pl: ["Godzina odbioru", "Akceptuję", "Przed wysłaniem zaakceptuj regulamin.", "Nie udało się wysłać zapytania. Zadzwoń lub napisz na WhatsApp."],
    pt: ["Hora de recolha", "Aceito os", "Aceite os termos e condições antes de enviar.", "Não foi possível enviar o pedido. Ligue ou escreva no WhatsApp."],
    de: ["Abholzeit", "Ich akzeptiere die", "Bitte akzeptieren Sie die Geschäftsbedingungen vor dem Senden.", "Ihre Anfrage konnte nicht gesendet werden. Bitte rufen Sie an oder schreiben Sie per WhatsApp."],
    it: ["Orario di ritiro", "Accetto i", "Accetta i termini e le condizioni prima di inviare.", "Non siamo riusciti a inviare la richiesta. Chiama o scrivi su WhatsApp."],
    ur: ["پک اپ کا وقت", "میں متفق ہوں", "جمع کرانے سے پہلے شرائط و ضوابط سے اتفاق کریں۔", "آپ کی درخواست نہیں بھیجی جا سکی۔ براہ کرم کال کریں یا WhatsApp کریں۔"]
  };
  var row = packs[lang] || ["Pickup time", "I agree to the", "Please agree to the Terms and Conditions before submitting.", "We could not send your enquiry. Please call or WhatsApp us."];
  return { time: row[0], termsLead: row[1], termsError: row[2], fail: row[3] };
}

function quoteEndpoint() {
  var host = window.location.hostname;
  if (host === "127.0.0.1" || host === "localhost") {
    return "http://127.0.0.1:5001/demo-spires/us-central1/submitWebsiteQuote";
  }
  return "https://us-central1-spires-taxis.cloudfunctions.net/submitWebsiteQuote";
}

function fieldValue(form, name) {
  var node = form.querySelector("[name='" + name + "']");
  return node ? String(node.value || "").trim() : "";
}

function ensurePickupTime(form) {
  if (form.querySelector("[name='time']") || !form.querySelector("[name='date']")) return;
  var copy = enquiryCopy();
  var wrap = document.createElement("div");
  wrap.className = "form-field";
  var label = document.createElement("label");
  label.textContent = copy.time;
  var input = document.createElement("input");
  input.type = "time";
  input.name = "time";
  input.required = true;
  input.value = "";
  wrap.appendChild(label);
  wrap.appendChild(input);
  var date = form.querySelector("[name='date']");
  var holder = date.closest ? date.closest(".form-field") : date.parentNode;
  var parent = holder && holder.parentNode ? holder.parentNode : form;
  if (parent.insertBefore) parent.insertBefore(wrap, (holder || date).nextSibling);
  else form.appendChild(wrap);
}

function localeSubmissionFingerprint(payload) {
  return [payload.phone, payload.email, payload.pickup, payload.destination, payload.date, payload.time, payload.vehicleType, payload.passengers].join("|");
}

function localeSubmissionId(fingerprint) {
  var key = "spires-guest-submission";
  var stored = null;
  try { stored = JSON.parse(window.sessionStorage.getItem(key) || "null"); } catch (err) { stored = null; }
  if (typeof stored === "string" && stored.length >= 16) stored = { id: stored, fingerprint: fingerprint, completed: false };
  if (stored && stored.id && String(stored.id).length >= 16 && stored.completed !== true && stored.fingerprint === fingerprint) {
    return stored.id;
  }
  var id = ("web" + Date.now().toString(36) + Math.random().toString(36).slice(2) + "localerequest").slice(0, 40);
  try { window.sessionStorage.setItem(key, JSON.stringify({ id: id, fingerprint: fingerprint, completed: false })); } catch (err) { /* the request can still be sent */ }
  return id;
}

function clearLocaleSubmissionId() {
  try { window.sessionStorage.removeItem("spires-guest-submission"); } catch (err) { /* ignore */ }
}

function initBookingTerms() {
  document.querySelectorAll("form.booking-form").forEach(function (form) {
    if (form.getAttribute("data-enquiry") === "locale" && !form.querySelector("[name='vehicleType']")) {
      const submit = form.querySelector("[type='submit']");
      const fields = document.createElement("div");
      fields.innerHTML = '<div class="form-field"><label for="passengers">Passengers *</label><input type="number" id="passengers" name="passengers" min="1" max="8" required></div>' +
        '<div class="form-field"><label for="luggage">Luggage pieces *</label><select id="luggage" name="luggage" required><option value="">Please choose</option><option value="0">0</option><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option><option value="5">5</option><option value="6">6</option></select></div>' +
        '<div class="form-field"><label><input type="radio" name="vehicleType" value="standard" required> Standard Car</label> <label><input type="radio" name="vehicleType" value="8_seater"> 8 Seater</label></div>' +
        '<div class="form-field"><label for="payment">How would you like to pay? *</label><select id="payment" name="paymentMethod" required><option value="">Please choose</option><option value="undecided">Not decided yet</option><option value="cash">Cash</option><option value="card">Card</option><option value="bank transfer">Bank transfer</option></select></div>';
      const anchor = submit && submit.parentNode !== form ? submit.parentNode : submit;
      if (anchor && anchor.parentNode === form) form.insertBefore(fields, anchor);
      else if (submit && submit.parentNode) submit.parentNode.insertBefore(fields, submit);
      else form.appendChild(fields);
    }
    if (form.id === "business-account-form" || form.getAttribute("data-enquiry") === "business") return;
    if (!form.querySelector("[name='termsAccepted']")) {
      var copy = enquiryCopy();
      var wrap = document.createElement("div");
      wrap.className = "terms-agreement";
      wrap.innerHTML =
        '<label class="terms-agreement__line">' +
        '<input type="checkbox" name="termsAccepted" value="yes" required aria-describedby="terms-agreement-error">' +
        '<span>' + copy.termsLead + ' <a href="/terms/2026-12-09" target="_blank" rel="noopener noreferrer">Terms and Conditions</a>.</span>' +
        "</label>" +
        '<p class="terms-agreement__error" role="alert" hidden>' + copy.termsError + '</p>';
      var button = form.querySelector("[type='submit']");
      if (button && button.parentNode) button.parentNode.insertBefore(wrap, button);
      else form.appendChild(wrap);
    }
    form.addEventListener("submit", function (event) {
      var box = form.querySelector("[name='termsAccepted']");
      var error = form.querySelector(".terms-agreement__error");
      if (!box || box.checked) {
        if (error) error.hidden = true;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (error) error.hidden = false;
      box.focus();
    }, true);
    var box = form.querySelector("[name='termsAccepted']");
    if (box) {
      box.addEventListener("invalid", function (event) {
        event.preventDefault();
        var error = form.querySelector(".terms-agreement__error");
        if (error) error.hidden = false;
      });
    }
  });
}

function formspreeLeadType(form) {
  const service = form.querySelector("[name='service']");
  return service && service.value === "contact" ? "contact" : "quote";
}

function bindFormspreeLead(form) {
  if (!form || form.getAttribute("data-lead-bound") === "yes") return;
  if (form.id === "business-account-form" || form.getAttribute("data-enquiry") === "business") return;
  const action = form.getAttribute("action") || "";
  const locale = form.getAttribute("data-enquiry") === "locale";
  const taxi = Boolean(form.querySelector("[name='pickup']") && form.querySelector("[name='destination']") && form.querySelector("[name='date']"));
  if (!locale && action.indexOf("https://formspree.io/") !== 0) return;
  if (!taxi) return;
  ensurePickupTime(form);
  form.setAttribute("data-lead-bound", "yes");
  let sending = false;
  form.addEventListener("submit", (event) => {
    if (event.defaultPrevented) return;
    if (typeof form.checkValidity === "function" && !form.checkValidity()) return;
    const trap = form.querySelector("[name='_gotcha']");
    if (trap && String(trap.value || "").trim()) return;
    const box = form.querySelector("[name='termsAccepted']");
    if (box && !box.checked) return;
    if (!fieldValue(form, "time")) return;
    event.preventDefault();
    if (sending) return;
    sending = true;
    const button = form.querySelector("[type='submit']");
    if (button) button.disabled = true;
    const nextField = form.querySelector("[name='_next']");
    const next = nextField ? String(nextField.value || "") : "";
    const copy = enquiryCopy();
    const landing = fieldValue(form, "landing_page");
    const language = fieldValue(form, "language");
    const note = [language ? "Language: " + language : "", fieldValue(form, "message")].filter(Boolean).join("\n");
    const pageUrl = String(window.location.href || "");
    const phoneCheck = window.SpiresGuestPhone ? window.SpiresGuestPhone.check(fieldValue(form, "phone")) : { ok: Boolean(fieldValue(form, "phone")), error: "A mobile number is required for journey coordination and driver communication." };
    if (!phoneCheck.ok) {
      sending = false;
      if (button) button.disabled = false;
      window.alert(phoneCheck.error);
      return;
    }
    const payload = {
      name: fieldValue(form, "name"),
      email: fieldValue(form, "email"),
      phone: fieldValue(form, "phone"),
      pickup: fieldValue(form, "pickup"),
      destination: fieldValue(form, "destination"),
      date: fieldValue(form, "date"),
      time: fieldValue(form, "time"),
      message: note,
      vehicleType: (form.querySelector("input[name='vehicleType']:checked") || {}).value || "",
      passengers: fieldValue(form, "passengers"),
      luggage: fieldValue(form, "luggage"),
      paymentMethod: fieldValue(form, "paymentMethod"),
      bookingType: "one_way",
      termsAccepted: true,
      termsVersion: "2026-12-09",
      submissionId: "",
      websiteLandingPath: landing.indexOf("/") === 0 ? landing : String(window.location.pathname || ""),
      websitePageUrl: pageUrl.indexOf("https://www.spires-taxis.com/") === 0 ? pageUrl : "",
      _gotcha: fieldValue(form, "_gotcha"),
    };
    payload.submissionId = localeSubmissionId(localeSubmissionFingerprint(payload));
    const send = (attribution) => {
      payload.marketingAttribution = attribution;
      return fetch(quoteEndpoint(), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
        .then((res) => res.json().then((body) => ({ ok: res.ok, body: body || {} }), () => ({ ok: false, body: {} })));
    };
    Promise.resolve(window.SpiresMeasurement && payload ? window.SpiresMeasurement.attribution().catch(() => null) : null)
      .then(send)
      .then((result) => {
        if (!result.ok || !result.body || result.body.ok !== true) throw new Error((result.body && result.body.error) || copy.fail);
        if (!result.body.bookingNumber) throw new Error(copy.fail);
        clearLocaleSubmissionId();
        if (window.SpiresMeasurement && !result.body.duplicate) {
          try { window.SpiresMeasurement.lead(result.body.bookingNumber, "website", formspreeLeadType(form)); } catch (err) { /* A saved enquiry must still show success. */ }
        }
        if ((location.hostname === "127.0.0.1" || location.hostname === "localhost") && /^https:\/\/(www\.)?spires-taxis\.com\/thank-you\/?$/.test(next)) {
          form.hidden = true;
          return;
        }
        if (/^https:\/\/(www\.)?spires-taxis\.com\/thank-you\/?$/.test(next)) {
          window.location.assign(next);
          return;
        }
        form.hidden = true;
      })
      .catch((err) => {
        sending = false;
        if (button) button.disabled = false;
        window.alert((err && err.message) || copy.fail);
      });
  });
}

function initFormspreeLeads() {
  document.querySelectorAll("form[data-enquiry='locale'], form[action^='https://formspree.io/']").forEach(bindFormspreeLead);
}

window.SpiresEnquiryLead = { type: formspreeLeadType, bind: bindFormspreeLead };
window.SpiresTaxis = { showNotification: () => {} };

["/js/location-suggest.js?v=4", "/js/journey-stats.js?v=3", "/js/journey-map.js?v=2", "/js/journey-form.js?v=5"].forEach(function (src) {
  var script = document.createElement("script");
  script.src = src;
  document.body.appendChild(script);
});
