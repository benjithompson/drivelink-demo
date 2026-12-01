#!/usr/bin/env python3
"""Record the answers of the real internal APIs and of the Care API, for the internal virtual services.

The script calls a running DriveLink environment (platform/bin/env up) and writes one file for each
answer to recorded/<target>/<name>.json: {"status", "contentType", "location"?, "body"}.

  internal APIs   through `docker exec <env>-care-bff-1 node -e fetch(...)`, because the gateway
                  does not route /internal (ARCHITECTURE.md section 2.1)
  Care API        through the gateway (/care/api), with the agent of the baseline pack

Reads use the baseline pack. Writes (commands, charge settings, bookings, cases) use a new
ev-owner data pack, which the script deletes at the end. The script then writes the baseline
ids into the recorded bodies (VIN, user, contact, e-mail, name), and the fixed agent id usr-9001,
so that every file describes the baseline pack. It never records a token: build.py makes the
token of the identity virtual service.

Usage: ./record.py [--name drivelink]
Standard library only.
"""
import argparse
import json
import subprocess
import sys
import time
import urllib.error
import urllib.request
from http.cookiejar import CookieJar
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE / "recorded"
ROOT = next(d for d in [HERE, *HERE.parents] if (d / ".git").exists())
STATE_DIR = ROOT / "platform" / "environments" / ".state"

BASE = {"vin": "DLEV26AURA0000101", "ice": "DLGS25SLACE000202", "user": "usr-1001",
        "email": "alex.rivera@drivelink.test", "name": "Alex Rivera", "contact": "C-usr-1001"}
AGENT = {"email": "agent@drivelink.test", "password": "care-demo", "id": "usr-9001"}
HOSTS = {"identity": "http://identity-service:8080", "vehicle": "http://vehicle-service:8080",
         "charging": "http://charging-service:8080", "aftersales": "http://aftersales-service:8080",
         "notification": "http://notification-service:8080"}

NODE = r"""
const reqs = JSON.parse(require('fs').readFileSync(0, 'utf8'));
(async () => {
  const out = [];
  for (const r of reqs) {
    const h = { accept: 'application/json', 'x-caller': r.caller || 'care-bff', 'x-correlation-id': 'rec-1', 'x-actor': 'usr-9001' };
    if (r.body != null) h['content-type'] = 'application/json';
    const res = await fetch(r.url, { method: r.method, headers: h, body: r.body == null ? undefined : JSON.stringify(r.body) });
    out.push({ status: res.status, contentType: res.headers.get('content-type'), location: res.headers.get('location'), text: await res.text() });
  }
  console.log(JSON.stringify(out));
})();
"""


def state(env_name, key, default):
    f = STATE_DIR / f"{env_name}.env"
    if f.exists():
        for line in f.read_text().splitlines():
            if line.startswith(key + "="):
                return line.split("=", 1)[1].strip() or default
    return default


class Env:
    def __init__(self, name):
        self.name = name
        self.gateway = f"http://localhost:{state(name, 'GATEWAY_PORT', '8000')}"
        self.key = state(name, "TEST_DATA_KEY", "dev-test-data-key")
        self.jar = CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.jar))

    def internal(self, reqs):
        """[(target, method, path, body, caller)] -> list of answers, in one docker exec."""
        payload = [{"url": HOSTS[t] + p, "method": m, "body": b, "caller": c} for t, m, p, b, c in reqs]
        run = subprocess.run(["docker", "exec", "-i", f"{self.name}-care-bff-1", "node", "-e", NODE],
                             input=json.dumps(payload), capture_output=True, text=True, timeout=120)
        if run.returncode != 0:
            sys.exit(f"docker exec failed: {run.stderr.strip()[:500]}")
        return json.loads(run.stdout)

    def gw(self, method, path, body=None, headers=None):
        h = {"accept": "application/json", "x-correlation-id": "rec-1", **(headers or {})}
        data = None
        if body is not None:
            h["content-type"] = "application/json"
            data = json.dumps(body).encode()
        req = urllib.request.Request(self.gateway + path, data=data, method=method, headers=h)
        try:
            with self.opener.open(req, timeout=60) as r:
                return {"status": r.status, "contentType": r.headers.get("content-type"),
                        "location": r.headers.get("location"), "text": r.read().decode()}
        except urllib.error.HTTPError as e:
            return {"status": e.code, "contentType": e.headers.get("content-type"),
                    "location": e.headers.get("location"), "text": e.read().decode()}

    def qe(self, method, path, body=None):
        a = self.gw(method, "/qe/test-data/v1" + path, body, {"x-test-data-key": self.key})
        if a["status"] >= 300:
            sys.exit(f"test-data-service {method} {path} -> {a['status']}: {a['text'][:300]}")
        return json.loads(a["text"])


