package com.drivelink.demo.launch

import android.content.Intent
import com.drivelink.core.domain.config.DemoConfig

/**
 * The launch extras of MainActivity.
 *
 * | Extra | Values |
 * | --- | --- |
 * | `screen` | home, carcare, maps, menu, controls, climate, pin, charging, status, gallery, console, login |
 * | `scenario` | an X-Scenario name; sets the demo scenario |
 * | `vehicle` | aurora (EV), solace (gas) for the baseline cars, or any 17-character VIN (a data pack car); selects the vehicle |
 * | `dark` | true or false; absent follows the system |
 *
 * [id] is new for each intent, so a second intent with the same screen still navigates.
 */
data class LaunchRequest(
    val id: Int,
    val screen: String?,
    val scenario: String?,
    val vin: String?,
    val dark: Boolean?,
) {
    companion object {
        const val EXTRA_SCREEN = "screen"
        const val EXTRA_SCENARIO = "scenario"
        const val EXTRA_VEHICLE = "vehicle"
        const val EXTRA_DARK = "dark"

        /** The cars of the baseline pack (the contract examples). A data pack has other VINs. */
        const val VIN_AURORA = "DLEV26AURA0000101"
        const val VIN_SOLACE = "DLGS25SLACE000202"

        /** A VIN has 17 characters: letters and digits. */
        private val VIN_PATTERN = Regex("[A-Za-z0-9]{17}")

        /** The VIN for a `vehicle` extra: a baseline car name, or a VIN as is. Null for other values. */
        fun vinFor(vehicle: String?): String? {
            val value = vehicle?.trim() ?: return null
            return when {
                value.equals("aurora", ignoreCase = true) -> VIN_AURORA
                value.equals("solace", ignoreCase = true) -> VIN_SOLACE
                VIN_PATTERN.matches(value) -> value.uppercase()
                else -> null
            }
        }

        fun from(id: Int, intent: Intent?): LaunchRequest {
            val extras = intent?.extras
            return LaunchRequest(
                id = id,
                screen = extras?.getString(EXTRA_SCREEN)?.lowercase(),
                scenario = extras?.getString(EXTRA_SCENARIO)?.trim()?.ifEmpty { null },
                vin = vinFor(extras?.getString(EXTRA_VEHICLE)),
                dark = extras?.getString(EXTRA_DARK)?.toBooleanStrictOrNull(),
            )
        }
    }
}

/** Writes the scenario and the vehicle of [request] to the demo settings. Run before the UI loads data. */
suspend fun LaunchRequest.applyTo(config: DemoConfig) {
    if (scenario != null) config.setScenario(scenario)
    if (vin != null) config.setVin(vin)
}
