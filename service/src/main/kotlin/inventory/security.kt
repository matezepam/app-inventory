package inventory

import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.beans.factory.annotation.Value
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.http.HttpMethod
import org.springframework.security.authorization.AuthorizationDecision
import org.springframework.security.authorization.AuthorizationManager
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder
import org.springframework.security.web.SecurityFilterChain
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter
import org.springframework.session.web.http.DefaultCookieSerializer
import org.springframework.security.web.access.intercept.RequestAuthorizationContext
import org.springframework.security.web.access.intercept.AuthorizationFilter
import org.springframework.security.web.csrf.CsrfToken
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.*

@Configuration(proxyBeanMethods = false)
class Security {
  @Bean
  fun passwordEncoder() = BCryptPasswordEncoder(12)

  @Bean
  fun sessionCookie(@Value("\${SECURE_COOKIES:true}") secure: Boolean) = DefaultCookieSerializer().apply {
    setCookieName("andes-session")
    setCookiePath("/")
    setUseHttpOnlyCookie(true)
    setUseSecureCookie(secure)
    setSameSite("Lax")
  }

  @Bean
  fun securityChain(http: HttpSecurity, accounts: Accounts, limits: RequestLimits): SecurityFilterChain {
    fun permitted(adminOnly: Boolean = false): AuthorizationManager<RequestAuthorizationContext> =
      AuthorizationManager { authentication, _ ->
        val login = authentication.get().principal as? EmployeeLogin
        val employee = login?.let(accounts::current)
        AuthorizationDecision(employee != null && (!adminOnly || employee.role == "admin"))
      }

    http.authorizeHttpRequests {
      it.requestMatchers(HttpMethod.GET, "/api/session", "/api/health").permitAll()
        .requestMatchers(HttpMethod.POST, "/api/login").permitAll()
        .requestMatchers("/api/employees", "/api/employees/**", "/api/invoices", "/api/invoices/**", "/api/catalog-transfer").access(permitted(true))
        .requestMatchers("/api/**").access(permitted())
        .anyRequest().denyAll()
    }.requestCache { it.disable() }
      .formLogin {
        it.loginPage("/api/session").loginProcessingUrl("/api/login")
          .successHandler { _, response, _ -> response.status = 204 }
          .failureHandler { _, response, _ -> securityError(response, 401, "Invalid username or password.") }
      }.logout {
        it.logoutUrl("/api/logout").deleteCookies("andes-session")
          .logoutSuccessHandler { _, response, _ -> response.status = 204 }
      }.exceptionHandling {
        it.authenticationEntryPoint { _, response, _ -> securityError(response, 401, "Sign in to continue.") }
          .accessDeniedHandler { request, response, error ->
            val csrf = error is org.springframework.security.web.csrf.CsrfException
            val revoked = !csrf && request.userPrincipal != null &&
              (request.userPrincipal as? org.springframework.security.core.Authentication)?.principal
                .let { it as? EmployeeLogin }?.let(accounts::current) == null
            if (revoked) request.getSession(false)?.invalidate()
            securityError(response, if (revoked) 401 else 403,
              if (csrf) "Security token expired. Refresh and try again."
              else if (revoked) "Your session ended. Sign in again."
              else "You do not have permission for this action.")
          }
      }.headers {
        it.contentSecurityPolicy { policy -> policy.policyDirectives("default-src 'none'; frame-ancestors 'none'") }
          .referrerPolicy { policy -> policy.policy(org.springframework.security.web.header.writers.ReferrerPolicyHeaderWriter.ReferrerPolicy.NO_REFERRER) }
      }
    http.addFilterBefore(LoginLimits(limits), UsernamePasswordAuthenticationFilter::class.java)
    http.addFilterAfter(WriteLimits(limits), AuthorizationFilter::class.java)
    return http.build()
  }
}

internal fun securityError(response: HttpServletResponse, status: Int, message: String) {
  response.status = status
  response.contentType = "application/json"
  response.writer.write("""{"status":$status,"message":"$message"}""")
}

@RestController
@RequestMapping("/api")
class AccountApi(private val accounts: Accounts) {
  @GetMapping("/session")
  fun session(token: CsrfToken, @AuthenticationPrincipal login: EmployeeLogin?) =
    mapOf("csrf" to token.token, "employee" to login?.let(accounts::current))

  @GetMapping("/employees")
  fun employees(@RequestParam filters: Map<String, String>) = accounts.list(filters)

  @PostMapping("/employees")
  fun create(@RequestBody input: AccountInput) = accounts.create(input)

  @PatchMapping("/employees/{id}")
  fun active(@PathVariable id: String, @RequestBody state: AccountState, @AuthenticationPrincipal login: EmployeeLogin) =
    accounts.setActive(uuid(id), state.active ?: invalid("Specify the account status."), login.id)

  @PostMapping("/password")
  fun password(@RequestBody input: PasswordChange, @AuthenticationPrincipal login: EmployeeLogin, request: HttpServletRequest) {
    accounts.password(login, input)
    request.getSession(false)?.invalidate()
  }
}
