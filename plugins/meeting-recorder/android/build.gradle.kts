import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "net.yonder.meetingrecorder"
    compileSdk = 36
    defaultConfig {
        minSdk = 24
        testInstrumentationRunner = "net.yonder.meetingrecorder.RecordingStoreTest"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}
kotlin { compilerOptions { jvmTarget = JvmTarget.JVM_1_8 } }
dependencies {
    implementation(project(":tauri-android"))
    // Host the actual Tauri permission launcher and Invoke in the instrumented test.
    androidTestImplementation("androidx.core:core-ktx:1.7.0")
    androidTestImplementation("androidx.appcompat:appcompat:1.6.0")
    androidTestImplementation("com.google.android.material:material:1.7.0")
    androidTestImplementation("com.fasterxml.jackson.core:jackson-databind:2.15.3")
}

// Supply the two shared libraries used by the native recognizer. The generated
// Tauri project may be recreated independently of Cargo's target cache.
val speechLibs = file("src/main/jniLibs")
val speechTargets = providers.gradleProperty("abiList")
    .orElse("arm64-v8a,armeabi-v7a,x86,x86_64")
val stageSpeech by tasks.registering(Exec::class) {
    val script = file("../engine/stage.mjs")
    inputs.file(script)
    inputs.property("abis", speechTargets)
    outputs.dir(speechLibs)
    commandLine("node", script, "jni", speechTargets.get(), speechLibs)
}
tasks.named("preBuild") { dependsOn(stageSpeech) }
