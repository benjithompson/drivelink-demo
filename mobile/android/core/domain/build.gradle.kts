plugins {
    alias(libs.plugins.kotlin.jvm)
    alias(libs.plugins.kotlin.serialization)
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(libs.javax.inject)
    api(libs.kotlinx.coroutines.core)
    api(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.kotlinx.coroutines.test)
}

// The API contract (owned by the API Platform team). This Gradle build is mobile/android/.
val contractDir: File = rootDir.resolve("../../api-platform/contracts/mobile-api").canonicalFile

/**
 * Passes the contract folder to the contract test as the system property drivelink.contractDir.
 * The example folders are inputs with relative path sensitivity, so the absolute path
 * does not change the build cache key.
 */
class ContractExamples(
    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE) val examples: File,
    @get:InputDirectory @get:PathSensitive(PathSensitivity.RELATIVE) val examplesRaw: File,
    @get:Internal val contractDir: File,
) : CommandLineArgumentProvider {
    override fun asArguments(): List<String> = listOf("-Ddrivelink.contractDir=${contractDir.path}")
}

tasks.test {
    jvmArgumentProviders.add(
        ContractExamples(
            examples = contractDir.resolve("examples"),
            examplesRaw = contractDir.resolve("examples-raw"),
            contractDir = contractDir,
        ),
    )
}
