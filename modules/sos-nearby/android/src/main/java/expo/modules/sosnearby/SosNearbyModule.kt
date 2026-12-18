package expo.modules.sosnearby

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SosNearbyModule : Module() {
  private var engine: NearbyEngine? = null
  private var directSms: DirectSms? = null

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("SosNearby")

    Events("onNearbyEvent", "onSmsStatus")

    OnCreate {
      appContext.reactContext?.let { ctx ->
        engine = NearbyEngine(ctx) { event -> emitEvent(event) }
        directSms = DirectSms(ctx.applicationContext) { event -> emitSmsStatus(event) }
      }
    }

    OnDestroy {
      engine?.dispose()
      engine = null
      directSms?.dispose()
      directSms = null
      appContext.reactContext?.let { ctx ->
        runCatching { SosNearbyService.stop(ctx) }
      }
    }

    Function("isAvailable") {
      NearbyEngine.isAvailable(context)
    }

    AsyncFunction("start") { options: Map<String, Any?> ->
      val deviceId = options["deviceId"] as? String ?: ""
      val name = options["name"] as? String ?: ""
      val nearbyEngine = checkNotNull(engine) { "Nearby engine is unavailable" }
      nearbyEngine.start(deviceId, name)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") {
      engine?.stop()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("send") Coroutine { endpointId: String, json: String ->
      engine?.send(endpointId, json) ?: false
    }

    AsyncFunction("broadcast") Coroutine { json: String ->
      engine?.broadcast(json) ?: 0
    }

    AsyncFunction("getPeers") {
      engine?.getPeers() ?: emptyList<Map<String, Any?>>()
    }

    AsyncFunction("setForegroundService") { enabled: Boolean, title: String, text: String ->
      try {
        if (enabled) {
          SosNearbyService.start(context, title, text)
        } else {
          SosNearbyService.stop(context)
        }
      } catch (throwable: Throwable) {
        emitEvent(
          mapOf(
            "type" to "error",
            "message" to (throwable.message ?: "foreground service failure")
          )
        )
      }
    }

    // "ready" | "noTelephony" | "denied" | "noSim". Never prompts.
    Function("directSmsCapability") {
      directSms?.capability() ?: "noTelephony"
    }

    // Sends one user-triggered emergency text without opening a messaging app.
    // Never prompts for permission and never retries. Status arrives on onSmsStatus.
    AsyncFunction("sendDirectSms") { batchId: String, token: String, number: String, message: String ->
      directSms?.send(batchId, token, number, message) ?: "noTelephony"
    }

    AsyncFunction("publishFix") { fix: Map<String, Any?> ->
      engine?.publishFix(fix)
    }
  }

  private fun emitSmsStatus(event: Map<String, Any?>) {
    try {
      sendEvent("onSmsStatus", event)
    } catch (throwable: Throwable) {
      // JS reloaded or not ready; the caller's timeout reports the text as unknown.
    }
  }

  private fun emitEvent(event: Map<String, Any?>) {
    try {
      sendEvent("onNearbyEvent", event)
    } catch (throwable: Throwable) {
      // The JS runtime may not be available yet; nothing else we can do here.
    }
  }
}
