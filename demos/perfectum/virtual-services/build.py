#!/usr/bin/env python3
"""Build and operate the stateful virtual service perfectum-patient-api in BlazeMeter Service Virtualization.

The virtual service serves the Perfectum Patient API (/perfectum/api/v1, the same paths as the gateway) and keeps
the state of each Demo Patient: refill requests, booked and canceled appointments, new and read messages.
The reference implementation is perfectum-api (../services/app/api.py, seed ../services/app/seed.py).

Commands:
  data      write the seed data (data/*.csv, data/globals.json) from seed.py, with today as the seed date
            (--date YYYY-MM-DD for another day). No BlazeMeter call.
  plan      write transactions.json (the transactions and their state actions). No BlazeMeter call.
  apply     data + plan, then: find or make the service, sync the data model and the CSV files, sync the
            transactions and their actions by name, find or make the virtual service, deploy (or configure),
            wait until it answers, and write PERFECTUM_API_VS_URL into secrets.properties (repository root).
            A change of the seed data resets the state; a change of the transactions only keeps the state.
  reset     write the data for today, upload it when it changed, and reset the whole state (all 10 Demo
            Patients). The seed dates move to today.
  status    service id, virtual service id, status, transactions, actions, seed date
  stop      stop the virtual service. The state stays and comes back on the next deploy.
  test      run the conformance suite (conformance/) against PERFECTUM_API_VS_URL (extra arguments go to pytest)

Credentials: env BLAZEMETER_API_KEY = path to a JSON file with "id" and "secret" (Basic auth).
The default is api-key.json in the repository root. The script never prints the key or the endpoint.
Standard library only.
"""
import argparse
import base64
import csv
import hashlib
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid
from datetime import date
from http import HTTPStatus
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = next(d for d in [HERE, *HERE.parents] if (d / ".git").exists())
SECRETS = ROOT / "secrets.properties"
DATA = HERE / "data"
API = "https://mock.blazemeter.com/api/v1"
TDM = "https://ar.blazemeter.com/api/v1"
WORKSPACE = 2194183  # account "BlazeMeter SE Demo" (291446), workspace "Ben T"
NAME = "perfectum-patient-api"
SECRET = "PERFECTUM_API_VS_URL"
PREFIX = "perfectum "
VS_SETTINGS = {  # BlazeMeter cloud, US East, HTTPS endpoint, no match -> 404 (as the Arcwell virtual services)
    "harborId": "5c544422c7dc9735767b23ce",
    "shipId": "5d3ccab3526ad28f53205574",
    "endpointPreference": "HTTPS",
    "noMatchingRequestPreference": "return404",
    "httpRunnerEnabled": True,
}
BASE = "/perfectum/api/v1"
JS, PROBLEM = "application/json", "application/problem+json"

_spec = importlib.util.spec_from_file_location("perfectum_seed", HERE.parent / "services" / "app" / "seed.py")
seed = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(seed)

PIDS = [p[0] for p in seed.PATIENTS]
PID_RE = "(" + "|".join(PIDS) + ")"

# The data entities. Field names are unique across the entities, because a URL variable such as ${apId}
# selects the row of the entity that has this field. Each row has a key "<pid>/<id>", so that a state
# action changes only the rows of the patient in the path.
ENTITIES = {
    "medications": ["medPid", "medKey", "medId", "medName", "medCommonName", "medInstructions", "medPrescribedOn",
                    "medApprovedBy", "medQuantity", "medRefillable", "medPharmacyId", "medRefillRequestedOn",
                    "medRefillPharmacyId"],
    "appointments": ["apPid", "apKey", "apKind", "apId", "apVisitType", "apProviderId", "apLocationId", "apDate", "apTime",
                     "apDurationMin", "apStatus", "apNotes", "apFavorite", "apCancelComments"],
    "messages": ["msPid", "msKey", "msKind", "msId", "msFolder", "msFrom", "msSubject", "msBody", "msDate", "msRead"],
}
GLOBALS = ("seededOn", "labDateA", "labDateB")  # the seed date and the two lab result dates (seed.LAB_RESULTS)


class ApiError(Exception):
    pass


def token(pid):
    """The fixed session token of one Demo Patient on the virtual service. It is not a secret."""
    return f"vs-{pid}-" + hashlib.sha256(f"perfectum-patient-api/{pid}".encode()).hexdigest()[:16]


TOKEN_RE = r"Bearer vs-p[0-9]{2}-[0-9a-f]{16}"

# ---------------------------------------------------------------- data (from seed.py)


def b(v):
    return "true" if v else "false"


def seed_rows(today):
    """The rows of the three entities and the global variables, from seed.record() of each Demo Patient."""
    rows = {e: [] for e in ENTITIES}
    for pid in PIDS:
        rec = seed.record(pid, today)
        for m in rec["medications"]:
            rows["medications"].append([pid, f"{pid}/{m['id']}", m["id"], m["name"], m["commonName"], m["instructions"],
                                        m["prescribedOn"], m["approvedBy"], m["quantity"], b(m["refillable"]),
                                        m["pharmacyId"], m["refillRequestedOn"], m["refillPharmacyId"]])
        for a in rec["appointments"]:
            rows["appointments"].append([pid, f"{pid}/{a['id']}", "seed", a["id"], a["visitType"], a["providerId"],
                                         a["locationId"], a["date"], a["time"], str(a["durationMin"]), a["status"],
                                         a["notes"], b(a["favorite"]), a["cancelComments"]])
        for m in rec["messages"]:
            rows["messages"].append([pid, f"{pid}/{m['id']}", "seed", m["id"], m["folder"], m["from"], m["subject"],
                                     m["body"], m["date"], b(m["read"])])
    rec = seed.record(PIDS[0], today)
    labs = {lab["id"]: lab["date"] for lab in rec["labResults"]}
    dates = sorted(set(labs.values()), reverse=True)
    assert len(dates) == 2, "seed.LAB_RESULTS must use two dates (see labDateA, labDateB)"
    globals_ = {"seededOn": rec["seededOn"], "labDateA": dates[0], "labDateB": dates[1]}
    return rows, globals_, {k: ("labDateA" if v == dates[0] else "labDateB") for k, v in labs.items()}


