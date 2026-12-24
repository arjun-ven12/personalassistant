package com.alexa.commandcenter.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.net.URI

internal enum class WebWorkspace(val title: String, val path: String) {
  Overview("Dashboard", "/"), Voice("Voice & personality", "/voice"),
  Memory("Memory & knowledge", "/memory"), Automation("Automation & tasks", "/automation"),
  Skills("Skills", "/skills"), Apps("Applications & integrations", "/applications"),
  Workspace("Workspace", "/workspace"), Devices("Devices", "/devices"),
  Spatial("Spatial controls", "/spatial"), Models("AI providers", "/ai"),
  Services("Cross-company services", "/services"), Security("Security & audit", "/security"),
  Campaigns("Marketing studio", "/marketing"), Engineering("Engineering studio", "/engineering"),
  Agents("Agent studio", "/agents"), Workflows("Workflow studio", "/workflows"),
  Objectives("Objective portfolio", "/objectives"), Companies("Companies", "/companies"),
  Portfolio("Portfolio", "/portfolio"), Approvals("Approvals", "/approvals"),
  Conversation("Conversation", "/conversation");

  fun address(origin: String): String? {
    val uri = runCatching { URI(origin) }.getOrNull() ?: return null
    val host = uri.host ?: return null
    if (uri.scheme != "https" || host.trimEnd('.').endsWith(".invalid", true) ||
      uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null ||
      uri.rawPath !in listOf("", "/") || uri.port == 0 || uri.port > 65535) return null
    return uri.resolve(path).toASCIIString()
  }
}

private data class Shortcut(val name: String, val icon: ImageVector, val target: String)
private val quick = listOf(
  Shortcut("Business", Icons.Outlined.Business, "Business"),
  Shortcut("Scan", Icons.Outlined.DocumentScanner, "Documents"),
  Shortcut("Agents", Icons.Outlined.Groups, "Workforce"),
  Shortcut("Build", Icons.Outlined.Code, "Engineering"),
)
private val sections = listOf(
  "Workspace" to listOf(
    quick[0].copy(name = "Business & campaigns"), quick[1].copy(name = "Documents & scans"),
    Shortcut("Objectives", Icons.Outlined.Flag, "Objectives"), quick[2].copy(name = "Workforce & agents"),
    quick[3].copy(name = "Engineering"), Shortcut("Workflows", Icons.Outlined.AccountTree, "Workflows"),
    Shortcut("Experiments", Icons.Outlined.Science, "Experiments"), Shortcut("Economy", Icons.Outlined.Insights, "Economy"),
  ),
  "Account" to listOf(
    Shortcut("Approvals", Icons.Outlined.TaskAlt, "Approvals"), Shortcut("Activity", Icons.Outlined.History, "Activity"),
    Shortcut("System & notifications", Icons.Outlined.Settings, "System"), Shortcut("Lock Athena", Icons.Outlined.Lock, "Lock"),
  )
)

@Composable
internal fun QuickActions(open: (String) -> Unit) {
  Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    quick.forEach { item ->
      Surface(onClick = { open(item.target) }, modifier = Modifier.weight(1f), shape = RoundedCornerShape(18.dp), color = AlexaSurface) {
        Column(Modifier.padding(vertical = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
          Icon(item.icon, null, tint = AlexaPrimary)
          Spacer(Modifier.height(6.dp))
          Text(item.name, style = MaterialTheme.typography.labelMedium)
        }
      }
    }
  }
}

@Composable
internal fun PhoneDirectory(origin: String, open: (String) -> Unit) {
  var query by remember { mutableStateOf("") }
  var failed by remember { mutableStateOf(false) }
  val browser = LocalUriHandler.current
  val matches = sections.map { (label, entries) -> label to entries.filter { it.name.contains(query.trim(), true) } }
  val pages = WebWorkspace.entries.filter { it.title.contains(query.trim(), true) }
  Column(Modifier.fillMaxSize().padding(horizontal = 18.dp)) {
    Text("Explore", Modifier.padding(vertical = 12.dp), style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
    OutlinedTextField(query, { query = it.take(80) }, Modifier.fillMaxWidth(), singleLine = true,
      shape = RoundedCornerShape(18.dp), placeholder = { Text("Search Athena") },
      leadingIcon = { Icon(Icons.Outlined.Search, null) },
      trailingIcon = { if (query.isNotEmpty()) IconButton(onClick = { query = "" }) { Icon(Icons.Outlined.Close, "Clear search") } })
    if (failed) Text("Couldn’t open the browser.", color = AlexaRed)
    key(query) {
      LazyColumn(verticalArrangement = Arrangement.spacedBy(3.dp), contentPadding = PaddingValues(bottom = 24.dp)) {
        matches.forEach { (label, entries) ->
          if (entries.isNotEmpty()) item { GroupTitle(label) }
          items(entries) { entry -> DirectoryRow(entry.name, entry.icon, false, true) { open(entry.target) } }
        }
        if (pages.isNotEmpty()) {
          val configured = WebWorkspace.Overview.address(origin) != null
          item {
            GroupTitle("Athena on the web")
            Text(if (configured) "Opens in your browser. Check your signed-in account and company."
              else "This build needs a configured HTTPS dashboard address.", Modifier.padding(bottom = 12.dp),
              style = MaterialTheme.typography.bodySmall, color = AlexaMutedContent)
          }
          items(pages) { page ->
            val address = page.address(origin)
            DirectoryRow(page.title, Icons.Outlined.Language, true, address != null) {
              if (address != null) failed = try { browser.openUri(address); false } catch (_: IllegalArgumentException) { true }
            }
          }
        } else if (matches.all { it.second.isEmpty() }) item { GroupTitle("No matching tools") }
      }
    }
  }
}

@Composable
private fun GroupTitle(label: String) {
  Text(label, Modifier.padding(top = 20.dp, bottom = 8.dp), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
}

@Composable
private fun DirectoryRow(label: String, icon: ImageVector, web: Boolean, enabled: Boolean, action: () -> Unit) {
  Surface(onClick = action, enabled = enabled, color = AlexaSurface, shape = RoundedCornerShape(14.dp)) {
    Row(Modifier.fillMaxWidth().heightIn(min = 58.dp).padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
      Icon(icon, null, tint = if (enabled) AlexaPrimary else AlexaMutedContent)
      Text(label, Modifier.weight(1f).padding(horizontal = 14.dp), color = if (enabled) AlexaContent else AlexaMutedContent)
      Icon(if (web) Icons.Outlined.OpenInNew else Icons.Outlined.ChevronRight, if (web) "Browser" else null, tint = AlexaMutedContent)
    }
  }
}
