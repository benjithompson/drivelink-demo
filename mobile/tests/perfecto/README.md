# DriveLink — Perfecto tests

The tests use one of two seams. See [mobile/README.md](../../README.md#two-seams-for-the-mobile-team).

- **Virtual service seam.** The app calls the mobile-api virtual service `drivelink-proto` directly. The tests are isolated: they need no environment, and scenarios select the responses.
- **Gateway seam.** The app calls the gateway of an environment. The real services and the upstream stand-ins answer. Each run makes a fresh data pack and deletes it after the run. Autonomous Testing uses the baseline pack.

| Track | Seam | Data | Where | How it runs |
| --- | --- | --- | --- | --- |
| Espresso core suite | virtual service | contract examples | `mobile/android/app/src/androidTest/.../demo/core/` | `mobile/scripts/perfecto-espresso.sh` (Perfecto Gradle plugin) |
| Espresso integrated test | gateway | new `ev-owner` pack | `mobile/android/app/src/androidTest/.../demo/integrated/` | `mobile/scripts/integrated-espresso.sh` (emulator or Perfecto) |
| Appium integrated journey | gateway | new `ev-owner` pack | `mobile/tests/perfecto/appium/tests/integrated-journey.test.ts` | `npm run test:integrated` in that folder. See [appium/README.md](appium/README.md). |
| APK install and native-app test (Appium) | default profile of the build | baseline pack or contract examples | `mobile/tests/perfecto/appium/tests/install.test.ts` | `npm test` in that folder |
| APK install check (Playwright) | default profile of the build | baseline pack or contract examples | `mobile/tests/perfecto/playwright/` | `npm test` in that folder. See [playwright/README.md](playwright/README.md). |
| Autonomous Testing | gateway | baseline pack | Application 227, items named `DriveLink …` | PAG `autonomous-testing` server. See [autonomous/README.md](autonomous/README.md). |
| AI Scriptless | gateway | baseline pack | Perfecto Scriptless, your customer folder | Perfecto MCP or the Scriptless job. See [scriptless/README.md](scriptless/README.md). |

The baseline pack has fixed values: customer `alex.rivera@drivelink.test`, password `demo-password`, PIN `1234`, cars `DLEV26AURA0000101` (2026 Aurora EV) and `DLGS25SLACE000202` (2025 Solace). The login screen fills in this customer.

## Device matrix

Example device IDs on the demo cloud. Replace them with devices from your own cloud.

| Device | Android | Location | Device ID | Device sets |
| --- | --- | --- | --- | --- |
| Google Pixel 9 Pro | 16 | NA-US-BOS | `48071FDAP003CY` | single, pr, matrix |
| Samsung Galaxy S25 | 15 | NA-US-PHX | `R3CY90QKKFX` | pr, matrix |
| Google Pixel 5 | 14 | NA-US-BOS | `0C101FDD4006EH` | matrix |
| Motorola Moto G9 Play | 10 | NA-US-PHX | `ZY327WM8S9` | matrix |

Before a run, check the device list (`perfecto_devices list_real_devices`). If a device gets a POC label, replace it in `espresso/config-*.json`.

## Espresso core suite on Perfecto

The suite runs against a live endpoint, which it gets from the instrumentation argument `baseUrl`. Without that argument the suite is skipped, so `./gradlew connectedCheck` (in `mobile/android/`) still passes on a local emulator. Each test sets its own scenario through `DemoConfig` and starts signed out.

### Settings

| Setting | Source | Note |
| --- | --- | --- |
| `PERFECTO_SECURITY_TOKEN` | Environment, or `perfecto.properties` in the repo root | Gitignored. Never commit it. |
| `PERFECTO_CLOUD` | Environment, or `perfecto.properties` | Default `demo` (`demo.perfectomobile.com`) |
| `MOCK_BASE_URL` | Environment, or `secrets.properties` | The https URL of the virtual service. Devices cannot reach a local mock. |

`perfecto.properties` format:

```properties
PERFECTO_SECURITY_TOKEN=<token from the Perfecto UI: profile → Security token>
PERFECTO_CLOUD=demo
```

The script sends these values to Gradle as `ORG_GRADLE_PROJECT_*` environment variables, so they are not on the command line. It masks the token and the URL in the console output.

### Run

```sh
mobile/scripts/perfecto-espresso.sh -k            # check the settings only (no device time)
mobile/scripts/perfecto-espresso.sh               # Pixel 9 Pro
mobile/scripts/perfecto-espresso.sh -d pr         # Pixel 9 Pro + Galaxy S25 (pull requests)
mobile/scripts/perfecto-espresso.sh -d matrix     # all four devices (nightly)
```

The script builds `app-debug.apk` and `app-debug-androidTest.apk`, then runs the Gradle task `perfecto-android-inst` in the standalone build `mobile/tests/perfecto/espresso/`. The plugin uploads both APKs, installs them on each device, runs the package `com.drivelink.demo.core`, and writes a report to Perfecto Smart Reporting (job `drivelink-espresso`).

### Local run (emulator, local mock)

```sh
python3 quality-engineering/virtual-services/mobile-api/scripts/mock-server.py --port 8081 &
(cd mobile/android && ./gradlew :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.baseUrl=http://10.0.2.2:8081 \
  -Pandroid.testInstrumentationRunnerArguments.package=com.drivelink.demo.core)
```

### Repository copy

A Perfecto repository folder holds a copy of the suite that runs without Gradle. Set the folder as `PERFECTO_REPO_FOLDER` in `perfecto.properties` (gitignored) or in the environment, for example `PUBLIC:<you>/Customers/<customer>`.

| Item | Repository | Source |
| --- | --- | --- |
| `DriveLink-debug.apk` | Media | `mobile/scripts/perfecto-upload.sh` |
| `DriveLink-debug-androidTest.apk` | Media | `mobile/scripts/perfecto-upload.sh` |
| `DriveLink Core Suite.xml` | Media (Miscellaneous) | [espresso/DriveLink Core Suite.xml](espresso/DriveLink%20Core%20Suite.xml), with `@REPO_FOLDER@` replaced by the folder; `mobile/scripts/perfecto-upload.sh` |

The script runs `CoreSuiteTest` on the Pixel 9 Pro with the command `espresso execute`. That command cannot pass instrumentation arguments. So `mobile/scripts/perfecto-upload.sh` builds the test APK with `-PembedBaseUrl`: the APK then carries `MOCK_BASE_URL` as an asset, and `DriveLinkTestRunner` uses it when no `baseUrl` argument is given. A normal build has no such asset.

```sh
mobile/scripts/perfecto-upload.sh        # build with the endpoint built in, upload both APKs and the XML (overwrite)
```

The upload uses the Perfecto repository API v1, with the token in a header. That API writes only to the media repository, so the XML is a Miscellaneous item there, not an item in the scripts repository.

### Why a standalone Gradle build

The Perfecto Gradle plugin uses the old `buildscript` / `apply plugin` form, and the docs require the latest version (`plugin:+`). A separate build keeps it away from the app build (AGP 9, version catalog). The plugin needs only the two APK paths.

## Espresso integrated test (gateway, data pack)

The class `com.drivelink.demo.integrated.IntegratedJourneyTest` signs in as the pack customer, sets the pack PIN, checks that Home shows the nickname of the pack car, and unlocks the car. It needs the instrumentation arguments `baseUrl`, `email`, `password`, `pin`, `vin` and `nickname`. Without them the test is skipped, and the runner leaves the package out.

`mobile/scripts/integrated-espresso.sh` does the full run:

1. It makes an `ev-owner` pack: `POST <TEST_DATA_URL>/v1/packs?wait=true` with the header `X-Test-Data-Key`.
2. It reads the pack values from `GET <TEST_DATA_URL>/v1/packs/{packId}/export.csv`.
3. It runs the test class on the connected emulator (`-t local`) or on Perfecto devices (`-t perfecto`).
4. It deletes the pack (`DELETE <TEST_DATA_URL>/v1/packs/{packId}`). A trap on exit runs this step also after a failure or Ctrl+C.

| Setting | Source | Note |
| --- | --- | --- |
| `GATEWAY_URL` | Environment, or `GATEWAY_BASE_URL` in `secrets.properties` | The gateway as this machine reaches it, for example `http://localhost:8000`. |
| `DEVICE_GATEWAY_URL` | Environment | The gateway as the device reaches it. Default on an emulator: `GATEWAY_URL` with `localhost` replaced by `10.0.2.2`. Perfecto devices need a public https URL. |
| `TEST_DATA_URL` | Environment | Default `<GATEWAY_URL>/qe/test-data`. |
| `TEST_DATA_KEY` | Environment, or `secrets.properties` | Never commit it. |
| `PERFECTO_SECURITY_TOKEN`, `PERFECTO_CLOUD` | As for the core suite | Only for `-t perfecto`. |

```sh
mobile/scripts/integrated-espresso.sh -k                    # check the settings only (no pack, no device time)
GATEWAY_URL=http://localhost:8000 mobile/scripts/integrated-espresso.sh            # local emulator
GATEWAY_URL=https://<environment host> mobile/scripts/integrated-espresso.sh -t perfecto   # Pixel 9 Pro
```

On Perfecto, the report uses the job `drivelink-espresso-integrated` and the tags `integrated` and `gateway`. On a local run, the Gradle arguments are visible in the process list of your machine. The pack values are test data, and the pack expires after 60 minutes.

## Cost

Each Espresso run uses one device session per device for the length of the suite. A matrix run uses four devices.
