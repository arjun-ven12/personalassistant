package com.alexa.commandcenter.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.alexa.commandcenter.model.*

private val roles = listOf("Student", "Software developer", "Engineer", "Researcher", "Founder or entrepreneur", "Business owner", "Marketer", "Advertising professional", "Designer", "Content creator", "Data analyst", "Business professional", "Educator", "Independent professional", "Other")
private val roleGoals = mapOf("Student" to listOf("Learn a subject", "Research a topic"), "Software developer" to listOf("Build software", "Debug and review code"), "Engineer" to listOf("Design architecture", "Automate work"), "Researcher" to listOf("Analyse literature", "Plan an experiment"), "Founder or entrepreneur" to listOf("Research a market", "Develop a product"), "Business owner" to listOf("Plan business strategy"), "Marketer" to listOf("Plan campaigns", "Research audiences"), "Advertising professional" to listOf("Plan campaigns", "Create content"), "Designer" to listOf("Explore creative concepts"), "Content creator" to listOf("Create content"), "Data analyst" to listOf("Analyse data"))
private val headings = listOf("Welcome to Athena", "What do you do?", "What would you like to achieve?", "How do you like to work?", "Your personalised workspace", "Your first objective", "Enter Athena")

@Composable
fun MobileOnboarding(profile: OnboardingProfile, busy: Boolean, error: String?, close: () -> Unit, save: (OnboardingUpdate) -> Unit, canPrepareObjective: Boolean = true) {
  var draft by remember(profile.version) { mutableStateOf(if (profile.preferences.completed) profile.preferences.copy(stage = 2, completed = false) else profile.preferences) }
  val valid = when (draft.stage) { 2 -> draft.roles.isNotEmpty() || draft.customRole.isNotBlank(); 3 -> draft.objectives.isNotEmpty() || draft.customObjective.isNotBlank(); 4 -> draft.experience != null; 6 -> draft.firstObjective.isNotBlank(); else -> true }
  Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().padding(20.dp)) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) { Text("ATHENA", style = MaterialTheme.typography.titleLarge); TextButton(onClick = close, enabled = !busy) { Text("Close") } }
    LinearProgressIndicator(progress = { draft.stage / 7f }, modifier = Modifier.fillMaxWidth())
    Spacer(Modifier.height(12.dp))
    Text("${draft.stage} / 7", style = MaterialTheme.typography.labelMedium)
    Text(headings[(draft.stage - 1).coerceIn(0, 6)], style = MaterialTheme.typography.headlineLarge)
    Column(Modifier.weight(1f).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
      when (draft.stage) {
        1 -> Text("Coordinate specialised intelligence across engineering, research, creativity and business.", style = MaterialTheme.typography.bodyLarge)
        2 -> {
          Text("Choose all roles that describe you.")
          roles.forEach { role -> FilterChip(selected = role in draft.roles, onClick = { draft = draft.copy(roles = if (role in draft.roles) draft.roles - role else draft.roles + role) }, label = { Text(role) }, modifier = Modifier.fillMaxWidth()) }
          OutlinedTextField(draft.customRole, { draft = draft.copy(customRole = it.take(160)) }, label = { Text("Something else") }, modifier = Modifier.fillMaxWidth())
        }
        3 -> {
          (draft.roles.flatMap { roleGoals[it].orEmpty() } + listOf("Organise projects", "Automate work")).distinct().forEach { goal -> FilterChip(selected = goal in draft.objectives, onClick = { draft = draft.copy(objectives = if (goal in draft.objectives) draft.objectives - goal else draft.objectives + goal) }, label = { Text(goal) }, modifier = Modifier.fillMaxWidth()) }
          OutlinedTextField(draft.customObjective, { draft = draft.copy(customObjective = it.take(300)) }, label = { Text("Another goal") }, modifier = Modifier.fillMaxWidth())
        }
        4 -> listOf("exploring" to "Just exploring", "comfortable" to "Comfortable with AI", "experienced" to "Experienced professional", "autonomous" to "Advanced workflows").forEach { (value, label) -> FilterChip(selected = draft.experience == value, onClick = { draft = draft.copy(experience = value) }, label = { Text(label) }, modifier = Modifier.fillMaxWidth()) }
        5 -> profile.recommendations.forEach { recommendation -> Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(16.dp)) { Text(recommendation.label, style = MaterialTheme.typography.titleMedium); Text(recommendation.description) } } }
        6 -> {
          Text("Select or customise a first objective. You can review it before starting work.")
          (draft.objectives + listOf(draft.customObjective).filter { it.isNotBlank() }).distinct().forEach { goal -> FilterChip(selected = draft.firstObjective == goal, onClick = { draft = draft.copy(firstObjective = goal) }, label = { Text(goal) }) }
          OutlinedTextField(draft.firstObjective, { draft = draft.copy(firstObjective = it.take(500)) }, label = { Text("First objective") }, modifier = Modifier.fillMaxWidth())
        }
        7 -> { Text(draft.firstObjective, style = MaterialTheme.typography.titleLarge); Text(if (canPrepareObjective) "Your preferences will follow your account. Open Objectives to review and create your first task." else "Your first objective is saved for future review.") }
      }
      error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
    }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
      OutlinedButton(onClick = { draft = draft.copy(stage = draft.stage - 1) }, enabled = draft.stage > 1 && !busy, modifier = Modifier.weight(1f).heightIn(min = 52.dp)) { Text("Back") }
      Button(onClick = { save(OnboardingUpdate(profile.version, draft.copy(stage = (draft.stage + 1).coerceAtMost(7), completed = draft.stage == 7))) }, enabled = valid && !busy, modifier = Modifier.weight(1f).heightIn(min = 52.dp)) { Text(if (busy) "Saving…" else if (draft.stage == 7) "Enter Athena" else "Continue") }
    }
  }
}

@Composable
fun CommercialAccountScreen(state: AlexaUiState, onPersonalise: () -> Unit, onSignOut: () -> Unit, onCompute: () -> Unit = {}) {
  Column(Modifier.fillMaxSize().safeDrawingPadding().padding(24.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
    Text("ATHENA OS", style = MaterialTheme.typography.titleLarge)
    Text("Account workspace", style = MaterialTheme.typography.headlineLarge)
    state.commercialStatus?.account?.let { Text("${it.plan} · ${it.state}", style = MaterialTheme.typography.titleMedium) }
    state.commercialStatus?.availableUnits?.let { Text("$it product units available") }
    Text("Your account preferences are available. Commercial execution is pending capability review.")
    OutlinedButton(onClick=onCompute,modifier=Modifier.fillMaxWidth()) { Text("Cloud Compute") }
    Button(onClick = onPersonalise, enabled = !state.onboardingBusy, modifier=Modifier.fillMaxWidth().heightIn(min=52.dp)) { Text("Personalise Athena") }
    state.onboardingError?.let { Text(it,color=MaterialTheme.colorScheme.error) }
    OutlinedButton(onClick = onSignOut,modifier=Modifier.fillMaxWidth().heightIn(min=52.dp)) { Text("Sign out") }
  }
}
