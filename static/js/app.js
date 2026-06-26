const CATEGORY_COLORS = {
  "Alimentation": "#B8902A", "Études": "#2F5D50", "Transport": "#4F6D7A",
  "Loisirs": "#B5707A", "Logement": "#7C7A4B", "Autre": "#8A8578",
};
const CURRENCY = "FCFA";

const monthInput = document.getElementById("month-input");
const modeToggle = document.getElementById("mode-toggle");
const weekNav = document.getElementById("week-nav");
const weekLabel = document.getElementById("week-label");
let categoryChart = null;
let trendChart = null;

// Calcule la semaine ISO courante ex: '2026-W25'
function getCurrentWeek() {
  const d = new Date();
  const startOfYear = new Date(d.getFullYear(), 0, 1);
  const weekNum = Math.ceil(((d - startOfYear) / 86400000 + startOfYear.getDay() + 1) / 7);
  return `${d.getFullYear()}-W${String(weekNum).padStart(2, "0")}`;
}

let currentWeek = getCurrentWeek();

function fmt(n) {
  return Math.round(n).toLocaleString("fr-FR") + " " + CURRENCY;
}

function getMode() {
  return modeToggle && modeToggle.checked ? "week" : "month";
}

async function loadAll() {
  const mode = getMode();
  const month = monthInput.value;
  const weekParam = mode === "week" ? `&week=${currentWeek}` : "";

  const [stats, expenses] = await Promise.all([
    fetch(`/api/stats?mode=${mode}&month=${month}${weekParam}`).then(r => r.json()),
    fetch(`/api/expenses?mode=${mode}&month=${month}${weekParam}`).then(r => r.json()),
  ]);

  if (weekLabel) weekLabel.textContent = stats.period_label || "";
  renderStats(stats);
  renderGauge(stats);
  renderAlert(stats.alert);
  renderCategoryChart(stats.by_category);
  renderTrendChart(stats);
  renderLedger(expenses);
}

function renderStats(stats) {
  document.getElementById("stat-budget").textContent = fmt(stats.budget);
  document.getElementById("stat-spent").textContent = fmt(stats.total_spent);
  document.getElementById("stat-remaining").textContent = fmt(stats.remaining);
  document.getElementById("remaining-card").classList.toggle("over-budget", stats.remaining < 0);
  document.getElementById("budget-input").value = Math.round(stats.budget);
}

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
    caption.textContent = `Budget dépassé de ${fmt(Math.abs(stats.remaining))}.`;
  } else if (ahead > 0) {
    fill.style.background = "var(--gold)";
    caption.textContent = `Tu as dépensé ${fmt(ahead)} de plus que le repère attendu au jour ${stats.day_today}.`;
  } else {
    fill.style.background = "var(--ledger-green)";
    caption.textContent = `Tu es ${fmt(Math.abs(ahead))} en dessous du repère. Bon rythme.`;
  }

  const ticksEl = document.getElementById("gauge-ticks");
  ticksEl.innerHTML = "";
  const labels = stats.day_labels || [];
  const step = Math.ceil(labels.length / 7);
  labels.forEach((lbl, i) => {
    if (i % step === 0 || i === labels.length - 1) {
      const span = document.createElement("span");
      span.textContent = lbl;
      ticksEl.appendChild(span);
    }
  });
}

function renderAlert(alert) {
  const old = document.getElementById("ai-alert");
  if (old) old.remove();
  if (!alert) return;

  const colors = { danger: "#C5512E", warning: "#B8902A", info: "#2F5D50" };
  const div = document.createElement("div");
  div.id = "ai-alert";
  div.style.cssText = `background:${colors[alert.niveau]||"#2F5D50"};color:white;padding:14px 20px;border-radius:4px;margin-bottom:24px;font-size:14px;font-weight:600;font-family:var(--font-ui);`;
  div.textContent = alert.message;
  const gauge = document.querySelector(".gauge-section");
  gauge.parentNode.insertBefore(div, gauge);
}

