package inventory

import jakarta.servlet.http.HttpServletRequest
import org.springframework.http.HttpStatus
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.security.crypto.password.PasswordEncoder
import org.springframework.stereotype.Component
import org.springframework.stereotype.Service
import org.springframework.transaction.support.TransactionTemplate
import org.springframework.web.bind.annotation.*
import org.springframework.web.multipart.MultipartFile
import org.springframework.web.server.ResponseStatusException
import java.sql.ResultSet
import java.time.Instant
import java.util.UUID

data class Profile(
  val id: UUID, val username: String, val name: String, val phone: String?, val address: String?,
  val hasAvatar: Boolean, val version: Long, val usernameChangedAt: Instant?
)

data class ProfileEdit(
  val version: Long, val username: String, val name: String, val phone: String? = null, val address: String? = null,
  val currentPassword: String? = null, val removeAvatar: Boolean = false
)
data class ProfileResult(val profile: Profile, val signInRequired: Boolean)

internal data class ProfileRecord(val profile: Profile, val hash: String, val updated: Instant?, val checkedAt: Instant)

@Component
internal class ProfileStore(private val db: JdbcTemplate, private val transaction: TransactionTemplate) {
  private fun profile(rs: ResultSet) = Profile(rs.getObject("id", UUID::class.java), rs.getString("username"),
    rs.getString("name"), rs.getString("phone"), rs.getString("address"), rs.getBoolean("has_avatar"),
    rs.getLong("profile_version"), rs.getTimestamp("username_changed")?.toInstant())

  private val fields = "id, username, name, phone, address, avatar is not null as has_avatar, profile_version, username_changed"

  fun get(login: EmployeeLogin): Profile = db.query("select $fields from employee where id = ? and revision = ? and active",
    { rs, _ -> profile(rs) }, login.id, login.revision).firstOrNull() ?: missing("Profile not found.")

  fun avatar(login: EmployeeLogin): ByteArray =
    db.query("select avatar from employee where id = ? and revision = ? and active",
      { rs, _ -> rs.getBytes(1) }, login.id, login.revision).firstOrNull() ?: missing("Profile photo not found.")

  fun <T : Any> updateLocked(login: EmployeeLogin, action: (ProfileRecord) -> T): T = transaction.execute {
    val current = db.query("""
      select $fields, password, profile_updated, clock_timestamp() as checked_at from employee
      where id = ? and revision = ? and active for update
    """.trimIndent(), { rs, _ -> ProfileRecord(profile(rs), rs.getString("password"),
      rs.getTimestamp("profile_updated")?.toInstant(), rs.getTimestamp("checked_at").toInstant()) },
      login.id, login.revision).firstOrNull() ?: conflict("The account changed. Sign in again.")
    action(current)
  } ?: error("Profile transaction did not complete.")

  fun save(current: Profile, next: Profile, renamed: Boolean, avatar: ByteArray?, removeAvatar: Boolean): Profile {
    if (renamed) reserveUsername(db, next.username, current.id)
    val result = db.query("""
      update employee set username = ?, name = ?, phone = ?, address = ?,
        avatar = case when ? then null else coalesce(?::bytea, avatar) end,
        profile_version = profile_version + 1, profile_updated = now(),
        username_changed = case when ? then now() else username_changed end,
        revision = revision + ?
      where id = ? and profile_version = ?
      returning $fields
    """.trimIndent(), { rs, _ -> profile(rs) }, next.username, next.name, next.phone, next.address,
      removeAvatar, avatar, renamed, if (renamed) 1 else 0, current.id, current.version)
    return result.firstOrNull() ?: conflict("This profile changed. Reload before saving.")
  }
}

@Service
internal class Profiles(private val store: ProfileStore, private val passwords: PasswordEncoder, private val limits: RequestLimits) {
  fun get(login: EmployeeLogin) = store.get(login)
  fun avatar(login: EmployeeLogin) = store.avatar(login)

  fun edit(login: EmployeeLogin, input: ProfileEdit, photo: MultipartFile? = null): ProfileResult {
    if (input.version < 1) invalid("Invalid profile version.")
    val username = validatedUsername(input.username)
    val name = cleanText(input.name, "full name", 100)
    val phone = input.phone?.takeUnless { it.isEmpty() }?.let {
      if (!it.trim().matches(Regex("\\+?[0-9 ()-]{7,25}"))) invalid("Invalid phone number.")
      val digits = it.filter(Char::isDigit)
      if (digits.length !in 7..15) invalid("Invalid phone number.")
      if (it.trim().startsWith("+")) "+$digits" else digits
    }
    val address = input.address?.takeUnless { it.isEmpty() }?.let { cleanText(it, "address", 250) }
    if (!limits.consume("profile:${login.id}", 12, 60)) cooldown("Too many profile requests. Try again in a minute.")
    val avatar = photo?.let {
      if (input.removeAvatar || it.size !in 1..(2L * 1024 * 1024)) invalid("Use one profile photo of up to 2 MiB.")
      PhotoEncoding.withSlot {
        val (image, orientation) = PhotoEncoding.decode(it.bytes)
        PhotoEncoding.compress(image, orientation, 384, 48 * 1024)
      }
    }

    return store.updateLocked(login) { record ->
      val current = record.profile
      if (current.version != input.version) conflict("This profile changed. Reload before saving.")
      val next = current.copy(username = username, name = name, phone = phone, address = address)
      if (current == next && avatar == null && (!input.removeAvatar || !current.hasAvatar))
        return@updateLocked ProfileResult(current, false)
      val now = record.checkedAt
      val renamed = username != current.username
      if (renamed) {
        if (current.usernameChangedAt?.plusSeconds(86400)?.isAfter(now) == true)
          cooldown("You can change your username once every 24 hours.")
        val password = input.currentPassword
        if (password.isNullOrEmpty() || password.toByteArray().size > 72 || !passwords.matches(password, record.hash))
          invalid("Enter your current password to change your username.")
      }
      if (record.updated?.plusSeconds(10)?.isAfter(now) == true) cooldown("Wait 10 seconds between profile updates.")
      ProfileResult(store.save(current, next, renamed, avatar, input.removeAvatar), renamed)
    }
  }
}

private fun cooldown(message: String): Nothing = throw ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, message)

@RestController
@RequestMapping("/api/profile")
internal class ProfileApi(private val profiles: Profiles) {
  @GetMapping
  fun profile(@AuthenticationPrincipal login: EmployeeLogin) = profiles.get(login)

  @GetMapping("/avatar")
  fun avatar(@AuthenticationPrincipal login: EmployeeLogin): ResponseEntity<ByteArray> =
    ResponseEntity.ok().contentType(MediaType.IMAGE_JPEG).header("Cache-Control", "no-store").body(profiles.avatar(login))

  @PatchMapping(consumes = [MediaType.APPLICATION_JSON_VALUE])
  fun edit(@RequestBody input: ProfileEdit, @AuthenticationPrincipal login: EmployeeLogin, request: HttpServletRequest) =
    finish(profiles.edit(login, input), request)

  @PatchMapping(consumes = [MediaType.MULTIPART_FORM_DATA_VALUE])
  fun editWithPhoto(@RequestPart input: ProfileEdit, @RequestPart avatar: MultipartFile,
    @AuthenticationPrincipal login: EmployeeLogin, request: HttpServletRequest) = finish(profiles.edit(login, input, avatar), request)

  private fun finish(result: ProfileResult, request: HttpServletRequest): ProfileResult {
    if (result.signInRequired) request.getSession(false)?.invalidate()
    return result
  }
}
