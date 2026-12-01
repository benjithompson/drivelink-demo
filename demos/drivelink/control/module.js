/* DriveLink in Demo Control: the live diagram, the Show texts and the admin pages of the DriveLink demo.
   Owner: Platform Engineering for the DriveLink teams. Demo Control loads this file from ../demo.json
   (control.scripts). The shell (demo-control: control/static/app.js) owns the routing, the polling, the environment
   list, the log drawer and the animations engine; this module paints the DriveLink diagram and draws its pages.
   window.DEMO_PLUGINS.drivelink(ctx) -> { paint, SHOWS, SHOW, ANIM, INFO, showIds, ticker, hint, virtualInUse,
     buildAdmin, updateAdmin, buildEnvPanel, updateEnvPanel, envLinks, runGroups, publicPath,
     partEnvPage, updatePartEnvPage, partReach, partApps } */
(function () {
  "use strict";

  window.DEMO_PLUGINS = window.DEMO_PLUGINS || {};
  window.DEMO_PLUGINS.drivelink = function (ctx) {
    // The helpers of the shell, under the names that the DriveLink code used when it lived in app.js.
    const { $, $$, esc, sleep, act, toast, map, store, fact } = ctx;
    const env = () => ctx.env(), envName = () => ctx.envName(), CAT = () => ctx.cat(), ST = () => ctx.state(), VS = () => ctx.vsInfo();
    const fullEnvs = () => ctx.fullEnvs(), part = (p) => ctx.part(p), isNoGw = () => ctx.isNoGw(), lastFull = () => ctx.lastFull();
    const cs = (e, s) => ctx.cs(e, s), word = ctx.word, vsOf = (k) => ctx.vs(k), vsState = (k) => ctx.vsState(k), vsRunning = () => ctx.vsRunning();
    const runningJob = (f) => ctx.runningJob(f), selectEnv = (n) => ctx.selectEnv(n), tickInfo = (t, ms) => ctx.tickInfo(t, ms);
    const openJob = (id) => ctx.openJob(id), dur = (j) => ctx.dur(j), ago = (t) => ctx.ago(t), extLink = (l, u) => ctx.extLink(l, u), resChip = (r) => ctx.resChip(r);
    const REPORTS = () => ctx.reports(), loadReports = (f) => ctx.loadReports(f), loadVS = (f) => ctx.loadVS(f), makeSwitches = (c) => ctx.switches(c);
    const appsIn = (e) => ctx.appsIn(e), envStatus = () => ctx.envStatus(), NOGW = ctx.NOGW;
    /** The reason a test of ../demo.json cannot run because a virtual service that it relies on is not running, or "". */
    const gate = (key, params = {}, envVs = []) => {
      const t = (CAT()?.manifests || []).find((m) => m.id === "drivelink")?.tests?.find((x) => x.key === key);
      return t ? ctx.vsGateWhy(t, params, envVs) : "";
    };
    /** The browser options of the manifest test care-web. */
    const webTargets = () => (CAT()?.manifests || []).find((m) => m.id === "drivelink")?.tests?.find((x) => x.key === "care-web")?.params?.[0]?.options || [];
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const back = (ids, x = {}) => ids.slice().reverse().map((e) => ({ e, rev: true, ...x }));
    /* ===== seams (moved from app.js) ===== */
  const seamNow = () => { const e = env(); return { gateway: e?.gateway || "services", careApi: e?.careApi || "services", upstreams: e?.upstreams || "local", batteryInsights: e?.batteryInsights || e?.upstreams || "local" }; };

    /* ===== diagram (moved from app.js) ===== */
  /* ---------- the diagram ---------- */
  const SVC_ROWS = { bff: "care-bff", idn: "identity-service", veh: "vehicle-service", chg: "charging-service", aft: "aftersales-service", ntf: "notification-service", tdm: "test-data-service" };
  // A part and the box that holds it in the layers view.
  const LAYER_OF = { app: "l-app", con: "l-con", proto: "o-gw", cvs: "o-gw", gw: "o-gw", load: "bzm", tsp: "o-ext", crm: "o-ext", dms: "o-ext", bis: "o-dev", "v-tsp": "o-ext", "v-crm": "o-ext", "v-dms": "o-ext", idn: "o-svc", veh: "o-svc", chg: "o-svc", aft: "o-svc", ntf: "o-svc", bff: "o-svc", tdm: "o-svc", store: "o-data", bus: "o-data" };
  const OV = () => map.view() === "layers";
  const mapNode = (id) => (OV() && LAYER_OF[id]) || id;
  const LAYER_DIM = ["ogw-osvc", "osvc-odata", "osvc-oext", "osvc-odev", "td-l"];
  function paintTools() {
    const t = ST()?.tools || {};
    const n = vsRunning(), total = CAT()?.virtualServices?.length || 11;
    for (const id of ["perf", "perfecto"]) map.setNode(id, t.patLocal || t.github ? "ok" : "idle", t.patLocal ? "Ready · AI suites run from this machine" : t.github ? "Ready · AI suites run in GitHub Actions" : "Not set up");
    map.setNode("bzm", t.blazemeter ? "ok" : "err", t.blazemeter ? "Ready · 5 tests in the project DriveLink" : "Not set up · needs api-key.json");
    map.setNode("load", t.blazemeter ? "ok" : "err", t.blazemeter ? "Ready · 5 load tests" : "Not set up · needs api-key.json");
    map.setNode("sv", !VS().at ? "idle" : n ? "sv" : "off", VS().at ? `${n} of ${total} virtual services running` : "Reading the status…");
  }
  function paintNoGw() {
    const ng = part("no-gateway");
    for (const id of ["load", "tdsrc", ...Object.keys(SVC_ROWS), "bus", "store", "crm", "tsp", "dms", "bis", "v-crm", "v-tsp", "v-dms", "o-svc", "o-data", "o-ext", "o-dev", "td"]) map.setNode(id, "off", "Not running in this setup", { gone: true });
    map.setNode("gw", "off", "Not running. The front ends call BlazeMeter virtual services directly.", { gone: true });
    const c = cs(ng, "care-console-next");
    map.setNode("con", c, c === "ok" ? "Care Console 2.0 on localhost:18093" : "Care Console 2.0 is stopped");
    map.setNode("l-con", c, c === "ok" ? "Care Console 2.0 on localhost:18093" : "Care Console 2.0 is stopped", { sub: "Calls drivelink-care-api directly" });
    map.setNode("app", "ok", "Profile “BlazeMeter cloud”");
    map.setNode("l-app", "ok", "Profile “BlazeMeter cloud”", { sub: "Calls drivelink-proto directly" });
    map.setNode("proto", vsState("proto"), `${vsOf("proto")} · the app calls it directly`, { virtual: true });
    map.setNode("cvs", vsState("care-api"), `${vsOf("care-api")} · the console calls it directly`, { virtual: true });
    const both = vsOf("proto") === "RUNNING" && vsOf("care-api") === "RUNNING";
    map.setNode("o-gw", both ? "sv" : "warn", both ? "both running" : "not both running", { virtual: true, title: "BlazeMeter virtual services", tag: "INSTEAD OF THE GATEWAY" });
    // Layers view: the front ends call the virtual services; nothing below the API layer gets a request.
    const why = "This setup has no gateway: the app and the console call the BlazeMeter virtual services directly.";
    for (const id of [...LAYER_DIM, "bzm-l", "sv-l"]) map.setUse(id, false);
    for (const id of ["lane-svc", "lane-data", "lane-deps", "o-svc", "o-data", "o-ext", "o-dev", "td"]) map.setUse(id, false, why);
    map.setUse("bzm", false, "The load tests call the gateway. This setup has no gateway.");
    map.setUse("sv-gw", true);
    for (const id of ["cvs", "proto"]) map.setShown(id, true);
    for (const id of ["seam-api", "gw-proto"]) map.setShown(id, false);
    map.setBox("proto", 148, 170);
    map.collapse(false);
    for (const k of ["crm", "tsp", "dms"]) { map.setShown("v-" + k, false); map.setShown("vs-" + k, false); }
    map.setShown("seam-deps", false);
    map.collapse(true, "deps");
    for (const [id, x] of Object.entries(map.E)) if (x.view === "a" && !["app-proto", "con-cvs"].includes(id)) map.setUse(id, false);
    for (const id of ["lapp-ogw", "lcon-ogw"]) map.E[id].g.classList.add("virtual");
    laneSub("entry", "No gateway · virtual services");
  }
  function paintMap() {
    const ng = isNoGw();
    $("#map-drivelink").classList.toggle("nogw", ng);
    for (const k of ["services", "partners", "seam-deps", "loadg", "lane-svc", "lane-data", "lane-deps"]) map.G[k].g.classList.toggle("gone", ng);
    for (const x of [...Object.keys(map.N), ...Object.keys(map.E), ...Object.keys(map.G)]) map.setUse(x, true);
    paintTools();
    if (ng) return paintNoGw();
    laneSub("entry", "API Platform team");
    for (const id of ["lapp-ogw", "lcon-ogw"]) map.E[id].g.classList.remove("virtual");
    const e = env();
    const virt = e?.upstreams === "virtual", gwV = e?.gateway === "virtual", careV = e?.careApi === "virtual";
    const g = cs(e, "gateway");
    const tun = e?.tunnel || {};
    // front ends
    map.setNode("app", g === "ok" ? "ok" : "idle", tun.running ? "On Perfecto devices, through the public URL" : "Public URL closed · local only");
    map.setNode("l-app", g === "ok" ? "ok" : "idle", tun.running ? "On Perfecto devices, through the public URL" : "Public URL closed · local only");
    const classic = cs(e, "care-bff"), next = cs(e, "care-console-next");
    const conSt = classic === "ok" && next === "ok" ? "ok" : classic === "off" && next === "off" ? "off" : "warn";
    map.setNode("con", conSt, `Classic ${word[classic]} · 2.0 ${word[next]}`);
    map.setNode("l-con", conSt, `Classic ${word[classic]} · 2.0 ${word[next]}`);
    // the way in
    map.setNode("o-gw", g, e ? `localhost:${e.port} · ${word[g]}` : "no environment");
    map.setNode("proto", gwV ? vsState("proto") : "idle", gwV ? `${vsOf("proto")} · the app's /v1 goes here` : `${vsOf("proto")} · not in use`, { virtual: gwV });
    map.setNode("cvs", careV ? vsState("care-api") : "idle", careV ? `${vsOf("care-api")} · /care/api goes here` : `${vsOf("care-api")} · not in use`, { virtual: careV });
    const R = routesOf(e);
    map.E["gw-proto"].g.classList.toggle("virtual", R.proto);
    map.E["gw-cvs"].g.classList.toggle("virtual", R.cvs);
    map.setNode("gw", g, e ? `localhost:${e.port} · ${word[g]}` : "No environment", { lines: R.gwLines });
    // services
    let up = 0;
    for (const [id, svc] of Object.entries(SVC_ROWS)) { const s = cs(e, svc); if (s === "ok") up++; map.setNode(id, s, word[s]); }
    if (careV && classic === "ok") map.setNode("bff", "ok", "serves the console files only");
    map.setNode("o-svc", !e ? "off" : up === 7 ? "ok" : up ? "warn" : "off", e ? `${up} of 7 running` : "no environment");
    const td = cs(e, "test-data-service");
    map.setNode("td", td === "ok" ? "ok" : "off", td === "ok" ? `Ready · data packs in ${e.name}` : "test-data-service is not running");
    map.setNode("tdsrc", td === "ok" ? "ok" : "off", td === "ok" ? `Publishes packs to ${e.name} through /qe` : "test-data-service is not running");
    // data
    const ds = ["postgres", "mongo", "redis"].map((s) => cs(e, s));
    const dsSt = ds.every((x) => x === "ok") ? "ok" : ds.every((x) => x === "off") ? "off" : "warn";
    map.setNode("store", dsSt, ["Postgres", "MongoDB", "Redis"].map((s, i) => `${s} ${word[ds[i]]}`).join(" · "));
    const k = cs(e, "kafka");
    map.setNode("bus", k, word[k]);
    const dataOk = dsSt === "ok" && k === "ok";
    map.setNode("o-data", dataOk ? "ok" : dsSt === "off" && k === "off" ? "off" : "warn", dataOk ? "all running" : "not all running");
    // dependencies
    const sim = cs(e, "upstream-sim");
    for (const key of ["tsp", "crm", "dms"]) {
      const vk = key;
      // With BlazeMeter SV, the virtual service on the upstream dependencies seam answers in place of the upstream dependency.
      // Without it, the diagram shows the services calling the upstream dependency, as in a real environment: the local
      // simulator that answers on this machine only mocks it, so it is not drawn.
      if (virt) map.setNode("v-" + key, vsState(vk), `BlazeMeter SV · ${vsOf(vk)}`, { virtual: true });
      else map.setNode("v-" + key, sim, "");
      map.setShown("v-" + key, !!virt); map.setShown("vs-" + key, !!virt);
      map.setNode(key, virt ? "idle" : sim, virt ? "BlazeMeter SV answers in its place" : `Called by ${UP_CALLERS[key]}`,
        { sub: virt ? "Not called by tests" : "" });
      map.N["v-" + key].g.classList.toggle("sim", !virt);
      map.E["svc-" + key].g.classList.toggle("virtual", !!virt);
      map.E["svc-" + key].to = virt ? "v-" + key : key;
    }
    // battery-insights-service is a DriveLink service that is not built yet (a row in the services). With BlazeMeter SV
    // on the seams, drivelink-battery-insights answers in its place; otherwise the row shows the service as planned.
    const bv = e?.batteryInsights === "virtual";
    map.setNode("bis", bv ? vsState("battery-insights") : "idle", bv ? `BlazeMeter SV answers in its place · ${vsOf("battery-insights")}` : "Not built yet · care-bff calls it",
      { virtual: bv, title: bv ? "drivelink-battery-insights" : "battery-insights-service", tag: bv ? "BlazeMeter SV" : "Not built yet" });
    map.E["svc-bis"].g.classList.toggle("virtual", bv);
    map.setShown("seam-deps", !!virt);
    map.collapse(!virt, "deps"); // no gap where the upstream dependencies seam is not drawn
    // The seam has the name "Upstream dependencies" when it is drawn; the real systems behind it then get their own name.
    map.G.partners.g.querySelector(".t-grp").textContent = virt ? "REAL SYSTEMS" : "UPSTREAM DEPENDENCIES";
    const extRun = ["tsp", "crm", "dms"].every((x) => vsOf(x) === "RUNNING");
    map.setNode("o-ext", virt ? (extRun ? "sv" : "warn") : sim, virt ? "drivelink-tsp, drivelink-crm, drivelink-dms" : "Called by the services", { virtual: virt, sub: virt ? "BlazeMeter virtual services answer" : "Upstream dependencies" });
    map.setNode("o-dev", bv ? vsState("battery-insights") : "idle", bv ? "drivelink-battery-insights" : "Called by care-bff", { virtual: bv, sub: bv ? "A virtual service answers" : "Not built yet" });
    for (const id of ["osvc-oext", "osvc-odev"]) map.E[id].g.classList.toggle("virtual", !!virt);
    paintUse(R, virt);
  }
  function laneSub(k, text) { const t = map.G["lane-" + k]?.g.querySelector(".t-lane-sub"); if (t && t.textContent !== text) t.textContent = text; }
  /** Which parts a request of the app or the console can reach with the current routing of the environment. */
  const GROUP_OF = { idn: "auth", veh: "vehicles", chg: "charging", aft: "aftersales", ntf: "alerts" };
  /** A BlazeMeter test that has a Test Data model (the "-tdo" test). */
  const usesTestData = (j) => (CAT()?.bzmTests || []).some((t) => String(t.id) === String(j.kind?.test) && /-tdo\b|Test Data/.test(`${t.name} ${t.description || ""}`));
  /** The line that a request to drivelink-proto travels: the first /v1 route that the gateway sends to it. */
  const protoEdge = () => { const R = routesOf(env()); const id = ["veh", "idn", "chg", "aft", "ntf"].find((x) => R.vg.includes(GROUP_OF[x])); return id ? "gw-" + id : "gw-proto"; };
  function routesOf(e) {
    const gwV = e?.gateway === "virtual", careV = e?.careApi === "virtual";
    const listed = String(e?.groups || "").split(",").map((x) => x.trim()).filter(Boolean);
    const vg = gwV ? (listed.length ? listed : Object.values(GROUP_OF)) : [];
    const careLive = !careV; // care-bff answers /care/api and calls the five services, the CRM and battery-insights
    const svc = {};
    for (const [id, grp] of Object.entries(GROUP_OF)) svc[id] = careLive || !vg.includes(grp);
    if (svc.veh) svc.idn = true; // vehicle-service checks the owner with identity-service
    const dep = { crm: svc.idn || careLive, tsp: svc.veh || svc.chg, dms: svc.aft, bis: careLive };
    const all = vg.length === 5;
    const v1 = !vg.length ? "/v1 → services" : all ? "/v1 → drivelink-proto" : `/v1 → services + proto`;
    return { vg, all, careV, careLive, svc, dep, proto: vg.length > 0, cvs: careV,
      gwLines: careV ? [v1, "/care → care-bff (files)", "/care/api → care-api", "/qe → test data"] : [v1, "/care → care-bff", "/qe → test data", ""] };
  }
  const UP_CALLERS = { crm: "identity-service and care-bff", tsp: "vehicle-service and charging-service", dms: "aftersales-service", bis: "care-bff" };
  function paintUse(R, virt) {
    const sv = virt ? "BlazeMeter SV" : "the simulator";
    const v1Why = (grp) => `The app's ${grp} calls go to the virtual service drivelink-proto.`;
    // A /v1 route that goes to drivelink-proto ends at the chip (pink); the other routes go on to their service.
    const vrows = [];
    for (const [id, grp] of Object.entries(GROUP_OF)) {
      const v = R.vg.includes(grp), y = map.N[id].y + map.N[id].h / 2;
      if (v) vrows.push(y);
      map.setPath("gw-" + id, `M376,${y} H${v ? 394 : 578}`);
      map.E["gw-" + id].to = v ? "proto" : id;
      map.E["gw-" + id].g.classList.toggle("virtual", v);
      map.setUse("gw-" + id, true);
      map.setUse(id, R.svc[id], `${v1Why(grp)}${R.careV ? " The console calls drivelink-care-api." : ""} No front-end request reaches ${SVC_ROWS[id]}.`);
    }
    const callers = { crm: "identity-service and care-bff", tsp: "vehicle-service and charging-service", dms: "aftersales-service", bis: "care-bff" };
    const real = { crm: "the CRM", tsp: "the TSP", dms: "the DMS", bis: "battery-insights-service" };
    map.setUse("bis", R.dep.bis, "care-bff does not answer /care/api in this setup, so nothing calls battery-insights-service.");
    map.setUse("svc-bis", R.dep.bis);
    for (const k of ["crm", "tsp", "dms"]) {
      map.setUse("v-" + k, R.dep[k], `Its callers (${callers[k]}) get no front-end requests in this setup. The virtual service runs, but nothing calls it.`);
      map.setUse("svc-" + k, R.dep[k]);
      // With BlazeMeter SV on the seam, the upstream dependency itself is not called: the virtual service answers.
      if (virt) map.setUse(k, false, k === "bis" ? "It is not built yet. A BlazeMeter virtual service answers in its place." : `${real[k]} has no test environment, so tests never call it. A BlazeMeter virtual service answers in its place.`);
      else map.setUse(k, R.dep[k], `Its callers (${callers[k]}) get no front-end requests in this setup.`);
      map.setUse("vs-" + k, false);
    }
    map.setUse("partners", !virt && (R.dep.crm || R.dep.tsp || R.dep.dms));
    map.setUse("seam-deps", Object.values(R.dep).some(Boolean));
    map.G["seam-deps"].g.classList.toggle("g-sv", !!virt); // pink only when BlazeMeter SV answers on the seam
    map.G["seam-deps"].g.classList.toggle("no-tab", !virt);
    map.setUse("proto", R.proto, "The gateway sends /v1 to the services. Select Admin console → Virtual services to use it.");
    map.setUse("cvs", R.cvs, "The gateway sends /care/api to care-bff. Select Admin console → Virtual services to use it.");
    map.setUse("gw-proto", R.proto); map.setUse("gw-cvs", R.cvs);
    map.setUse("seam-api", R.proto || R.cvs);
    // The API seam is drawn only where the gateway routes to a virtual service.
    for (const [id, on] of [["cvs", R.cvs], ["gw-cvs", R.cvs], ["proto", R.proto], ["gw-proto", false], ["seam-api", false]]) map.setShown(id, on);
    if (vrows.length) { const y0 = Math.max(148, Math.min(...vrows) - 22), y1 = Math.max(Math.max(...vrows) + 14, y0 + 42); map.setBox("proto", y0, y1 - y0); }
    map.collapse(!(R.proto || R.cvs)); // no gap where the API seam is not drawn
    // layers view
    const ext = R.dep.crm || R.dep.tsp || R.dep.dms;
    map.setUse("o-ext", ext, `No front-end request reaches the services that call the partners. ${sv} is not called.`);
    map.setUse("osvc-oext", ext);
    map.setUse("o-dev", R.dep.bis, "care-bff does not answer /care/api in this setup, so nothing calls battery-insights.");
    map.setUse("osvc-odev", R.dep.bis);
    map.setUse("lane-deps", ext || R.dep.bis);
    map.setUse("sv-l", ext || R.dep.bis);
    map.setUse("sv-gw", R.proto || R.cvs);
    const busy = Object.values(R.svc).filter(Boolean).length;
    if (R.proto || R.cvs) {
      const to = [R.proto && (R.all ? "/v1" : "/v1 " + R.vg.join(", ")), R.cvs && "/care/api"].filter(Boolean).join(" and ");
      map.setNode("o-gw", map.N["o-gw"].g.classList.contains("st-ok") ? "ok" : "warn", `${to} → BlazeMeter SV`, { virtual: true });
    }
    if (busy < 5) map.N["o-svc"].liveEl.textContent = busy ? `${busy} of 5 back-end services get requests` : "Only care-bff (files) and test data in use";
  }


    /* ===== Show texts (moved from app.js) ===== */
  const SHOWS = {
    perf: { label: "Perfecto", text: "Perfecto · The UI changes and tests break. Plain-language AI tests run the DriveLink app on real devices and the Care Console in browsers, and keep passing after a redesign.",
      arch: ["perfecto", "app", "con", "clients"], layers: ["perf", "l-app", "l-con", "lane-front"] },
    bzm: { label: "Performance", text: "BlazeMeter performance · Will it hold at peak? Load tests play real customer journeys through the gateway, from the cloud or inside the network. API Monitoring checks the API on every push.",
      arch: ["load", "gw"], layers: ["bzm", "o-gw", "lane-entry"] },
    td: { label: "Test Data", text: "BlazeMeter Test Data · There is no good test data. Before each test run, BlazeMeter Test Data publishes a fresh, synthetic data pack through the gateway (/qe). test-data-service writes the linked records through the API of each owner service and into the partner stand-ins. The test uses the IDs of its own pack, and the pack is removed after the test.",
      arch: ["tdm", "services", "bus", "store", ...Object.keys(SVC_ROWS)], layers: ["td", "o-svc", "o-data", "lane-svc", "lane-data"] },
    sv: { label: "Service Virtualization", text: "BlazeMeter Service Virtualization · A dependency is missing. A virtual service answers in its place: a partner with no test environment, a team that is late, or the whole back end.",
      arch: ["v-crm", "v-tsp", "v-dms", "bis", "proto", "cvs", "seam-deps", "seam-api"], layers: ["sv", "o-ext", "o-dev", "lane-deps"] },
  };

    /* ===== Show parts (moved from app.js) ===== */
  /** DriveLink: the parts that one Show uses with the current routing. The animation lights more parts as it passes. */
  /** The parts of one Show. Without BlazeMeter SV on the upstream dependencies seam, the upstream dependencies take the place of the
      seam chips (they are not drawn). */
  function showIds(k) {
    const ids = showIds0(k) || [], virt = env()?.upstreams === "virtual";
    return virt || OV() ? ids : [...new Set(ids.map((id) => (/^v-(crm|tsp|dms|bis)$/.test(id) ? id.slice(2) : id === "seam-deps" ? "partners" : id)))];
  }
  function showIds0(k) {
    const R = routesOf(env()), ng = isNoGw(), lay = OV();
    const svcIn = Object.keys(R.svc).filter((id) => R.svc[id]);
    const depIn = Object.keys(R.dep).filter((id) => R.dep[id]);
    const ext = R.dep.crm || R.dep.tsp || R.dep.dms;
    const vApi = R.proto || R.cvs;
    const groups = ext ? ["seam-deps"] : [];
    if (lay) {
      if (ng) return { perf: ["perf", "lane-front", "l-app", "l-con", "o-gw"], bzm: [], td: [], sv: ["sv", "lane-entry", "o-gw", "l-app", "l-con"] }[k];
      return {
        perf: ["perf", "lane-front", "l-app", "l-con", "o-gw", ...(R.vg.includes("vehicles") ? [] : ["o-svc", ...(R.dep.tsp ? ["o-ext"] : [])])],
        bzm: ["bzm", "lane-entry", "o-gw", ...(R.all ? [] : ["o-svc"])],
        td: ["td", "lane-svc", "lane-data", "o-svc", "o-data", ...(ext ? ["o-ext"] : []), ...(R.dep.bis ? ["o-dev"] : [])],
        sv: ["sv", ...(vApi ? ["lane-entry", "o-gw", ...(R.proto ? ["l-app"] : []), ...(R.cvs ? ["l-con"] : [])] : []),
          ...(ext || R.dep.bis ? ["lane-deps", "o-svc", ...(ext ? ["o-ext"] : []), ...(R.dep.bis ? ["o-dev"] : [])] : [])],
      }[k];
    }
    if (ng) return { perf: ["perfecto", "clients", "app", "con", "seam-api", "proto", "cvs"], bzm: [], td: [], sv: ["seam-api", "proto", "cvs", "app", "con"] }[k];
    const vehPath = R.vg.includes("vehicles") ? ["proto", "seam-api"] : ["veh", "services", ...(R.dep.tsp ? ["v-tsp", "seam-deps"] : [])];
    return {
      perf: ["perfecto", "clients", "app", "con", "gw", ...vehPath, ...(R.cvs ? ["cvs", "seam-api"] : ["bff", "services"])],
      bzm: ["loadg", "load", "gw", ...(R.proto ? ["proto", "seam-api"] : []), ...(R.all ? [] : ["services", ...svcIn.filter((id) => !R.vg.includes(GROUP_OF[id]))])],
      // Not "gw": the packs reach the services through test-data-service (the bracket), not through the /v1 routes.
      // test-data-service seeds the TSP, the CRM and the DMS; battery-insights has no test data.
      td: ["loadg", "tdsrc", "load", "tdm", "services", "bus", "store", ...svcIn, ...depIn.filter((d) => d !== "bis").map((d) => "v-" + d), ...(depIn.some((d) => d !== "bis") ? ["seam-deps"] : [])],
      sv: [...(vApi ? ["seam-api", "gw", ...(R.proto ? ["proto", "app"] : []), ...(R.cvs ? ["cvs", "con"] : [])] : []), ...depIn.map((d) => (d === "bis" ? "bis" : "v-" + d)), ...(R.dep.bis ? ["services"] : []), ...groups],
    }[k];
  }

    /* ===== seams (moved from app.js) ===== */
  /* ---------- virtual service switches: one for each part of the system that a BlazeMeter virtual service can replace ---------- */
  // The words are those of the diagram. A QA engineer chooses what the tests talk to: the real part, or a virtual service.
  const SEAMS = [
    { k: "gateway", title: "Mobile API", what: "What the DriveLink app talks to.",
      why: "Switch it to virtual to test the app before the back end is ready, or without the back end.",
      opts: [{ v: "services", name: "Real", desc: "The DriveLink services answer." },
        { v: "virtual", name: "Virtual", desc: "drivelink-proto answers, made from the API contract.", vs: ["proto"] }] },
    { k: "careApi", title: "Care API", what: "What the Care Console talks to.",
      why: "Switch it to virtual to test the console without its back end.",
      opts: [{ v: "services", name: "Real", desc: "care-bff and the services behind it answer." },
        { v: "virtual", name: "Virtual", desc: "drivelink-care-api answers.", vs: ["care-api"] }] },
    { k: "upstreams", title: "Upstream dependencies", what: "The CRM, the TSP and the DMS: systems of other companies that the services call.",
      why: "They have no test environment. Switch them to virtual to control their answers: errors, slow answers, edge cases.",
      opts: [{ v: "local", name: "Built-in stand-in", desc: "Simple fixed answers from a container in this environment." },
        { v: "virtual", name: "Virtual", desc: "drivelink-crm, drivelink-tsp and drivelink-dms answer.", vs: ["crm", "tsp", "dms"] }] },
    { k: "batteryInsights", title: "battery-insights-service", what: "A DriveLink service that is not built yet. care-bff calls it.",
      why: "Switch it to virtual to test the battery features before the Vehicle Data team ships the service.",
      opts: [{ v: "local", name: "Built-in stand-in", desc: "Simple fixed answers from a container in this environment." },
        { v: "virtual", name: "Virtual", desc: "drivelink-battery-insights answers.", vs: ["battery-insights"] }] },
  ];
  const seamName = (k, v) => SEAMS.find((s) => s.k === k).opts.find((o) => o.v === v)?.name || v;
  /** The switch cards of one app, with one Apply bar. cfg: id, seams, now(), enabled() -> "" or the reason, busy(), apply(draft, lines). */

    /* ===== switches, tests, parts (moved from app.js) ===== */
  var SW = makeSwitches({ // var: selectDemo() and selectEnv() can run before this line
    id: "dl-switches", seams: SEAMS, now: seamNow,
    enabled: () => (isNoGw() ? "The no-gateway setup always uses the two virtual services. Select a test environment to change its choices." : !env() ? "This environment is not set up yet." : ""),
    busy: () => runningJob((j) => j.kind?.env === envName() && j.kind?.type === "env"),
    apply: (d, lines) => act("env.modes", { env: envName(), ...d }, { confirm: [`Apply ${lines.length === 1 ? "this change" : "these changes"} to ${envName()}?`, `${lines.join(" ")} Only the parts that change restart. This takes one to three minutes.`, "Apply"] }),
  });
  const TESTS = [
    { group: "BlazeMeter", c: "var(--bzm)", rows: [
      { id: "apimon", type: "apimon", title: "API Monitoring", desc: "Checks the mobile API from BlazeMeter. Bucket “DriveLink”." },
      { id: "load", type: "load", title: "Load test", desc: "Real customer journeys from BlazeMeter engines, with the configured load. About 5 minutes.", sel: "load" }] },
    { group: "Perfecto", c: "var(--perf)", rows: [
      { id: "perf", type: "perfecto", title: "AI test on a real device", desc: "An Autonomous Testing suite runs the DriveLink app on a real Android device.", sel: "suite" },
      { id: "web", type: "web", title: "Care Console web flow", desc: "Playwright: an agent signs in, finds Alex Rivera and opens the Customer 360, on classic and on next.", sel: "web" }] },
    { group: "Test data", c: "var(--td)", rows: [
      { id: "pack", type: "pack", title: "Make a data pack", desc: "Fresh, consistent records in every service, made through the owner teams' APIs.", sel: "pack", btn: "Make" }] },
    { group: "On this machine", c: "var(--svc)", rows: [
      { id: "api", type: "api", title: "API tests", desc: "pytest through the gateway, with fresh data packs." },
      { id: "conf", type: "conformance", title: "Contract checks", desc: "The virtual services still match the real contracts.", btns: [["conf-partners", "Partners"], ["conf-internal", "Internal"]] }] },
    { group: "GitHub Actions", c: "var(--ink)", rows: [
      { id: "pipe", type: "pipeline", title: "Full pipeline", desc: "API Monitoring, then Perfecto and BlazeMeter in parallel. About 10 minutes." }] },
  ];
  const PART_INFO = {
    "care-bff": ["The back end of the Care Console", "6 internal APIs and the CRM"],
    "vehicle-service": ["Cars and remote commands", "identity-service and the TSP"],
    "care-console": ["Care Console 2.0 behind the gateway", "The Care API"],
  };


    /* ===== virtual services in use (moved from app.js) ===== */
  /** The parts that a BlazeMeter virtual service replaces in an environment, for the app on show (in the words of the diagram). */
  function virtualInUse(e) {
    if (e.part === "no-gateway") return ["Mobile API", "Care API"];
    const R = routesOf(e);
    return [R.proto && (R.all ? "Mobile API" : "Mobile API (some calls)"), R.cvs && "Care API", e.upstreams === "virtual" && "Upstream dependencies",
      (e.batteryInsights || e.upstreams) === "virtual" && "battery-insights-service"].filter(Boolean);
  }

    /* ===== what runs (moved from app.js) ===== */
  /** What runs in an environment: the containers on this machine, by role, and the virtual services in BlazeMeter that its routing uses. */
  const RUN_GROUPS = [
    { k: "in", title: "API gateway", note: "Every call enters here", svcs: ["gateway"] },
    { k: "dl", title: "DriveLink services", note: "The back ends of the app and the console", svcs: ["care-bff", "care-console-next", "identity-service", "vehicle-service", "charging-service", "aftersales-service", "notification-service", "test-data-service"] },
    { k: "sim", title: "Built-in stand-in", note: "Simple fixed answers for the upstream dependencies and battery-insights-service", svcs: ["upstream-sim"] },
    { k: "data", title: "Data and events", note: "Shared by both apps", svcs: ["postgres", "mongo", "redis", "kafka"] },
  ];

    /* ===== tests page (moved from app.js) ===== */
  /* ---------- tests page ---------- */
  function buildTests() {
    const c = CAT();
    const sel = {
      load: `<select id="sel-load" aria-label="BlazeMeter test">${c.bzmTests.map((t) => `<option value="${t.id}">${esc(t.description)}</option>`).join("")}</select>`,
      suite: `<select id="sel-suite" aria-label="Autonomous Testing suite">${c.patSuites.map((s) => `<option value="${s.id}">${s.id} · ${esc(s.name)}</option>`).join("")}</select>`,
      web: `<select id="sel-web" aria-label="Browser">${webTargets().map((o) => `<option value="${o.value}">${esc(o.label)}</option>`).join("")}</select>`,
      pack: `<select id="sel-pack" aria-label="Data pack template">${c.packTemplates.map((t) => `<option>${esc(t)}</option>`).join("")}</select>`,
    };
    $("#b-tests").innerHTML = TESTS.map((g) => `<section class="panel flush tgroup">
      <div class="tgroup-head" style="--c:${g.c}"><i></i><h2>${esc(g.group)}</h2></div>
      ${g.rows.map((t) => `<div class="trow" id="t-${t.id}" data-type="${t.type}">
        <div><b>${esc(t.title)}</b><span class="desc">${esc(t.desc)}</span>${t.sel ? `<div class="opts">${sel[t.sel]}</div>` : ""}<span class="why" hidden></span><div class="tlinks" id="tl-${t.id}"></div></div>
        <div class="t-side"><button class="last" type="button" hidden></button>
          ${(t.btns || [[t.id, t.btn || "Run"]]).map(([id, label]) => `<button class="btn sm" type="button" data-run="${id}" data-label="${esc(label)}">${esc(label)}</button>`).join("")}</div>
      </div>`).join("")}
    </section>`).join("");
    if (isNoGw()) $("#sel-load").value = "15970009";
    $$("#b-tests [data-run]").forEach((b) => b.addEventListener("click", () => runTest(b.dataset.run)));
    $$("#b-tests .last").forEach((b) => b.addEventListener("click", () => { if (b.dataset.job) openJob(b.dataset.job); }));
    $("#sel-load")?.addEventListener("change", () => { renderTestLinks(); updateTests(); });
    $("#sel-web")?.addEventListener("change", () => updateTests());
    renderTestLinks();
    loadReports();
  }


    /* ===== tests, virtual services and parts pages (moved from app.js) ===== */
  function jobLinks(type) {
    const j = (ST()?.jobs || []).find((x) => x.kind?.type === type && (x.links || []).length);
    if (!j) return "";
    return j.links.filter((u) => !/trycloudflare/.test(u)).slice(-2).map((u) => extLink(
      /perfectomobile/.test(u) ? "Last Perfecto report" : /github\.com/.test(u) ? "Last workflow run" : /blazemeter/.test(u) ? "Last report" : "Last run", u)).join("");
  }
  function renderTestLinks() {
    if (!CAT() || ctx.current() !== "drivelink") return;
    const L = CAT().reportLinks || {}, bzm = REPORTS()?.bzm || {}, api = REPORTS()?.apimon || {};
    const set = (id, html) => { const el = $("#tl-" + id); if (el && el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; } };
    // API Monitoring: both buckets, each test with its last result.
    set("apimon", (CAT().apimon || []).map((b) => `<div class="tl-line"><span class="tl-k">${esc(b.name)}</span>${extLink("Bucket", b.url)}${b.tests.map((t) => `<span class="tl-item">${extLink(t.name, t.url)}${resChip(api[t.id])}</span>`).join("")}</div>`).join("")
      + (CAT().apimon?.[1] ? `<small class="tl-note">“${esc(CAT().apimon[1].name)}” checks ${esc(CAT().apimon[1].checks.toLowerCase())} on a schedule in BlazeMeter. Run starts only “${esc(CAT().apimon[0].name)}”.</small>` : ""));
    // Load test: the selected test, its last report, and the project.
    const id = $("#sel-load")?.value, t = CAT().bzmTests.find((x) => String(x.id) === String(id)), r = bzm[String(id)];
    set("load", `<div class="tl-line">${t ? extLink("Open the test", t.url) : ""}${r ? `<span class="tl-item">${extLink("Last report", r.url)}${resChip(r)}</span>` : ""}${extLink("All BlazeMeter tests", CAT().links?.blazemeter)}</div>`);
    // Perfecto AI: the app in Autonomous Testing, Smart Reporting, the workflow, and the report of the last run started here.
    set("perf", `<div class="tl-line">${extLink("Autonomous Testing", L.autonomous)}${extLink("Smart Reporting", L.perfectoReporting)}${extLink("“Run tests” workflow", L.workflows?.perfecto)}${jobLinks("perfecto")}</div>`);
    // Test data: the BlazeMeter test that has a Test Data model, with its last report.
    const td = bzm["16078836"];
    set("pack", `<div class="tl-line"><span class="tl-k">With BlazeMeter Test Data</span>${extLink("drivelink-gateway-journey-tdo", L.tdoTest)}${td ? `<span class="tl-item">${extLink("Last report", td.url)}${resChip(td)}</span>` : ""}</div>`);
    // Pipeline: the workflows and the last run.
    set("pipe", `<div class="tl-line">${extLink("Continuous testing workflow", L.workflows?.pipeline)}${extLink("BlazeMeter tests workflow", L.workflows?.blazemeter)}${jobLinks("pipeline")}</div>`);
  }
  function updateTests() {
    const t = ST().tools, e = env();
    const up = !isNoGw() && e && e.running > 0 && e.health === 200;
    $("#tests-lead").textContent = isNoGw() ? "Run a test against the virtual services of the no-gateway setup. A test that uses devices, engines or the pipeline asks first."
      : `Run a test against ${envName()}. A test that uses devices, engines or the pipeline asks first.`;
    const envWhy = isNoGw() ? "Needs a full environment with the gateway." : "Start the environment first.";
    // The gate of "env run": a test that relies on a virtual service that is not running cannot start (bin/vs_gate.py).
    const confWhy = { "conf-partners": gate("conformance-partners"), "conf-internal": gate("conformance-internal") };
    const why = { apimon: t.apiMonitoring ? "" : "Needs api-testing-trigger-url.txt and api-testing-token.txt.",
      load: t.blazemeter ? gate("bzm", { test: $("#sel-load")?.value }) : "Needs api-key.json.", perf: t.patLocal || t.github ? gate("pat") : "Needs pat-api-token.txt or a signed-in gh.",
      pack: up ? "" : envWhy, api: up ? gate("api", {}, e?.demos?.drivelink?.vs) : envWhy,
      web: !up ? envWhy : $("#sel-web")?.value === "perfecto" && !e?.tunnel?.running ? "A Perfecto browser needs the public URL. Open it first." : gate("care-web", { target: $("#sel-web")?.value }, e?.demos?.drivelink?.vs),
      conf: [["Partners", confWhy["conf-partners"]], ["Internal", confWhy["conf-internal"]]].filter((x) => x[1]).map((x) => `${x[0]}: ${x[1]}`).join(" "),
      pipe: t.github ? "" : "Needs a signed-in gh." };
    for (const g of TESTS) for (const r of g.rows) {
      const row = $("#t-" + r.id); if (!row) continue;
      const running = runningJob((j) => j.kind?.type === r.type);
      const last = (ST().jobs || []).find((j) => j.kind?.type === r.type);
      const w = $(".why", row); w.textContent = why[r.id]; w.hidden = !why[r.id];
      $$("[data-run]", row).forEach((b) => { b.disabled = !!(r.btns ? confWhy[b.dataset.run] : why[r.id]) || !!running; b.textContent = running ? "Running…" : b.dataset.label; });
      const l = $(".last", row);
      l.hidden = !last;
      if (last) { l.dataset.job = last.id; l.className = "last " + last.status; l.innerHTML = `<i></i>${last.status === "running" ? "Running · " + dur(last) : `${last.status[0].toUpperCase() + last.status.slice(1)} · ${ago(last.ended || last.started)} ago`}`; }
    }
    if (Date.now() - ctx.reportsAt() > 120000) loadReports();
    renderTestLinks();
    if ($("#t-perf")) $("#t-perf .desc").textContent = t.patLocal ? "An Autonomous Testing suite runs the DriveLink app on a real Android device. It starts from this machine." : "An Autonomous Testing suite runs the DriveLink app on a real Android device. It starts through GitHub Actions.";
  }
  function runTest(kind) {
    if (kind === "apimon") return act("apimon.run");
    if (kind === "api") return act("test.api", { env: envName() });
    if (kind === "pack") return act("env.pack", { env: envName(), template: $("#sel-pack").value });
    if (kind === "load") {
      const id = +$("#sel-load").value, t = CAT().bzmTests.find((x) => x.id === id);
      return act("bzm.run", { test: id }, { confirm: [`Run ${t.name} in BlazeMeter?`, `${t.description}. The test uses BlazeMeter engines and its configured load, and it takes about 5 minutes with engine start. ${t.entry === "tun" ? "It needs the public URL to be open." : ""}`, "Run load test"] });
    }
    if (kind === "perf") {
      const id = +$("#sel-suite").value;
      return act("pat.run", { suite: id }, { confirm: [`Run suite ${id} on a Perfecto device?`, `The Autonomous Testing suite runs on a real Android device in the Perfecto cloud and uses device time. ${ST().tools.patLocal ? "" : "It starts through the GitHub workflow “Run tests”. "}The app calls the public URL, so it must be open.`, "Run on a device"] });
    }
    if (kind === "web") {
      const target = $("#sel-web").value;
      if (target !== "perfecto") return act("test.web", { env: envName(), target });
      return act("test.web", { env: envName(), target }, { confirm: ["Run the Care Console web flow on Perfecto?", "Playwright opens Chrome on Windows 11 in the Perfecto cloud and runs the flow on classic and on next, through the public URL. It uses Perfecto browser time, about 2 to 4 minutes.", "Run on Perfecto"] });
    }
    if (kind === "pipe") return act("pipeline.run", {}, { confirm: ["Run the full pipeline?", "GitHub Actions runs API Monitoring, then a Perfecto AI suite on a real device and a BlazeMeter load test in parallel. It takes about 10 minutes and uses device time and BlazeMeter engines.", "Run pipeline"] });
    if (kind === "conf-partners") return act("test.conformance", { which: "partners" });
    if (kind === "conf-internal") return act("test.conformance", { which: "internal" });
  }

  /* ---------- virtual services page ---------- */
  /** Virtual services page: the switches of this environment, then every virtual service in BlazeMeter. */
  const VS_GROUP = { "Mobile API": "Mobile API", "Care API": "Care API", Partners: "Upstream dependencies", "Internal APIs": "DriveLink services (not built yet, or for One service alone)" };
  function buildVS() {
    const c = CAT();
    $("#b-virtual-services").innerHTML = `<div class="sw-head"><h2>In <span class="mono">${esc(isNoGw() ? "no-gateway" : envName())}</span>, your tests talk to…</h2><p class="sub">One card for each part of the system that a virtual service can replace. Choose Real or Virtual, then select Apply.</p></div>
      ${isNoGw() ? `<section class="panel"><p class="sub">${esc(SW_NOGW)}</p></section>` : SW.html()}
      <section class="panel flush">
      <div class="toolbar"><div><h2>All virtual services in BlazeMeter</h2><small id="vs-age"></small></div><button class="btn sm" id="vs-refresh" type="button">Refresh</button></div>
      <div class="tbl-wrap"><table class="tbl">
        <thead><tr><th>Virtual service</th><th>Stands in for</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead>
        <tbody>${Object.keys(VS_GROUP).map((grp) => `<tr class="grp"><td colspan="4">${esc(VS_GROUP[grp])}</td></tr>` + c.virtualServices.filter((v) => v.group === grp).map((v) => `
          <tr id="vs-${v.key}" data-node="${v.node}"><td class="name">${esc(v.name)}</td><td class="for">${esc(v.for)}</td><td><span class="state" id="vsd-${v.key}"></span></td>
          <td class="acts"><button class="btn sm" type="button" data-vs="start" data-key="${v.key}">Start</button><button class="btn sm" type="button" data-vs="stop" data-key="${v.key}">Stop</button><button class="btn sm" type="button" data-vs="reset" data-key="${v.key}">Reset</button></td></tr>`).join("")).join("")}</tbody>
      </table></div></section>
      <p class="note">A running virtual service uses the BlazeMeter Service Virtualization allowance. Stop the ones that no environment uses.</p>`;
    SW.wire();
    $("#vs-refresh").onclick = () => loadVS(true);
    $$("#b-virtual-services [data-vs]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.key, op = b.dataset.vs, name = c.virtualServices.find((v) => v.key === k).name;
      const conf = op === "stop" ? [`Stop ${name}?`, "Tests and environments that use this virtual service get errors until it runs again. Its data stays.", "Stop"]
        : op === "reset" ? [`Reset ${name}?`, "Its stored records go back to the baseline records. Records that data packs made are lost.", "Reset"] : null;
      act("vs." + op, { vs: k }, conf ? { confirm: conf } : {});
    }));
  }
  const SW_NOGW = "The no-gateway setup always uses two virtual services: the DriveLink app calls drivelink-proto and the Care Console calls drivelink-care-api directly. Select a test environment to choose for each part.";
  function updateVS() {
    SW.update();
    const ageS = VS().at ? Math.round(Date.now() / 1000 - VS().at) : null;
    $("#vs-age").textContent = VS().error ? VS().error : ageS == null ? "Reading the status from BlazeMeter…" : `${vsRunning()} of ${CAT().virtualServices.length} running · status read ${ageS < 5 ? "now" : ageS + " s ago"}`;
    for (const v of CAT().virtualServices) {
      const s = vsOf(v.key);
      const busy = runningJob((j) => j.kind?.type === "vs" && j.kind?.node === v.node);
      const d = $("#vsd-" + v.key);
      if (d) { d.className = "state " + (busy ? "warn busy" : s === "RUNNING" ? "sv" : ""); d.textContent = busy ? "Working…" : s === "RUNNING" ? "Running" : s === "…" ? "…" : s === "NOT_DEPLOYED" ? "Not deployed" : s.charAt(0) + s.slice(1).toLowerCase(); }
      $$(`#vs-${v.key} [data-vs]`).forEach((b) => {
        const op = b.dataset.vs;
        b.hidden = s === "…" || s === "UNKNOWN" || (op === "start" && s === "RUNNING") || (op !== "start" && s !== "RUNNING");
        b.disabled = !!busy;
      });
    }
  }

  /* ---------- isolated parts page ---------- */
  function buildParts() {
    const parts = CAT().parts.filter((p) => p.part !== "no-gateway");
    $("#b-parts").innerHTML = `<section class="panel flush"><div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Service</th><th>Virtual services answer for</th><th>Port</th><th>Status</th><th><span class="sr">Actions</span></th></tr></thead>
      <tbody>${parts.map((p) => `<tr id="part-${p.part}"><td><span class="name">${esc(p.part)}</span><br><small class="for">${esc(PART_INFO[p.part]?.[0] || "")}</small></td>
        <td class="for">${esc(PART_INFO[p.part]?.[1] || "")}</td><td class="name">:${p.port}</td><td><span class="state" id="parts-${p.part}"></span></td>
        <td class="acts"><button class="btn sm" type="button" data-part="up" data-p="${p.part}">Start</button><button class="btn sm" type="button" data-part="down" data-p="${p.part}">Stop</button>${["care-bff", "vehicle-service"].includes(p.part) ? `<button class="btn sm" type="button" data-part="test" data-p="${p.part}">Run tests</button>` : ""}<a class="btn sm" href="http://localhost:${p.port}${p.part === "care-console" ? "/care/next/" : "/"}" target="_blank" rel="noopener">Open</a></td></tr>`).join("")}</tbody>
    </table></div></section>
    <p class="note">The no-gateway setup, where the two front ends call virtual services directly, is in the list on the Test environments page.</p>`;
    $$("#b-parts [data-part]").forEach((b) => b.addEventListener("click", () => {
      const p = b.dataset.p, op = b.dataset.part;
      if (op === "up") act("part.up", { part: p });
      else if (op === "down") act("part.down", { part: p }, { confirm: [`Stop ${p}?`, "The containers of this isolated part stop.", "Stop"] });
      else act("test.part", { part: p });
    }));
  }
  function updateParts() {
    for (const p of CAT().parts) {
      const lab = $("#parts-" + p.part); if (!lab) continue;
      const pe = part(p.part), on = pe && pe.running > 0;
      const busy = runningJob((j) => j.kind?.part === p.part);
      lab.className = "state " + (busy ? "warn busy" : on ? "ok" : "");
      lab.textContent = busy ? "Working…" : on ? `Running · ${pe.running}` : "Stopped";
      const why = gate(`part-${p.part}`);  // the tests of the part need the virtual services that it calls
      $$(`#part-${p.part} [data-part]`).forEach((b) => {
        const op = b.dataset.part; b.hidden = (op === "up" && on) || (op !== "up" && !on);
        b.disabled = !!busy || (op === "test" && !!why); b.title = op === "test" ? why : "";
      });
      const a = $(`#part-${p.part} a`); if (a) a.hidden = !on;
    }
  }


    /* ===== node texts (moved from app.js) ===== */
  /* ---------- node selection ---------- */
  const INFO = {
    app: "DriveLink app · Mobile Apps team. The Android app for car owners: status, unlock, charging, service bookings.",
    con: "Care Console · Customer Care team. The web app for care agents: Customer 360, remote commands, cases. Classic and 2.0.",
    load: "BlazeMeter load engines · virtual users that play real customer journeys, from the cloud through the public URL or from a private location inside the network. In the test with Test Data, each virtual user signs in with the user of its own data pack.",
    gw: "API gateway (Kong) · API Platform team. The only way in: /v1 for the app, /care for the console, /qe for test data.",
    cvs: "drivelink-care-api · on the API seam between the gateway and care-bff. The BlazeMeter virtual service of the Care API (/care/api), for the Care Console.",
    proto: "drivelink-proto · on the API seam between the gateway and the services. The BlazeMeter virtual service of the whole mobile API /v1, made from the API contract.",
    bff: "care-bff · Customer Care team. The back end of both consoles. It calls 6 internal APIs and the CRM.",
    idn: "identity-service · Identity team. Customers, sign-in and tokens. It calls the CRM.",
    veh: "vehicle-service · Connected Vehicle team. Cars and remote commands. It calls the TSP.",
    chg: "charging-service · Energy team. Charge settings. It calls the TSP.",
    aft: "aftersales-service · Aftersales team. Dealers and bookings. It calls the DMS over SOAP.",
    ntf: "notification-service · Notifications team. Alerts to customers, from Kafka events.",
    tdm: "test-data-service · Quality Engineering. It receives each data pack through /qe and writes the linked records through the API of each owner service (the purple bracket) and into the partner stand-ins. After the test, it removes them.",
    tdsrc: "BlazeMeter Test Data · part of the BlazeMeter test drivelink-gateway-journey-tdo. Before the run, its orchestration calls /qe through the gateway once for each virtual user; test-data-service makes the pack and returns the manifest. BlazeMeter writes the rows (packCustomers.csv) and each virtual user signs in with its own pack. After the run, it deletes the packs. Select Show → Test Data to see the steps.",
    bus: "Kafka event bus · Platform team. Vehicle, command, customer, aftersales and energy events.",
    store: "Databases · Platform team. Postgres, MongoDB and Redis. Each service has its own database.",
    crm: "CRM · a sales SaaS company. identity-service and care-bff call it. It has no test environment.",
    tsp: "TSP · the telematics vendor that talks to the cars. vehicle-service and charging-service call it. It has no test environment.",
    dms: "DMS · the dealer network, over SOAP. aftersales-service calls it. It has no test environment.",
    bis: "battery-insights-service · Vehicle Data team. A DriveLink service that is not built yet: care-bff calls it for battery health. drivelink-battery-insights (BlazeMeter SV) is its only working version.",
    "v-crm": "Upstream dependencies seam · drivelink-crm (BlazeMeter SV) answers here for identity-service and care-bff, in place of the CRM.",
    "v-tsp": "Upstream dependencies seam · drivelink-tsp (BlazeMeter SV) answers here for vehicle-service and charging-service, in place of the TSP.",
    "v-dms": "Upstream dependencies seam · drivelink-dms (BlazeMeter SV) answers SOAP calls here for aftersales-service, in place of the DMS.",
    "l-app": "DriveLink app · Mobile Apps team. The Android app for car owners.",
    "l-con": "Care Console · Customer Care team. The web app for care agents.",
    "o-gw": "API gateway · API Platform team. The only way in: /v1 for the app, /care for the console, /qe for test data.",
    "o-svc": "7 services, one team each. Each team owns its service and its database. The services call each other over HTTP and send Kafka events.",
    "o-data": "Databases and events · Platform team. Postgres, MongoDB, Redis and the Kafka event bus.",
    "o-ext": "Upstream dependencies · TSP, CRM and DMS belong to other companies. None of them has a test environment that a DriveLink test can use.",
    "o-dev": "battery-insights-service · Vehicle Data team. Not built yet: only its contract exists.",
    "s-asv": "Virtual services on the API seam · drivelink-proto answers the app's /v1 calls and drivelink-care-api answers the console's /care/api calls, when the gateway routes to them. Select Detailed to see each one.",
    "s-svc": "DriveLink services · 7 services, one team each: care-bff, identity, vehicle, charging, aftersales, notification and test-data-service. Select Detailed to see each service and its team.",
    "s-psv": "BlazeMeter virtual services · they answer in place of the CRM, the TSP, the DMS and battery-insights when they are switched on in Admin console → Virtual services. Otherwise the services call the upstream dependencies directly.",
    "s-ext": "Upstream dependencies · the CRM, the TSP and the DMS belong to other companies; battery-insights is not built yet. DriveLink does not control them, and none of them has a test environment.",
    perfecto: "Perfecto · outside the clients. Plain-language AI tests run the DriveLink app on real devices and the Care Console in browsers, and keep passing after a redesign.",
    "s-perf": "Perfecto · outside the clients. Plain-language AI tests run the DriveLink app on real devices and the Care Console in browsers.",
    "s-cli": "Clients · the DriveLink app (Android, for car owners) and the Care Console (web, for care agents). Perfecto tests them from outside.",
    "s-bzm": "BlazeMeter · load tests play real customer journeys through the gateway. BlazeMeter Test Data makes a fresh data pack for each virtual user before the run and deletes it after.",
    "s-gw": "API gateway (Kong) · API Platform team. The only way in for the app, the console, the load tests and the test data.",
    "s-data": "Data and events · Platform team. Postgres, MongoDB, Redis and the Kafka event bus.",
    perf: SHOWS.perf.text, bzm: SHOWS.bzm.text, td: SHOWS.td.text, sv: SHOWS.sv.text,
  };

    /* ===== animations (moved from app.js) ===== */
  const SVC_IDS = Object.keys(SVC_ROWS);
  const ANIM = {
    env: async (tk, j) => {
      if (j.kind.seams) {
        if (OV()) await map.chain(tk, [["lapp-ogw", "lcon-ogw"], "ogw-osvc", [{ e: "osvc-oext", c: "sv" }, { e: "osvc-odev", c: "sv" }]]);
        else await map.chain(tk, [["app-gw", "con-gw"], [{ e: protoEdge(), c: "sv" }, { e: "gw-cvs", c: "sv" }, { e: "svc-tsp", c: "sv" }, { e: "svc-crm", c: "sv" }, { e: "svc-dms", c: "sv" }, { e: "svc-bis", c: "sv" }]]);
        await sleep(500); return;
      }
      const ids = OV() ? ["o-data", "o-svc", "o-gw", "l-con", "l-app"] : ["store", "bus", ...SVC_IDS.slice().reverse(), "gw", "con", "app"];
      for (const id of ids) { if (!map.running(tk)) return; map.pulse(id); await sleep(OV() ? 420 : 200); }
      await sleep(700);
    },
    tunnel: async (tk) => {
      if (OV()) await map.chain(tk, ["lapp-ogw", { e: "bzm-l", c: "bzm" }]);
      else await map.chain(tk, [["app-gw", { e: "load-gw", c: "bzm" }]]);
      await sleep(400);
    },
    pack: async (tk) => {
      if (OV()) await map.chain(tk, [{ e: "td-l", c: "td" }, [{ e: "osvc-odata", c: "bus" }, { e: "osvc-oext", c: "td" }, { e: "osvc-odev", c: "td" }], [{ e: "osvc-odata", rev: true, c: "ok" }, { e: "osvc-oext", rev: true, c: "ok" }]]);
      // BlazeMeter Test Data → gateway (/qe) → test-data-service → each owner service, the partner stand-ins and the data stores.
      else await map.chain(tk, [{ e: "gw-tdm", c: "td" }, { e: "tdm-own", c: "td" }, [{ e: "svc-crm", c: "td" }, { e: "svc-tsp", c: "td" }, { e: "svc-dms", c: "td" }, { e: "svc-bus", c: "bus" }, { e: "svc-store", c: "ok" }]]);
      await sleep(600);
    },
    /** A BlazeMeter test with Test Data, in its real order. say: show each step under the diagram (the Show button). */
    tdo: async (tk, say) => {
      const step = (t) => { if (say) tickInfo(t, 60000); };
      const R = routesOf(env());
      const real = ["veh", "idn", "chg", "aft"].find((x) => !R.vg.includes(GROUP_OF[x]));
      const journey = OV() ? (R.all ? null : "ogw-osvc") : real ? "gw-" + real : protoEdge();
      step("Test Data 1/4 · Before the run, BlazeMeter Test Data calls /qe through the gateway once for each virtual user. test-data-service makes that user's pack: the records go through the API of each owner service and into the partner stand-ins.");
      if (OV()) await map.chain(tk, [{ e: "td-l", c: "td" }, [{ e: "osvc-odata", c: "td" }, { e: "osvc-oext", c: "td" }]]);
      else await map.chain(tk, [{ e: "td-gw", c: "td" }, { e: "gw-tdm", c: "td" }, { e: "tdm-own", c: "td" }, [{ e: "svc-crm", c: "td" }, { e: "svc-tsp", c: "td" }, { e: "svc-dms", c: "td" }, { e: "svc-store", c: "td" }]]);
      if (!map.running(tk)) return;
      step("Test Data 2/4 · The manifest comes back: email, password, PIN and VIN. BlazeMeter writes one row for each virtual user (packCustomers.csv) and gives the rows to the load engines.");
      if (!OV()) await map.chain(tk, [{ e: "gw-tdm", rev: true, c: "td" }, { e: "td-gw", rev: true, c: "td" }, { e: "td-load", c: "td" }]);
      else await sleep(1400);
      if (!map.running(tk)) return;
      step("Test Data 3/4 · Each virtual user signs in with its own pack and plays the customer journey through the gateway. No two users share a record.");
      for (let i = 0; i < 3 && map.running(tk); i++) {
        if (OV()) await map.chain(tk, [{ e: "bzm-l", c: "bzm" }, ...(journey ? [{ e: journey, c: "bzm" }] : [])]);
        else await map.chain(tk, [{ e: "load-gw", c: "bzm" }, { e: journey, c: "bzm" }, { e: journey, rev: true, c: "ok" }, { e: "load-gw", rev: true, c: "ok" }], { speed: 1.4 });
      }
      if (!map.running(tk)) return;
      step("Test Data 4/4 · After the run, BlazeMeter Test Data deletes each pack through /qe: the records go from every service and partner stand-in.");
      if (OV()) await map.chain(tk, [{ e: "td-l", c: "td" }, { e: "osvc-odata", c: "td" }]);
      else await map.chain(tk, [{ e: "td-gw", c: "td" }, { e: "gw-tdm", c: "td" }, { e: "tdm-own", c: "td" }, { e: "td-gw", rev: true, c: "ok" }]);
      await sleep(800);
    },
    api: async (tk) => {
      if (OV()) { await map.chain(tk, ["ogw-osvc", { e: "ogw-osvc", rev: true, c: "ok" }], { speed: 1.5 }); return; }
      const t = pick(["veh", "idn", "chg", "aft", "ntf", "tdm"]);
      const dep = { veh: "svc-tsp", chg: "svc-tsp", idn: "svc-crm", aft: "svc-dms" }[t];
      await map.chain(tk, ["gw-" + t, ...(dep ? [dep, { e: dep, rev: true, c: "sv" }] : []), { e: "gw-" + t, rev: true, c: "ok" }], { speed: 1.5 });
    },
    "part-test": async (tk, j) => {
      if (OV()) await map.chain(tk, [[{ e: "osvc-oext" }, { e: "osvc-odev" }], [{ e: "osvc-oext", rev: true, c: "sv" }, { e: "osvc-odev", rev: true, c: "sv" }]]);
      else { const arcs = j.kind.part === "care-bff" ? ["svc-crm", "svc-bis"] : ["svc-tsp"]; await map.chain(tk, [arcs.map((a) => [a, { e: a, rev: true, c: "sv" }])]); }
      await sleep(500);
    },
    part: async (tk, j) => {
      if (j.kind.part === "no-gateway" && isNoGw()) {
        const [a, b] = OV() ? ["lapp-ogw", "lcon-ogw"] : ["app-proto", "con-cvs"];
        await map.chain(tk, [[{ e: b, c: "sv" }, { e: a, c: "sv" }], [{ e: b, rev: true, c: "ok" }, { e: a, rev: true, c: "ok" }]]);
        await sleep(500); return;
      }
      map.pulse(mapNode(j.kind.part === "care-bff" ? "bff" : j.kind.part === "vehicle-service" ? "veh" : "con")); await sleep(900);
    },
    vs: async (tk, j) => { const n = j.kind.node; map.pulse(mapNode(["tsp", "crm", "dms"].includes(n) ? "v-" + n : n)); map.pulse("sv"); await sleep(900); },
    conformance: async (tk, j) => {
      const ids = OV() ? (j.kind.which === "partners" ? ["sv", "o-ext"] : ["sv", "o-svc", "o-dev"]) : (j.kind.which === "partners" ? ["v-tsp", "v-crm", "v-dms"] : ["idn", "veh", "chg", "aft", "ntf", "bff", "bis"]);
      for (const id of ids) { if (!map.running(tk)) return; map.pulse(id); await sleep(OV() ? 500 : 300); }
      await sleep(600);
    },
    load: async (tk, j) => {
      // A test with BlazeMeter Test Data makes its packs first: play that once, then the load.
      if (!j.tdDone && usesTestData(j)) { j.tdDone = true; await ANIM.tdo(tk); }
      const entry = j.kind.entry;
      let r;
      // A virtual user goes to a service whose API group the gateway still routes to the services, else to drivelink-proto.
      const R = routesOf(env());
      const real = ["veh", "veh", "idn", "chg", "ntf"].filter((id) => !R.vg.includes(GROUP_OF[id]));
      const toProto = entry === "proto" || !real.length;
      if (OV()) r = [{ e: "bzm-l", c: "bzm", r: 4 }, ...(toProto ? [] : [{ e: "ogw-osvc", c: "bzm", r: 4 }])];
      else r = [{ e: "load-gw", c: "bzm", r: 4 }, toProto ? { e: protoEdge(), c: "sv", r: 4 } : { e: "gw-" + pick(real), c: "bzm", r: 4 }];
      map.chain(tk, r, { speed: 1.4 });
      if (!OV() && toProto && !R.proto) map.pulse("proto");
      await sleep(map.reduced ? 900 : 230);
    },
    apimon: async (tk) => { const e = OV() ? "bzm-l" : "load-gw"; await map.chain(tk, [{ e, c: "bzm" }, { e, rev: true, c: "ok" }]); await sleep(900); },
    perfecto: async (tk) => {
      if (isNoGw()) {
        const e = OV() ? "lapp-ogw" : "app-proto";
        await map.chain(tk, [...(OV() ? [] : [{ e: "perf-app", c: "perf" }]), { e, c: "perf" }, { e, rev: true, c: "ok" }]);
        await sleep(700); return;
      }
      const v = routesOf(env()).vg.includes("vehicles"); // the app's vehicle calls go to drivelink-proto
      if (OV()) {
        if (v) await map.chain(tk, [{ e: "perf-l", c: "perf" }, "lapp-ogw", { e: "sv-gw", rev: true, c: "sv" }, { e: "lapp-ogw", rev: true, c: "ok" }]);
        else await map.chain(tk, [{ e: "perf-l", c: "perf" }, "lapp-ogw", "ogw-osvc", "osvc-oext", { e: "osvc-oext", rev: true, c: "sv" }, ...back(["lapp-ogw", "ogw-osvc"], { c: "ok" })]);
        await sleep(700); return;
      }
      if (v) await map.chain(tk, [{ e: "perf-app", c: "perf" }, { e: "app-gw", c: "perf" }, protoEdge(), { e: protoEdge(), rev: true, c: "sv" }, { e: "app-gw", rev: true, c: "ok" }]);
      else await map.chain(tk, [{ e: "perf-app", c: "perf" }, { e: "app-gw", c: "perf" }, "gw-veh", "svc-tsp", { e: "svc-tsp", rev: true, c: "sv" }, ...back(["app-gw", "gw-veh"], { c: "ok" })]);
      await sleep(700);
    },
    pipeline: async (tk) => { await ANIM.apimon(tk); map.chain(tk, Array.from({ length: 6 }, () => ({ e: OV() ? "bzm-l" : "load-gw", c: "bzm", r: 4 }))); await ANIM.perfecto(tk); },
  };
  const SHOW = {
    perf: async (tk) => {
      for (let i = 0; i < 2 && map.running(tk); i++) {
        const cv = routesOf(env()).cvs, ce = cv ? "gw-cvs" : "gw-bff";
        await Promise.all([ANIM.perfecto(tk), isNoGw() ? null : OV() ? map.chain(tk, ["lcon-ogw", ...(cv ? [{ e: "sv-gw", rev: true, c: "sv" }] : ["ogw-osvc", { e: "ogw-osvc", rev: true, c: "ok" }]), { e: "lcon-ogw", rev: true, c: "ok" }])
          : map.chain(tk, [{ e: "perf-con", c: "perf" }, { e: "con-gw", c: "perf" }, { e: ce, c: cv ? "sv" : undefined }, { e: ce, rev: true, c: cv ? "sv" : "ok" }, { e: "con-gw", rev: true, c: "ok" }])]);
      }
    },
    bzm: async (tk) => {
      for (let i = 0; i < 14 && map.running(tk); i++) { ANIM.load(tk, { kind: { entry: i % 4 === 1 ? "proto" : "tun" } }); await sleep(map.reduced ? 500 : 300); }
      await sleep(2600);
    },
    td: async (tk) => { await ANIM.tdo(tk, true); },
    sv: async (tk) => {
      if (isNoGw()) { await ANIM.part(tk, { kind: { part: "no-gateway" } }); await ANIM.part(tk, { kind: { part: "no-gateway" } }); return; }
      // Only the routes in use: the gateway to a virtual API, and the services to the virtual partners.
      const R = routesOf(env());
      if (OV()) {
        const lr = [];
        if (R.proto) lr.push(["lapp-ogw", { e: "sv-gw", rev: true, c: "sv" }, { e: "lapp-ogw", rev: true, c: "sv" }]);
        if (R.cvs) lr.push(["lcon-ogw", { e: "sv-gw", rev: true, c: "sv" }, { e: "lcon-ogw", rev: true, c: "sv" }]);
        if (Object.values(R.dep).some(Boolean)) lr.push([R.careLive ? "lcon-ogw" : "lapp-ogw", "ogw-osvc", [{ e: "osvc-oext" }, { e: "osvc-odev" }], [{ e: "osvc-oext", rev: true, c: "sv" }, { e: "osvc-odev", rev: true, c: "sv" }], { e: "ogw-osvc", rev: true, c: "ok" }]);
        for (let i = 0; i < 2 && map.running(tk); i++) await map.chain(tk, [lr]);
        return;
      }
      const deps = ["svc-crm", "svc-tsp", "svc-dms", "svc-bis"].filter((e) => R.dep[e.slice(4)]);
      const svcIn = ["veh", "idn", "chg", "aft"].find((s) => R.svc[s] && !R.vg.includes(GROUP_OF[s]));
      const runs = [];
      if (R.proto) runs.push(["app-gw", { e: protoEdge(), c: "sv" }, { e: protoEdge(), rev: true, c: "sv" }, { e: "app-gw", rev: true, c: "ok" }]);
      if (R.cvs) runs.push(["con-gw", { e: "gw-cvs", c: "sv" }, { e: "gw-cvs", rev: true, c: "sv" }, { e: "con-gw", rev: true, c: "ok" }]);
      if (deps.length && svcIn) runs.push(["app-gw", "gw-" + svcIn, deps.map((e) => ({ e })), deps.map((e) => ({ e, rev: true, c: "sv" })), ...back(["app-gw", "gw-" + svcIn], { c: "ok" })]);
      else if (deps.length) runs.push(["con-gw", "gw-bff", deps.map((e) => ({ e })), deps.map((e) => ({ e, rev: true, c: "sv" })), ...back(["con-gw", "gw-bff"], { c: "ok" })]);
      for (let i = 0; i < 2 && map.running(tk); i++) await map.chain(tk, [runs]);
    },
  };
    /* ===== the no-gateway environment (one part alone): the page of the shell calls these hooks ===== */
    function partEnvPage(b, ENV_LIST) {
      b.innerHTML = ENV_LIST + `
      <section class="panel">
        <div class="panel-head">
          <div><div class="title-row"><h2 class="mono">no-gateway</h2><span class="state" id="ng-state"></span></div>
          <p class="sub">The front ends call BlazeMeter virtual services directly. No gateway, services, databases or partner simulator run: 1 container instead of 14.</p></div>
          <div class="row"><button class="btn primary" id="ng-up" type="button">Start</button><button class="btn" id="ng-down" type="button">Stop</button></div>
        </div>
        <dl class="facts" id="ng-facts"></dl>
        <div class="links" id="ng-links"></div>
        <p class="note" id="ng-note"></p>
      </section>
      <section class="panel"><div><h2>Use it from the DriveLink app</h2><p class="sub">In the app: Menu → Demo console → profile “BlazeMeter cloud”. The app then calls drivelink-proto directly.</p></div></section>
      <section class="panel"><div class="panel-head"><div><h2>Back to a full environment</h2><p class="sub">Show an environment with the gateway, the services and the data stores again.</p></div>
        <button class="btn" id="ng-back" type="button">Show ${esc(fullEnvs().find((x) => x.name === lastFull()) ? lastFull() : fullEnvs()[0]?.name || "drivelink-vs")}</button></div></section>`;
      $("#ng-up").onclick = () => act("part.up", { part: "no-gateway" });
      $("#ng-down").onclick = () => act("part.down", { part: "no-gateway" }, { confirm: ["Stop the no-gateway setup?", "Care Console 2.0 on port 18093 stops. The virtual services keep running.", "Stop"] });
      $("#ng-back").onclick = () => selectEnv(fullEnvs().find((x) => x.name === lastFull()) ? lastFull() : (fullEnvs()[0]?.name || "drivelink-vs"));
    }
    function updatePartEnvPage() {
      const ng = part("no-gateway"), run = ng?.running > 0;
      const busy = runningJob((j) => j.kind?.type === "part" && j.kind?.part === "no-gateway");
      $("#ng-state").className = "state " + (busy ? "warn busy" : run ? "ok" : "");
      $("#ng-state").textContent = busy ? "Changing…" : run ? "Running" : "Stopped";
      const vsCell = (k) => { const s = vsOf(k); return [s === "RUNNING" ? "Running" : s === "…" ? "…" : s.replace("_", " ").toLowerCase(), s === "RUNNING" ? "sv" : "warn"]; };
      const [p, pc] = vsCell("proto"), [c, cc] = vsCell("care-api");
      $("#ng-facts").innerHTML = fact("Care Console 2.0", run ? "Running" : "Stopped", run ? "ok" : "") + fact("drivelink-proto", esc(p), pc) + fact("drivelink-care-api", esc(c), cc) + fact("Port", ":18093");
      $("#ng-up").hidden = run; $("#ng-down").hidden = !run;
      $("#ng-up").disabled = $("#ng-down").disabled = !!busy;
      $("#ng-links").innerHTML = run ? `<a class="ext" href="http://localhost:18093/care/next/" target="_blank" rel="noopener">Care Console 2.0</a>` : "";
      const both = vsOf("proto") === "RUNNING" && vsOf("care-api") === "RUNNING";
      $("#ng-note").className = "note" + (!both && VS().at ? " warn" : "");
      $("#ng-note").innerHTML = !both && VS().at ? `Start drivelink-proto and drivelink-care-api on the <a href="#/admin/virtual-services">Virtual services</a> page.` : "Agent sign-in: agent@drivelink.test / care-demo. The data are the recorded answers of the virtual services.";
    }
    /* ===== hooks for the shell ===== */
    function ticker() {
      if (isNoGw()) return "No gateway: the app calls drivelink-proto and the console calls drivelink-care-api directly. Select a part to learn what it is.";
      const e = env();
      const vs = e ? virtualInUse(e) || [] : [];
      return e ? `${e.name} is ${!e.running ? "stopped" : e.running === e.total && e.health === 200 ? "running" : "starting"} · ${vs.length ? `virtual services: ${vs.join(", ")}` : "no virtual services"}. Select a part to learn what it is.` : "No environment yet.";
    }
    const hint = () => { const e = env(); const a = e ? appsIn(e) : []; return !e ? "" : `DriveLink is always part of ${envName()}.${a.length > 1 ? ` ${a.slice(1).join(" and ")} also run${a.length > 2 ? "" : "s"} in it.` : ""}`; };
    /** The DriveLink panel of the Environments page: what the tests talk to (shown when DriveLink is the demo on show). */
    function buildEnvPanel(slot) {
      if (!slot) return;
      slot.innerHTML = `<div class="panel-head"><div><h2>Virtual services</h2><p class="sub">What your tests talk to in this environment: the real part, or a BlazeMeter virtual service.</p></div><a class="btn" href="#/admin/virtual-services">Change</a></div>
        <ul class="route-sum" id="route-sum"></ul>`;
    }
    function updateEnvPanel() {
      const slot = $("#slot-drivelink"); if (!slot) return;
      slot.hidden = ctx.current() !== "drivelink";
      const now = seamNow();
      const html = SEAMS.map((sm) => `<li><span><b>${esc(sm.title)}</b><small>${esc(sm.what)}</small></span><span class="route-to ${now[sm.k] === "virtual" ? "sv" : ""}">${esc(seamName(sm.k, now[sm.k]))}</span></li>`).join("");
      if ($("#route-sum").innerHTML !== html) $("#route-sum").innerHTML = html;
    }
    const envLinks = (e) => `<a class="ext" href="http://localhost:${e.port}/care/" target="_blank" rel="noopener">Care Console classic</a><a class="ext" href="http://localhost:${e.port}/care/next/" target="_blank" rel="noopener">Care Console 2.0</a><a class="ext" href="http://localhost:${e.port}/v1/health" target="_blank" rel="noopener">API health</a>`;
    /** The DriveLink part of "What runs on this machine": its services, its stand-in, and its virtual services in BlazeMeter. */
    function runGroups(e, chip, group) {
      const R = routesOf(e), virt = e.upstreams === "virtual" && (e.batteryInsights || e.upstreams) === "virtual";
      const groups = RUN_GROUPS.filter((g) => g.k === "dl" || g.k === "sim").map((g) => group(g.title, g.k === "sim" && virt ? "Running, but not used: virtual services answer in its place" : g.note,
        g.svcs.map((x) => chip(x, g.k === "sim" && virt ? "not used" : "")).join("")));
      const vs = [R.proto && ["drivelink-proto", "proto", R.all ? "the app's /v1" : `/v1 ${R.vg.join(", ")}`], R.cvs && ["drivelink-care-api", "care-api", "/care/api"],
        ...(e.upstreams === "virtual" ? [["drivelink-tsp", "tsp", "the TSP"], ["drivelink-crm", "crm", "the CRM"], ["drivelink-dms", "dms", "the DMS"]] : []),
        (e.batteryInsights || e.upstreams) === "virtual" && ["drivelink-battery-insights", "battery-insights", "battery-insights-service"]].filter(Boolean);
      const cloud = vs.map(([n, k, f]) => { const st = vsOf(k); return `<span class="cchip ${st === "RUNNING" ? "sv" : "warn"}" title="${esc(n)} · ${esc(st.toLowerCase())}"><i></i>${esc(n)}<small>for ${esc(f)}</small></span>`; });
      return { groups, cloud, vsCount: vs.length };
    }
    function buildAdmin() { SW.reset(); buildTests(); buildVS(); buildParts(); }
    function updateAdmin() { updateTests(); updateVS(); updateParts(); }

    return { paint: paintMap, SHOWS, SHOW, ANIM, INFO, showIds, ticker, hint, virtualInUse, buildAdmin, updateAdmin, buildEnvPanel, updateEnvPanel,
      envLinks, runGroups, publicPath: "/care/next/", partEnvPage, updatePartEnvPage, onReports: renderTestLinks,
      partReach: () => "Not needed: it calls BlazeMeter directly", partApps: () => "Care Console 2.0 only, no gateway" };
  };
})();
