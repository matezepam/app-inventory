package inventory

import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.support.TransactionTemplate
import org.springframework.web.bind.annotation.*
import java.time.LocalDate
import java.time.ZoneId
import java.util.UUID

@Service
class Sales(private val db: JdbcTemplate, manager: PlatformTransactionManager) {
  private val snapshot = TransactionTemplate(manager).apply {
    isReadOnly = true
    isolationLevel = TransactionDefinition.ISOLATION_REPEATABLE_READ
  }
  private val storeZone = ZoneId.of("America/Guayaquil")

  fun record(work: UUID, product: UUID, units: Int, change: UUID) {
    db.update("insert into sale(id, product, units, last_change) values (?, ?, ?, ?)", work, product, units, change)
    notifyChange()
  }

  fun tracks(change: UUID): Boolean = db.queryForObject(
    "select exists(select 1 from sale where last_change = ?)", Boolean::class.java, change
  ) == true

  fun reverse(previous: UUID, change: UUID) {
    val updated = db.update("update sale set active = not active, last_change = ? where last_change = ?", change, previous)
    if (updated > 0) notifyChange()
  }

  private fun notifyChange() {
    db.queryForObject("select pg_notify('andes_sales', '')::text", String::class.java)
  }

  fun statistics(days: Int, mode: String, page: Int, limit: Int): Map<String, Any> = snapshot.execute {
    val end = LocalDate.now(storeZone)
    val start = end.minusDays(days.toLong() - 1)
    val sold = db.queryForList("""
      select sold_on as day, sum(units) as units from sale
      where active and sold_on between ? and ? group by sold_on
    """.trimIndent(), start, end).associate { it["day"].toString() to (it["units"] as Number).toLong() }
    val trend = (0 until days).map { day ->
      val date = start.plusDays(day.toLong()).toString()
      mapOf("day" to date, "units" to (sold[date] ?: 0L))
    }
    val totals = db.queryForMap("""
      select
        (select count(distinct product) from sale where active and sold_on between ? and ?) as sold,
        (select count(*) from product p where not deleted and not exists (
          select 1 from sale where active and product = p.id and sold_on between ? and ?
        )) as unsold
    """.trimIndent(), start, end, start, end)
    val offset = (page - 1) * limit
    val rows = if (mode == "sold") db.queryForList("""
      select p.id, p.data->>'name' as name, p.data->>'sku' as sku, p.data->>'color' as color,
        p.data->>'size' as size, p.deleted as archived,
        sum(s.units) as units, count(*) as sales, max(s.sold_on) as latest
      from sale s join product p on p.id = s.product
      where s.active and s.sold_on between ? and ?
      group by p.id order by sum(s.units) desc, p.id limit ? offset ?
    """.trimIndent(), start, end, limit, offset)
    else db.queryForList("""
      select p.id, p.data->>'name' as name, p.data->>'sku' as sku, p.data->>'color' as color,
        p.data->>'size' as size, false as archived, 0 as units, 0 as sales, null as latest
      from product p where not deleted and not exists (
        select 1 from sale where active and product = p.id and sold_on between ? and ?
      ) order by p.created desc, p.id limit ? offset ?
    """.trimIndent(), start, end, limit, offset)
    val total = totals.getValue(if (mode == "sold") "sold" else "unsold")
    mapOf(
      "units" to sold.values.sum(), "sold" to totals.getValue("sold"), "unsold" to totals.getValue("unsold"),
      "trend" to trend, "items" to rows, "total" to total, "page" to page, "limit" to limit
    )
  } ?: error("Sales snapshot could not be read.")
}

@RestController
@RequestMapping("/api/statistics")
class SalesApi(private val sales: Sales) {
  @GetMapping
  fun statistics(@RequestParam params: Map<String, String>): Map<String, Any> {
    val days = number(params["days"], 30, 7, 90)
    val mode = params["mode"] ?: "sold"
    if (days !in setOf(7, 30, 90) || mode !in setOf("sold", "unsold")) invalid("Invalid sales filter.")
    return sales.statistics(days, mode, number(params["page"], 1, 1, 100000), number(params["limit"], 20, 1, 50))
  }
}
