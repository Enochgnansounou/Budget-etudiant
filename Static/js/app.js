  const CATEGORY_COLORS = {
  "Alimentation": "#B8902A",
  "Études": "#2F5D50",
  "Transport": "#4F6D7A",
  "Loisirs": "#B5707A",
  "Logement": "#7C7A4B",
  "Autre": "#8A8578",
};
const CURRENCY = "FCFA";

const monthInput = document.getElementById("month-input");
let categoryChart = null;
let trendChart = null;

function fmt(n) {
  return Math.round(n).toLocaleString("fr-FR") + " " + CURRENCY;
}

// Charge les stats + la liste des dépenses du mois choisi, puis met à jour tout l'écran
async function loadAll() {
  const month = monthInput.value;
  const [stats, expenses] = await Promise.all([
    fetch(`/api/stats?month=${month}`).then(r => r.json()),
    fetch(`/api/expenses?month=${month}`).then(r => r.json()),
  ]);
  renderStats(stats);
  renderGauge(stats);
  renderCategoryChart(stats.by_category);
  renderTrendChart(stats);
  renderLedger(expenses);
}

// Met à jour les 3 cartes résumé (budget, dépensé, restant)
function renderStats(stats) {
  document.getElementById("stat-budget").textContent = fmt(stats.budget);
  document.getElementById("stat-spent").textContent = fmt(stats.total_spent);
  const remainingEl = document.getElementById("stat-remaining");
  remainingEl.textContent = fmt(stats.remaining);
  const remainingCard = document.getElementById("remaining-card");
  remainingCard.classList.toggle("over-budget", stats.remaining < 0);
  document.getElementById("budget-input").value = Math.round(stats.budget);
}

// Jauge de rythme : remplissage = dépensé, repère pointillé = ce qu'on devrait avoir dépensé à ce jour du mois
function renderGauge(stats) {
  const pct = Math.min((stats.total_spent / stats.budget) * 100, 100);
  const expectedPct = Math.min((stats.expected_at_today / stats.budget) * 100, 100);
  const fill = document.getElementById("gauge-fill");
  const marker = document.getElementById("gauge-marker");
  const caption = document.getElementById("gauge-caption");

  fill.style.width = pct + "%";
  marker.style.left = expectedPct + "%";

  const ahead = stats.total_spent - stats.expected_at_today;
  if (stats.total_spent > stats.budget) {
    fill.style.background = "var(--alert)";
    caption.textContent = `Budget dépassé de ${fmt(Math.abs(stats.remaining))} ce mois-ci.`;
  } else if (ahead > 0) {
    fill.style.background = "var(--gold)";
    caption.textContent = `Tu as dépensé ${fmt(ahead)} de plus que le repère attendu au jour ${stats.day_today}.`;
  } else {
    fill.style.background = "var(--ledger-green)";
    caption.textContent = `Tu es ${fmt(Math.abs(ahead))} en dessous du repère attendu au jour ${stats.day_today}. Bon rythme.`;
  }

  const ticksEl = document.getElementById("gauge-ticks");
  ticksEl.innerHTML = "";
  const tickDays = [1, 5, 10, 15, 20, 25, stats.days_in_month];
  [...new Set(tickDays)].forEach(d => {
    const span = document.createElement("span");
    span.textContent = d;
    ticksEl.appendChild(span);
  });
}

// Donut Chart.js de répartition par catégorie + sa légende colorée
function renderCategoryChart(byCategory) {
  const labels = Object.keys(byCategory);
  const values = Object.values(byCategory);
  const colors = labels.map(l => CATEGORY_COLORS[l] || "#999");

  const legendEl = document.getElementById("category-legend");
  legendEl.innerHTML = "";
  if (labels.length === 0) {
    legendEl.innerHTML = '<li class="empty-state">Pas encore de dépense ce mois-ci.</li>';
  } else {
    labels.forEach((l, i) => {
      const li = document.createElement("li");
      li.innerHTML = `<span class="swatch" style="background:${colors[i]}"></span>${l}<span class="amount">${fmt(values[i])}</span>`;
      legendEl.appendChild(li);
    });
  }

  if (categoryChart) categoryChart.destroy();
  categoryChart = new Chart(document.getElementById("category-chart"), {
    type: "doughnut",
    data: { labels, datasets: [{ data: values, backgroundColor: colors, borderWidth: 0 }] },
    options: { plugins: { legend: { display: false } }, cutout: "62%" },
  });
}

