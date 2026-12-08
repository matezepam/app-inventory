package inventory

import com.fasterxml.jackson.core.StreamReadConstraints
import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.web.filter.OncePerRequestFilter
import java.security.MessageDigest
import java.util.HexFormat

@Service
class RequestLimits(private val db: JdbcTemplate) {
  fun consume(key: String, maximum: Int, windowSeconds: Long): Boolean {
    val bucket = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(key.toByteArray()))
    val attempts = db.queryForObject("""
      insert into request_limit(bucket, window_start, attempts) values (?, now(), 1)
      on conflict (bucket) do update set
        attempts = case when request_limit.window_start <= now() - make_interval(secs => ?) then 1
          else least(request_limit.attempts + 1, ?) end,
        window_start = case when request_limit.window_start <= now() - make_interval(secs => ?) then now()
          else request_limit.window_start end
      returning attempts
    """.trimIndent(), Int::class.java, bucket, windowSeconds, maximum + 1, windowSeconds)
    return attempts != null && attempts <= maximum
  }

  @Scheduled(fixedDelay = 600000)
  fun prune() {
    db.update("""
      delete from request_limit where bucket in (
        select bucket from request_limit where window_start < now() - interval '1 hour' limit 10000
      ) and window_start < now() - interval '1 hour'
    """.trimIndent())
  }
}

internal class LoginLimits(private val limits: RequestLimits) : OncePerRequestFilter() {
  override fun shouldNotFilter(request: HttpServletRequest) =
    request.method != "POST" || request.servletPath != "/api/login"

  override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
    val username = canonicalUsername(request.getParameter("username").orEmpty())
    val password = request.getParameter("password").orEmpty()
    if (!limits.consume("login-source:${request.remoteAddr}", 60, 60)) {
      rateLimited(response)
      return
    }
    val automated = !request.getParameter("website").isNullOrEmpty()
    if (automated || username.length !in 3..40 || password.toByteArray().size !in 1..72) {
      securityError(response, 401, "Invalid username or password.")
      return
    }
    if (!limits.consume("login-account:$username", 15, 60)) {
      rateLimited(response)
      return
    }
    chain.doFilter(request, response)
  }

  private fun rateLimited(response: HttpServletResponse) {
    response.setHeader("Retry-After", "60")
    securityError(response, 429, "Too many sign-in attempts. Try again in a minute.")
  }
}

internal class WriteLimits(private val limits: RequestLimits) : OncePerRequestFilter() {
  override fun doFilterInternal(request: HttpServletRequest, response: HttpServletResponse, chain: FilterChain) {
    val login = SecurityContextHolder.getContext().authentication?.principal as? EmployeeLogin
    val writes = request.method in setOf("POST", "PUT", "PATCH", "DELETE")
    val allowed = when {
      login != null && writes -> limits.consume("write:${login.id}", 120, 60)
      login == null && request.servletPath == "/api/session" -> limits.consume("session:${request.remoteAddr}", 240, 60)
      else -> true
    }
    if (!allowed) {
      response.setHeader("Retry-After", "60")
      securityError(response, 429, "Too many requests. Try again in a minute.")
      return
    }
    chain.doFilter(request, response)
  }
}

@Configuration(proxyBeanMethods = false)
class JsonLimits {
  @Bean
  fun jsonBodyLimits() = Jackson2ObjectMapperBuilderCustomizer { builder ->
    builder.postConfigurer { mapper ->
      mapper.factory.setStreamReadConstraints(StreamReadConstraints.builder()
        .maxDocumentLength(65536).maxStringLength(8192).maxNameLength(96)
        .maxNestingDepth(24).maxNumberLength(64).build())
    }
  }
}
