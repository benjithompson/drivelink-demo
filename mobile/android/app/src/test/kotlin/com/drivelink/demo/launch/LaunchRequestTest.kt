package com.drivelink.demo.launch

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class LaunchRequestTest {

    @Test fun vehicle_baselineNames_mapToTheBaselineVins() {
        assertThat(LaunchRequest.vinFor("aurora")).isEqualTo(LaunchRequest.VIN_AURORA)
        assertThat(LaunchRequest.vinFor("Solace")).isEqualTo(LaunchRequest.VIN_SOLACE)
    }

    /** A data pack car has a VIN that is not a contract example. */
    @Test fun vehicle_anyVin_isUsedAsIs() {
        assertThat(LaunchRequest.vinFor(" dlev267f3k2q00001 ")).isEqualTo("DLEV267F3K2Q00001")
    }

    @Test fun vehicle_otherValues_selectNothing() {
        assertThat(LaunchRequest.vinFor(null)).isNull()
        assertThat(LaunchRequest.vinFor("tesla")).isNull()
        assertThat(LaunchRequest.vinFor("DLEV26-7F3K2Q0001")).isNull()
    }
}
