package inventory

import jakarta.annotation.PreDestroy
import jakarta.servlet.http.HttpServletRequest
import org.postgresql.PGConnection
import org.slf4j.LoggerFactory
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.session.Session
import org.springframework.session.SessionRepository
import org.springframework.stereotype.Service
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.server.ResponseStatusException
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter
import java.sql.Connection
import java.sql.SQLException
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Semaphore
import javax.sql.DataSource

@Configuration(proxyBeanMethods = false)
class SalesScheduling {
  @Bean
  fun taskScheduler() = ThreadPoolTaskScheduler().apply {
    poolSize = 2
    setThreadNamePrefix("inventory-jobs-")
  }

  @Bean
  fun salesScheduler() = ThreadPoolTaskScheduler().apply {
    poolSize = 1
    setThreadNamePrefix("sales-events-")
  }
}

@Service
class SalesEvents(private val dataSource: DataSource, private val accounts: Accounts,
  private val sessions: SessionRepository<out Session>) {
  private data class Subscriber(val sessionId: String, val login: EmployeeLogin)
  private val log = LoggerFactory.getLogger(javaClass)
  private val subscribers = ConcurrentHashMap<SseEmitter, Subscriber>()
  private val slots = Semaphore(256)
  private var listener: Connection? = null
  private var lastHeartbeat = Instant.EPOCH

  fun subscribe(sessionId: String, login: EmployeeLogin): SseEmitter {
    if (!slots.tryAcquire()) throw ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Live updates are busy.")
    val emitter = SseEmitter(55_000L)
    subscribers[emitter] = Subscriber(sessionId, login)
    emitter.onCompletion { remove(emitter) }
    emitter.onTimeout { remove(emitter) }
    emitter.onError { remove(emitter) }
    send(emitter, SseEmitter.event().name("ready").data("ready").reconnectTime(3000))
    return emitter
  }

  @Scheduled(fixedDelay = 1000, scheduler = "salesScheduler")
  fun poll() {
    if (subscribers.isEmpty()) {
      closeListener()
      return
    }
    try {
      val connected = listener
      val connection = connected ?: dataSource.connection.also {
        listener = it
        it.createStatement().use { statement -> statement.execute("listen andes_sales") }
      }
      val changed = connection.unwrap(PGConnection::class.java).getNotifications(1)?.isNotEmpty() == true || connected == null
      val now = Instant.now()
      val heartbeat = lastHeartbeat.plusSeconds(15).isBefore(now)
      if (!heartbeat && !changed) return
      if (heartbeat) lastHeartbeat = now
      subscribers.forEach { (emitter, subscriber) ->
        if (heartbeat && (sessions.findById(subscriber.sessionId) == null || accounts.current(subscriber.login) == null)) {
          emitter.complete()
          remove(emitter)
        } else if (changed) {
          send(emitter, SseEmitter.event().name("change").data("sales"))
        } else {
          send(emitter, SseEmitter.event().comment("keepalive"))
        }
      }
    } catch (failure: SQLException) {
      log.warn("Sales notifications unavailable; retrying", failure)
      closeListener()
    }
  }

  private fun send(emitter: SseEmitter, event: SseEmitter.SseEventBuilder) {
    runCatching { emitter.send(event) }.onFailure {
      remove(emitter)
      emitter.completeWithError(it)
    }
  }

  private fun remove(emitter: SseEmitter) {
    if (subscribers.remove(emitter) != null) slots.release()
  }

  @PreDestroy
  fun closeListener() {
    val connection = listener ?: return
    listener = null
    runCatching { connection.createStatement().use { it.execute("unlisten andes_sales") } }
    runCatching { connection.close() }
  }
}

@RestController
class SalesEventsApi(private val events: SalesEvents) {
  @GetMapping("/api/statistics/events", produces = [MediaType.TEXT_EVENT_STREAM_VALUE])
  fun live(request: HttpServletRequest, @AuthenticationPrincipal login: EmployeeLogin): ResponseEntity<SseEmitter> {
    val session = request.getSession(false) ?: forbidden("Sign in to receive updates.")
    return ResponseEntity.ok().header("Cache-Control", "no-store").header("X-Accel-Buffering", "no")
      .body(events.subscribe(session.id, login))
  }
}
