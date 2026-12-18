package expo.modules.sosnearby

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.telephony.SmsManager
import android.telephony.SmsMessage
import android.telephony.SubscriptionManager
import android.telephony.TelephonyManager
import android.util.Log
import androidx.core.content.ContextCompat
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/**
 * Sends user-triggered emergency texts straight through SmsManager, without opening
 * a messaging app. It never asks for permission and never retries: one call sends one
 * message to one number, and every outcome is reported once through [emit].
 *
 * Status events: { batchId, token, state, reason? } where state is
 * "sent" (every part left the phone), "delivered" (every part has a positive carrier
 * status report) or "failed" (a part was refused by the radio or the carrier).
 * Anything else is left to the caller's timeout; no state is ever guessed here.
 */
class DirectSms(
  private val context: Context,
  private val emit: (Map<String, Any?>) -> Unit
) {
  private class Tracker(
    val batchId: String,
    val token: String,
    val parts: Int
  ) {
    val sent = BooleanArray(parts)
    val delivered = BooleanArray(parts)
    var sentReported = false
    var finished = false
  }

  private val trackers = ConcurrentHashMap<String, Tracker>()
  private val requestCodes = AtomicInteger(REQUEST_CODE_BASE)
  private val main = Handler(Looper.getMainLooper())
  private val lock = Any()
  private var receiverRegistered = false

  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
      try {
        val token = intent.getStringExtra(EXTRA_TOKEN) ?: return
        val part = intent.getIntExtra(EXTRA_PART, -1)
        when (intent.action) {
          ACTION_SENT -> onSent(token, part, resultCode)
          ACTION_DELIVERED -> onDelivered(token, part, intent)
        }
      } catch (throwable: Throwable) {
        Log.w(TAG, "status receiver: ${throwable.message}")
      }
    }
  }

  fun capability(): String = when {
    !hasMessagingFeature() -> "noTelephony"
    !hasPermission() -> "denied"
    !hasReadySim() -> "noSim"
    else -> "ready"
  }

  /**
   * Returns "started" once SmsManager has accepted the message, otherwise the reason
   * nothing was sent: "noTelephony", "denied", "noSim", "invalid", "tooLong" or "error".
   */
  fun send(batchId: String, token: String, number: String, message: String): String {
    val state = capability()
    if (state != "ready") return state
    val destination = number.trim()
    if (destination.count { it.isDigit() } < MIN_DIGITS || message.isEmpty()) return "invalid"
    if (trackers.containsKey(token)) return "invalid"

    val manager = smsManager() ?: return "noTelephony"
    val parts = try {
      manager.divideMessage(message)
    } catch (throwable: Throwable) {
      return "error"
    }
    if (parts.isEmpty()) return "invalid"
    if (parts.size > MAX_PARTS) return "tooLong"

    ensureReceiver()
    val tracker = Tracker(batchId, token, parts.size)
    trackers[token] = tracker
    val sentIntents = ArrayList<PendingIntent>(parts.size)
    val deliveryIntents = ArrayList<PendingIntent>(parts.size)
    for (index in parts.indices) {
      sentIntents.add(statusIntent(ACTION_SENT, token, index))
      deliveryIntents.add(statusIntent(ACTION_DELIVERED, token, index))
    }

    return try {
      if (parts.size == 1) {
        manager.sendTextMessage(destination, null, parts[0], sentIntents[0], deliveryIntents[0])
      } else {
        manager.sendMultipartTextMessage(destination, null, parts, sentIntents, deliveryIntents)
      }
      main.postDelayed({ trackers.remove(token) }, TRACKER_TTL_MS)
      "started"
    } catch (security: SecurityException) {
      trackers.remove(token)
      "denied"
    } catch (invalid: IllegalArgumentException) {
      trackers.remove(token)
      "invalid"
    } catch (throwable: Throwable) {
      trackers.remove(token)
      Log.w(TAG, "send: ${throwable.message}")
      "error"
    }
  }

  fun dispose() {
    main.removeCallbacksAndMessages(null)
    trackers.clear()
    synchronized(lock) {
      if (receiverRegistered) {
        runCatching { context.unregisterReceiver(receiver) }
        receiverRegistered = false
      }
    }
  }

  private fun onSent(token: String, part: Int, resultCode: Int) {
    val tracker = trackers[token] ?: return
    val event = synchronized(tracker) {
      if (tracker.finished || part !in 0 until tracker.parts) return
      if (resultCode != Activity.RESULT_OK) {
        tracker.finished = true
        statusEvent(tracker, "failed", sentFailureReason(resultCode))
      } else {
        tracker.sent[part] = true
        if (!tracker.sentReported && tracker.sent.all { it }) {
          tracker.sentReported = true
          statusEvent(tracker, "sent", null)
        } else {
          null
        }
      }
    }
    event?.let(::safeEmit)
  }

  private fun onDelivered(token: String, part: Int, intent: Intent) {
    val tracker = trackers[token] ?: return
    val status = deliveryStatus(intent) ?: return
    val event = synchronized(tracker) {
      if (tracker.finished || part !in 0 until tracker.parts) return
      when (status) {
        DeliveryStatus.COMPLETE -> {
          tracker.delivered[part] = true
          if (tracker.delivered.all { it }) {
            tracker.finished = true
            statusEvent(tracker, "delivered", null)
          } else {
            null
          }
        }
        DeliveryStatus.FAILED -> {
          tracker.finished = true
          statusEvent(tracker, "failed", "carrierRejected")
        }
        DeliveryStatus.PENDING -> null
      }
    }
    event?.let(::safeEmit)
  }

  private enum class DeliveryStatus { COMPLETE, PENDING, FAILED }

  // Without a readable status report the result stays unknown rather than delivered.
  private fun deliveryStatus(intent: Intent): DeliveryStatus? {
    val pdu = intent.getByteArrayExtra("pdu") ?: return null
    val format = intent.getStringExtra("format") ?: return null
    val status = runCatching { SmsMessage.createFromPdu(pdu, format)?.status }.getOrNull() ?: return null
    return if (format == "3gpp") {
      // TP-Status (3GPP TS 23.040): 0x00-0x1F done, 0x20-0x3F still trying, above that failed.
      when {
        status < 0x20 -> DeliveryStatus.COMPLETE
        status < 0x40 -> DeliveryStatus.PENDING
        else -> DeliveryStatus.FAILED
      }
    } else {
      // 3GPP2 reports pack an error class above the low bits; only a clean zero counts.
      if (status == 0) DeliveryStatus.COMPLETE else null
    }
  }

  private fun statusEvent(tracker: Tracker, state: String, reason: String?): Map<String, Any?> {
    val event = LinkedHashMap<String, Any?>()
    event["batchId"] = tracker.batchId
    event["token"] = tracker.token
    event["state"] = state
    if (reason != null) event["reason"] = reason
    return event
  }

  private fun safeEmit(event: Map<String, Any?>) {
    try {
      emit(event)
    } catch (throwable: Throwable) {
      Log.w(TAG, "emit: ${throwable.message}")
    }
  }

  private fun sentFailureReason(code: Int): String = when (code) {
    SmsManager.RESULT_ERROR_RADIO_OFF -> "radioOff"
    SmsManager.RESULT_ERROR_NO_SERVICE -> "noService"
    SmsManager.RESULT_ERROR_NULL_PDU -> "nullPdu"
    SmsManager.RESULT_ERROR_LIMIT_EXCEEDED -> "limitExceeded"
    SmsManager.RESULT_ERROR_SHORT_CODE_NOT_ALLOWED,
    SmsManager.RESULT_ERROR_SHORT_CODE_NEVER_ALLOWED -> "shortCodeBlocked"
    SmsManager.RESULT_ERROR_GENERIC_FAILURE -> "genericFailure"
    else -> "error$code"
  }

  private fun statusIntent(action: String, token: String, part: Int): PendingIntent {
    // Explicit package so the mutable intent is allowed on Android 14 and only reaches this app.
    // The data URI makes every part's intent distinct, so a PendingIntent left over from an
    // earlier process can never be reused for a new message and report the wrong recipient.
    val intent = Intent(action, Uri.parse("$URI_SCHEME://$token/$part"))
      .setPackage(context.packageName)
      .putExtra(EXTRA_TOKEN, token)
      .putExtra(EXTRA_PART, part)
    // Mutable because SmsManager fills in the status report pdu for delivery intents.
    val mutable = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
    val flags = PendingIntent.FLAG_ONE_SHOT or mutable
    return PendingIntent.getBroadcast(context, requestCodes.incrementAndGet(), intent, flags)
  }

  private fun ensureReceiver() {
    synchronized(lock) {
      if (receiverRegistered) return
      val filter = IntentFilter().apply {
        addAction(ACTION_SENT)
        addAction(ACTION_DELIVERED)
        addDataScheme(URI_SCHEME)
      }
      ContextCompat.registerReceiver(context, receiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED)
      receiverRegistered = true
    }
  }

  @Suppress("DEPRECATION")
  private fun smsManager(): SmsManager? {
    return try {
      val subId = SmsManager.getDefaultSmsSubscriptionId()
      val valid = subId != SubscriptionManager.INVALID_SUBSCRIPTION_ID
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val base = context.getSystemService(SmsManager::class.java)
        if (base != null && valid) base.createForSubscriptionId(subId) else base
      } else {
        if (valid) SmsManager.getSmsManagerForSubscriptionId(subId) else SmsManager.getDefault()
      }
    } catch (throwable: Throwable) {
      null
    }
  }

  private fun hasPermission(): Boolean =
    ContextCompat.checkSelfPermission(context, Manifest.permission.SEND_SMS) ==
      PackageManager.PERMISSION_GRANTED

  private fun hasMessagingFeature(): Boolean {
    val pm = context.packageManager
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY_MESSAGING)
    } else {
      pm.hasSystemFeature(PackageManager.FEATURE_TELEPHONY)
    }
  }

  private fun hasReadySim(): Boolean {
    val tm = context.getSystemService(TelephonyManager::class.java) ?: return false
    return try {
      readySim(tm)
    } catch (throwable: Throwable) {
      false
    }
  }

  @Suppress("DEPRECATION")
  private fun readySim(tm: TelephonyManager): Boolean {
    val slots = when {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.R -> tm.activeModemCount
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.O -> tm.phoneCount
      else -> 1
    }
    return if (slots <= 1) {
      tm.simState == TelephonyManager.SIM_STATE_READY
    } else {
      (0 until slots).any { tm.getSimState(it) == TelephonyManager.SIM_STATE_READY }
    }
  }

  companion object {
    private const val TAG = "SosDirectSms"
    private const val ACTION_SENT = "com.sosroad.directsms.SENT"
    private const val ACTION_DELIVERED = "com.sosroad.directsms.DELIVERED"
    private const val URI_SCHEME = "sosroad-sms"
    private const val EXTRA_TOKEN = "token"
    private const val EXTRA_PART = "part"
    private const val REQUEST_CODE_BASE = 7300
    private const val MAX_PARTS = 10
    private const val MIN_DIGITS = 3
    private const val TRACKER_TTL_MS = 30 * 60 * 1000L
  }
}
