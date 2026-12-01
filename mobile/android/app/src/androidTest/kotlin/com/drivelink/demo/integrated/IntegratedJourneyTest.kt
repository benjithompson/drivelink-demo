package com.drivelink.demo.integrated

import android.content.Intent
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasAnyDescendant
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createEmptyComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.test.core.app.ActivityScenario
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.drivelink.core.data.garage.GarageRepository
import com.drivelink.core.domain.config.BuiltInProfiles
import com.drivelink.core.domain.config.DemoConfig
import com.drivelink.core.domain.config.DemoScenarios
import com.drivelink.core.domain.config.PinStore
import com.drivelink.demo.MainActivity
import com.drivelink.demo.grantLocalNetworkAccess
import com.google.common.truth.Truth.assertThat
import dagger.hilt.android.testing.HiltAndroidRule
import dagger.hilt.android.testing.HiltAndroidTest
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestRule
import org.junit.runner.RunWith
import org.junit.runners.model.Statement
import java.net.URLDecoder
import javax.inject.Inject

/**
 * Integrated journey: the app against the gateway of a running environment (Kong, the real
 * services and the upstream stand-ins), with a fresh data pack. It does not use the mobile-api
 * virtual service, so the core suite (package `com.drivelink.demo.core`) stays unchanged.
 *
 * Instrumentation arguments (all required; the test is skipped when one is missing):
 * `baseUrl` (the gateway URL, without /v1), `email`, `password`, `pin`, `vin`, `nickname`.
 * The test percent-decodes each value (`%20` is a space, `%3B` is `;`), because `am instrument`
 * does not quote the values and the Perfecto plugin splits its list on `;` and `=`. A value
 * without `%` or `+` arrives unchanged.
 * `mobile/scripts/integrated-espresso.sh` makes an `ev-owner` data pack, passes its values,
 * and deletes the pack after the run.
 *
 * The test stores `baseUrl` in the built-in profile "DriveLink gateway" and activates it. The
 * tear-down signs out and activates the profile that was active before.
 */
@HiltAndroidTest
@RunWith(AndroidJUnit4::class)
class IntegratedJourneyTest {

    private val args = InstrumentationRegistry.getArguments()
    /** An argument, percent-decoded (see the class comment). */
    private fun arg(name: String): String? =
        args.getString(name)?.let { URLDecoder.decode(it, Charsets.UTF_8.name()) }?.trim()?.takeIf { it.isNotEmpty() }

    /** Outermost rule, so the skip reaches the runner as a plain assumption failure. */
    @get:Rule(order = 0) val requireDataPack = TestRule { base, _ ->
        object : Statement() {
            override fun evaluate() {
                val missing = REQUIRED_ARGS.filter { arg(it) == null }
                assumeTrue("Integrated test needs the instrumentation arguments $missing", missing.isEmpty())
                base.evaluate()
            }
        }
    }
    @get:Rule(order = 1) val hilt = HiltAndroidRule(this)
    @get:Rule(order = 2) val compose = createEmptyComposeRule()

    @Inject lateinit var demoConfig: DemoConfig
    @Inject lateinit var pins: PinStore
    @Inject lateinit var garage: GarageRepository

    private var previousProfile: String? = null
    private var scenario: ActivityScenario<MainActivity>? = null

    private val gatewayUrl get() = arg(ARG_BASE_URL)!!
    private val email get() = arg(ARG_EMAIL)!!
    private val password get() = URLDecoder.decode(args.getString(ARG_PASSWORD)!!, Charsets.UTF_8.name())
    private val pin get() = arg(ARG_PIN)!!
    private val vin get() = arg(ARG_VIN)!!
    private val nickname get() = arg(ARG_NICKNAME)!!

    @Before fun setUp() {
        grantLocalNetworkAccess()
        hilt.inject()
        previousProfile = demoConfig.activeProfile.value.id
        runBlocking {
            garage.signOut()
            pins.clear()
            val gateway = demoConfig.profiles.value.first { it.id == BuiltInProfiles.GATEWAY_ID }
            demoConfig.upsertProfile(gateway.copy(baseUrl = gatewayUrl))
            demoConfig.setActiveProfile(BuiltInProfiles.GATEWAY_ID)
            demoConfig.setScenario(DemoScenarios.DEFAULT)
            demoConfig.setVin(vin)
        }
    }

