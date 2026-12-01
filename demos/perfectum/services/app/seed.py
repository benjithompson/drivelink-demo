"""The Perfectum Demo Patients and their starting records.

Owner: Perfectum demo. Every person, place and value is fictional. The clinical data is the same for each
Demo Patient; only the name, the username and the masked phone differ. This is the same seed as the two
Demo Apps (src/lib/seed.ts of the Web Demo App and Seed.kt of the Android Demo App): keep the three in sync.

All dates are relative to the seed date (the day of the last reset), so one seed always shows the same dates.
"""

from __future__ import annotations

from datetime import date, timedelta

PASSWORD = "Demo2026!"
CODE = "123456"

# id, username, first, last. Masked phones use the reserved 555-01xx range: ***-***-0142 ... 0151.
PATIENTS = [
    ("p01", "tmorgan", "Taylor", "Morgan"),
    ("p02", "jellis", "Jordan", "Ellis"),
    ("p03", "cnguyen", "Casey", "Nguyen"),
    ("p04", "rpatel", "Riley", "Patel"),
    ("p05", "mbrooks", "Morgan", "Brooks"),
    ("p06", "achen", "Avery", "Chen"),
    ("p07", "qramirez", "Quinn", "Ramirez"),
    ("p08", "dkowalski", "Drew", "Kowalski"),
    ("p09", "jokoro", "Jamie", "Okoro"),
    ("p10", "shart", "Skyler", "Hart"),
]


def patient(pid: str) -> dict | None:
    for i, (p, user, first, last) in enumerate(PATIENTS):
        if p == pid:
            return {"id": p, "username": user, "firstName": first, "lastName": last,
                    "maskedPhone": f"***-***-{142 + i:04d}"}
    return None


def by_username(username: str) -> dict | None:
    u = username.strip().lower()
    for p, user, *_ in PATIENTS:
        if user == u:
            return patient(p)
    return None


def add_days(d: date, n: int) -> str:
    return (d + timedelta(days=n)).isoformat()


def add_business_days(d: date, n: int) -> str:
    left = n
    while left > 0:
        d += timedelta(days=1)
        if d.weekday() < 5:
            left -= 1
    return d.isoformat()


MEDICATIONS = [
    # id, name, commonName, instructions, prescribed days ago, approvedBy, quantity, refillable
    ("atorvastatin", "atorvastatin 20 MG tablet", "LIPITOR", "Take 1 tablet (20 mg total) by mouth daily at bedtime.",
     62, "Priya Raman, MD", "90 tablets", True),
    ("lisinopril", "lisinopril 10 MG tablet", "PRINIVIL", "Take 1 tablet (10 mg total) by mouth daily.",
     62, "Priya Raman, MD", "30 tablets", True),
    ("metformin", "metformin 500 MG tablet", "GLUCOPHAGE", "Take 1 tablet (500 mg total) by mouth 2 times daily with meals.",
     120, "Marcus Bell, MD", "60 tablets", True),
    ("albuterol", "albuterol HFA 90 mcg/actuation inhaler", "PROVENTIL HFA",
     "Inhale 2 puffs every 4 hours as needed for wheezing.", 300, "Marcus Bell, MD", "1 inhaler", False),
]

LAB_RESULTS = [
    ("lipid", "LIPID PANEL", "Priya Raman, MD", 44,
     "Your cholesterol has improved since last year. Keep taking atorvastatin.",
     [("Total Cholesterol", "182 mg/dL", "<200 mg/dL", None), ("LDL Cholesterol", "104 mg/dL", "<100 mg/dL", "High"),
      ("HDL Cholesterol", "52 mg/dL", ">40 mg/dL", None), ("Triglycerides", "130 mg/dL", "<150 mg/dL", None)]),
    ("a1c", "HEMOGLOBIN A1C", "Priya Raman, MD", 44, "Your A1c is slightly above goal. We will recheck it in 3 months.",
     [("Hemoglobin A1c", "6.8 %", "4.0 - 5.6 %", "High")]),
    ("cmp", "COMPREHENSIVE METABOLIC PANEL", "Priya Raman, MD", 44, "All values are normal.",
     [("Glucose", "98 mg/dL", "70 - 99 mg/dL", None), ("Sodium", "139 mmol/L", "135 - 145 mmol/L", None),
      ("Potassium", "4.2 mmol/L", "3.5 - 5.1 mmol/L", None), ("Creatinine", "0.9 mg/dL", "0.6 - 1.2 mg/dL", None)]),
    ("tsh", "TSH", "Marcus Bell, MD", 210, "Normal thyroid function.", [("TSH", "2.1 mIU/L", "0.4 - 4.0 mIU/L", None)]),
]


def record(pid: str, today: date) -> dict:
    """The starting record of one Demo Patient. The shape is the API's PatientRecord."""
    p = patient(pid)
    assert p, pid
    first = p["firstName"]
    return {
        "patient": {k: p[k] for k in ("id", "firstName", "lastName", "maskedPhone")},
        "seededOn": today.isoformat(),
        "medications": [
            {"id": m[0], "name": m[1], "commonName": m[2], "instructions": m[3], "prescribedOn": add_days(today, -m[4]),
             "approvedBy": m[5], "quantity": m[6], "refillable": m[7], "pharmacyId": "main-street",
             "refillRequestedOn": "", "refillPharmacyId": ""}
            for m in MEDICATIONS
        ],
        "appointments": [
            {"id": f"{pid}-appt-1", "visitType": "Problem Follow-Up Visit", "providerId": "bell", "locationId": "mountain",
             "date": add_business_days(today, 10), "time": "8:20 AM", "durationMin": 20, "status": "Scheduled",
             "notes": "", "favorite": False, "cancelComments": ""},
            {"id": f"{pid}-appt-2", "visitType": "Office Visit", "providerId": "raman", "locationId": "riverside",
             "date": add_days(today, -45), "time": "10:15 AM", "durationMin": 30, "status": "Completed",
             "notes": "", "favorite": False, "cancelComments": ""},
            {"id": f"{pid}-appt-3", "visitType": "Annual Physical", "providerId": "raman", "locationId": "riverside",
             "date": add_days(today, -210), "time": "9:00 AM", "durationMin": 40, "status": "Completed",
             "notes": "", "favorite": False, "cancelComments": ""},
        ],
        "messages": [
            {"id": f"{pid}-msg-1", "folder": "conversations", "from": "Priya Raman, MD", "subject": "Your recent lab results",
             "body": f"Hi {first},\n\nYour cholesterol is better than last year. Your A1c is a little high. Please keep "
                     "taking metformin with meals, and we will check it again at your next visit.\n\nDr. Raman",
             "date": add_days(today, -43), "read": True},
            {"id": f"{pid}-msg-2", "folder": "automated", "from": "Perfectum", "subject": "Your visit summary is ready",
             "body": "The After Visit Summary for your Office Visit with Priya Raman, MD is now available in Visits.",
             "date": add_days(today, -45), "read": True},
        ],
        "labResults": [
            {"id": lab[0], "name": lab[1], "orderedBy": lab[2], "date": add_days(today, -lab[3]), "comment": lab[4],
             "components": [{"name": c[0], "value": c[1], "range": c[2], "flag": c[3] or ""} for c in lab[5]]}
            for lab in LAB_RESULTS
        ],
    }
