(function () {
  const form = document.getElementById('booking-form');
  const purpose = document.getElementById('journey-purpose');
  if (!form || !purpose) return;

  const params = new URLSearchParams(location.search);
  if (params.get('journeyType') === 'cotswolds') purpose.value = 'cotswolds';

  const itinerary = document.getElementById('hire-itinerary');
  if (itinerary && !String(itinerary.value || '').trim()) {
    const stops = String(params.get('stops') || '')
      .split(/[|,]/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
    if (params.get('suggestRoute') === '1') {
      itinerary.value = 'Please suggest a realistic Cotswolds loop from Oxford for our group. Final drop off Oxford.';
    } else if (stops.length) {
      itinerary.value = 'Preferred stops: ' + stops.join(', ') + '. Final drop off Oxford. Happy to adjust if the duration needs it.';
    }
  }

  function update() {
    const active = purpose.value === 'cotswolds';
    const type = document.getElementById('journey');
    if (active && type.value !== 'one_way') { type.value = 'one_way'; type.dispatchEvent(new Event('change', { bubbles: true })); }
    type.disabled = active;
    document.getElementById('cotswolds-fields').hidden = !active;
    document.getElementById('hire-itinerary').required = active;
    document.getElementById('hire-accepted').required = active;
    const duration = Number(document.getElementById('hire-hours').value);
    const vehicle = new FormData(form).get('vehicleType') || 'standard';
    const prices = window.SpiresServicePolicy.cotswolds.prices[vehicle];
    const amount = prices?.[window.SpiresServicePolicy.cotswolds.durationsHours.indexOf(duration)];
    document.getElementById('hire-price').textContent = amount ? 'Starting price £' + amount + ' per vehicle. Route, price and availability are confirmed before booking.' : 'Please select a vehicle for a starting price.';
  }
  form.addEventListener('change', update);
  form.addEventListener('submit', function (event) {
    if (purpose.value === 'cotswolds' && !form.reportValidity()) { event.preventDefault(); event.stopImmediatePropagation(); }
  }, true);
  update();
})();