    @After fun tearDown() {
        scenario?.close()
        runBlocking {
            runCatching { garage.signOut() }
            pins.clear()
            demoConfig.setVin(null)
            previousProfile?.let { runCatching { demoConfig.setActiveProfile(it) } }
        }
    }

    /** Sign-in with the pack customer, PIN setup with the pack PIN, Home shows the pack car, then Unlock succeeds. */
    @Test fun signIn_dashboardShowsPackCar_unlockSucceeds() {
        scenario = ActivityScenario.launch(Intent(ApplicationProvider.getApplicationContext(), MainActivity::class.java))

        waitFor("screen_login")
        compose.onNodeWithTag("login_email").performTextReplacement(email)
        compose.onNodeWithTag("login_password").performTextReplacement(password)
        tap("login_submit")
        waitFor("screen_pin_setup")
        typePin(pin) // create
        typePin(pin) // confirm
        waitFor("screen_home")

        waitFor("vehicle_nickname")
        assertThat(textOf("vehicle_nickname")).isEqualTo(nickname)
        waitFor("stat_level")
        assertThat(garage.state.value.selected?.vin).isEqualTo(vin)

        // A new ev-owner pack starts locked. Lock first when it does not, so the journey always unlocks.
        waitFor("tile_lock")
        if (garage.state.value.status?.locked == false) {
            sendFromTile()
            assertThat(waitForResult()).isEqualTo("Done")
            waitFor { garage.state.value.status?.locked == true }
        }
        waitFor { exists(hasTestTag("tile_lock") and hasAnyDescendant(hasText("Locked"))) }

        sendFromTile()
        assertThat(waitForResult()).isEqualTo("Done")
        waitFor { exists(hasTestTag("tile_lock") and hasAnyDescendant(hasText("Unlocked"))) }
        assertThat(garage.state.value.status?.locked).isFalse()
    }

    private fun waitFor(tag: String, timeoutMs: Long = TIMEOUT_MS) = compose.waitUntil(timeoutMs) { exists(hasTestTag(tag)) }

    private fun waitFor(timeoutMs: Long = TIMEOUT_MS, condition: () -> Boolean) = compose.waitUntil(timeoutMs, condition)

    private fun exists(matcher: SemanticsMatcher): Boolean =
        compose.onAllNodes(matcher).fetchSemanticsNodes().isNotEmpty()

    private fun tap(tag: String) {
        waitFor(tag)
        val node = compose.onNodeWithTag(tag)
        runCatching { node.performScrollTo() }
        node.performClick()
    }

    private fun typePin(value: String) = value.forEach { tap("pin_key_$it") }

    private fun textOf(tag: String): String? {
        val node = compose.onAllNodes(hasTestTag(tag)).fetchSemanticsNodes().firstOrNull() ?: return null
        return node.config.getOrNull(SemanticsProperties.Text)?.joinToString("") { it.text }
    }

    /** Taps the lock tile, enters the pack PIN and waits for the command card on Home. */
    private fun sendFromTile() {
        tap("tile_lock")
        waitFor("screen_pin")
        typePin(pin)
        waitFor("command_progress")
        waitFor("screen_home")
    }

    /** The final stage line of the command card: "Done", or the failure text. */
    private fun waitForResult(): String {
        var seen: String? = null
        compose.waitUntil(COMMAND_TIMEOUT_MS) {
            // A final card has a dismiss button (and Retry after a failure); a running one has neither.
            seen = textOf("command_stage")?.takeIf { exists(hasTestTag("command_dismiss")) || exists(hasTestTag("command_retry")) }
            seen != null
        }
        return seen!!
    }

    companion object {
        const val ARG_BASE_URL = "baseUrl"
        const val ARG_EMAIL = "email"
        const val ARG_PASSWORD = "password"
        const val ARG_PIN = "pin"
        const val ARG_VIN = "vin"
        const val ARG_NICKNAME = "nickname"
        val REQUIRED_ARGS = listOf(ARG_BASE_URL, ARG_EMAIL, ARG_PASSWORD, ARG_PIN, ARG_VIN, ARG_NICKNAME)

        /** A live environment adds network time per call, and the TSP stand-in needs two polls. */
        const val TIMEOUT_MS = 30_000L
        const val COMMAND_TIMEOUT_MS = 70_000L
    }
}