function renderCategoryChart(byCategory) {
  const labels = Object.keys(byCategory);
  const values = Object.values(byCategory);
  const colors = labels.map(l => CATEGORY_COLORS[l] || "#999");
  const legendEl = document.getElementById("category-legend");
  legendEl.innerHTML = "";
  if (labels.length === 0) {
    legendEl.innerHTML = '<li class="empty-state">Pas encore de dépense.</li>';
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

function renderTrendChart(stats) {
  const labels = stats.day_labels || stats.daily_cumulative.map((_, i) => i + 1);
  const budgetLine = labels.map(() => stats.budget);
  if (trendChart) trendChart.destroy();
  trendChart = new Chart(document.getElementById("trend-chart"), {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "Dépenses cumulées", data: stats.daily_cumulative, borderColor: "#2F5D50", backgroundColor: "rgba(47,93,80,0.12)", fill: true, tension: 0.25, pointRadius: 0 },
        { label: "Budget", data: budgetLine, borderColor: "#C5512E", borderDash: [5, 5], pointRadius: 0, fill: false },
      ],
    },
    options: {
      plugins: { legend: { display: true, labels: { font: { size: 11 } } } },
      scales: {
        x: { ticks: { maxRotation: 45, font: { size: 10 } } },
        y: { ticks: { callback: v => v.toLocaleString("fr-FR") } },
      },
    },
  });
}

function renderLedger(expenses) {
  const list = document.getElementById("ledger-list");
  list.innerHTML = "";
  if (expenses.length === 0) {
    list.innerHTML = '<p class="empty-state">Aucune dépense enregistrée. Ajoute la première à gauche.</p>';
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

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// Formulaire d'ajout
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
  document.getElementById("exp-date").value = new Date().toISOString().slice(0, 10);
  loadAll();
});

// Modifier le budget
document.getElementById("edit-budget-btn").addEventListener("click", () => {
  document.getElementById("budget-edit-form").classList.toggle("hidden");
});

document.getElementById("save-budget-btn").addEventListener("click", async () => {
  const mode = getMode();
  const value = document.getElementById("budget-input").value;
  const key = mode === "week" ? "budget_week" : "budget_month";
  await fetch("/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ [key]: value }),
  });
  document.getElementById("budget-edit-form").classList.add("hidden");
  loadAll();
});

monthInput.addEventListener("change", loadAll);

// Toggle mois / semaine
modeToggle.addEventListener("change", () => {
  const isWeek = modeToggle.checked;
  weekNav.classList.toggle("hidden", !isWeek);
  monthInput.closest(".month-picker").classList.toggle("hidden", isWeek);
  loadAll();
});

// Navigation semaine
document.getElementById("prev-week").addEventListener("click", () => {
  const [year, wnum] = currentWeek.split("-W").map(Number);
  const d = new Date(year, 0, 1 + (wnum - 2) * 7);
  const startOfYear = new Date(d.getFullYear(), 0, 1);
  const w = Math.ceil(((d - startOfYear) / 86400000 + startOfYear.getDay() + 1) / 7);
  currentWeek = `${d.getFullYear()}-W${String(w).padStart(2, "0")}`;
  loadAll();
});

document.getElementById("next-week").addEventListener("click", () => {
  const [year, wnum] = currentWeek.split("-W").map(Number);
  const d = new Date(year, 0, 1 + wnum * 7);
  const startOfYear = new Date(d.getFullYear(), 0, 1);
  const w = Math.ceil(((d - startOfYear) / 86400000 + startOfYear.getDay() + 1) / 7);
  currentWeek = `${d.getFullYear()}-W${String(w).padStart(2, "0")}`;
  loadAll();
});

// PWA service worker
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(console.error);
  });
}

// Init
document.getElementById("exp-date").value = new Date().toISOString().slice(0, 10);
loadAll();