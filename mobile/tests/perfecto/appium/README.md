# DriveLink: native Android tests with Appium on Perfecto

The install test installs the DriveLink APK on a real Android device in the Perfecto cloud, opens the native app, and signs in. It uses Appium 2 with the UiAutomator2 driver through WebdriverIO, and Node's built-in test runner. Node 23.6 or later runs the TypeScript files directly.

## What the test checks

The three tests run in order in one device session. Each test is one step in the Perfecto Smart Reporting report (job `drivelink-appium`).

| Test | Checks |
| --- | --- |
| installs the APK from the Perfecto repository | The test removes the app first, and `mobile: isAppInstalled` is false. Then `mobile:application:install` installs the APK from the repository, and `mobile: isAppInstalled` is true. |
| opens the app on the sign-in screen | `mobile:application:open` starts the app. The screens `screen_login` and `login_submit` show. The current package is `com.drivelink.demo`. `mobile:application:info` returns the `versionName` from `app/build.gradle.kts`. |
| signs in and shows the vehicle status from the virtual service | Sign-in with the prefilled demo user, PIN setup (1234 twice), then Home. `stat_level` shows 72 (the demo EV, scenario `default`). This value comes from `GET /status` on the virtual service, so the app reached the network. |

Before the session, the test uploads the APK to the Perfecto repository as `PRIVATE:drivelink/drivelink-demo-debug.apk` and replaces an earlier copy. After the tests, it removes the app from the device.

The selectors use the Compose test tags, which the app exposes as resource IDs (`testTagsAsResourceId`): `android=new UiSelector().resourceId("screen_login")`.

## Settings

The settings use the same sources as `mobile/scripts/perfecto-espresso.sh`: first the environment, then `perfecto.properties` in the repo root (gitignored). The test never prints the token, and WebdriverIO logging is off, because WebdriverIO logs the capabilities.

| Setting | Default | Note |
| --- | --- | --- |
| `PERFECTO_SECURITY_TOKEN` | none | Required. Perfecto UI: profile → Security token. |
| `PERFECTO_CLOUD` | `demo` | `demo.perfectomobile.com` |
| `PERFECTO_DEVICE` | `48071FDAP003CY` (Pixel 9 Pro, Android 16) | A device ID, or `any` for any available Android device. |
| `APK_PATH` | `mobile/android/app/build/outputs/apk/debug/app-debug.apk` | Relative to the repo root. |
| `APP_LOCATOR` | none | An APK that is already in the Perfecto repository. The test then does not upload. |
| `EXPECTED_VERSION` | `versionName` in `mobile/android/app/build.gradle.kts` | Set it when `APK_PATH` or `APP_LOCATOR` is a different build. |

The third test needs the endpoint of the default profile of the build. A build with `GATEWAY_BASE_URL` calls the gateway (baseline pack). A build without it calls the virtual service `drivelink-proto`. Both give 72 % for the Aurora EV.

## Run

```sh
(cd mobile/android && ./gradlew :app:assembleDebug)   # from the repo root
cd mobile/tests/perfecto/appium
npm install
npm run typecheck                            # no device time (both tests)
npm test                                     # one device session
PERFECTO_DEVICE=any npm test                 # any available Android device
```

## Integrated journey (gateway, data pack)

`tests/integrated-journey.test.ts` proves that the app, the gateway, vehicle-service and the TSP stand-in agree. The five tests run in order in one device session. Each test is one Smart Reporting step (job `drivelink-appium`, report name `DriveLink integrated journey (gateway, data pack)`, tags `integrated` and `gateway`).

| Step | What happens |
| --- | --- |
| Before | `test-data.ts` makes an `ev-owner` data pack (`POST /qe/test-data/v1/packs?wait=true`, header `X-Test-Data-Key`) and reads the pack car from `export.csv`. Then the test opens the device session. |
| installs the app and points it at the gateway | Perfecto installs the APK. The test starts `DemoConfigActivity` with the extras `gatewayUrl`, `clearScenario` and `signOut`, then opens the app. The sign-in screen shows. |
| signs in with the pack customer and shows the pack car | The test types the pack email and password, sets the pack PIN twice, and waits until `vehicle_nickname` on Home shows the pack nickname. |
| unlocks the car with the pack PIN | The lock tile shows Locked. The test taps it, types the pack PIN, and waits for "Done". The tile shows Unlocked. |
| the public API shows the car unlocked | The test signs in as the pack customer over HTTP (`POST /v1/auth/token`) and reads `GET /v1/vehicles/{vin}/status`: `locked` is `false`. |
| locks the car again | Lock through the app, then `locked` is `true` in the public API. |
| After | The test removes the app, ends the report and the session, then deletes the pack (`DELETE /qe/test-data/v1/packs/{packId}`). The delete runs also after a failure. |

The test starts `DemoConfigActivity` with the UiAutomator2 command `mobile: startActivity` (typed extras). When the server refuses that command, it uses the Perfecto command `mobile:activity:open` with `arguments` in `am start` form. The Perfecto docs do not describe the `arguments` format. Neither command was tested on a Perfecto device yet.

| Setting | Default | Note |
| --- | --- | --- |
| `GATEWAY_URL` | none | Required. The gateway as this machine reaches it, without `/v1`. |
| `DEVICE_GATEWAY_URL` | `GATEWAY_URL` | The gateway as the device reaches it. A Perfecto device needs a public https URL. |
| `TEST_DATA_URL` | `<GATEWAY_URL>/qe/test-data` | |
| `TEST_DATA_KEY` | none | Required. Never commit it. |
| `APPIUM_URL` | none | Set it for a local Appium server. The test then does not use Perfecto. |
| `PERFECTO_*`, `APK_PATH`, `APP_LOCATOR` | as above | As for the install test. |

On Perfecto:

```sh
GATEWAY_URL=https://<environment host> TEST_DATA_KEY=<key> npm run test:integrated
```

On a local emulator with a local Appium 2 server. The environment runs on this machine (`GATEWAY_PORT` 8000):

```sh
npm install -g appium && appium driver install uiautomator2   # once
appium --port 4723 &                                         # the emulator must be running
(cd ../../../android && ./gradlew :app:assembleDebug)
APPIUM_URL=http://127.0.0.1:4723 GATEWAY_URL=http://localhost:8000 \
  DEVICE_GATEWAY_URL=http://10.0.2.2:8000 TEST_DATA_KEY=<key> npm run test:integrated
```

The local session installs the APK with `appium:app`, clears the app data and grants the runtime permissions (`appium:autoGrantPermissions`). Android 17 needs the permission `ACCESS_LOCAL_NETWORK` for `10.0.2.2`. The local run sends no Smart Reporting commands.

To choose a device, use the Perfecto MCP: `perfecto_devices list_real_devices`. To see the result after a run, use `perfecto_execution list_report_executions` with the report name `DriveLink APK install and sign-in`.
