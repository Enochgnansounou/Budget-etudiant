#Gestionnaire de Budget Étudiant — backend Flask.

#Stocke les dépenses dans une base SQLite locale, et utilise Pandas pour
#calculer les agrégats (total par catégorie, évolution cumulée, rythme de
#dépense) consommés par le dashboard.

from flask import Flask, render_template, request, jsonify
import sqlite3
import pandas as pd
from datetime import datetime, date
import calendar
import os

app = Flask(__name__)
DB_PATH = os.path.join(os.path.dirname(__file__), "budget.db")

CATEGORIES = ["Alimentation", "Études", "Transport", "Loisirs", "Logement", "Autre"]
DEFAULT_BUDGET = 50000  # en FCFA — modifiable depuis le dashboard


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS expenses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL,
            category TEXT NOT NULL,
            label TEXT,
            amount REAL NOT NULL,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
        """
    )
    if conn.execute("SELECT value FROM settings WHERE key='monthly_budget'").fetchone() is None:
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('monthly_budget', ?)",
            (str(DEFAULT_BUDGET),),
        )
    conn.commit()
    conn.close()


@app.route("/")
def index():
    return render_template("index.html", categories=CATEGORIES, current_month=date.today().strftime("%Y-%m"))


@app.route("/sw.js")
def service_worker():
    # Servi à la racine (et pas /static/sw.js) pour que le service worker
    # puisse contrôler toute l'app, pas seulement le dossier /static/.
    return app.send_static_file("sw.js")


@app.route("/api/expenses", methods=["GET"])
def list_expenses():
    month = request.args.get("month") or date.today().strftime("%Y-%m")
    conn = get_db()
    rows = conn.execute(
        "SELECT * FROM expenses WHERE date LIKE ? ORDER BY date DESC, id DESC",
        (f"{month}%",),
    ).fetchall()
    conn.close()
    return jsonify([dict(r) for r in rows])


@app.route("/api/expenses", methods=["POST"])
def add_expense():
    data = request.get_json(silent=True) or {}
    if not all(data.get(k) not in (None, "") for k in ("date", "category", "amount")):
        return jsonify({"error": "Date, catégorie et montant sont obligatoires."}), 400
    if data["category"] not in CATEGORIES:
        return jsonify({"error": "Catégorie inconnue."}), 400
    try:
        amount = float(data["amount"])
        if amount <= 0:
            raise ValueError
    except (ValueError, TypeError):
        return jsonify({"error": "Le montant doit être un nombre positif."}), 400

    conn = get_db()
    cur = conn.execute(
        "INSERT INTO expenses (date, category, label, amount, created_at) VALUES (?, ?, ?, ?, ?)",
        (data["date"], data["category"], (data.get("label") or "").strip(), amount, datetime.now().isoformat()),
    )
    conn.commit()
    new_id = cur.lastrowid
    conn.close()
    return jsonify({"id": new_id}), 201


@app.route("/api/expenses/<int:expense_id>", methods=["DELETE"])
def delete_expense(expense_id):
    conn = get_db()
    conn.execute("DELETE FROM expenses WHERE id=?", (expense_id,))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/settings", methods=["GET"])
def get_settings():
    conn = get_db()
    row = conn.execute("SELECT value FROM settings WHERE key='monthly_budget'").fetchone()
    conn.close()
    return jsonify({"monthly_budget": float(row["value"])})


@app.route("/api/settings", methods=["POST"])
def update_settings():
    data = request.get_json(silent=True) or {}
    try:
        budget = float(data.get("monthly_budget"))
        if budget <= 0:
            raise ValueError
    except (ValueError, TypeError):
        return jsonify({"error": "Le budget doit être un nombre positif."}), 400
    conn = get_db()
    conn.execute("UPDATE settings SET value=? WHERE key='monthly_budget'", (str(budget),))
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/stats", methods=["GET"])
def stats():
    """Agrège les dépenses du mois avec Pandas : total, répartition par
    catégorie, courbe cumulée jour par jour, et le repère de rythme attendu.
    """
    month = request.args.get("month") or date.today().strftime("%Y-%m")
    conn = get_db()
    rows = conn.execute("SELECT * FROM expenses WHERE date LIKE ?", (f"{month}%",)).fetchall()
    budget = float(conn.execute("SELECT value FROM settings WHERE key='monthly_budget'").fetchone()["value"])
    conn.close()

    year, mon = map(int, month.split("-"))
    days_in_month = calendar.monthrange(year, mon)[1]
    today_obj = date.today()
    day_today = today_obj.day if today_obj.strftime("%Y-%m") == month else days_in_month

    df = pd.DataFrame([dict(r) for r in rows])

    if df.empty:
        by_category = {}
        total = 0.0
        daily_cumulative = [0.0] * days_in_month
    else:
        df["amount"] = df["amount"].astype(float)
        by_category = df.groupby("category")["amount"].sum().round(0).to_dict()
        total = float(df["amount"].sum())
        df["day"] = df["date"].str[8:10].astype(int)
        daily_sum = df.groupby("day")["amount"].sum()
        running = 0.0
        daily_cumulative = []
        for d in range(1, days_in_month + 1):
            running += float(daily_sum.get(d, 0.0))
            daily_cumulative.append(round(running, 0))

    # Repère de rythme : ce que tu devrais avoir dépensé si le budget était
    # étalé uniformément sur le mois. Sert de base pour la future alerte IA.
    expected_at_today = round(budget * day_today / days_in_month, 0)

    return jsonify(
        {
            "month": month,
            "budget": budget,
            "total_spent": round(total, 0),
            "remaining": round(budget - total, 0),
            "by_category": by_category,
            "days_in_month": days_in_month,
            "day_today": day_today,
            "daily_cumulative": daily_cumulative,
            "expected_at_today": expected_at_today,
        }
    )


if __name__ == "__main__":
    init_db()
    app.run(debug=True, port=5000)