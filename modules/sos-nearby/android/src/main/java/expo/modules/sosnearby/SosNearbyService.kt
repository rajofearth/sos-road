package expo.modules.sosnearby

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class SosNearbyService : Service() {
  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    instance = this
    val title = intent?.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank { DEFAULT_TITLE }
    val text = intent?.getStringExtra(EXTRA_TEXT).orEmpty().ifBlank { DEFAULT_TEXT }
    return try {
      ensureChannel()
      val notification = buildNotification(title, text)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        startForeground(
          NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or
            ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        )
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
      START_STICKY
    } catch (throwable: Throwable) {
      stopSelf()
      if (instance === this) instance = null
      START_NOT_STICKY
    }
  }

  override fun onDestroy() {
    if (instance === this) instance = null
    super.onDestroy()
  }

  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "SOS Road mesh",
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Keeps SOS Road exchanging alerts with nearby devices."
      setShowBadge(false)
    }
    manager.createNotificationChannel(channel)
  }

  private fun buildNotification(title: String, text: String): Notification {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(
        this,
        0,
        it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle(title)
      .setContentText(text)
      .setSmallIcon(android.R.drawable.stat_sys_warning)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOngoing(true)
      .setContentIntent(contentIntent)
      .build()
  }

  companion object {
    const val CHANNEL_ID = "sosroad_mesh"

    private const val NOTIFICATION_ID = 4201
    private const val EXTRA_TITLE = "sosroad.mesh.title"
    private const val EXTRA_TEXT = "sosroad.mesh.text"
    private const val DEFAULT_TITLE = "SOS Road mesh active"
    private const val DEFAULT_TEXT = "Exchanging alerts with nearby devices"

    @Volatile
    var instance: SosNearbyService? = null

    fun start(context: Context, title: String, text: String) {
      val intent = Intent(context, SosNearbyService::class.java).apply {
        putExtra(EXTRA_TITLE, title)
        putExtra(EXTRA_TEXT, text)
      }
      ContextCompat.startForegroundService(context, intent)
    }

    fun stop(context: Context) {
      runCatching {
        context.stopService(Intent(context, SosNearbyService::class.java))
      }
    }
  }
}
