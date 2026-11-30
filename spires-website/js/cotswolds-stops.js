(function () {
  const root = document.getElementById("cotswolds-stops");
  if (!root) return;

  const selected = document.getElementById("cotswolds-selected-stops");
  const quoteSelected = document.getElementById("cotswolds-quote-selected");
  const quoteSuggest = document.getElementById("cotswolds-quote-suggest");
  const checks = Array.from(root.querySelectorAll('input[type="checkbox"][data-stop]'));

  function labels() {
    return checks.filter(function (el) { return el.checked; }).map(function (el) { return el.getAttribute("data-stop"); });
  }

  function update() {
    const picks = labels();
    if (selected) {
      selected.textContent = picks.length
        ? "Selected: " + picks.join(", ") + "."
        : "No preferred stops selected yet. Tick the places you want, or ask us to suggest a route.";
    }
    if (quoteSelected) {
      const params = new URLSearchParams({ journeyType: "cotswolds" });
      if (picks.length) params.set("stops", picks.join("|"));
      quoteSelected.href = "/contact?" + params.toString() + "#booking";
      quoteSelected.setAttribute("aria-disabled", picks.length ? "false" : "true");
      quoteSelected.classList.toggle("is-disabled", !picks.length);
    }
  }

  checks.forEach(function (el) {
    el.addEventListener("change", update);
  });

  if (quoteSuggest) {
    quoteSuggest.href = "/contact?journeyType=cotswolds&suggestRoute=1#booking";
  }

  update();
})();
