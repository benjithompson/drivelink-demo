plugins {
    alias(libs.plugins.android.library)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

android {
    namespace = "com.drivelink.core.data"
    compileSdk = 37

    defaultConfig {
        minSdk = 26
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    api(project(":core:domain"))
    implementation(project(":core:network"))
    implementation(project(":core:settings"))
    testImplementation(libs.okhttp.mockwebserver)
    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.kotlinx.coroutines.test)
}

// The repository tests serve the contract examples in api-platform/contracts/mobile-api/examples and
// examples-raw.
// The example folders are inputs with relative path sensitivity; the root path is only an argument.
// The repository root (this Gradle build is mobile/android/). Shared local files (secrets.properties,
// api-key.json) stay there, and the API contract is owned by the API Platform team.
val repoRoot: File = rootDir.resolve("../..").canonicalFile
val contractDir: File = repoRoot.resolve("api-platform/contracts/mobile-api")

class ContractDirArgument(@get:Internal val path: String) : CommandLineArgumentProvider {
    override fun asArguments(): List<String> = listOf("-Ddrivelink.contractDir=$path")
}

tasks.withType<Test>().configureEach {
    inputs.dir(contractDir.resolve("examples")).withPathSensitivity(PathSensitivity.RELATIVE)
    inputs.dir(contractDir.resolve("examples-raw")).withPathSensitivity(PathSensitivity.RELATIVE)
    jvmArgumentProviders.add(ContractDirArgument(contractDir.path))
}
