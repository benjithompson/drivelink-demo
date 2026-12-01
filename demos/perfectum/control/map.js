/* Perfectum: the diagram of the third demo, drawn with the builders of map.js.
   Architecture view: the two Demo Apps on the left (Perfecto tests them from outside), the cloud service below them
   (the BlazeMeter virtual service perfectum-patient-api, which a Demo App can call directly), and the Patient API in
   a DriveLink environment in the middle: the shared gateway, the API seam, perfectum-api and the shared Postgres.
   Layers view: one lane for each owner, with one Perforce product card in line with its lane. Products that this
   demo does not use yet are drawn as planned. */
(function () {
  "use strict";
  const LANES = {
    front: { y: 16, h: 92, title: "DEMO APPS", sub: "Web and Android" },
    entry: { y: 116, h: 76, title: "THE WAY IN", sub: "Shared with DriveLink" },
    svc: { y: 200, h: 108, title: "SERVICES", sub: "The Patient API" },
    data: { y: 316, h: 68, title: "DATA", sub: "Shared with DriveLink" },
    deps: { y: 392, h: 112, title: "CLOUD SERVICE", sub: "For devices off this Mac" },
  };
  const running = (ms) => ms.filter((m) => m.st === "ok" || m.st === "sv").length;
  const SUMMARY = {
    bypass: {},
    of: { perfecto: "s-perf", web: "s-cli", and: "s-cli", clients: "s-cli", cvs: "s-cloud",
      platform: "s-plat", gw: "s-gw", pvs: "s-asv", "seam-api": "s-asv", api: "s-svc", services: "s-svc", store: "s-db" },
    live: {
      "s-cli": (ms) => ({ live: `${running(ms)} of ${ms.length} running` }),
      "s-perf": (ms) => ({ live: ms[0]?.live || "" }),
      "s-cloud": (ms) => ({ live: ms[0]?.live || "" }),
      "s-gw": (ms) => ({ live: ms[0]?.live || "" }),
      "s-asv": (ms, act) => ({ live: `${running(act)} of ${act.length} running` }),
      "s-svc": (ms) => ({ live: ms[0]?.live || "" }),
      "s-db": (ms) => ({ live: ms[0]?.live || "" }),
    },
  };

  function draw({ group, lane, node, edge, legend }) {
    /* ======================= architecture view ======================= */
    group("clients", "a", 16, 44, 180, 156, "DEMO APPS", { cls: "g-cli" });
    node("perfecto", "a", "card", -152, 64, 136, 134, { tag: "PERFECTO", title: "AI tests", sub: "Real devices, browsers", cls: "prod perf", center: true });
    edge("perf-web", "a", "perfecto", "web", "M-16,99 H26", "tool perf");
    edge("perf-and", "a", "perfecto", "and", "M-16,163 H26", "tool perf");
    node("web", "a", "card", 28, 70, 156, 58, { tag: "PERFECTUM MAICHART · WEB", title: "Web Demo App", sub: "" });
    node("and", "a", "card", 28, 134, 156, 58, { tag: "PERFECTUM APP · ANDROID", title: "Android Demo App", sub: "" });
    // The cloud service: the virtual service that a Demo App calls directly, without an environment.
    node("cvs", "a", "chip", 24, 284, 164, 44, { tag: "BLAZEMETER SV · CLOUD SERVICE", title: "perfectum-patient-api", cls: "vsn" });
    edge("cli-cvs", "a", "clients", "cvs", "M106,200 V282", "vs");

    group("platform", "a", 210, 44, 694, 400, "DRIVELINK ENVIRONMENT", { cls: "g-platform" });
    node("gw", "a", "card", 226, 72, 150, 240, { tag: "API PLATFORM TEAM", title: "API gateway", sub: "Shared with DriveLink", cls: "gw",
      lines: ["/perfectum/api → API"], linesAt: 108 });
    group("seam-api", "a", 388, 72, 164, 240, "API SEAM", { cls: "g-sv g-seam", tab: "BLAZEMETER SV", tab_cls: "sv" });
    node("pvs", "a", "chip", 396, 124, 148, 32, { tag: "BLAZEMETER SV · /perfectum/api", title: "perfectum-patient-api", cls: "vsn seamvs", compact: true });
    group("services", "a", 566, 72, 324, 240, "SERVICES", { cls: "g-inner" });
    node("api", "a", "row", 580, 104, 296, 32, { tag: "Perfectum", title: "perfectum-api", cls: "svc" });
    node("store", "a", "card", 580, 350, 162, 64, { tag: "SHARED", title: "Postgres", sub: "Database perfectum", cls: "plat" });

    edge("web-gw", "a", "web", "gw", "M184,99 H224");
    edge("and-gw", "a", "and", "gw", "M184,163 H224");
    edge("gw-api", "a", "gw", "api", "M376,120 H578");
    edge("gw-pvs", "a", "gw", "pvs", "M376,140 H394", "vs");
    edge("svc-store", "a", "services", "store", "M661,312 V348");

    /* ============ architecture view, high level ============ */
    const C = (tone, more = "") => `sum-only tone ${tone} ${more}`.trim();
    group("s-plat", "a", 210, 112, 694, 310, "DRIVELINK ENVIRONMENT", { cls: "sum-only g-plat-sum" });
    node("s-perf", "a", "card", -152, 150, 136, 42, { tag: "PERFECTO", title: "AI tests", cls: C("tone-perf"), center: true });
    node("s-cli", "a", "card", 28, 150, 156, 42, { title: "Demo Apps", cls: C("tone-cli"), center: true });
    edge("s-perf-cli", "a", "s-perf", "s-cli", "M-16,171 H26", "sum-only tool perf");
    node("s-cloud", "a", "card", 28, 284, 156, 44, { tag: "BLAZEMETER SV", title: "Cloud service", cls: C("tone-sv"), center: true });
    edge("s-cli-cloud", "a", "s-cli", "s-cloud", "M106,192 V282", "sum-only vs");
    node("s-gw", "a", "card", 226, 150, 150, 140, { title: "API gateway", cls: C("tone-gw"), center: true });
    node("s-asv", "a", "card", 396, 150, 148, 44, { tag: "BLAZEMETER SV", title: "Virtual service", cls: C("tone-sv", "seamvs"), center: true });
    node("s-svc", "a", "card", 566, 150, 324, 140, { title: "Patient API", cls: C("tone-svc"), center: true, big: true });
    node("s-db", "a", "card", 580, 334, 162, 62, { title: "Postgres", cls: C("tone-data"), center: true });
    edge("s-cli-gw", "a", "s-cli", "s-gw", "M184,171 H224", "sum-only");
    edge("s-gw-asv", "a", "s-gw", "s-asv", "M376,172 H394", "sum-only vs");
    edge("s-gw-svc", "a", "s-gw", "s-svc", "M376,220 H564", "sum-only");
    edge("s-svc-db", "a", "s-svc", "s-db", "M661,290 V332", "sum-only");
    legend("s-key", "a", -152, 446, [["Perfecto", "tone-perf"], ["BlazeMeter SV", "tone-sv"], ["Demo Apps", "tone-cli"],
      ["Gateway", "tone-gw"], ["Services", "tone-svc"], ["Data", "tone-data"]], "sum-only");

    /* ======================= layers view ======================= */
    for (const [k, l] of Object.entries(LANES)) lane(k, l);
    node("l-web", "l", "card", 212, 32, 260, 60, { tag: "PERFECTUM MAICHART · WEB", title: "Web Demo App", sub: "Patients in any browser" });
    node("l-and", "l", "card", 484, 32, 260, 60, { tag: "PERFECTUM APP · ANDROID", title: "Android Demo App", sub: "Patients on their phones" });
    node("o-gw", "l", "card", 212, 130, 532, 48, { tag: "SHARED WITH DRIVELINK", title: "API gateway", cls: "gw", liveRight: true });
    node("o-svc", "l", "card", 212, 214, 532, 80, { tag: "1 SERVICE", title: "perfectum-api", cls: "svc", liveRight: true });
    node("o-data", "l", "card", 212, 330, 256, 40, { title: "Postgres (shared)", cls: "plat", oneLine: true });
    node("o-cvs", "l", "card", 212, 406, 532, 84, { tag: "BLAZEMETER SV", title: "perfectum-patient-api", sub: "Stateful: each Demo Patient keeps its own records", cls: "up", big: true });
    node("perf", "l", "prod", 790, 16, 214, 92, { tag: "PERFECTO", title: "Two apps, many devices", sub: "→ AI tests, real devices", cls: "prod perf" });
    node("bzm", "l", "prod", 790, 116, 214, 76, { tag: "BLAZEMETER PERFORMANCE", title: "Morning sign-in peak", sub: "→ Not in this demo yet", cls: "prod bzm planned" });
    node("td", "l", "prod", 790, 200, 214, 108, { tag: "BLAZEMETER TEST DATA", title: "PHI cannot be test data", sub: "→ 10 fixed Demo Patients today", cls: "prod td planned" });
    node("dx", "l", "prod", 790, 316, 214, 68, { tag: "PERFORCE DELPHIX", title: "Production-like volume", sub: "→ Not in this demo", cls: "prod dlpx planned" });
    node("sv", "l", "prod", 790, 392, 214, 112, { tag: "BLAZEMETER SV", title: "Devices cannot reach this Mac", sub: "→ A stateful virtual service", cls: "prod svp" });

    edge("lweb-ogw", "l", "l-web", "o-gw", "M342,92 V128");
    edge("land-ogw", "l", "l-and", "o-gw", "M614,92 V128");
    edge("ogw-osvc", "l", "o-gw", "o-svc", "M478,178 V212");
    edge("osvc-odata", "l", "o-svc", "o-data", "M340,294 V328");
    edge("perf-l", "l", "perf", "lane-front", "M790,62 H762", "tool perf");
    edge("bzm-l", "l", "bzm", "lane-entry", "M790,154 H762", "tool bzm planned");
    edge("td-l", "l", "td", "lane-svc", "M790,254 H762", "tool td planned");
    edge("dx-l", "l", "dx", "lane-data", "M790,350 H762", "tool dlpx planned");
    edge("sv-l", "l", "sv", "lane-deps", "M790,448 H762", "tool svp");
    return { SERVICES: [["api", "perfectum-api", "Perfectum"]], archW: 920, archX0: -168, cuts: { api: { at: 560, dx: 176 } }, summary: SUMMARY };
  }
  window.DEMO_MAPS = window.DEMO_MAPS || {};
  window.DEMO_MAPS.perfectum = draw;
})();
