package inventory

import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.http.ResponseEntity
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.jdbc.core.PreparedStatementCallback
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RestController
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody

@RestController
class PortableCatalog(private val db: JdbcTemplate, manager: PlatformTransactionManager) {
  private val snapshot = TransactionTemplate(manager).apply { isReadOnly = true }

  @GetMapping("/api/catalog-transfer")
  fun export(): ResponseEntity<StreamingResponseBody> {
    val output = StreamingResponseBody { stream ->
      val writer = stream.bufferedWriter(Charsets.UTF_8)
      snapshot.executeWithoutResult {
        writer.write("""{"type":"catalog","version":1,"images":"authenticated-image-api"}""")
        writer.newLine()
        db.execute("""
          select jsonb_build_object('type', 'product', 'id', id, 'version', version, 'created', created,
            'archived', deleted, 'data', data) from product order by id
        """.trimIndent(), PreparedStatementCallback<Unit> { statement ->
          statement.fetchSize = 500
          statement.executeQuery().use { rows ->
            while (rows.next()) {
              writer.write(rows.getString(1))
              writer.newLine()
            }
          }
        })
        writer.flush()
      }
    }
    return ResponseEntity.ok().contentType(MediaType.parseMediaType("application/x-ndjson"))
      .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=catalog-v1.ndjson")
      .header(HttpHeaders.CACHE_CONTROL, "no-store").body(output)
  }
}