def csv_text(entity, rows):
    out = io.StringIO()
    w = csv.writer(out, lineterminator="\n")
    w.writerow(ENTITIES[entity])
    for r in rows:
        for v in r:
            if '"' in v or "\\" in v:
                raise SystemExit(f"{entity}: a value with a quote or a backslash cannot go into the CSV: {v!r}")
        # The BlazeMeter CSV import turns the two characters \n into a new line (measured).
        w.writerow([v.replace("\n", "\\n") for v in r])
    return out.getvalue()


def cmd_data(day=None):
    today = date.fromisoformat(day) if day else date.today()
    rows, globals_, _ = seed_rows(today)
    DATA.mkdir(exist_ok=True)
    files = {}
    for e in ENTITIES:
        files[e] = csv_text(e, rows[e])
        (DATA / f"{e}.csv").write_text(files[e])
    (DATA / "globals.json").write_text(json.dumps(globals_, indent=1) + "\n")
    print(f"Wrote data/: seed date {globals_['seededOn']}, "
          + ", ".join(f"{len(rows[e])} {e}" for e in ENTITIES))
    return files, globals_


# ---------------------------------------------------------------- plan (the transactions)

CID = "${#if request.headers.X-Correlation-Id}${request.headers.X-Correlation-Id}${else}pf-${randomValue type='UUID'}${/if}"
TODAY = "${now format='yyyy-MM-dd'}"


def jp(path):
    return "${jsonPath request.body '" + path + "'}"


def jp_json(path):
    """A JSON string from the request body: escaped, and "" when the field is missing."""
    return "${#if (jsonPath request.body '" + path + "')}${toJson (jsonPath request.body '" + path + "')}${else}\"\"${/if}"


def jbool(expr):
    return "${#eq " + expr + " 'true'}true${else}false${/eq}"


def check_template(text, where):
    """SV turns ${...} into {{...}}. A { before ${ or a } after the closing } makes a triple-stash, and the
    transaction then never matches (measured). Templates must keep a space there."""
    hb = text.replace("${", "{{")
    if "{{{" in hb or re.search(r"\{\{[^{}]*\}\}\}", hb):
        raise SystemExit(f"{where}: template has {{${{ or }}}}}}: add a space")


def problem(status, code, title):
    return ('{ "type": "https://perfectum.example.com/problems/' + code.lower().replace("_", "-") + '", "title": '
            + json.dumps(title) + ', "status": ' + str(status) + ', "code": "' + code + '", "detail": ' + json.dumps(title)
            + ', "correlationId": "' + CID + '" }')


def T(name, method, url, body, *, status=200, ctype=JS, prio=2, matcher="matches_url", auth=None, headers=(),
      body_json=(), actions=()):
    """One planned transaction. url is a regex (matches_url) or a path with ${field} (equals_url).
    auth: a pid (its token), "absent", or None. body_json: [[$.path, fn(arg)]] matchers."""
    hs = list(headers)
    if auth == "absent":
        hs.append(("Authorization", "absent", ""))
    elif auth:
        hs.append(("Authorization", "equals", f"Bearer {token(auth)}"))
    check_template(body, name)
    for a in actions:
        for p in a["definition"]["parameters"]:
            check_template(p["value"], name)
    return {"name": PREFIX + name, "priority": prio,
            "request": {"method": method, "matcher": matcher, "url": url,
                        "headers": [{"key": k, "matcher": m, "value": v} for k, m, v in hs],
                        "bodyJson": list(body_json)},
            "response": {"status": status, "headers": {"Content-Type": ctype, "X-Correlation-Id": CID}, "body": body},
            "actions": list(actions)}


def state(name, model, action, filters=(), **params):
    return {"name": name, "definition": {
        "model": model, "objectAction": action,
        "filters": [{"key": k, "operation": op, "values": list(v) if isinstance(v, (list, tuple)) else [v]} for k, op, v in filters],
        "parameters": [{"key": k, "value": v} for k, v in params.items()]}}


def each(entity, field, pid, item):
    return ("${#each (blazeData '" + entity + "' 'where " + field + ' = "' + pid + '"\')}' + item
            + "${#unless @last},${/unless}${/each}")


