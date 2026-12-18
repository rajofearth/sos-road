package expo.modules.sosnearby

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class SosNearbyModule : Module() {
  private var engine: NearbyEngine? = null

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("SosNearby")

    Events("onNearbyEvent")

    OnCreate {
      appContext.reactContext?.let { ctx ->
        engine = NearbyEngine(ctx) { event -> emitEvent(event) }
      }
    }

    OnDestroy {
      engine?.dispose()
      engine = null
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

    AsyncFunction("publishFix") { fix: Map<String, Any?> ->
      engine?.publishFix(fix)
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
