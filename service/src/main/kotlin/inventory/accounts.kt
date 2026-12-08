package inventory

import org.springframework.beans.factory.annotation.Value
import org.springframework.boot.ApplicationRunner
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.security.core.userdetails.User
import org.springframework.security.core.userdetails.UserDetailsService
import org.springframework.security.core.userdetails.UsernameNotFoundException
import org.springframework.security.crypto.password.PasswordEncoder
import org.springframework.stereotype.Service
import org.springframework.transaction.support.TransactionTemplate
import java.sql.ResultSet
import java.util.Locale
import java.util.UUID

data class Employee(
  val id: UUID,
  val username: String,
  val name: String,
  val role: String,
  val active: Boolean
)

data class DirectoryEmployee(val id: UUID, val username: String, val name: String)

data class AccountInput(val username: String, val name: String, val role: String, val password: String)
data class AccountState(val active: Boolean?)
data class PasswordChange(val currentPassword: String, val newPassword: String)

class EmployeeLogin(val id: UUID, val revision: Int, username: String, hash: String, role: String, active: Boolean) :
  User(username, hash, active, true, true, true, listOf(SimpleGrantedAuthority("ROLE_${role.uppercase(Locale.ROOT)}"))) {
  private companion object {
    const val serialVersionUID = 1L
  }
}

internal fun canonicalUsername(value: String) = value.trim().lowercase(Locale.ROOT)

internal fun validatedUsername(value: String): String {
  val login = canonicalUsername(value)
  if (!login.matches(Regex("[a-z0-9][a-z0-9-]{2,39}"))) invalid("Use 3–40 letters, numbers, or hyphens for the username.")
  return login
}

@Service
class Accounts(
  private val db: JdbcTemplate,
  private val encoder: PasswordEncoder,
  private val transaction: TransactionTemplate
) : UserDetailsService {
  private fun employee(rs: ResultSet) = Employee(
    rs.getObject("id", UUID::class.java), rs.getString("username"), rs.getString("name"),
    rs.getString("role"), rs.getBoolean("active")
  )

  override fun loadUserByUsername(value: String): EmployeeLogin =
    db.query("select * from employee where username = ?", { rs, _ ->
      EmployeeLogin(rs.getObject("id", UUID::class.java), rs.getInt("revision"), rs.getString("username"),
        rs.getString("password"), rs.getString("role"), rs.getBoolean("active"))
    }, canonicalUsername(value)).firstOrNull() ?: throw UsernameNotFoundException("Invalid credentials.")

  fun current(login: EmployeeLogin): Employee? =
    db.query("select * from employee where id = ? and active and revision = ?",
      { rs, _ -> employee(rs) }, login.id, login.revision).firstOrNull()

  fun list(filters: Map<String, String>): List<Employee> {
    val (where, args) = directoryFilter(filters)
    return db.query("select * from employee where $where order by username limit ?", { rs, _ -> employee(rs) }, *args,
      number(filters["limit"], 50, 1, 100))
  }

  fun directory(filters: Map<String, String>): List<DirectoryEmployee> {
    val (where, args) = directoryFilter(filters)
    return db.query("select id, username, name from employee where active and ($where) order by username limit ?", { rs, _ ->
      DirectoryEmployee(rs.getObject("id", UUID::class.java), rs.getString("username"), rs.getString("name"))
    }, *args, number(filters["limit"], 50, 1, 100))
  }

  private fun directoryFilter(filters: Map<String, String>): Pair<String, Array<Any>> {
    val after = filters["after"]?.let(::validatedUsername) ?: ""
    val search = filters["q"]?.trim()?.take(100)?.takeIf(String::isNotEmpty)
      ?: return "username > ?" to arrayOf(after)
    val literal = "%" + search.lowercase(Locale.ROOT).replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
    return "username > ? and (username like ? escape '!' or lower(name) like ? escape '!')" to arrayOf(after, literal, literal)
  }

  fun create(input: AccountInput): Employee {
    val login = validatedUsername(input.username)
    val name = cleanText(input.name, "full name", 100)
    if (input.role !in setOf("admin", "manager")) invalid("Unknown role.")
    val hash = passwordHash(input.password)
    val id = UUID.randomUUID()
    transaction.executeWithoutResult {
      db.update("insert into employee(id, username, name, password, role) values (?, ?, ?, ?, ?)",
        id, login, name, hash, input.role)
      reserveUsername(db, login, id)
    }
    return Employee(id, login, name, input.role, true)
  }

  fun setActive(id: UUID, active: Boolean, actor: UUID) {
    transaction.executeWithoutResult {
      db.queryForObject("select pg_advisory_xact_lock(811104)::text", String::class.java)
      val target = db.query("select * from employee where id = ?", { rs, _ -> employee(rs) }, id)
        .firstOrNull() ?: missing("Employee not found.")
      if (id == actor && !active) invalid("You cannot disable your own account.")
      if (target.active == active) return@executeWithoutResult
      if (!active && target.role == "admin" &&
        db.queryForObject("select count(*) from employee where role = 'admin' and active", Long::class.java) == 1L)
        conflict("At least one administrator must stay active.")
      db.update("update employee set active = ?, revision = revision + 1 where id = ?", active, id)
    }
  }

  fun password(login: EmployeeLogin, input: PasswordChange) {
    if (input.currentPassword.toByteArray().size !in 1..72) invalid("Current password is incorrect.")
    val hash = db.queryForObject("select password from employee where id = ?", String::class.java, login.id)
    if (hash == null || !encoder.matches(input.currentPassword, hash)) invalid("Current password is incorrect.")
    val updated = db.update("update employee set password = ?, revision = revision + 1 where id = ? and revision = ?",
      passwordHash(input.newPassword), login.id, login.revision)
    if (updated == 0) conflict("The account changed. Sign in again.")
  }

  private fun passwordHash(password: String): String {
    if (password.length < 12 || password.toByteArray().size > 72 || password.isBlank())
      invalid("Use at least 12 characters and at most 72 UTF-8 bytes.")
    return encoder.encode(password)
  }

  fun bootstrap(login: String, name: String, password: String) {
    if (password.isBlank()) return
    transaction.executeWithoutResult {
      db.queryForObject("select pg_advisory_xact_lock(811104)::text", String::class.java)
      if (db.queryForObject("select count(*) from employee", Long::class.java) == 0L)
        create(AccountInput(login, name, "admin", password))
    }
  }
}

@Configuration(proxyBeanMethods = false)
class InitialAccount {
  @Bean
  fun createAdministrator(accounts: Accounts, @Value("\${inventory.admin.username}") username: String,
    @Value("\${inventory.admin.name}") name: String, @Value("\${inventory.admin.password}") password: String) =
    ApplicationRunner { accounts.bootstrap(username, name, password) }
}

internal fun reserveUsername(db: JdbcTemplate, username: String, employee: UUID) {
  val inserted = db.update("insert into employee_username(username, employee) values (?, ?) on conflict do nothing", username, employee)
  if (inserted == 0) {
    val owner = db.queryForObject("select employee from employee_username where username = ?", UUID::class.java, username)
    if (owner != employee) conflict("That username is unavailable.")
  }
}