def record_template(pid, lab_date_of):
    p = seed.patient(pid)
    meds = each("medications", "medPid", pid,
                '{ "id": ${toJson medId}, "name": ${toJson medName}, "commonName": ${toJson medCommonName}, '
                '"instructions": ${toJson medInstructions}, "prescribedOn": ${toJson medPrescribedOn}, '
                '"approvedBy": ${toJson medApprovedBy}, "quantity": ${toJson medQuantity}, "refillable": ' + jbool("medRefillable")
                + ', "pharmacyId": ${toJson medPharmacyId}, "refillRequestedOn": ${toJson medRefillRequestedOn}, '
                '"refillPharmacyId": ${toJson medRefillPharmacyId} }')
    appts = each("appointments", "apPid", pid,
                 '{ "id": ${toJson apId}, "visitType": ${toJson apVisitType}, "providerId": ${toJson apProviderId}, '
                 '"locationId": ${toJson apLocationId}, "date": ${toJson apDate}, "time": ${toJson apTime}, '
                 '"durationMin": ${apDurationMin}, "status": ${toJson apStatus}, "notes": ${toJson apNotes}, '
                 '"favorite": ' + jbool("apFavorite") + ', "cancelComments": ${toJson apCancelComments} }')
    msgs = each("messages", "msPid", pid,
                '{ "id": ${toJson msId}, "folder": ${toJson msFolder}, "from": ${toJson msFrom}, '
                '"subject": ${toJson msSubject}, "body": ${toJson msBody}, "date": ${toJson msDate}, "read": '
                + jbool("msRead") + " }")
    labs = []
    for lab in seed.record(pid, date.today())["labResults"]:
        static = json.dumps({k: lab[k] for k in ("id", "name", "orderedBy")})[:-1]
        labs.append(static + ', "date": "${' + lab_date_of[lab["id"]] + '}", "comment": ' + json.dumps(lab["comment"])
                    + ', "components": ' + json.dumps(lab["components"]) + " }")
    patient = json.dumps({k: p[k] for k in ("id", "firstName", "lastName", "maskedPhone")})
    return ('{ "patient": ' + patient + ', "seededOn": "${seededOn}", "medications": [ ' + meds + ' ], "appointments": [ '
            + appts + ' ], "messages": [ ' + msgs + ' ], "labResults": [ ' + ", ".join(labs) + " ] }")


def message(pid, msg_id, folder, sender, subject, body):
    """STORE_OBJECT of one new message (unread, dated today)."""
    return state(f"store message {subject}", "messages", "STORE_OBJECT",
                 msPid=pid, msKey=f"{pid}/{msg_id}", msKind="new", msId=msg_id, msFolder=folder, msFrom=sender,
                 msSubject=subject, msBody=body, msDate=TODAY, msRead="false")


