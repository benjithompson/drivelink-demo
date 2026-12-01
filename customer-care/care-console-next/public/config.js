// Runtime settings of Care Console 2.0. Loaded before the app (index.html).
// The default: no setting, so the API is care-bff at /care/api/ on the same origin, with the session cookie.
// In the demo with no gateway, nginx/40-care-api-direct.sh serves another config.js at container start:
//   { apiBase: "<Care API virtual service>/care/api/", auth: "token" }
window.__CARE_CONFIG__ = window.__CARE_CONFIG__ || {};
