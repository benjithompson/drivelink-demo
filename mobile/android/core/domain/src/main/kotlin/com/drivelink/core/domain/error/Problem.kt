package com.drivelink.core.domain.error

import kotlinx.serialization.Serializable

/**
 * RFC 9457 problem body (components.schemas.Problem). [code] stays a String so unknown codes still parse.
 *
 * The app needs only [code] (and [correlationId]) to map the error. The other required fields have
 * defaults, so a service problem without `type`, `title` or `status` still maps by its code.
 */
@Serializable
data class Problem(
    val type: String = "about:blank",
    val title: String = "",
    val status: Int = 0,
    val detail: String? = null,
    val code: String,
    val correlationId: String? = null,
)
