# Mobile

Owner: Mobile Apps team.

This folder holds the DriveLink Android app and its tests.

| Path | Content |
| --- | --- |
| [android/](android/) | The Gradle build of the app: `app/` and the `core/` modules (design system, domain, network, settings, data, testing). |
| [tests/perfecto/](tests/perfecto/) | Tests on real Perfecto devices: Espresso core suite, Espresso and Appium integrated tests, Playwright, Autonomous Testing and AI Scriptless. |
| [tests/ci/](tests/ci/) | The pipeline step that runs an Autonomous Testing suite (`pat_suite.py`). |
| [scripts/](scripts/) | Run the Espresso tests on Perfecto or on an emulator, upload builds to the Perfecto repository, take screenshots. |
| [docs/screens/](docs/screens/) | App screenshots. |

## Build and test

```sh
cd mobile/android
./gradlew :app:assembleDebug test --console=plain
```

The app reads the API contract examples from [api-platform/contracts/mobile-api/](../api-platform/contracts/mobile-api/) (owner: API Platform team). The build reads `secrets.properties` and `api-key.json` from the repository root. These files are gitignored.

| Key in `secrets.properties` | Use |
| --- | --- |
| `MOCK_BASE_URL` | The https URL of the mobile-api virtual service `drivelink-proto`. The built-in profile "BlazeMeter cloud" uses it. |
| `GATEWAY_BASE_URL` | The public URL of the gateway of an environment, without `/v1`. The built-in profile "DriveLink gateway" uses it. Optional. |
| `TEST_DATA_KEY` | The `X-Test-Data-Key` value of test-data-service. Only `scripts/integrated-espresso.sh` reads it. The app does not. |

## Two seams for the mobile team

The app calls the public mobile API (`/v1`). Two seams let a test replace what is behind the app.

| Seam | Endpoint profile | Behind the app | Data | Use it for |
| --- | --- | --- | --- | --- |
| App → mobile-api virtual service | "BlazeMeter cloud" (`blazemeter-cloud`), "Local" (`local`), or "External" from the instrumentation argument `baseUrl` | The BlazeMeter virtual service `drivelink-proto`, or the local reference mock. No DriveLink service. | The contract examples. Scenarios (`X-Scenario`) select a response. | Isolated UI tests and scenario tests: offline, slow vehicle, errors. The test does not need an environment. |
| App → gateway | "DriveLink gateway" (`gateway`) | Kong, the real services and the upstream stand-ins of one environment | A fresh data pack per run, or the baseline pack | Integrated tests: the app, the gateway, the services and the stand-ins must agree. |

| Suite | Seam | Data |
| --- | --- | --- |
| Unit tests (`./gradlew test`) | none (fakes, MockWebServer) | in-test |
| Espresso device tests outside `core` and `integrated` | none (MockWebServer with the contract examples) | in-test |
| Espresso core suite (`com.drivelink.demo.core`) | virtual service | contract examples |
| Espresso integrated test (`com.drivelink.demo.integrated`) | gateway | new `ev-owner` pack per run |
| Appium install test (`tests/perfecto/appium/tests/install.test.ts`) | the default profile of the build | baseline pack or contract examples |
| Appium integrated journey (`tests/perfecto/appium/tests/integrated-journey.test.ts`) | gateway | new `ev-owner` pack per run |
| Autonomous Testing and AI Scriptless | gateway | baseline pack: `alex.rivera@drivelink.test` / `demo-password`, PIN `1234` |

## Endpoint profiles

The Demo console (Menu → Demo console) shows the profiles. The built-in profiles are always there.

| Profile | Base URL |
| --- | --- |
| BlazeMeter cloud | `MOCK_BASE_URL` of the build |
| DriveLink gateway | `GATEWAY_BASE_URL` of the build. Empty means "not configured". |
| Private location | Empty until you set it |
| Local | `http://10.0.2.2:8080` (fixed) |

A fresh install uses "DriveLink gateway" when the build has `GATEWAY_BASE_URL`. Else it uses "BlazeMeter cloud". You can type another URL for both build profiles in the Demo console. "Restore default" goes back to the build value.

## Point the app at an environment on a device

Debug builds have `DemoConfigActivity`. It applies intent extras and closes. A test starts it before it opens the app.

| Extra | Type | Effect |
| --- | --- | --- |
| `gatewayUrl` | string | Sets the URL of "DriveLink gateway" and activates it. An empty value restores the build value. |
| `baseUrl` | string | Activates the profile "External" with this URL. |
| `profile` | string | Activates a profile by id, for example `gateway` or `blazemeter-cloud`. |
| `scenario` | string | Sets the scenario. `default` sends no `X-Scenario` header. |
| `clearScenario` | boolean | Sets the scenario to `default`. |
| `vin` | string | Selects a vehicle. An empty value clears the selection. |
| `signOut` | boolean | Removes the session and the local PIN. Use it when the app changes to another environment. |

```sh
adb shell am start -n com.drivelink.demo/.DemoConfigActivity \
  --es gatewayUrl http://10.0.2.2:8000 --ez clearScenario true --ez signOut true
adb logcat -d -s DL_CONFIG     # DL_CONFIG applied profile=gateway baseUrl=http://10.0.2.2:8000 scenario=default ...
```

## Rules for the real backend

The app works with the virtual service and with the real services. These rules apply to the real services:

- Sign-in sends the email and password (`POST /v1/auth/token`). The identity-service returns JWT access tokens. The app stores the token as it is and sends it as `Authorization: Bearer`.
- On a `401`, the app refreshes the token once. A gateway `401` without a problem body also starts the refresh. When the refresh answer has no `refreshToken`, the app keeps the old one.
- The local PIN belongs to one customer. A sign-in as another customer removes the PIN, and the app asks for a new one. The server checks the PIN of the signed-in customer (`403 INVALID_PIN`).
- The app selects the first vehicle of `GET /v1/vehicles` when the stored VIN is not on the account. A data pack has other VINs than the contract examples.
- The app still sends `X-Poll-Attempt` on each command poll. The server counts the polls itself and ignores the header.
- The app maps a problem body by its `code`, also when `type` or `title` is missing.
- Home shows the nickname of the car (test tag `vehicle_nickname`) above the model name.