def plan_patient(pid, lab_date_of):
    pp = f"{BASE}/patients/{pid}"
    rx = "^" + re.escape(pp)
    rec = seed.record(pid, date.today())
    out = [T(f"{pid} record", "GET", pp + "/record", record_template(pid, lab_date_of), matcher="equals_url", auth=pid)]
    # refill: the URL selects the medication row (${medId}); the message names the medication of that row
    for m in rec["medications"]:
        if not m["refillable"]:
            out.append(T(f"{pid} refill {m['id']} not refillable", "POST", f"{pp}/medications/{m['id']}/refill",
                         problem(409, "NOT_REFILLABLE", "This medication cannot be refilled online."), status=409,
                         ctype=PROBLEM, prio=1, matcher="equals_url", auth=pid))
    rid = "msg-" + jp("$.requestId")
    out.append(T(f"{pid} refill", "POST", pp + "/medications/${medId}/refill",
                 '{ "medicationId": "${medId}", "refillRequestedOn": "' + TODAY + '", "refillPharmacyId": '
                 + jp_json("$.pharmacyId") + " }",
                 status=201, matcher="equals_url", auth=pid, actions=[
                     state("set refill", "medications", "UPDATE_OBJECT", [("medKey", "EQUALS", f"{pid}/${{medId}}")],
                           medRefillRequestedOn=TODAY, medRefillPharmacyId=jp("$.pharmacyId")),
                     message(pid, rid, "automated", "Perfectum", "Refill request received",
                             "We received your refill request for ${medName}.\n\n"
                             "You will receive a message in Messages when your prescription refill is processed.")]))
    # book: the client makes the id; the row stores the body, 30 minutes, Scheduled
    aid = jp("$.id")
    # jsonPath gives the JSON boolean here, so #eq with 'true' is false (measured); #if is false for a missing field
    fav = "${#if (jsonPath request.body '$.favorite')}" + jp("$.favorite") + "${else}false${/if}"
    out.append(T(f"{pid} book", "POST", pp + "/appointments",
                 '{ "id": ' + jp_json("$.id") + ', "visitType": ' + jp_json("$.visitType") + ', "providerId": '
                 + jp_json("$.providerId") + ', "locationId": ' + jp_json("$.locationId") + ', "date": ' + jp_json("$.date")
                 + ', "time": ' + jp_json("$.time") + ', "durationMin": 30, "status": "Scheduled", "notes": '
                 + jp_json("$.notes") + ', "favorite": ' + fav + ', "cancelComments": "" }',
                 status=201, matcher="equals_url", auth=pid, actions=[
                     state("store appointment", "appointments", "STORE_OBJECT",
                           apPid=pid, apKey=f"{pid}/{aid}", apKind="new", apId=aid, apVisitType=jp("$.visitType"),
                           apProviderId=jp("$.providerId"), apLocationId=jp("$.locationId"), apDate=jp("$.date"),
                           apTime=jp("$.time"), apDurationMin="30", apStatus="Scheduled", apNotes=jp("$.notes"),
                           apFavorite=jp("$.favorite"), apCancelComments=""),
                     message(pid, "msg-" + aid, "appointments", "Perfectum Scheduling", "Appointment Scheduled",
                             "Appointment Information: Visit Type: " + jp("$.visitType") + " on " + jp("$.date") + " at "
                             + jp("$.time") + ".")]))
    # cancel: the URL selects the appointment row (${apId}); the message uses its visit type, date and time
    out.append(T(f"{pid} cancel", "POST", pp + "/appointments/${apId}/cancel", '{ "id": "${apId}", "status": "Canceled" }',
                 matcher="equals_url", auth=pid, actions=[
                     state("cancel appointment", "appointments", "UPDATE_OBJECT", [("apKey", "EQUALS", f"{pid}/${{apId}}")],
                           apStatus="Canceled", apCancelComments=jp("$.comments")),
                     message(pid, rid, "appointments", "Perfectum Scheduling", "Appointment Canceled",
                             "Your ${apVisitType} on ${apDate} at ${apTime} has been canceled.")]))
    out.append(T(f"{pid} read message", "POST", pp + "/messages/${msId}/read", '{ "id": "${msId}", "read": true }',
                 matcher="equals_url", auth=pid, actions=[
                     state("mark read", "messages", "UPDATE_OBJECT", [("msKey", "EQUALS", f"{pid}/${{msId}}")], msRead="true")]))
    # reset: the rows of this patient go back to the seed rows
    resets = [state("reset medications", "medications", "UPDATE_OBJECT", [("medPid", "EQUALS", pid)],
                    medRefillRequestedOn="", medRefillPharmacyId=""),
              state("delete new appointments", "appointments", "DELETE_OBJECT",
                    [("apPid", "EQUALS", pid), ("apKind", "EQUALS", "new")])]
    by_status = {}
    for a in rec["appointments"]:
        by_status.setdefault(a["status"], []).append(f"{pid}/{a['id']}")
    for st, keys in by_status.items():
        resets.append(state(f"reset appointments {st}", "appointments", "UPDATE_OBJECT", [("apKey", "IN_LIST", keys)],
                            apStatus=st, apCancelComments=""))
    resets.append(state("delete new messages", "messages", "DELETE_OBJECT",
                        [("msPid", "EQUALS", pid), ("msKind", "EQUALS", "new")]))
    assert all(m["read"] for m in rec["messages"]), "seed messages are read; reset sets read=true"
    resets.append(state("reset messages read", "messages", "UPDATE_OBJECT", [("msPid", "EQUALS", pid)], msRead="true"))
    out.append(T(f"{pid} reset", "POST", pp + "/reset", '{ "status": "RESET", "patientId": "' + pid + '" }',
                 matcher="equals_url", auth=pid, actions=resets))
    # an id that no row has (the URL variable selects no row)
    out.append(T(f"{pid} refill unknown", "POST", rx + r"/medications/[^/]+/refill$",
                 problem(404, "MEDICATION_NOT_FOUND", "The patient has no such medication"), status=404, ctype=PROBLEM,
                 prio=3, auth=pid))
    out.append(T(f"{pid} cancel unknown", "POST", rx + r"/appointments/[^/]+/cancel$",
                 problem(404, "APPOINTMENT_NOT_FOUND", "The patient has no such appointment"), status=404, ctype=PROBLEM,
                 prio=3, auth=pid))
    out.append(T(f"{pid} read unknown", "POST", rx + r"/messages/[^/]+/read$",
                 problem(404, "MESSAGE_NOT_FOUND", "The patient has no such message"), status=404, ctype=PROBLEM,
                 prio=3, auth=pid))
    out.append(T(f"{pid} not found", "ANY", rx + r"/.*$", problem(404, "NOT_FOUND", "Not found"), status=404,
                 ctype=PROBLEM, prio=4, auth=pid))
    return out


def plan():
    _, _, lab_date_of = seed_rows(date.today())
    out = [T("health", "GET", BASE + "/health", json.dumps({"status": "UP", "service": "perfectum-api",
                                                           "patients": len(PIDS)}), matcher="equals_url", prio=1)]
    for pid, user, first, last in seed.PATIENTS:
        p = seed.patient(pid)
        out.append(T(f"{pid} sign in", "POST", BASE + "/session",
                     json.dumps({"challengeId": f"chl-{pid}", "maskedPhone": p["maskedPhone"]}), matcher="equals_url",
                     body_json=[rf"[[$.username, matching((?i)\s*{user}\s*)]]", f"[[$.password, equalTo({seed.PASSWORD})]]"]))
        out.append(T(f"{pid} verify", "POST", BASE + "/session/verify",
                     json.dumps({"token": token(pid), "patientId": pid, "firstName": first, "lastName": last}),
                     matcher="equals_url",
                     body_json=[f"[[$.challengeId, equalTo(chl-{pid})]]", rf"[[$.code, matching(\s*{seed.CODE}\s*)]]"]))
    out.append(T("sign in failed", "POST", BASE + "/session",
                 problem(401, "INVALID_CREDENTIALS", "The username or password you entered is incorrect."),
                 status=401, ctype=PROBLEM, matcher="equals_url", prio=5))
    out.append(T("verify wrong code", "POST", BASE + "/session/verify",
                 problem(401, "INVALID_CODE", "The code you entered is incorrect."), status=401, ctype=PROBLEM,
                 matcher="equals_url", prio=4, body_json=[f"[[$.challengeId, matching(chl-{PID_RE})]]"]))
    out.append(T("verify unknown challenge", "POST", BASE + "/session/verify",
                 problem(401, "INVALID_CHALLENGE", "Sign in again."), status=401, ctype=PROBLEM, matcher="equals_url",
                 prio=5))
    for pid in PIDS:
        out += plan_patient(pid, lab_date_of)
    pat = "^" + re.escape(BASE + "/patients/")
    out.append(T("unknown patient", "ANY", pat + f"(?!{PID_RE}/)[^/]+/.*$",
                 problem(404, "PATIENT_NOT_FOUND", "No Demo Patient has this id"), status=404, ctype=PROBLEM, prio=5))
    out.append(T("other patient", "ANY", pat + f"{PID_RE}/.*$",
                 problem(403, "FORBIDDEN", "This record belongs to another patient"), status=403, ctype=PROBLEM, prio=6,
                 headers=[("Authorization", "matches", TOKEN_RE)]))
    out.append(T("no token", "ANY", pat + ".*$", problem(401, "UNAUTHORIZED", "Sign in first"), status=401,
                 ctype=PROBLEM, prio=7, auth="absent"))
    out.append(T("bad token", "ANY", pat + ".*$", problem(401, "UNAUTHORIZED", "The session expired. Sign in again."),
                 status=401, ctype=PROBLEM, prio=8))
    names = [t["name"] for t in out]
    assert len(names) == len(set(names)), "transaction names must be unique"
    return out


