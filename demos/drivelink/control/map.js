/* DriveLink: the diagram of the first demo, drawn with the builders of map.js.
   Architecture view: clients, the DriveLink platform, the companies that DriveLink does not control.
   Layers view: one lane for each owner, with one Perforce product card in line with its lane. */
(function () {
  "use strict";
  // Architecture view: the service rows, top to bottom. id, name, team.
  const SERVICES = [
    ["bff", "care-bff", "Customer Care"],
    // Not built yet: care-bff calls it, and drivelink-battery-insights (BlazeMeter SV) can stand in for it.
    ["bis", "battery-insights-service", "Not built yet"],
    ["idn", "identity-service", "Identity"],
    ["veh", "vehicle-service", "Connected Vehicle"],
    ["chg", "charging-service", "Energy"],
    ["aft", "aftersales-service", "Aftersales"],
    ["ntf", "notification-service", "Notifications"],
    ["tdm", "test-data-service", "Quality Engineering"],
  ];
  const ROW0 = 100, ROWSTEP = 34, ROWH = 28;
  const rowY = (i) => ROW0 + i * ROWSTEP;
  const LANES = {
    front: { y: 16, h: 92, title: "FRONT ENDS", sub: "Mobile Apps · Customer Care" },
    entry: { y: 116, h: 76, title: "THE WAY IN", sub: "API Platform team" },
    svc: { y: 200, h: 108, title: "SERVICES", sub: "One team for each service" },
    data: { y: 316, h: 68, title: "DATA AND EVENTS", sub: "Platform team" },
    deps: { y: 392, h: 112, title: "DEPENDENCIES", sub: "Not under your control" },
  };

  // High-level view: the detailed part (or group) -> the high-level card (or group) that holds it.
  const running = (ms) => ms.filter((m) => m.st === "ok" || m.st === "sv").length;
  const SUMMARY = {
    bypass: { "s-svc-psv": "s-svc-ext" },
    of: { perfecto: "s-perf", app: "s-cli", con: "s-cli", clients: "s-cli", load: "s-bzm", tdsrc: "s-bzm", loadg: "s-bzm", platform: "s-plat", gw: "s-gw",
      cvs: "s-asv", proto: "s-asv", "seam-api": "s-asv", ...Object.fromEntries(SERVICES.map(([id]) => [id, "s-svc"])), services: "s-svc",
      bus: "s-data", store: "s-data", "v-crm": "s-psv", "v-tsp": "s-psv", "v-dms": "s-psv", "seam-deps": "s-psv",
      crm: "s-ext", tsp: "s-ext", dms: "s-ext", partners: "s-ext" },
    live: {
      "s-cli": (ms, act) => ({ live: `${running(ms)} of ${ms.length} running` }),
      "s-perf": (ms) => ({ live: ms[0]?.live || "" }),
      "s-bzm": (ms) => ({ live: ms.map((m) => m.live).filter(Boolean).join(" · ") }),
      "s-gw": (ms) => ({ live: ms[0]?.live || "" }),
      "s-asv": (ms, act) => ({ live: `${running(act)} of ${act.length} running` }),
      "s-svc": (ms, act) => ({ live: `${running(ms)} of ${ms.length} running` + (act.length < ms.length ? ` · ${act.length} get requests` : "") }),
      "s-data": (ms) => ({ live: ms.map((m) => m.live).filter(Boolean).join(" · ") }),
      // The upstream dependencies seam shows only when BlazeMeter SV answers. A local simulator only mocks the real dependency, so the
      // high-level view draws the services calling the upstream dependencies, as in a real environment.
      "s-psv": (ms, act) => {
        const pool = act.length ? act : ms;
        return pool.every((m) => m.sim) ? { hidden: true } : { live: `${running(pool)} of ${pool.length} running` };
      },
      // With no virtual service on the seam, the services call the upstream dependencies (the "deps" cut
      // moves the card next to the services). The state comes from what answers today.
      "s-ext": (ms, act, N) => {
        const sv = N["s-psv"].g.classList, direct = sv.contains("seam-off");
        const st = ["ok", "warn", "err", "off"].find((x) => sv.contains("st-" + x)) || "idle";
        return direct ? { used: true, st, live: "The services call them" } : { live: "BlazeMeter SV answers in their place" };
      },
    },
  };

  function draw({ group, lane, node, edge, chips, legend }) {
  /* ======================= architecture view ======================= */
  // Left to right: the clients (Perfecto tests them) and the load engines (BlazeMeter), the gateway, the API seam,
  // the services, the upstream dependencies seam, the real upstream dependencies. A BlazeMeter virtual service sits on the seam that it cuts:
  // between the gateway and the services, and between the services and the partners.
  // Perfecto is outside the clients: it runs AI tests against them from the column left of x = 0.
  group("clients", "a", 16, 44, 180, 204, "CLIENTS", { cls: "g-cli" });
  node("perfecto", "a", "card", -152, 80, 136, 148, { tag: "PERFECTO", title: "AI tests", sub: "Devices and browsers", cls: "prod perf", center: true });
  edge("perf-app", "a", "perfecto", "app", "M-16,110 H26", "tool perf");
  edge("perf-con", "a", "perfecto", "con", "M-16,198 H26", "tool perf");
  // One BlazeMeter test: Test Data makes the packs before the run and hands the rows to the load engines.
  group("loadg", "a", 16, 262, 180, 198, "BLAZEMETER", { cls: "g-bzm" });
  group("platform", "a", 210, 44, 694, 460, "DRIVELINK PLATFORM", { cls: "g-platform" });
  group("seam-api", "a", 388, 72, 164, 304, "API SEAM", { cls: "g-sv g-seam", tab: "BLAZEMETER SV", tab_cls: "sv" });
  group("services", "a", 566, 72, 324, 304, "SERVICES", { cls: "g-inner" });
  group("seam-deps", "a", 918, 44, 196, 254, "UPSTREAM DEPENDENCIES", { cls: "g-sv g-seam", tab: "BLAZEMETER SV", tab_cls: "sv" });
  group("partners", "a", 1128, 44, 186, 254, "UPSTREAM DEPENDENCIES", { cls: "g-ext" });

  node("app", "a", "card", 28, 80, 156, 60, { tag: "MOBILE APPS TEAM", title: "DriveLink app", sub: "Android · calls /v1" });
  node("con", "a", "card", 28, 168, 156, 60, { tag: "CUSTOMER CARE TEAM", title: "Care Console", sub: "Web · calls /care" });
  node("load", "a", "card", 28, 290, 156, 60, { tag: "PERFORMANCE", title: "Load engines", sub: "1 virtual user · 1 pack", cls: "prod bzm" });
  node("tdsrc", "a", "card", 28, 384, 156, 60, { tag: "TEST DATA", title: "Data packs", sub: "Made before · deleted after", cls: "prod td" });
  node("gw", "a", "card", 226, 72, 150, 304, { tag: "API PLATFORM TEAM", title: "API gateway", sub: "Kong · the only way in", cls: "gw",
    lines: ["/v1 → services", "/care → care-bff", "/qe → test data", ""], linesAt: 108 });
  // On the API seam. A virtual service shows only when the gateway routes to it.
  // The chips show alone (no seam box), and drivelink-proto covers only the /v1 routes that it answers.
  node("cvs", "a", "chip", 396, 112, 148, 32, { tag: "BLAZEMETER SV · /care/api", title: "drivelink-care-api", cls: "vsn seamvs", compact: true });
  node("proto", "a", "chip", 396, 148, 148, 170, { tag: "BLAZEMETER SV · /v1", title: "drivelink-proto", cls: "vsn seamvs" });
  SERVICES.forEach(([id, name, team], i) => node(id, "a", "row", 580, rowY(i), 296, ROWH, { tag: team, title: name, cls: id === "tdm" ? "svc tdrow" : id === "bis" ? "svc notbuilt-row" : "svc" }));
  node("bus", "a", "card", 566, 432, 196, 52, { tag: "PLATFORM TEAM", title: "Kafka event bus", cls: "busg" });
  node("store", "a", "card", 774, 432, 116, 52, { tag: "PLATFORM TEAM", title: "Databases", cls: "plat" });
  // On the upstream dependencies seam: the BlazeMeter virtual service that answers in place of each upstream dependency (drawn only
  // when the routing selects BlazeMeter SV; otherwise the "deps" cut closes the gap and the services call the partner).
  const PARTNERS = [["crm", 72, "SALES SAAS", "CRM"], ["tsp", 146, "TELEMATICS VENDOR", "TSP"], ["dms", 220, "DEALER NETWORK", "DMS (SOAP)"]];
  for (const [id, y, tag, title] of PARTNERS) {
    node("v-" + id, "a", "chip", 926, y + 10, 180, 44, { tag: "BLAZEMETER SV", title: "drivelink-" + id, cls: "vsn seamvs" });
    node(id, "a", "card", 1140, y, 162, 64, { tag, title, sub: "", cls: "up" });
  }

  edge("app-gw", "a", "app", "gw", "M184,110 H224");
  edge("con-gw", "a", "con", "gw", "M184,198 H224");
  edge("load-gw", "a", "load", "gw", "M184,320 H224", "bzm");
  // The gateway routes to each service except battery-insights-service, which only care-bff calls.
  SERVICES.forEach(([id], i) => { if (id === "bis") return; const yc = id === "bff" ? 106 : rowY(i) + ROWH / 2; edge("gw-" + id, "a", "gw", id, `M376,${yc} H578`); });
  const ryc = (id) => rowY(SERVICES.findIndex((x) => x[0] === id)) + ROWH / 2;
  // A service that calls another service: care-bff -> battery-insights-service (right side, above the test data bracket).
  edge("svc-bis", "a", "bff", "bis", `M876,${ryc("bff")} H884 V${ryc("bis")} H878`, "dep");
  edge("gw-cvs", "a", "gw", "cvs", "M376,128 H394", "vs");
  edge("gw-proto", "a", "gw", "proto", "M376,233 H394", "vs");
  // No gateway: the front ends call the virtual services directly (shown only in that setup).
  edge("app-proto", "a", "app", "proto", "M184,110 H204 V233 H394", "direct");
  edge("con-cvs", "a", "con", "cvs", "M184,198 H199 V128 H394", "direct");
  // Test data: BlazeMeter Test Data publishes a pack through the gateway (/qe) to test-data-service, which writes the
  // linked records through the API of each owner service (the bracket) and into the partner stand-ins.
  edge("td-gw", "a", "tdsrc", "gw", "M184,414 H206 V392 H250 V378", "td"); // before the run: make the packs; after: delete them
  edge("td-load", "a", "tdsrc", "load", "M106,384 V352", "td"); // the pack rows (packCustomers.csv) go to the virtual users
  edge("tdm-own", "a", "tdm", "services", `M876,${ryc("tdm")} H884 V${ryc("idn")} H878`, "td");
  edge("tdm-ticks", "a", "tdm", "services", ["veh", "chg", "aft", "ntf"].map((id) => `M884,${ryc(id)} H878`).join(" "), "td noarrow");
  edge("svc-bus", "a", "services", "bus", "M664,376 V430");
  edge("svc-store", "a", "services", "store", "M832,376 V430");
  for (const [id, y] of PARTNERS) {
    edge("svc-" + id, "a", "services", "v-" + id, `M890,${y + 32} H924`, "seam");
    edge("vs-" + id, "a", "v-" + id, id, `M1106,${y + 32} H1138`, "seam real");
  }

  /* ============ architecture view, high level (only the class "sum-only" shows) ============ */
  // One card for each component. Grid: one main row (y 150-290, center line y 220) from the clients to the partners;
  // the data row below the services. Every line meets a card at the middle of a side. The fill color says what
  // the card is (the key below); a tag names the Perforce product. Text is centered in each card.
  const C = (tone, more = "") => `sum-only tone ${tone} ${more}`.trim();
  group("s-plat", "a", 210, 112, 694, 272, "DRIVELINK PLATFORM", { cls: "sum-only g-plat-sum" });
  node("s-perf", "a", "card", -152, 150, 136, 56, { tag: "PERFECTO", title: "AI tests", cls: C("tone-perf"), center: true });
  node("s-cli", "a", "card", 28, 150, 156, 56, { title: "Clients", cls: C("tone-cli"), center: true });
  edge("s-perf-cli", "a", "s-perf", "s-cli", "M-16,178 H26", "sum-only tool perf");
  node("s-bzm", "a", "card", 28, 234, 156, 56, { tag: "BLAZEMETER", title: "Load tests", cls: C("tone-bzm"), center: true });
  node("s-gw", "a", "card", 226, 150, 150, 140, { title: "API gateway", cls: C("tone-gw"), center: true });
  node("s-asv", "a", "card", 396, 150, 148, 44, { tag: "BLAZEMETER SV", title: "Virtual services", cls: C("tone-sv", "seamvs"), center: true });
  node("s-svc", "a", "card", 566, 150, 324, 140, { title: "Services", cls: C("tone-svc"), center: true, big: true });
  node("s-data", "a", "card", 566, 318, 324, 48, { title: "Data and events", cls: C("tone-data"), center: true });
  node("s-psv", "a", "card", 926, 150, 180, 140, { tag: "BLAZEMETER SV", title: "Virtual services", cls: C("tone-sv", "seamvs"), center: true });
  node("s-ext", "a", "card", 1140, 150, 180, 140, { title: "Upstream dependencies", cls: C("tone-ext"), center: true });
  edge("s-cli-gw", "a", "s-cli", "s-gw", "M184,178 H224", "sum-only");
  edge("s-bzm-gw", "a", "s-bzm", "s-gw", "M184,262 H224", "sum-only");
  edge("s-cli-asv", "a", "s-cli", "s-asv", "M184,172 H394", "sum-only direct");
  edge("s-gw-asv", "a", "s-gw", "s-asv", "M376,172 H394", "sum-only vs");
  edge("s-gw-svc", "a", "s-gw", "s-svc", "M376,220 H564", "sum-only");
  edge("s-svc-data", "a", "s-svc", "s-data", "M728,290 V316", "sum-only");
  edge("s-svc-psv", "a", "s-svc", "s-psv", "M890,220 H924", "sum-only seam");
  edge("s-psv-ext", "a", "s-psv", "s-ext", "M1106,220 H1138", "sum-only seam real");
  edge("s-svc-ext", "a", "s-svc", "s-ext", "M890,220 H924", "sum-only seam"); // when no virtual service stands in
  legend("s-key", "a", -152, 428, [["Perfecto", "tone-perf"], ["Clients", "tone-cli"], ["BlazeMeter", "tone-bzm"], ["BlazeMeter SV", "tone-sv"], ["Gateway", "tone-gw"],
    ["Services", "tone-svc"], ["Data", "tone-data"], ["Upstream dependencies", "tone-ext"]], "sum-only");

  /* ======================= layers view ======================= */
  for (const [k, l] of Object.entries(LANES)) lane(k, l);
  node("l-app", "l", "card", 212, 32, 256, 60, { tag: "MOBILE APPS TEAM", title: "DriveLink app", sub: "Android app for car owners" });
  node("l-con", "l", "card", 488, 32, 256, 60, { tag: "CUSTOMER CARE TEAM", title: "Care Console", sub: "Web app for care agents" });
  node("o-gw", "l", "card", 212, 130, 532, 48, { tag: "API PLATFORM TEAM", title: "API gateway", cls: "gw", liveRight: true });
  node("o-svc", "l", "card", 212, 214, 532, 80, { tag: "7 SERVICES", title: "DriveLink services", cls: "svc", liveRight: true });
  chips("o-svc", ["Customer Care", "Identity", "Connected Vehicle", "Energy", "Aftersales", "Notifications", "QE"], 226, 264);
  node("o-data", "l", "card", 212, 330, 256, 40, { title: "Databases and Kafka", cls: "plat", oneLine: true });
  node("o-ext", "l", "card", 212, 406, 328, 84, { tag: "OTHER COMPANIES", title: "TSP · CRM · DMS", sub: "", cls: "up", big: true });
  node("o-dev", "l", "card", 560, 406, 184, 84, { tag: "VEHICLE DATA TEAM", title: "battery-insights", sub: "", cls: "up" });
  node("perf", "l", "prod", 790, 16, 214, 92, { tag: "PERFECTO", title: "UI changes break tests", sub: "→ AI tests on real devices", cls: "prod perf" });
  node("bzm", "l", "prod", 790, 116, 214, 76, { tag: "BLAZEMETER PERFORMANCE", title: "Will it hold at peak?", sub: "→ Load tests, API Monitoring", cls: "prod bzm" });
  node("td", "l", "prod", 790, 200, 214, 184, { tag: "BLAZEMETER TEST DATA", title: "No good test data", sub: "→ A fresh data pack per test", cls: "prod td" });
  node("sv", "l", "prod", 790, 392, 214, 112, { tag: "BLAZEMETER SV", title: "A dependency is missing", sub: "→ A virtual service answers", cls: "prod svp" });

  edge("lapp-ogw", "l", "l-app", "o-gw", "M340,92 V128");
  edge("lcon-ogw", "l", "l-con", "o-gw", "M616,92 V128");
  edge("ogw-osvc", "l", "o-gw", "o-svc", "M478,178 V212");
  edge("osvc-odata", "l", "o-svc", "o-data", "M340,294 V328");
  edge("osvc-oext", "l", "o-svc", "o-ext", "M500,294 V404", "seam");
  edge("osvc-odev", "l", "o-svc", "o-dev", "M652,294 V404", "seam");
  edge("perf-l", "l", "perf", "lane-front", "M790,62 H762", "tool perf");
  edge("bzm-l", "l", "bzm", "lane-entry", "M790,154 H762", "tool bzm");
  edge("td-l", "l", "td", "lane-svc", "M790,292 H762", "tool td");
  edge("sv-l", "l", "sv", "lane-deps", "M790,448 H762", "tool svp");
  // Shown when a virtual service answers in the API layer (instead of the gateway, or behind it).
  edge("sv-gw", "l", "sv", "o-gw", "M790,412 H774 V166 H746", "tool svp sv-api");
    return { SERVICES, archW: 1330, archX0: -168, cuts: { api: { at: 560, dx: 176 }, deps: { at: 1120, dx: 214 } }, summary: SUMMARY };
  }
  window.DEMO_MAPS = window.DEMO_MAPS || {};
  window.DEMO_MAPS.drivelink = draw;
})();
