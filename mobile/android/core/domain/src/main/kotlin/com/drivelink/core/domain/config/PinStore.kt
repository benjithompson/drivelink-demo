package com.drivelink.core.domain.config

import kotlinx.coroutines.flow.StateFlow

/**
 * The local 4-digit PIN. The user sets it once, after the first sign-in. The app checks the PIN
 * on the device before each remote command, then sends it in the command body.
 * The store keeps a salted hash, not the PIN.
 */
interface PinStore {
    /** True when a PIN is set. Current in memory; the value from storage is read at creation. */
    val hasPin: StateFlow<Boolean>

    /** @throws IllegalArgumentException when [pin] is not exactly 4 digits. */
    suspend fun set(pin: String)

    /** True when [pin] matches. False when no PIN is set. */
    fun verify(pin: String): Boolean

    /** Removes the PIN and its owner. */
    suspend fun clear()

    /**
     * Call after each successful sign-in. The PIN belongs to one customer: the server checks it
     * against the PIN of the signed-in user. When another customer owns the stored PIN, the PIN is
     * removed, so the app asks for a new one. The same customer keeps the PIN. A PIN without a
     * known owner (set before the first claim, or after [clear]) becomes the PIN of [email].
     * The comparison ignores case.
     */
    suspend fun claim(email: String)
}
