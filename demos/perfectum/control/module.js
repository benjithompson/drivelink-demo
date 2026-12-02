/* Perfectum in Demo Control: the live diagram, the Show texts and the Demo Apps panel of the Perfectum demo.
   Owner: the Perfectum demo. Demo Control loads this file from ../demo.json (control.scripts). The generic panels
   (on or off, the seam, the virtual service, the tests, the reseed) come from the manifest through window.DemoKit.
   The Patient API runs in a DriveLink environment; the two Demo Apps run on this Mac (their folders come from
   control.local.properties); the cloud service is the BlazeMeter virtual service perfectum-patient-api.
   window.DEMO_PLUGINS.perfectum(ctx) -> { paint, SHOWS, SHOW, ANIM, INFO, ticker, status, hint, virtualInUse,
                                          buildAdmin, updateAdmin, buildEnvPanel, updateEnvPanel } */
(function () {
  "use strict";

  window.DEMO_PLUGINS = window.DEMO_PLUGINS || {};
  window.DEMO_PLUGINS.perfectum = function (ctx) {
    const { map, $, $$, esc, sleep, act } = ctx;
    const kit = window.DemoKit(ctx, ctx.manifest);
    const OV = () => map.view() === "layers";
    const word = { ok: "running", warn: "starting", err: "unhealthy", off: "stopped" };
    const P = () => ctx.plugin() || { web: {}, mobile: {} };      // the live state of the plug-in (server.py of this demo)
    const PC = () => ctx.manifest.plugin || {};                     // its catalog
    const SRC = { ...PC().sources, other: "Another URL" }, PHONE = PC().phoneSources || {};
    const PATIENTS = ctx.manifest.accounts?.rows || [];             // [label, user]
    /** The Perfectum state of an environment: on, health and the seams (the server fills in their defaults). */
    const pfOf = (e) => { const d = kit.st(e); return { ...d, ...d.seams }; };
    const VSK = "patient-api";

    /* ---------- the diagram ---------- */
    /** Where each Demo App sends its API calls now: "gw" (an environment), "cloud", or "" (data on the device). */
    function paths() {
      const w = P().web || {}, m = P().mobile || {};
      const webTo = w.source === "local" ? "gw" : w.source === "cloud" ? "cloud" : "";
      const andTo = m.source === "Local" ? "gw" : m.source === "Cloud" ? "cloud" : "";
      return { webTo, andTo, w, m };
    }
    function paint() {
      const e = ctx.env(), pf = pfOf(e), on = !!pf.on, virt = on && pf.api === "virtual";
      const { webTo, andTo, w, m } = paths();
      const g = ctx.cs(e, "gateway");
      ["services", "seam-api"].forEach((k) => map.G[k].g.classList.toggle("gone", !on));
      // the Demo Apps
      const webSt = !w.configured ? "off" : w.server ? (w.code === 200 ? "ok" : "warn") : "idle";
      const webLive = !w.configured ? "Folder not set: control.local.properties" : w.server ? `localhost:${PC().webPort} · ${w.tunnel?.open ? "tunnel open" : "no tunnel"}` : "Stopped";
      const webSub = w.configured ? `Data: ${SRC[w.source] || "?"}${w.source === "local" && w.env ? " · " + w.env : ""}` : "";
      map.setNode("web", webSt, webLive, { sub: webSub });
      map.setNode("l-web", webSt, webLive);
      const dev = (m.devices || [])[0];
      const andSt = !m.configured ? "off" : dev ? "ok" : "idle";
      const andLive = !m.configured ? "Folder not set: control.local.properties" : dev ? `${dev.emulator ? "Emulator" : "Device"} connected · ${dev.model}` : "No emulator connected";
      map.setNode("and", andSt, andLive, { sub: m.configured ? `New install: ${PHONE[m.source] || "?"}` : "" });
      map.setNode("l-and", andSt, andLive);
      map.setNode("perfecto", "idle", `Suite “${ctx.manifest.perfecto?.suites?.[0]?.name || ""}” · web, Chrome`);
      map.setNode("perf", "idle", "AI scenarios of the Web Demo App");
      // which lines the Demo Apps use now
      const why = { gw: "This Demo App does not use an environment now. Change its data source on the Apps page of Perfectum.",
        cloud: "No Demo App uses the cloud service now." };
      map.setUse("web-gw", webTo === "gw", why.gw);
      map.setUse("and-gw", andTo === "gw", why.gw);
      map.setUse("cli-cvs", webTo === "cloud" || andTo === "cloud", why.cloud);
      // the cloud service
      const users = [webTo === "cloud" && "Web Demo App", andTo === "cloud" && "Android Demo App", virt && "the gateway"].filter(Boolean);
      const cvsLive = `${ctx.vs(VSK)} · ${users.length ? "used by " + users.join(", ") : "not in use"}`;
      map.setNode("cvs", ctx.vsState(VSK), cvsLive, { virtual: true });
      map.setNode("o-cvs", ctx.vsState(VSK), cvsLive);
      map.setNode("sv", ctx.vs(VSK) === "RUNNING" ? "sv" : "idle", `perfectum-patient-api · ${ctx.vs(VSK).toLowerCase()}`, { virtual: ctx.vs(VSK) === "RUNNING" });
      // the environment
      map.setNode("gw", g, e ? `localhost:${e.port} · ${word[g]} · shared with DriveLink` : "No environment",
        { lines: [`/perfectum/api → ${virt ? "virtual service" : "perfectum-api"}`] });
      map.setNode("o-gw", g, e ? `localhost:${e.port} · ${word[g]}` : "no environment");
      map.setNode("pvs", virt ? ctx.vsState(VSK) : "idle", virt ? `${ctx.vs(VSK)} · /perfectum/api goes here` : "not in use", { virtual: virt });
      for (const id of ["gw-pvs", "pvs"]) map.setShown(id, virt);
      map.setShown("seam-api", false);
      map.collapse(!virt);
      map.E["gw-pvs"].g.classList.toggle("virtual", virt);
      const a = ctx.cs(e, "perfectum-api");
      if (!on) map.setNode("api", "off", "Perfectum is not on in this environment", { gone: true });
      else map.setNode("api", a, virt ? `${word[a]} · not in use: the gateway sends /perfectum/api to the virtual service` : `${word[a]} · API ${pf.health === 200 ? "healthy" : "not answering"}`);
      map.setUse("api", !virt, "The gateway sends /perfectum/api to the virtual service perfectum-patient-api.");
      map.setUse("gw-api", on && !virt, "The gateway sends /perfectum/api to the virtual service perfectum-patient-api.");
      map.setNode("o-svc", !on ? "off" : a, on ? (virt ? "the virtual service answers" : word[a]) : "not on");
      const pg = ctx.cs(e, "postgres");
      map.setNode("store", pg, on ? `Database perfectum · ${word[pg]}` : word[pg]);
      map.setNode("o-data", pg, word[pg]);
      for (const [id, t] of [["bzm", "Not in this demo yet"], ["td", "10 fixed Demo Patients, reset from the console"], ["dx", "Not in this demo"]]) map.setNode(id, "idle", t);
    }

    /* ---------- where each Perforce product fits ---------- */
    const SHOWS = {
      perf: { label: "Perfecto", text: "Perfecto · Patients use the portal in any browser and the app on any phone. Plain-language AI tests sign in with two-step verification, request a refill and book a visit, on real browsers and devices, and keep passing when the UI changes. The tests reach the Web Demo App on this Mac through its tunnel.",
        arch: ["perfecto", "web", "and", "clients"], layers: ["perf", "l-web", "l-and", "lane-front"] },
      sv: { label: "Service Virtualization", text: "BlazeMeter Service Virtualization · A Perfecto device cannot reach this Mac, and each test must start from known patient data. The stateful virtual service perfectum-patient-api answers the whole Patient API in the cloud: each Demo Patient keeps its own refills, visits and messages, and one reset from this console brings them back to the seed.",
        arch: ["cvs", "pvs", "seam-api"], layers: ["sv", "o-cvs", "lane-deps"] },
    };

    /* ---------- animations ---------- */
    const webPath = (to) => (to === "gw" ? [{ e: "web-gw" }, "gw-api", { e: "gw-api", rev: true, c: "ok" }, { e: "web-gw", rev: true, c: "ok" }]
      : to === "cloud" ? [{ e: "cli-cvs", c: "sv" }, { e: "cli-cvs", rev: true, c: "ok" }] : []);
    const andPath = (to) => (to === "gw" ? [{ e: "and-gw" }, "gw-api", { e: "gw-api", rev: true, c: "ok" }, { e: "and-gw", rev: true, c: "ok" }]
      : to === "cloud" ? [{ e: "cli-cvs", c: "sv" }, { e: "cli-cvs", rev: true, c: "ok" }] : []);
    const ANIM = {
      env: async (tk) => {
        const ids = OV() ? ["o-data", "o-svc", "o-gw"] : ["store", "api", "gw"];
        for (const id of ids) { if (!map.running(tk)) return; map.pulse(id); await sleep(400); }
        await sleep(700);
      },
      web: async (tk) => { map.pulse(OV() ? "l-web" : "web"); await sleep(1200); },
      mobile: async (tk) => { map.pulse(OV() ? "l-and" : "and"); await sleep(1200); },
      reset: async (tk) => { map.pulse(OV() ? "o-cvs" : "cvs"); await sleep(1000); },
      conformance: async (tk, j) => {
        if (OV()) { map.pulse(j.kind?.env ? "o-svc" : "o-cvs"); await sleep(900); return; }
        await map.chain(tk, j.kind?.env ? ["gw-api", { e: "gw-api", rev: true, c: "ok" }] : [{ e: "cli-cvs", c: "sv" }, { e: "cli-cvs", rev: true, c: "ok" }], { speed: 1.5 });
      },
    };
    const SHOW = {
      perf: async (tk) => {
        const { webTo, andTo } = paths();
        for (let i = 0; i < 2 && map.running(tk); i++) {
          if (OV()) await map.chain(tk, [[{ e: "perf-l", c: "perf" }], [{ e: "lweb-ogw", c: "perf" }, { e: "land-ogw", c: "perf" }]]);
          else await Promise.all([map.chain(tk, [{ e: "perf-web", c: "perf" }, ...webPath(webTo)]), map.chain(tk, [{ e: "perf-and", c: "perf" }, ...andPath(andTo)])]);
        }
      },
      sv: async (tk) => {
        if (OV()) { await map.chain(tk, [{ e: "sv-l", c: "sv" }]); return; }
        await map.chain(tk, [[{ e: "cli-cvs", c: "sv" }, { e: "gw-pvs", c: "sv" }], [{ e: "cli-cvs", rev: true, c: "ok" }, { e: "gw-pvs", rev: true, c: "ok" }]]);
      },
    };

    /* ---------- node selection ---------- */
    const INFO = {
      web: "Web Demo App · Perfectum MaiChart, the web patient portal. Next.js on this Mac (port 3100). The browser calls its own server, which forwards the API calls to the selected data source: this browser (no API), the Patient API in an environment, or the cloud service. Perfecto reaches it through a Cloudflare tunnel.",
      and: "Android Demo App · the Perfectum app (launcher name “Perfectum”). Kotlin and Compose. The data source of a fresh install comes from the build: this phone (no API), the Patient API in an environment (emulator only), or the cloud service (Perfecto devices).",
      perfecto: "Perfecto · outside the Demo Apps. Plain-language AI scenarios run the Web Demo App in a real browser, through its tunnel.",
      cvs: "Cloud service · the stateful BlazeMeter virtual service perfectum-patient-api. Same contract as perfectum-api. Each Demo Patient keeps its own state between runs. Reset them from the admin console: Reset Demo Patients (about 1 s each), or Reseed (the seed of today, 30 to 45 s).",
      pvs: "perfectum-patient-api on the API seam · the gateway sends /perfectum/api to the same virtual service when the Patient API is set to Virtual.",
      gw: "API gateway (Kong) · the same gateway as DriveLink, with the /perfectum/api route.",
      api: "perfectum-api · the reference Patient API. FastAPI, 9 paths, the 10 Demo Patients in Postgres.",
      store: "Postgres · the database of DriveLink, with the database perfectum.",
      "l-web": "Web Demo App · Next.js on this Mac.", "l-and": "Android Demo App · emulator or Perfecto device.",
      "o-gw": "API gateway · shared with DriveLink. /perfectum/api for the Patient API.",
      "o-svc": "perfectum-api · one service.", "o-data": "Postgres · shared with DriveLink.",
      "o-cvs": "Cloud service · the stateful virtual service perfectum-patient-api.",
      bzm: "BlazeMeter performance · not in this demo yet.", td: "BlazeMeter Test Data · not in this demo yet. The 10 Demo Patients are fixed seed data.",
      dx: "Perforce Delphix · not in this demo.",
      "s-perf": "Perfecto · AI scenarios of the Demo Apps.", "s-cli": "Demo Apps · the Web Demo App and the Android Demo App.",
      "s-cloud": "Cloud service · the virtual service perfectum-patient-api.", "s-gw": "API gateway · shared with DriveLink.",
      "s-asv": "Virtual service on the API seam · perfectum-patient-api.", "s-svc": "The Patient API · perfectum-api.", "s-db": "Postgres · shared with DriveLink.",
    };
    for (const [k, s] of Object.entries(SHOWS)) INFO[k] = s.text;

    function ticker() {
      const e = ctx.env(), { w, m } = paths();
      const env = !e ? "No environment" : pfOf(e).on ? `Patient API ${pfOf(e).api === "virtual" ? "virtual" : "real"} in ${e.name}` : `Perfectum off in ${e.name}`;
      const web = w.configured ? `Web Demo App ${w.server ? "running" : "stopped"} (${SRC[w.source] || "?"})` : "Web Demo App folder not set";
      const and = m.configured ? `Android Demo App: new install uses ${PHONE[m.source] || "?"}` : "Android Demo App folder not set";
      return `${env} · ${web} · ${and} · cloud service ${ctx.vs(VSK).toLowerCase()}. Select a part to learn what it is.`;
    }
    /* ---------- admin: the generic panels come from the manifest (DemoKit); this module adds the Demo Apps ---------- */
    const status = kit.status, virtualInUse = kit.virtualInUse;
    const hint = () => { const e = ctx.env(); return !e ? "" : pfOf(e).on ? `The Patient API runs inside ${e.name}. The Demo Apps run on this Mac.` : `Perfectum is off in ${e.name}. The Demo Apps can still use the cloud service.`; };
    /** Run a command of the manifest: the same as "platform/bin/env run perfectum <key> --<param> <value>". */
    const run = (key, params = {}, opts = {}) => act("demo.run", { demo: ctx.manifest.id, key, env: ctx.envName(), params }, opts);
    const busyOf = (type) => ctx.runningJob((j) => j.kind?.demo === ctx.manifest.id && j.kind?.type === type);

    /** Reset one or all Demo Patients through the API, in this environment or in the cloud service. Keeps the seed date. */
    const resetRow = (rid) => `
      <div class="trow" data-pf-reset="${rid}"><div><b>Reset Demo Patients</b><span class="desc">Brings Demo Patients back to the seed data: no refill requests, the seed appointments and the seed messages. Reset here before a demo or a Perfecto run: the scenarios do not reset. About 1 s for each patient.</span>
        <div class="opts"><select data-r="target" aria-label="Where to reset"><option value="cloud">Cloud service</option><option value="env">Local service · ${esc(ctx.envName())}</option></select>
          <select data-r="patient" aria-label="Demo Patient"><option value="all">All ${PATIENTS.length} Demo Patients</option>${PATIENTS.map(([name, user]) => `<option value="${user}">${esc(name)} · ${user}</option>`).join("")}</select></div>
        <span class="why" hidden></span></div>
        <div class="t-side"><button class="last" type="button" hidden></button><button class="btn sm primary" type="button" data-pfr="go">Reset</button></div></div>`;
    function wireReset(root) {
      $$("[data-pf-reset]", root).forEach((row) => {
        $("[data-pfr]", row).addEventListener("click", () => {
          const target = $("[data-r=target]", row).value, patient = $("[data-r=patient]", row).value;
          const where = target === "cloud" ? "the cloud service" : ctx.envName();
          const who = patient === "all" ? `all ${PATIENTS.length} Demo Patients` : $("[data-r=patient]", row).selectedOptions[0].textContent;
          run("reset-patients", { target, patient }, { confirm: [`Reset ${who} in ${where}?`, "Their refill requests, new appointments, cancellations, new messages and read marks go away. A Demo App that is signed in as one of them shows the seed data after a reload.", "Reset"] });
        });
        $(".last", row).addEventListener("click", (ev) => { if (ev.currentTarget.dataset.job) ctx.openJob(ev.currentTarget.dataset.job); });
      });
    }
    function updateReset() {
      const localOk = !kit.envWhy(), cloudOk = P().cloud && ctx.vs(VSK) === "RUNNING";
      for (const row of $$("[data-pf-reset]")) {
        const sel = $("[data-r=target]", row);
        sel.options[1].disabled = !localOk; sel.options[0].disabled = !cloudOk;
        if (sel.selectedOptions[0]?.disabled) { const ok = [...sel.options].find((o) => !o.disabled); if (ok) sel.value = ok.value; }
        const t = sel.value, mine = (j) => j.kind?.key === "reset-patients" && j.kind?.params?.target === t && (t === "cloud" || j.kind?.env === ctx.envName());
        const running = ctx.runningJob(mine), last = ctx.jobs().find(mine);
        const why = !localOk && !cloudOk ? "Start the cloud service, or turn Perfectum on in this environment." : "";
        const w = $(".why", row); w.textContent = why; w.hidden = !why;
        const b = $("[data-pfr]", row); b.disabled = !!why || !!running || (t === "cloud" ? !cloudOk : !localOk); b.textContent = running ? "Resetting…" : "Reset";
        const l = $(".last", row); l.hidden = !last;
        if (last) { l.dataset.job = last.id; l.className = "last " + last.status; l.innerHTML = kit.lastHtml(last); }
      }
    }

    /** The Perfectum panels of its Overview page: the generic panel, then the Demo Apps (Demo Control shows them on the Apps page). */
    function buildEnvPanel(slot) {
      const n = ctx.envName();
      if (!slot) return;
      kit.envPanel(slot);
      if (ctx.current() !== ctx.manifest.id) return;
      slot.insertAdjacentHTML("afterend", `<section class="panel flush tgroup" id="pf-apps">
        <div class="tgroup-head" style="--c:var(--perf)"><i></i><h2>Demo Apps on this Mac</h2></div>
        <div class="trow"><div><b>Web Demo App</b> <span class="state" id="pf-web-state"></span>
          <span class="desc">Next.js on port 3100. The data source and the login design are read at start-up, so a change restarts the server; the tunnel stays open. Login design A or B: the same labels with different markup, so the same Perfecto scenarios pass on both.</span>
          <div class="opts"><div class="seg seg-sm" role="group" aria-label="Data source of the Web Demo App" id="pf-web-src">
            ${Object.entries(SRC).filter(([k]) => k !== "other").map(([k, v]) => `<button type="button" data-src="${k}">${esc(v)}</button>`).join("")}</div>
            <div class="seg seg-sm" role="group" aria-label="Login design of the Web Demo App" id="pf-web-design" title="Login page A/B test: the same labels with different markup, so the same Perfecto scenarios pass on both">
            <button type="button" data-design="a">Login design A</button><button type="button" data-design="b">Login design B</button></div></div>
          <div class="tlinks" id="pf-web-links"></div><span class="why" id="pf-web-why" hidden></span></div>
          <div class="t-side"><button class="btn sm" type="button" data-pf="web-start">Start</button><button class="btn sm" type="button" data-pf="web-stop">Stop</button>
            <button class="btn sm" type="button" data-pf="web-tunnel">Open tunnel</button><button class="btn sm" type="button" data-pf="web-tunnel-stop">Close tunnel</button></div></div>
        <div class="trow"><div><b>Android Demo App</b> <span class="state" id="pf-and-state"></span>
          <span class="desc">Choose the data source that a fresh install starts with, then install it on the emulator, or build the APK for Perfecto and upload it to the Perfecto repository.</span>
          <div class="opts"><select id="pf-and-src" aria-label="Data source of the Android Demo App">${Object.entries(PHONE).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join("")}</select></div>
          <div class="tlinks" id="pf-and-facts"></div><span class="why" id="pf-and-why" hidden></span></div>
          <div class="t-side"><button class="btn sm" type="button" data-pf="and-install">Install on emulator</button><button class="btn sm" type="button" data-pf="and-build">Build APK for Perfecto</button><button class="btn sm" type="button" data-pf="and-upload">Upload to Perfecto</button></div></div>
        ${resetRow("env")}
        ${kit.resetRows()}
      </section>`);
      $$("#pf-web-src [data-src]").forEach((b) => b.addEventListener("click", () => {
        const src = b.dataset.src, w = P().web || {};
        if (src === w.source && (src !== "local" || w.env === n)) return;
        const name = src === "local" ? `Local service (${n})` : SRC[src];
        run("web-source", { source: src, restart: w.server ? "yes" : "no" }, { confirm: [`Use ${name} for the Web Demo App?`, w.server ? "The demo server builds and restarts (about a minute). The tunnel and its address stay." : "The next start uses this data source.", "Change"] });
      }));
      $$("#pf-web-design [data-design]").forEach((b) => b.addEventListener("click", () => {
        const d = b.dataset.design, w = P().web || {};
        if (d === (w.loginDesign || "a")) return;
        const D = d.toUpperCase();
        run("web-login-design", { design: d }, { confirm: [`Use login design ${D} for the Web Demo App?`, w.server ? `The demo server restarts without a build (a few seconds). The tunnel and its address stay. The Perfecto scenarios do not change: the next run sees design ${D}.` : "The next start uses this login design.", "Change"] });
      }));
      wireReset($("#pf-apps")); kit.wire($("#pf-apps"));
      $$("#pf-apps [data-pf]").forEach((b) => b.addEventListener("click", () => {
        const k = b.dataset.pf, src = $("#pf-and-src").value;
        if (k === "web-start") run("web-start");
        if (k === "web-stop") run("web-stop", {}, { confirm: ["Stop the Web Demo App?", "Perfecto scenarios that run now fail. The tunnel stays open.", "Stop"] });
        if (k === "web-tunnel") run("web-tunnel");
        if (k === "web-tunnel-stop") run("web-tunnel-stop", {}, { confirm: ["Close the tunnel?", "Perfecto can no longer reach the Web Demo App. The next tunnel gets a new address, so step 1 of each Perfecto scenario needs the new address.", "Close"] });
        if (k === "and-install") run("mobile-install", { source: src });
        if (k === "and-build") run("mobile-build", { source: src });
        if (k === "and-upload") {
          const m = P().mobile || {}, note = m.apkNote || {};
          const built = note.source ? `It was built with the data source ${note.sourceName || note.source}.` : "This console did not build it, so its data source is the default of perfectum.properties.";
          run("mobile-upload", {}, { confirm: [`Upload the release APK to Perfecto as ${m.perfectoName}?`, `${built} It replaces the ${m.perfectoName} that is in the Perfecto repository folder now. Perfecto devices cannot reach this Mac: use the Cloud service for a device run.`, "Upload"] });
        }
      }));
    }
    function updateEnvPanel() {
      kit.updateEnvPanel();
      if (!$("#pf-apps")) return;
      const e = ctx.env(), n = ctx.envName(), pf = pfOf(e), on = !!pf.on, up = !!e && e.running > 0;
      const { w, m } = paths(), wb = busyOf("web"), mb = busyOf("mobile");
      const ws = $("#pf-web-state");
      ws.className = "state " + (wb ? "warn busy" : w.server && w.code === 200 ? "ok" : w.server ? "warn" : "");
      ws.textContent = wb ? "Working…" : !w.configured ? "Not set up" : w.server ? (w.code === 200 ? "Running" : "Starting") : "Stopped";
      $$("#pf-web-src [data-src]").forEach((b) => {
        const k = b.dataset.src;
        b.setAttribute("aria-pressed", String(k === w.source && (k !== "local" || w.env === n)));
        b.disabled = !w.configured || !!wb || (k === "local" && !(on && up)) || (k === "cloud" && !P().cloud);
        b.title = k === "local" ? (on && up ? `The Patient API in ${n}` : `Perfectum is not running in ${n}`) : k === "cloud" ? "The virtual service perfectum-patient-api" : "Data in the browser, no API";
      });
      $$("#pf-web-design [data-design]").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.dataset.design === (w.loginDesign || "a")));
        b.disabled = !w.configured || !!wb;
      });
      const t = w.tunnel || {};
      const html = !w.configured ? "" : `<div class="tl-line">${w.server ? ctx.extLink("Open on this Mac", `http://localhost:${PC().webPort}/login`) : ""}${w.source === "local" && w.env && w.env !== n ? `<span class="tl-item">Uses <span class="mono">${esc(w.env)}</span></span>` : ""}${t.open ? `<span class="tl-item">${ctx.extLink("Tunnel", t.url + "/login")}<button class="btn sm" type="button" id="pf-tun-copy">Copy address</button>${t.restarts ? `<small class="muted">restarted ${t.restarts}×</small>` : ""}</span>` : t.starting ? `<span class="tl-item">Tunnel starting…</span>` : `<span class="tl-item muted">No tunnel: Perfecto cannot reach it</span>`}</div>`;
      const lk = $("#pf-web-links"); if (lk.dataset.h !== html) { lk.innerHTML = html; lk.dataset.h = html; const c = $("#pf-tun-copy"); if (c) c.onclick = async () => { try { await navigator.clipboard.writeText(t.url); ctx.toast("Copied the tunnel address."); } catch (err) { ctx.toast(t.url); } }; }
      const wwhy = !w.configured ? "Set PERFECTUM_WEBAPP_DIR in control.local.properties at the repository root." : wb ? `${wb.label} · ${wb.last || "…"}` : "";
      $("#pf-web-why").textContent = wwhy; $("#pf-web-why").hidden = !wwhy;
      const btn = (k) => $(`#pf-apps [data-pf='${k}']`);
      btn("web-start").textContent = w.server ? "Rebuild and restart" : "Start";
      btn("web-stop").hidden = !w.server; btn("web-tunnel").hidden = !!(t.open || t.starting); btn("web-tunnel-stop").hidden = !(t.open || t.starting);
      ["web-start", "web-stop", "web-tunnel", "web-tunnel-stop"].forEach((k) => { btn(k).disabled = !w.configured || !!wb; });
      const as = $("#pf-and-state"), dev = (m.devices || [])[0];
      as.className = "state " + (mb ? "warn busy" : dev ? "ok" : "");
      as.textContent = mb ? "Working…" : !m.configured ? "Not set up" : dev ? `${dev.emulator ? "Emulator" : "Device"} connected` : "No emulator";
      if (!$("#pf-and-src").dataset.set && m.source) { $("#pf-and-src").value = m.source; $("#pf-and-src").dataset.set = "1"; }
      $$("#pf-and-src option").forEach((o) => { o.disabled = (o.value === "Local" && !(on && up)) || (o.value === "Cloud" && !m.cloudSet); });
      const apk = (x, label) => (x ? `<span class="tl-item">${label} APK built ${ctx.ago(x.built)} ago <small class="muted">${x.mb} MB</small></span>` : `<span class="tl-item muted">No ${label.toLowerCase()} APK</span>`);
      const note = m.apkNote || {};
      const upl = note.uploaded ? (m.release && note.uploadedBuilt === m.release.built ? `<span class="tl-item">In Perfecto: this release APK, uploaded ${ctx.ago(note.uploaded)} ago</span>` : `<span class="tl-item">In Perfecto: an older build, uploaded ${ctx.ago(note.uploaded)} ago</span>`) : `<span class="tl-item muted">Not uploaded from this console</span>`;
      const af = m.configured ? `<div class="tl-line"><span class="tl-item">A fresh install starts on <b>${esc(PHONE[m.source] || "?")}</b> <small class="muted">perfectum.properties</small></span>${apk(m.release, "Release")}${note.source ? `<small class="muted">${esc(note.sourceName || note.source)}</small>` : ""}${apk(m.debug, "Debug")}${upl}</div>` : "";
      if ($("#pf-and-facts").innerHTML !== af) $("#pf-and-facts").innerHTML = af;
      const src = $("#pf-and-src").value;
      const awhy = !m.configured ? "Set PERFECTUM_MOBILEAPP_DIR in control.local.properties at the repository root." : mb ? `${mb.label} · ${mb.last || "…"}`
        : src === "Local" ? `The emulator reaches ${n} at 10.0.2.2. A Perfecto device cannot: use Cloud service for Perfecto.` : "";
      $("#pf-and-why").textContent = awhy; $("#pf-and-why").hidden = !awhy;
      btn("and-install").disabled = !m.configured || !!mb || !dev; btn("and-install").title = dev ? "" : "Start the emulator first";
      btn("and-build").disabled = !m.configured || !!mb;
      btn("and-upload").disabled = !m.configured || !!mb || !m.release || !m.perfecto;
      btn("and-upload").title = !m.perfecto ? "Needs a Perfecto token and a repository folder (PERFECTUM_PERFECTO_FOLDER in control.local.properties, or PERFECTO_REPO_FOLDER in perfecto.properties)" : !m.release ? "Build the APK for Perfecto first" : "";
      updateReset(); kit.update();
    }

    function buildAdmin() {
      kit.buildPages({ data: resetRow("tests"), vsLead: "The Demo Apps can also call the cloud service directly, without an environment: choose their data source on the Apps page of Perfectum." });
      wireReset($("#b-tests"));
    }
    function updateAdmin() { kit.update(); updateReset(); }

    return { paint, SHOWS, SHOW, ANIM, INFO, ticker, status, hint, virtualInUse, buildAdmin, updateAdmin, buildEnvPanel, updateEnvPanel };
  };
})();
