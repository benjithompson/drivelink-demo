import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
    alias(libs.plugins.ksp)
    alias(libs.plugins.hilt)
}

// The repository root (this Gradle build is mobile/android/). Shared local files (secrets.properties,
// api-key.json) stay there, and the API contract is owned by the API Platform team.
val repoRoot: File = rootDir.resolve("../..").canonicalFile
val contractDir: File = repoRoot.resolve("api-platform/contracts/mobile-api")

// secrets.properties (repository root) is gitignored. CI writes it from repository secrets.
val secrets = Properties().apply {
    val file = repoRoot.resolve("secrets.properties")
    if (file.exists()) file.inputStream().use { load(it) }
}

android {
    namespace = "com.drivelink.demo"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.drivelink.demo"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "com.drivelink.core.testing.DriveLinkTestRunner"
        buildConfigField("String", "MOCK_BASE_URL", "\"${secrets.getProperty("MOCK_BASE_URL", "")}\"")
        // The public URL of an environment gateway (Kong), for the built-in profile "DriveLink gateway".
        // Empty = not configured. With a value, a fresh install uses the gateway profile.
        buildConfigField("String", "GATEWAY_BASE_URL", "\"${secrets.getProperty("GATEWAY_BASE_URL", "")}\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    // The device tests serve the contract examples (api-platform/contracts/mobile-api/examples) from a MockWebServer.
    sourceSets {
        getByName("androidTest") {
            assets.directories.add(contractDir.resolve("examples").path)
        }
    }
}

dependencies {
    implementation(project(":core:designsystem"))
    implementation(project(":core:domain"))
    implementation(project(":core:data"))
    implementation(project(":core:network"))
    implementation(project(":core:settings"))
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.hilt.lifecycle.viewmodel.compose)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.kotlinx.serialization.json)
    implementation(libs.osmdroid.android)
    implementation(libs.hilt.android)
    ksp(libs.hilt.compiler)
    debugImplementation(libs.compose.ui.tooling)
    debugImplementation(libs.okhttp.logging)

    testImplementation(libs.junit)
    testImplementation(libs.truth)
    testImplementation(libs.kotlinx.coroutines.test)
    debugImplementation(libs.compose.ui.test.manifest)
    androidTestImplementation(project(":core:testing"))
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.truth)
    androidTestImplementation(platform(libs.compose.bom))
    androidTestImplementation(libs.compose.ui.test.junit4)
    androidTestImplementation(libs.androidx.test.espresso.core)
    kspAndroidTest(libs.hilt.compiler)
}

// The ViewModel tests decode the contract examples in api-platform/contracts/mobile-api/examples.
class ContractDirArgument(@get:Internal val path: String) : CommandLineArgumentProvider {
    override fun asArguments(): List<String> = listOf("-Ddrivelink.contractDir=$path")
}

tasks.withType<Test>().configureEach {
    inputs.dir(contractDir.resolve("examples")).withPathSensitivity(PathSensitivity.RELATIVE)
    jvmArgumentProviders.add(ContractDirArgument(contractDir.path))
}

// A Perfecto repository script (espresso execute) cannot pass instrumentation arguments. With
// -PembedBaseUrl, the test APK carries MOCK_BASE_URL as the asset drivelink-base-url.txt, and
// DriveLinkTestRunner uses it when no baseUrl argument is given. Without the flag the asset is absent.
abstract class EmbedBaseUrl : DefaultTask() {
    @get:Input abstract val baseUrl: Property<String>
    @get:OutputDirectory abstract val outputDir: DirectoryProperty

    @TaskAction fun write() {
        val dir = outputDir.get().asFile
        dir.deleteRecursively()
        dir.mkdirs()
        if (baseUrl.get().isNotBlank()) dir.resolve("drivelink-base-url.txt").writeText(baseUrl.get())
    }
}

val embedBaseUrl = tasks.register<EmbedBaseUrl>("embedBaseUrl") {
    baseUrl.set(if (providers.gradleProperty("embedBaseUrl").isPresent) secrets.getProperty("MOCK_BASE_URL", "") else "")
}

androidComponents {
    onVariants { variant ->
        variant.androidTest?.sources?.assets?.addGeneratedSourceDirectory(embedBaseUrl, EmbedBaseUrl::outputDir)
    }
}
