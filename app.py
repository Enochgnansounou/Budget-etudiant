from flask import Flask, render_template, request, jsonify
import sqlite3
import pandas as pd
from datetime import datetime, date, timedelta
import calendar
import os

app = Flask(__name__)
DB_PATH = os.path.join(os.path.dirname(__file__), "budget.db")

CATEGORIES = ["Alimentation", "Études", "Transport", "Loisirs", "Logement", "Autre"]
DEFAULT_BUDGET_MONTH = 50000
DEFAULT_BUDGET_WEEK = 15000


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    conn = get_db()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS expenses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            date TEXT NOT NULL,
            category TEXT NOT NULL,
            label TEXT,
            amount REAL NOT NULL,
            created_at TEXT NOT NULL
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
    """)
    for key, val in [("budget_month", DEFAULT_BUDGET_MONTH), ("budget_week", DEFAULT_BUDGET_WEEK)]:
        if conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone() is None:
            conn.execute("INSERT INTO settings (key, value) VALUES (?, ?)", (key, str(val)))
    conn.commit()
    conn.close()


@app.route("/")
def index():
    return render_template("index.html", categories=CATEGORIES, current_month=date.today().strftime("%Y-%m"))


@app.route("/sw.js")
def service_worker():
    return app.send_static_file("sw.js")


@app.route("/api/expenses", methods=["GET"])
def list_expenses():
    mode = request.args.get("mode", "month")
    conn = get_db()

    if mode == "week":
        week_ref = request.args.get("week")
        if week_ref:
            year, wnum = week_ref.split("-W")
            monday = date.fromisocalendar(int(year), int(wnum), 1)
        else:
            today_obj = date.today()
            monday = today_obj - timedelta(days=today_obj.weekday())
        sunday = monday + timedelta(days=6)
        rows = conn.execute(
            "SELECT * FROM expenses WHERE date >= ? AND date <= ? ORDER BY date DESC, id DESC",
            (monday.isoformat(), sunday.isoformat()),
        ).fetchall()
    else:
        month = request.args.get("month") or date.today().strftime("%Y-%m")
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
    month_row = conn.execute("SELECT value FROM settings WHERE key='budget_month'").fetchone()
    week_row = conn.execute("SELECT value FROM settings WHERE key='budget_week'").fetchone()
    conn.close()
    return jsonify({
        "budget_month": float(month_row["value"]),
        "budget_week": float(week_row["value"]),
    })


@app.route("/api/settings", methods=["POST"])
def update_settings():
    data = request.get_json(silent=True) or {}
    conn = get_db()
    for key in ("budget_month", "budget_week"):
        if key in data:
            try:
                val = float(data[key])
                if val <= 0:
                    raise ValueError
                conn.execute("UPDATE settings SET value=? WHERE key=?", (str(val), key))
            except (ValueError, TypeError):
                conn.close()
                return jsonify({"error": f"{key} invalide."}), 400
    conn.commit()
    conn.close()
    return jsonify({"ok": True})


@app.route("/api/stats", methods=["GET"])
def stats():
    mode = request.args.get("mode", "month")
    month = request.args.get("month") or date.today().strftime("%Y-%m")
    today_obj = date.today()

    conn = get_db()
    budget_key = f"budget_{mode}"
    row = conn.execute("SELECT value FROM settings WHERE key=?", (budget_key,)).fetchone()
    budget = float(row["value"]) if row else (DEFAULT_BUDGET_WEEK if mode == "week" else DEFAULT_BUDGET_MONTH)

    if mode == "week":
        week_ref = request.args.get("week")
        if week_ref:
            year, wnum = week_ref.split("-W")
            monday = date.fromisocalendar(int(year), int(wnum), 1)
        else:
            monday = today_obj - timedelta(days=today_obj.weekday())
        sunday = monday + timedelta(days=6)

        rows = conn.execute(
            "SELECT * FROM expenses WHERE date >= ? AND date <= ?",
            (monday.isoformat(), sunday.isoformat()),
        ).fetchall()
        conn.close()

        days_in_period = 7
        if monday <= today_obj <= sunday:
            day_today = (today_obj - monday).days + 1
        else:
            day_today = 7
        period_label = f"Semaine du {monday.strftime('%d/%m')} au {sunday.strftime('%d/%m/%Y')}"
        day_labels = [(monday + timedelta(days=i)).strftime("%a %d") for i in range(7)]

        df = pd.DataFrame([dict(r) for r in rows])
        if df.empty:
            by_category, total = {}, 0.0
            daily_cumulative = [0.0] * 7
        else:
            df["amount"] = df["amount"].astype(float)
            by_category = df.groupby("category")["amount"].sum().round(0).to_dict()
            total = float(df["amount"].sum())
            df["day_offset"] = df["date"].apply(lambda d: (date.fromisoformat(d) - monday).days)
            daily_sum = df.groupby("day_offset")["amount"].sum()
            running = 0.0
            daily_cumulative = []
            for d in range(7):
                running += float(daily_sum.get(d, 0.0))
                daily_cumulative.append(round(running, 0))

    else:
        rows = conn.execute(
            "SELECT * FROM expenses WHERE date LIKE ?", (f"{month}%",)
        ).fetchall()
        conn.close()

        year, mon = map(int, month.split("-"))
        days_in_period = calendar.monthrange(year, mon)[1]
        day_today = today_obj.day if today_obj.strftime("%Y-%m") == month else days_in_period
        period_label = f"Mois de {month}"
        day_labels = [str(d) for d in range(1, days_in_period + 1)]

        df = pd.DataFrame([dict(r) for r in rows])
        if df.empty:
            by_category, total = {}, 0.0
            daily_cumulative = [0.0] * days_in_period
        else:
            df["amount"] = df["amount"].astype(float)
            by_category = df.groupby("category")["amount"].sum().round(0).to_dict()
            total = float(df["amount"].sum())
            df["day"] = df["date"].str[8:10].astype(int)
            daily_sum = df.groupby("day")["amount"].sum()
            running = 0.0
            daily_cumulative = []
            for d in range(1, days_in_period + 1):
                running += float(daily_sum.get(d, 0.0))
                daily_cumulative.append(round(running, 0))

    expected_at_today = round(budget * day_today / days_in_period, 0)

    # Alerte IA prédictive
    alert = None
    if day_today > 0 and total > 0:
        rythme_jour = total / day_today
        jours_restants = days_in_period - day_today
        if rythme_jour > 0:
            jours_avant_depassement = (budget - total) / rythme_jour
            if total >= budget:
                alert = {"niveau": "danger", "message": f"⚠️ Budget dépassé ! Tu as dépensé {round(total - budget):,} FCFA de trop."}
            elif jours_avant_depassement < jours_restants:
                alert = {"niveau": "warning", "message": f"⚠️ À ce rythme, tu dépasseras ton budget dans {int(jours_avant_depassement)} jour(s) !"}
            elif jours_avant_depassement < jours_restants * 1.2:
                alert = {"niveau": "info", "message": f"💡 Reste vigilant pour les {jours_restants} jours restants."}

    return jsonify({
        "mode": mode,
        "budget": budget,
        "total_spent": round(total, 0),
        "remaining": round(budget - total, 0),
        "by_category": by_category,
        "days_in_period": days_in_period,
        "day_today": day_today,
        "daily_cumulative": daily_cumulative,
        "day_labels": day_labels,
        "expected_at_today": expected_at_today,
        "period_label": period_label,
        "alert": alert,
    })


init_db()

if __name__ == "__main__":
    app.run(debug=True, port=5000)