def cmd_plan():
    txns = plan()
    (HERE / "transactions.json").write_text(json.dumps({"virtualService": NAME, "secret": SECRET, "entities": ENTITIES,
                                                         "globals": list(GLOBALS), "transactions": txns},
                                                        indent=1, ensure_ascii=False) + "\n")
    n = sum(len(t["actions"]) for t in txns)
    print(f"Wrote transactions.json: {len(txns)} transactions, {n} state actions")
    return txns


# ---------------------------------------------------------------- BlazeMeter REST

_AUTH = None


def auth_header():
    global _AUTH
    if _AUTH is None:
        path = Path(os.environ.get("BLAZEMETER_API_KEY") or ROOT / "api-key.json")
        if not path.is_file():
            sys.exit("BLAZEMETER_API_KEY must be the path to a JSON file with 'id' and 'secret'.")
        key = json.loads(path.read_text())
        _AUTH = "Basic " + base64.b64encode(f"{key['id']}:{key['secret']}".encode()).decode()
    return _AUTH


def call(method, path, body=None, base=API, retries=5):
    url = path if path.startswith("http") else f"{base}/workspaces/{WORKSPACE}{path}"
    data = json.dumps(body).encode() if body is not None else None
    for attempt in range(retries):
        req = urllib.request.Request(url, data=data, method=method, headers={
            "Authorization": auth_header(), "Content-Type": "application/json", "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                payload = resp.read()
            return json.loads(payload) if payload else None
        except urllib.error.HTTPError as e:
            text = e.read().decode(errors="replace")
            if (e.code == 429 or e.code >= 500) and attempt < retries - 1:
                time.sleep(2 ** attempt)
                continue
            raise ApiError(f"{method} {url.split('?')[0]} -> {e.code}: {text[:1500]}") from None
        except urllib.error.URLError as e:
            if attempt < retries - 1:
                time.sleep(2 ** attempt)
                continue
            raise ApiError(f"{method} {url.split('?')[0]} -> {e.reason}") from None


def paged(path, limit=100):
    out, skip = [], 0
    sep = "&" if "?" in path else "?"
    while True:
        page = call("GET", f"{path}{sep}skip={skip}&limit={limit}")
        result = page.get("result") or []
        out += result
        skip += len(result)
        if not result or skip >= (page.get("total") or 0):
            return out


def b64(s):
    return base64.b64encode(s.encode()).decode()


def dsl(t):
    req, resp = t["request"], t["response"]
    ctype = resp["headers"].get("Content-Type") or ""
    return {
        "type": "HTTP",
        "priority": t["priority"],
        "requestDsl": {
            "method": req["method"],
            "url": {"key": "url", "matcherName": req["matcher"], "matchingValue": req["url"], "optional": False},
            "headers": [{"key": h["key"], "matcherName": h["matcher"], "matchingValue": h["value"], "optional": False}
                        for h in req["headers"]],
            "queryParams": [],
            "cookies": [],
            "body": [{"key": "body", "matcherName": "matches_json", "matchingValue": b64(v), "optional": False}
                     for v in req["bodyJson"]],
        },
        "responseDsl": {
            "binary": False,
            "status": resp["status"],
            "statusMessage": HTTPStatus(resp["status"]).phrase,
            "headers": [{"name": k, "value": v} for k, v in resp["headers"].items()],
            "contentType": "json" if "json" in ctype else "text",
            "charset": "UTF-8",
            "content": b64(resp["body"]),
            "responseDelay": {"type": "uniform", "lower": 0, "upper": 0},
        },
    }


def fingerprint(d, actions):
    req, resp = d.get("requestDsl") or {}, d.get("responseDsl") or {}
    return json.dumps({
        "priority": d.get("priority"), "method": req.get("method"),
        "url": [(req.get("url") or {}).get(k) for k in ("matcherName", "matchingValue")],
        "headers": [[h.get("key"), h.get("matcherName"), h.get("matchingValue") or ""] for h in req.get("headers") or []],
        "body": [[x.get("matcherName"), x.get("matchingValue")] for x in req.get("body") or []],
        "status": resp.get("status"),
        "respHeaders": [[h.get("name"), h.get("value")] for h in resp.get("headers") or []],
        "content": resp.get("content") or "",
        # the API lists the actions in no fixed order; the actions of one transaction do not depend on each other
        "actions": sorted([[a.get("name"), a.get("definition")] for a in actions], key=json.dumps),
    }, sort_keys=True)


def find_service():
    return next((s for s in paged(f"/services?name={NAME}") if s["name"] == NAME), None)


def find_vs():
    return next((v for v in paged(f"/service-mocks?name={NAME}") if v["name"] == NAME), None)


def wait_tracking(tracking):
    tid = tracking["trackingId"]
    for _ in range(180):
        t = call("GET", f"{API}/trackings/{tid}")["result"]
        if t["status"] in ("FINISHED", "FAILED"):
            if t["status"] == "FAILED" or t.get("errors"):
                raise ApiError(f"tracking {t['status']}: {t.get('errors')}")
            return t
        time.sleep(5)
    raise ApiError("tracking did not finish")


def wait_running(vs_id):
    for _ in range(120):
        vs = call("GET", f"/service-mocks/{vs_id}")["result"]
        if vs["status"] == "RUNNING":
            return vs
        if vs["status"] == "FAILED":
            raise ApiError(f"virtual service {vs_id} FAILED")
        time.sleep(5)
    raise ApiError(f"virtual service {vs_id} is not RUNNING")


def endpoint_of(vs):
    return next(e["endpoint"] for e in vs["endpoints"] if e.get("runnerSubType") == "HTTPS").rstrip("/")


def wait_answers(url):
    """After RUNNING, the endpoint can answer 503 for some seconds."""
    for _ in range(36):
        try:
            urllib.request.urlopen(urllib.request.Request(url + BASE + "/health", method="GET"), timeout=30)
            return
        except urllib.error.HTTPError as e:
            if e.code != 503:
                return
        except urllib.error.URLError:
            pass
        time.sleep(5)


def write_secret(key, value):
    lines = SECRETS.read_text().splitlines() if SECRETS.exists() else []
    if f"{key}={value}" in lines:
        return
    if any(ln.startswith(f"{key}=") for ln in lines):
        lines = [f"{key}={value}" if ln.startswith(f"{key}=") else ln for ln in lines]
    else:
        lines.append(f"{key}={value}")
    SECRETS.write_text("\n".join(lines) + "\n")


def read_secret(key):
    if SECRETS.exists():
        for line in SECRETS.read_text().splitlines():
            if line.startswith(key + "="):
                return line.split("=", 1)[1].strip()
    return None


# ---------------------------------------------------------------- service data (TDM data model, CSV files, globals)


def model_content(asset_id, title):
    ents = {}
    for e, cols in ENTITIES.items():
        fn = f"{e}.csv"
        ents[e] = {"title": e, "type": "object", "properties": {c: {"type": "string"} for c in cols},
                   "requirements": {c: f'valueOfCSV("{fn}", "{c}")' for c in cols},
                   "targets": {e: {"type": "csv", "file": fn}},
                   "datasources": [{"id": {"fileName": fn}, "type": "csv", "name": fn, "loop": False}]}
    return {"schema": "http://blazemeter.com/blazedata/schema", "id": asset_id, "title": title, "description": "",
            "kind": "sdm", "type": "object", "entities": ents}


def tdm_find(kind, name, with_data=False):
    r = call("GET", f"/assets?q=type={kind}&q=name={name}&withData={'true' if with_data else 'false'}", base=TDM)
    return next((a for a in r.get("result") or [] if a.get("name") == name), None)


def tdm_package(name):
    return call("POST", "/packages", {"name": name, "displayName": name, "version": "1.0.0", "dependencies": {}}, base=TDM)["result"]["id"]


def sync_data(sid, files, globals_):
    """Make or update the data model, the three CSV files and the global variables. True when anything changed."""
    p1, p2, p3 = f"MS-{NAME}-{sid}", f"MS-service-{sid}", f"global-entity-{sid}"
    changed = False
    model = tdm_find("data-model", p1, with_data=True)
    if model is None:  # the 7 steps of the SV MCP test_data create (sv_mcp/tools/vs/test_data_manager.py)
        pkg1 = tdm_package(p1)
        model = call("POST", "/assets", {"metadata": {"kind": "sdm", "contentType": "application/json", "fileName": "data-model.json"},
                                         "packageId": pkg1, "name": p1, "displayName": p1, "type": "data-model"}, base=TDM)["result"]
        call("PUT", f"/assets/{model['id']}", {**model, "data": {"contentType": "application/json", "fileName": "data-model.json",
                                                                 "content": json.dumps(model_content(model["id"], p1))}}, base=TDM)
        pkg2 = tdm_package(p2)
        svc = call("POST", "/assets", {"metadata": {"mock-svc": p2}, "packageId": pkg2, "name": p2, "displayName": p2,
                                       "type": "mock-svc"}, base=TDM)["result"]
        pkg3 = tdm_package(p3)
        glob = call("POST", "/assets", {"metadata": {"fileName": "global-entity.json", "contentType": "application/json"},
                                        "packageId": pkg3, "name": p3, "displayName": p3, "type": "global-entity",
                                        "data": {"fileName": "global-entity.json", "contentType": "application/json",
                                                 "content": globals_}, "dataAccessible": True}, base=TDM)["result"]
        call("POST", f"/assets/{svc['id']}/dependencies", [
            {"id": model["id"], "sourceAssetId": svc["id"], "packageName": p1, "assetName": p1, "type": "mock-svc"},
            {"id": glob["id"], "sourceAssetId": svc["id"], "packageName": p3, "assetName": p3, "type": "global-entity-svc"}],
            base=TDM)
        print(f"data model {p1}: created")
        changed = True
    else:
        want = model_content(model["id"], p1)
        have = json.loads((model.get("data") or {}).get("content") or "{}")
        if have.get("entities") != want["entities"]:
            raw = {k: v for k, v in model.items() if k != "data"}
            call("PUT", f"/assets/{model['id']}", {**raw, "data": {"contentType": "application/json", "fileName": "data-model.json",
                                                                   "content": json.dumps(want)}}, base=TDM)
            print(f"data model {p1}: updated")
            changed = True
        glob = tdm_find("global-entity", p3, with_data=True)
        if glob is None:
            raise ApiError(f"no global-entity asset {p3}")
        have = (glob.get("data") or {}).get("content") or {}
        if (json.loads(have) if isinstance(have, str) else have) != globals_:
            raw = {k: v for k, v in glob.items() if k != "data"}
            call("PUT", f"/assets/{glob['id']}", {**raw, "data": {"fileName": "global-entity.json", "contentType": "application/json",
                                                                  "content": globals_}}, base=TDM)
            print(f"global variables: updated (seed date {globals_['seededOn']})")
            changed = True
    existing = call("GET", f"/assets?q=type=data-model-file&q=packageId={model['packageId']}&withData=true", base=TDM).get("result") or []
    existing = {a["name"]: a for a in existing}
    for e, text in files.items():
        fn = f"{e}.csv"
        data = {"contentType": "text/csv", "fileName": fn, "content": text}
        old = existing.get(fn)
        if old is None:
            call("POST", "/assets", {"packageId": model["packageId"], "name": fn, "type": "data-model-file", "data": data,
                                     "metadata": {"contentType": "text/csv", "fileName": fn, "modelAssetId": model["id"]}}, base=TDM)
        elif (old.get("data") or {}).get("content") != text:
            call("PUT", f"/assets/{old['id']}", {**{k: v for k, v in old.items() if k != "data"}, "data": data}, base=TDM)
        else:
            continue
        print(f"{fn}: uploaded")
        changed = True
    return changed


# ---------------------------------------------------------------- apply, reset, status, stop, test


def ensure_service():
    service = find_service()
    if service is None:
        service = call("POST", "/services", {"name": NAME, "description": "Perfectum Patient API, stateful "
                                                                          "(demos/perfectum/virtual-services/build.py)"})["result"]
        print(f"service {NAME}: {service['id']} (created)")
    else:
        print(f"service {NAME}: {service['id']} (exists)")
    return service["id"]


def sync_actions(txn_id, actions):
    for a in call("GET", f"/transactions/{txn_id}/actions").get("result") or []:
        call("DELETE", f"/transactions/{txn_id}/actions/{a['id']}")
    for a in actions:
        call("POST", f"/transactions/{txn_id}/actions", {"name": a["name"], "actionType": "STATE_UPDATE",
                                                         "definition": a["definition"], "conditions": []})


def sync_transactions(sid, txns):
    existing = {t["name"]: t for t in paged(f"/transactions?serviceId={sid}") if t["name"].startswith(PREFIX)}
    ids, created, updated = {}, 0, 0
    for t in txns:
        body = {"name": t["name"], "type": "HTTP", "serviceId": sid, "tags": ["perfectum"],
                "description": "build.py (demos/perfectum/virtual-services)", "dsl": dsl(t)}
        old = existing.get(t["name"])
        if old is None:
            new = call("POST", f"/transactions?serviceId={sid}", {"transactions": [body]})["result"][0]
            ids[t["name"]] = new["id"]
            sync_actions(new["id"], t["actions"])
            created += 1
            continue
        ids[t["name"]] = old["id"]
        old_actions = call("GET", f"/transactions/{old['id']}/actions").get("result") or []
        old_actions = [call("GET", f"/transactions/{old['id']}/actions/{a['id']}")["result"] for a in old_actions]
        want = [{"name": a["name"], "definition": a["definition"]} for a in t["actions"]]
        if fingerprint(old["dsl"], old_actions) != fingerprint(body["dsl"], want):
            call("PUT", f"/transactions/{old['id']}", dict(body, id=old["id"]))
            sync_actions(old["id"], t["actions"])
            updated += 1
    stale = [t["id"] for n, t in existing.items() if n not in ids]
    print(f"transactions: {created} created, {updated} updated, {len(txns) - created - updated} unchanged, {len(stale)} stale")
    return ids, stale, bool(created or updated or stale)


def cmd_apply(day=None):
    files, globals_ = cmd_data(day)
    txns = cmd_plan()
    sid = ensure_service()
    data_changed = sync_data(sid, files, globals_)
    ids, stale, txn_changed = sync_transactions(sid, txns)
    assignments = {ids[t["name"]]: t["priority"] for t in txns}
    wanted = sorted(({"txnId": i, "priority": p} for i, p in assignments.items()), key=lambda a: a["txnId"])
    vs = find_vs()
    if vs is None:
        vs = call("POST", "/service-mocks", dict(VS_SETTINGS, name=NAME, serviceId=sid, type="TRANSACTIONAL",
                                                  description="Perfectum Patient API, stateful per Demo Patient",
                                                  mockServiceTransactions=wanted))["result"]
        print(f"virtual service {NAME}: {vs['id']} (created)")
        txn_changed = True
    vs = call("GET", f"/service-mocks/{vs['id']}")["result"]
    current = {a["txnId"]: a["priority"] for a in vs.get("mockServiceTransactions") or []}
    if current != assignments:
        call("PATCH", f"/service-mocks/{vs['id']}", {"mockServiceTransactions": wanted})
        txn_changed = True
    vs = call("GET", f"/service-mocks/{vs['id']}")["result"]
    current = {a["txnId"]: a["priority"] for a in vs.get("mockServiceTransactions") or []}
    for txn_id, prio in assignments.items():
        if txn_id not in current:
            raise ApiError(f"transaction {txn_id} is not assigned")
        if current[txn_id] != prio:
            call("PATCH", f"/service-mocks/{vs['id']}/transactions/{txn_id}", {"priority": prio})
    for txn_id in stale:
        call("DELETE", f"/transactions/{txn_id}")
    print(f"virtual service {NAME}: {vs['id']} ({vs['status']})")
    if vs["status"] != "RUNNING":
        print("deploying ...")
        wait_tracking(call("GET", f"/service-mocks/{vs['id']}/deploy")["result"])
    elif data_changed or txn_changed:
        keep = "false" if data_changed else "true"
        print(f"configuring (keepBlazeData={keep}{', the state goes back to the seed' if data_changed else ''}) ...")
        wait_tracking(call("GET", f"/service-mocks/{vs['id']}/configure?keepBlazeData={keep}")["result"])
    vs = wait_running(vs["id"])
    url = endpoint_of(vs)
    wait_answers(url)
    write_secret(SECRET, url)
    n = sum(len(t["actions"]) for t in txns)
    print(f"RUNNING: service {sid}, virtual service {vs['id']}, {len(txns)} transactions, {n} state actions. "
          f"Wrote {SECRET} (not printed).")


def cmd_reset(day=None):
    started = time.time()
    files, globals_ = cmd_data(day)
    service, vs = find_service(), find_vs()
    if not service or not vs:
        sys.exit(f"{NAME} does not exist. Run: ./build.py apply")
    sync_data(service["id"], files, globals_)
    if vs["status"] != "RUNNING":
        print(f"virtual service is {vs['status']}: deploying ...")
        wait_tracking(call("GET", f"/service-mocks/{vs['id']}/deploy")["result"])
    print("resetting the state of all Demo Patients (configure, keepBlazeData=false) ...")
    wait_tracking(call("GET", f"/service-mocks/{vs['id']}/configure?keepBlazeData=false")["result"])
    vs = wait_running(vs["id"])
    url = endpoint_of(vs)
    wait_answers(url)
    write_secret(SECRET, url)
    print(f"RESET: seed date {globals_['seededOn']}, {time.time() - started:.0f} s.")


def cmd_status():
    s, v = find_service(), find_vs()
    txns = paged(f"/transactions?serviceId={s['id']}") if s else []
    seeded = "-"
    if s:
        g = tdm_find("global-entity", f"global-entity-{s['id']}", with_data=True)
        have = ((g or {}).get("data") or {}).get("content") or {}
        seeded = (json.loads(have) if isinstance(have, str) else have).get("seededOn", "-")
    print(f"service {s['id'] if s else '-'}  virtual service {v['id'] if v else '-'}  {v['status'] if v else 'none'}  "
          f"{len(txns)} transactions  seed date {seeded}  {SECRET} {'set' if read_secret(SECRET) else 'not set'}")


def cmd_stop():
    v = find_vs()
    if v and v["status"] == "RUNNING":
        wait_tracking(call("GET", f"/service-mocks/{v['id']}/stop")["result"])
        print("stopped (the state stays)")
    else:
        print(v["status"] if v else "none")


def cmd_test(pytest_args):
    url = read_secret(SECRET)
    if not url:
        sys.exit(f"{SECRET} is not in secrets.properties. Run: ./build.py apply")
    env = dict(os.environ, PERFECTUM_API_URL=url + BASE)
    return subprocess.call([sys.executable, "-m", "pytest", "-p", "no:cacheprovider", str(HERE / "conformance"), *pytest_args],
                           env=env)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter,
                                 epilog=__doc__)
    ap.add_argument("command", choices=["data", "plan", "apply", "reset", "status", "stop", "test"])
    ap.add_argument("--date", help="seed date YYYY-MM-DD (data, apply, reset); default today")
    args, rest = ap.parse_known_args()
    try:
        if args.command == "data":
            cmd_data(args.date)
        elif args.command == "plan":
            cmd_plan()
        elif args.command == "apply":
            cmd_apply(args.date)
        elif args.command == "reset":
            cmd_reset(args.date)
        elif args.command == "status":
            cmd_status()
        elif args.command == "stop":
            cmd_stop()
        elif args.command == "test":
            sys.exit(cmd_test(rest))
    except ApiError as e:
        sys.exit(f"error: {e}")


if __name__ == "__main__":
    main()
