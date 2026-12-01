package com.drivelink.core.domain.config

import kotlinx.serialization.Serializable

/** API groups that a profile can send to a different host. Path prefixes: /auth = AUTH, /alerts = ALERTS, /vehicles and /commands = VEHICLE. /health and /me use [EndpointProfile.baseUrl]. */
enum class ApiGroup { AUTH, VEHICLE, ALERTS }

/**
 * An endpoint profile. [baseUrl] is scheme + host + optional port + optional path prefix,
 * without the /v1 API base path, for example https://vs1.mock.blazemeter.com or http://10.0.2.2:8080.
 * An empty [baseUrl] means "not configured" (the "Private location" built-in).
 */
@Serializable
data class EndpointProfile(
    val id: String,
    val name: String,
    val baseUrl: String,
    val apiKeyHeader: String? = null,
    val apiKeyValue: String? = null,
    val trustUserCerts: Boolean = false,
    val overrides: Map<ApiGroup, String> = emptyMap(),
    val builtIn: Boolean = false,
)

/**
 * The built-in profiles. They always exist and cannot be deleted.
 *
 * - [CLOUD_ID] "BlazeMeter cloud": the mobile-api virtual service, called directly (MOCK_BASE_URL). The seam for isolated UI and scenario tests.
 * - [GATEWAY_ID] "DriveLink gateway": the API gateway of an environment, in front of the real services (GATEWAY_BASE_URL). The seam for integrated tests with data packs.
 * - [PRIVATE_ID] "Private location": a virtual service on a BlazeMeter private location; empty until the user sets it.
 * - [LOCAL_ID] "Local": the reference mock on the host machine of the emulator.
 */
object BuiltInProfiles {
    const val CLOUD_ID = "blazemeter-cloud"
    const val GATEWAY_ID = "gateway"
    const val PRIVATE_ID = "private-location"
    const val LOCAL_ID = "local"
    const val LOCAL_BASE_URL = "http://10.0.2.2:8080"
}
