plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    alias(libs.plugins.kotlin.jvm) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.ksp) apply false
    alias(libs.plugins.hilt) apply false
}

// The repository root (this Gradle build is mobile/android/). Shared local files (secrets.properties,
// api-key.json) stay there.
val repoRoot: File = rootDir.resolve("../..").canonicalFile

// Resets the stateful cloud virtual service (drivelink-proto) to its seed data: all cars locked,
// charge limits 80 / 90. Needs BLAZEMETER_API_KEY (path to the key JSON), default api-key.json.
//   ./gradlew resetCloudState
// With -PresetCloudState, every connected*AndroidTest task runs it first.
val resetCloudState by tasks.registering(Exec::class) {
    group = "verification"
    description = "Reset drivelink-proto to its seed data (quality-engineering/virtual-services/mobile-api/scripts/build-mock.py --reset)."
    workingDir = repoRoot
    environment("BLAZEMETER_API_KEY", System.getenv("BLAZEMETER_API_KEY") ?: repoRoot.resolve("api-key.json").path)
    commandLine("python3", "quality-engineering/virtual-services/mobile-api/scripts/build-mock.py", "--reset")
}

if (providers.gradleProperty("resetCloudState").isPresent) {
    subprojects {
        tasks.matching { it.name.startsWith("connected") && it.name.endsWith("AndroidTest") }
            .configureEach { dependsOn(resetCloudState) }
    }
}