def save(target, name, answer, subst):
    text = answer["text"]
    for old, new in subst:
        text = text.replace(old, new)
    try:
        body = json.loads(text) if text else None
    except json.JSONDecodeError:
        body = text
    rec = {"status": answer["status"], "contentType": (answer["contentType"] or "").split(";")[0] or None, "body": body}
    if answer.get("location"):
        loc = answer["location"]
        for old, new in subst:
            loc = loc.replace(old, new)
        rec["location"] = loc
    (OUT / target).mkdir(parents=True, exist_ok=True)
    (OUT / target / f"{name}.json").write_text(json.dumps(rec, indent=2, ensure_ascii=False) + "\n")
    print(f"  {target}/{name}: {answer['status']}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--name", default="drivelink", help="environment name (default drivelink)")
    env = Env(ap.parse_args().name)

    # agent id of this environment -> usr-9001
    agent = json.loads(env.internal([("identity", "GET", f"/internal/customers?email={AGENT['email']}", None, None)])[0]["text"])[0]
    base_subst = [(agent["userId"], AGENT["id"])]

    print("Making a data pack for the writes ...")
    pack = env.qe("POST", "/packs?wait=true", {"template": "ev-owner", "label": "record internal VS", "ttlMinutes": 30})
    cust = pack["customers"][0]
    vin = cust["vehicles"][0]["vin"]
    subst = base_subst + [(vin, BASE["vin"]), (cust["userId"], BASE["user"]), (cust["crmContactId"], BASE["contact"]),
                          (cust["email"], BASE["email"]), (cust["name"], BASE["name"]),
                          (cust["vehicles"][0].get("nickname", "\0"), "Aurora")]
    try:
        reads = [
            ("identity", "customer", "GET", f"/internal/customers/{BASE['user']}", None, None),
            ("identity", "customer-pin", "GET", f"/internal/customers/{BASE['user']}", None, "vehicle-service"),
            ("identity", "customer-agent", "GET", f"/internal/customers/{agent['userId']}", None, None),
            ("identity", "customer-404", "GET", "/internal/customers/usr-unknown", None, None),
            ("identity", "search-email", "GET", f"/internal/customers?email={BASE['email']}", None, None),
            ("identity", "search-email-agent", "GET", f"/internal/customers?email={AGENT['email']}", None, None),
            ("identity", "search-text", "GET", "/internal/customers?q=alex", None, None),
            ("identity", "search-empty", "GET", "/internal/customers?q=nobody-zzz", None, None),
            ("identity", "token-401", "POST", "/v1/auth/token", {"email": AGENT["email"], "password": "wrong"}, None),
            ("vehicle", "list", "GET", f"/internal/vehicles?ownerUserId={BASE['user']}", None, None),
            ("vehicle", "list-empty", "GET", "/internal/vehicles?ownerUserId=usr-unknown", None, None),
            ("vehicle", "vehicle-ev", "GET", f"/internal/vehicles/{BASE['vin']}", None, None),
            ("vehicle", "vehicle-ice", "GET", f"/internal/vehicles/{BASE['ice']}", None, None),
            ("vehicle", "vehicle-404", "GET", "/internal/vehicles/ZZZZZZZZZZZZZZZZZ", None, None),
            ("vehicle", "status-ev", "GET", f"/internal/vehicles/{BASE['vin']}/status", None, None),
            ("vehicle", "status-ice", "GET", f"/internal/vehicles/{BASE['ice']}/status", None, None),
            ("vehicle", "command-400", "POST", f"/internal/vehicles/{BASE['vin']}/commands", {"type": "BOGUS"}, None),
            ("vehicle", "poll-404", "GET", "/internal/commands/cmd-unknown", None, None),
            ("charging", "settings-ev", "GET", f"/internal/vehicles/{BASE['vin']}/charge-settings", None, None),
            ("charging", "settings-ice-404", "GET", f"/internal/vehicles/{BASE['ice']}/charge-settings", None, None),
            ("charging", "put-400", "PUT", f"/internal/vehicles/{BASE['vin']}/charge-settings", {"acTargetPct": 85}, None),
            ("aftersales", "centers", "GET", "/internal/service-centers", None, None),
            ("aftersales", "requests-ev", "GET", f"/internal/vehicles/{BASE['vin']}/service-requests", None, None),
            ("aftersales", "requests-ice", "GET", f"/internal/vehicles/{BASE['ice']}/service-requests", None, None),
            ("aftersales", "create-400", "POST", f"/internal/vehicles/{BASE['vin']}/service-requests", {"notes": "x"}, None),
            ("notification", "alerts", "GET", f"/internal/alerts?userId={BASE['user']}", None, None),
            ("notification", "alerts-empty", "GET", "/internal/alerts?userId=usr-unknown", None, None),
        ] + [(t, "healthz", "GET", "/healthz", None, None) for t in HOSTS]
        print("Internal reads (baseline pack):")
        for r, a in zip(reads, env.internal([(t, m, p, b, c) for t, _, m, p, b, c in reads])):
            save(r[0], r[1], a, base_subst)

        print("Internal writes (new pack):")
        settings = json.loads(env.internal([("charging", "GET", f"/internal/vehicles/{vin}/charge-settings", None, None)])[0]["text"])
        cmd = env.internal([("vehicle", "POST", f"/internal/vehicles/{vin}/commands", {"type": "UNLOCK"}, None)])[0]
        save("vehicle", "command-202", cmd, subst)
        cmd_id = json.loads(cmd["text"])["commandId"]
        polls = []
        for _ in range(10):
            p = env.internal([("vehicle", "GET", f"/internal/commands/{cmd_id}", None, None)])[0]
            polls.append(p)
            if json.loads(p["text"])["status"] not in ("QUEUED", "PENDING"):
                break
            time.sleep(0.5)
        save("vehicle", "poll-pending", next((p for p in polls if json.loads(p["text"])["status"] == "PENDING"), polls[0]), subst)
        save("vehicle", "poll-succeeded", polls[-1], subst)
        writes = [
            ("charging", "put-200", "PUT", f"/internal/vehicles/{vin}/charge-settings", dict(settings, acTargetPct=90), None),
            ("aftersales", "create-201", "POST", f"/internal/vehicles/{vin}/service-requests",
             {"serviceCenterId": "sc-204", "preferredDate": "2026-12-03", "notes": "Brake noise"}, None),
        ]
        for r, a in zip(writes, env.internal([(t, m, p, b, c) for t, _, m, p, b, c in writes])):
            save(r[0], r[1], a, subst)

        print("Care API (gateway):")
        g = env.gw
        save("care-api", "info", g("GET", "/care/api/info"), base_subst)
        save("care-api", "session-401", g("GET", "/care/api/session"), base_subst)
        save("care-api", "signin-401", g("POST", "/care/api/session", {"email": AGENT["email"], "password": "wrong"}), base_subst)
        save("care-api", "signin-200", g("POST", "/care/api/session", {"email": AGENT["email"], "password": AGENT["password"]}), base_subst)
        save("care-api", "session-200", g("GET", "/care/api/session"), base_subst)
        save("care-api", "search-text", g("GET", "/care/api/customers?q=alex"), base_subst)
        save("care-api", "search-email", g("GET", f"/care/api/customers?q={BASE['email']}"), base_subst)
        save("care-api", "search-vin", g("GET", f"/care/api/customers?q={BASE['vin']}"), base_subst)
        save("care-api", "search-empty", g("GET", "/care/api/customers?q=nobody-zzz"), base_subst)
        save("care-api", "customer360", g("GET", f"/care/api/customers/{BASE['user']}"), base_subst)
        save("care-api", "customer360-404", g("GET", "/care/api/customers/usr-unknown"), base_subst)
        save("care-api", "case-201", g("POST", f"/care/api/customers/{cust['userId']}/cases",
                                       {"subject": "Customer called about charging", "description": "Logged by record.py.", "vin": vin}), subst)
        c = g("POST", f"/care/api/vehicles/{vin}/commands", {"type": "LOCK"})
        save("care-api", "command-202", c, subst)
        cid = json.loads(c["text"]).get("command", json.loads(c["text"])).get("commandId")
        for _ in range(10):
            p = g("GET", f"/care/api/vehicles/{vin}/commands/{cid}")
            if '"SUCCEEDED"' in p["text"] or '"FAILED"' in p["text"]:
                break
            time.sleep(0.5)
        save("care-api", "poll-200", p, subst)
        save("care-api", "charge-200", g("PUT", f"/care/api/vehicles/{vin}/charge-settings", {"acTargetPct": 90, "dcTargetPct": 80}), subst)
        save("care-api", "booking-201", g("POST", f"/care/api/vehicles/{vin}/service-requests",
                                          {"serviceCenterId": "sc-204", "preferredDate": "2026-12-03", "notes": "Brake noise"}), subst)
        save("care-api", "signout-204", g("DELETE", "/care/api/session"), base_subst)
    finally:
        print(f"Deleting data pack {pack['packId']} ...")
        env.gw("DELETE", f"/qe/test-data/v1/packs/{pack['packId']}?wait=true", None, {"x-test-data-key": env.key})


if __name__ == "__main__":
    main()
