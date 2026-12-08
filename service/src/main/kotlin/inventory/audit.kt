package inventory

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import org.flywaydb.core.Flyway
import org.springframework.beans.factory.annotation.Value
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.springframework.scheduling.annotation.Scheduled
import org.springframework.stereotype.Service
import org.springframework.transaction.support.TransactionTemplate
import java.util.UUID

@Service
class Audit(
  private val primary: JdbcTemplate,
  private val transaction: TransactionTemplate,
  private val json: ObjectMapper,
  @Value("\${inventory.audit.url}") url: String,
  @Value("\${inventory.audit.user}") user: String,
  @Value("\${inventory.audit.password}") password: String
) {
  private val journal = JdbcTemplate(DriverManagerDataSource(url, user, password))

  init {
    Flyway.configure().dataSource(journal.dataSource).locations("classpath:db/audit")
      .sqlMigrationPrefix("v").sqlMigrationSeparator("-")
      .baselineOnMigrate(true).baselineVersion("0").load().migrate()
  }

  @Scheduled(fixedDelay = 2000)
  fun publish() {
    transaction.executeWithoutResult {
      val batch = primary.queryForList("select * from outbox order by happened limit 100 for update skip locked")
      for (row in batch) {
        journal.update("insert into event(id, happened, data) values (?, ?, ?::jsonb) on conflict do nothing",
          row["id"], row["happened"], row["event"].toString())
        primary.update("delete from outbox where id = ?", row["id"])
      }
      primary.update("delete from review where expires < now() - interval '1 day'")
    }
  }

  fun get(id: UUID): JsonNode = journal.query("select data from event where id = ?",
    { rs, _ -> json.readTree(rs.getString(1)) }, id).firstOrNull() ?: missing("Event not found.")

  fun list(page: Int, limit: Int, user: String?): Map<String, Any> {
    val actor = user?.trim()?.lowercase(java.util.Locale.ROOT)?.takeIf(String::isNotEmpty)
    val where = if (actor == null) "" else "where data #>> '{actor,id}' = ? or data #>> '{actor,username}' = ?"
    val filters = if (actor == null) emptyArray() else arrayOf(actor, actor)
    val total = journal.queryForObject("select count(*) from event $where", Long::class.java, *filters) ?: 0L
    val items = journal.query("""
      select data || jsonb_build_object('happened', happened) from event $where
      order by happened desc, id limit ? offset ?
    """.trimIndent(), { rs, _ -> json.readTree(rs.getString(1)) }, *filters, limit, (page - 1) * limit)
    return mapOf("items" to items, "total" to total, "page" to page, "limit" to limit)
  }
}