// Courbe des dépenses cumulées jour par jour, avec la ligne de budget en repère
function renderTrendChart(stats) {
  const labels = stats.daily_cumulative.map((_, i) => i + 1);
  const budgetLine = labels.map(() => stats.budget);

  if (trendChart) trendChart.destroy();
  trendChart = new Chart(document.getElementById("trend-chart"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Dépenses cumulées",
          data: stats.daily_cumulative,
          borderColor: "#2F5D50",
          backgroundColor: "rgba(47,93,80,0.12)",
          fill: true,
          tension: 0.25,
          pointRadius: 0,
        },
        {
          label: "Budget",
          data: budgetLine,
          borderColor: "#C5512E",
          borderDash: [5, 5],
          pointRadius: 0,
          fill: false,
        },
      ],
    },
    options: {
      plugins: { legend: { display: true, labels: { font: { size: 11 } } } },
      scales: {
        x: { title: { display: true, text: "Jour du mois", font: { size: 11 } } },
        y: { ticks: { callback: v => v.toLocaleString("fr-FR") } },
      },
    },
  });
}

// Liste des dépenses du mois, du plus récent au plus ancien
function renderLedger(expenses) {
  const list = document.getElementById("ledger-list");
  list.innerHTML = "";
  if (expenses.length === 0) {
    list.innerHTML = '<p class="empty-state" id="empty-state">Aucune dépense enregistrée ce mois-ci. Ajoute la première à gauche.</p>';
    return;
  }
  expenses.forEach(exp => {
    const row = document.createElement("div");
    row.className = "ledger-row";
    const color = CATEGORY_COLORS[exp.category] || "#999";
    const day = exp.date.slice(8, 10) + "/" + exp.date.slice(5, 7);
    row.innerHTML = `
      <span class="date">${day}</span>
      <span><span class="cat-dot" style="background:${color}"></span>${exp.category}${exp.label ? " · " + escapeHtml(exp.label) : ""}</span>
      <span class="amount">${fmt(exp.amount)}</span>
      <span></span>
      <button class="delete-btn" data-id="${exp.id}" title="Supprimer">✕</button>
    `;
    list.appendChild(row);
  });
  list.querySelectorAll(".delete-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      await fetch(`/api/expenses/${btn.dataset.id}`, { method: "DELETE" });
      loadAll();
    });
  });
}

// Échappe le texte saisi par l'utilisateur avant de l'insérer dans le HTML (sécurité)
function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

document.getElementById("expense-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById("form-error");
  errorEl.classList.add("hidden");

  const payload = {
    date: document.getElementById("exp-date").value,
    category: document.getElementById("exp-category").value,
    label: document.getElementById("exp-label").value,
    amount: document.getElementById("exp-amount").value,
  };
  const res = await fetch("/api/expenses", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) {
    errorEl.textContent = data.error || "Erreur lors de l'ajout.";
    errorEl.classList.remove("hidden");
    return;
  }
  e.target.reset();
  document.getElementById("exp-date").value = monthInput.value + "-" + String(new Date().getDate()).padStart(2, "0");
  loadAll();
});

document.getElementById("edit-budget-btn").addEventListener("click", () => {
  document.getElementById("budget-edit-form").classList.toggle("hidden");
});

document.getElementById("save-budget-btn").addEventListener("click", async () => {
  const value = document.getElementById("budget-input").value;
  await fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ monthly_budget: value }),
  });
  document.getElementById("budget-edit-form").classList.add("hidden");
  loadAll();
});

monthInput.addEventListener("change", loadAll);

// PWA : enregistre le service worker pour rendre l'app installable
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(console.error);
  });
}

// Initialise la date du formulaire à aujourd'hui et lance le premier chargement
document.getElementById("exp-date").value = new Date().toISOString().slice(0, 10);
loadAll();