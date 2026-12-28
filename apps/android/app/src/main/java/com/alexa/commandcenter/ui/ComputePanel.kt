package com.alexa.commandcenter.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.google.gson.JsonObject

@Composable
fun ComputePanel(state: AlexaUiState, submit: (JsonObject?) -> Unit, exit: () -> Unit) {
  BackHandler { if (!state.computeBusy) exit() }
  val data = state.compute
  Column(Modifier.fillMaxSize().safeDrawingPadding().imePadding().verticalScroll(rememberScrollState()).padding(20.dp),
    verticalArrangement = Arrangement.spacedBy(14.dp)) {
    Text("Cloud Compute", style=MaterialTheme.typography.headlineMedium)
    Text("Zero-spend preview • Provisioning unavailable. Local inference limits apply to registered local requests. Cloud jobs are simulated.")
    if (state.computeBusy) LinearProgressIndicator(Modifier.fillMaxWidth())
    if (state.computeError) Text("Couldn’t sync. Refresh before editing.",color=MaterialTheme.colorScheme.error)
    if (data != null) {
      val version = data.get("version").asInt
      var scope by remember { mutableStateOf("account") }
      val profiles=data.getAsJsonObject("profiles")
      val account = profiles.getAsJsonObject(scope) ?: JsonObject()
      val defaults=if(scope=="account") JsonObject() else profiles.getAsJsonObject("account") ?: JsonObject()
      var policy by remember(version,scope) { mutableStateOf(account.deepCopy()) }
      var confirm by remember { mutableStateOf(false) }
      var confirmLocal by remember { mutableStateOf(false) }
      Surface(shape=MaterialTheme.shapes.large,color=MaterialTheme.colorScheme.surfaceVariant,modifier=Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
          Text(if(data.get("stopped").asBoolean) "Paid compute blocked" else if(data.get("pro").asBoolean) "Pro  ·  Provisioning unavailable" else "Free · Local rehearsal", color=MaterialTheme.colorScheme.primary,style=MaterialTheme.typography.titleMedium)
          Row(Modifier.fillMaxWidth()) {
            listOf("running" to "Running objectives","agents" to "Agents on lease").forEach { (key,label) ->
              Column(Modifier.weight(1f)) {
                Text(data.get(key).asInt.toString(),style=MaterialTheme.typography.headlineSmall)
                Text(label,style=MaterialTheme.typography.bodySmall)
              }
            }
          }
          HorizontalDivider()
          val ceiling = profiles.getAsJsonObject("account")?.get("monthly")?.asInt ?: 0
          Text("Saved account cap  ·  "+String.format(java.util.Locale.US,"USD %.2f",ceiling/100.0)+" / month",style=MaterialTheme.typography.bodyMedium)
          Text("Balance, spend and worker health unavailable.",style=MaterialTheme.typography.bodySmall)
        }
      }
      val runtime = data.getAsJsonObject("localRuntime")
      if(runtime?.get("enabled")?.asBoolean == true) {
        Text("Actual local inference",style=MaterialTheme.typography.titleMedium)
        Text(if(runtime.get("stopped").asBoolean) "Stopped for this account" else "Registered local inference enabled")
        Text("${runtime.get("activeReservations").asInt} active reservations • Product units, not USD")
        runtime.getAsJsonArray("history")?.take(5)?.forEach { item ->
          val row=item.asJsonObject
          Text("${row.get("workload").asString} · ${row.get("state").asString} · ${row.get("units").asInt} units",style=MaterialTheme.typography.bodySmall)
        }
        if(!runtime.get("stopped").asBoolean) OutlinedButton(onClick={confirmLocal=true},enabled=!state.computeBusy) {Text("Emergency stop local inference")}
        if(confirmLocal) AlertDialog(onDismissRequest={confirmLocal=false},title={Text("Stop local inference?")},text={Text("Stops new registered local inference and cancels active requests on the next policy check. No self-service reset in preview.")},confirmButton={TextButton(onClick={confirmLocal=false;submit(JsonObject().apply{addProperty("localStop",true)})}){Text("Confirm local stop")}},dismissButton={TextButton(onClick={confirmLocal=false}){Text("Cancel")}})
      }
      if (data.get("rehearsal")?.asBoolean == true) RehearsalControls(data, state.computeBusy, state.computeError, submit)
      Text("Edit preferences",style=MaterialTheme.typography.titleMedium)
      Row(horizontalArrangement=Arrangement.spacedBy(10.dp)) {
        listOf("account","workspace").forEach { name ->
          FilterChip(scope==name,{scope=name},{Text(name.replaceFirstChar { it.uppercase() })})
        }
      }
      Text("Workspace values can only narrow account limits and permissions.")
      fun inherited(key:String) = policy.get(key) ?: defaults.get(key)
      Text("Preferred execution",style=MaterialTheme.typography.labelLarge)
      listOf("Local","Hybrid","Cloud","Automatic").chunked(2).forEach { pair ->
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
          pair.forEach { mode -> FilterChip((inherited("mode")?.asString ?: "Local")==mode,
            { policy=policy.deepCopy().apply { addProperty("mode",mode) } }, { Text(mode) },Modifier.weight(1f)) }
        }
      }
      Text("Hardware preference",style=MaterialTheme.typography.labelLarge)
      listOf("Automatic","CPU","High memory","GPU","Advanced").chunked(2).forEach { pair ->
        Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
          pair.forEach { hardware -> FilterChip((inherited("hardware")?.asString ?: "Automatic")==hardware,
            { policy=policy.deepCopy().apply { addProperty("hardware",hardware) } }, { Text(hardware) },Modifier.weight(1f)) }
        }
      }
      Text("Privacy & access",style=MaterialTheme.typography.titleMedium)
      listOf("localOnly" to "Keep inputs local","files" to "Allow selected files","external" to "External AI", "background" to "Unattended work","alerts" to "Budget alerts").forEach { (key,label) ->
        Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween) {
          Text(label,Modifier.weight(1f))
          Switch(inherited(key)?.asBoolean ?: (key=="localOnly" || key=="alerts"),
            { enabled -> policy=policy.deepCopy().apply { addProperty(key,enabled) } })
        }
      }
      Text("Local-only overrides transfers. Zero blocks spending. Paid changes always require approval.")
      Text("Budget • USD cents",style=MaterialTheme.typography.titleMedium)
      Text("No automatic payments. Alerts require a connected provider.",style=MaterialTheme.typography.bodySmall)
      listOf("monthly","daily","objective","session","hourly","lowBalance").forEach { key ->
        OutlinedTextField(value=(inherited(key)?.asInt ?: 0).toString(),onValueChange={ value ->
          value.toIntOrNull()?.takeIf { it in 0..10000000 }?.let { n -> policy=policy.deepCopy().apply { addProperty(key,n) } }
          if(value.isEmpty()) policy=policy.deepCopy().apply { addProperty(key,0) }
        },label={ Text(key.replaceFirstChar { it.uppercase() }+" limit (US cents)") },singleLine=true,modifier=Modifier.fillMaxWidth())
      }
      Text("Execution limits",style=MaterialTheme.typography.titleMedium)
      listOf(Triple("minutes",60,1440),Triple("idle",5,120),Triple("lifetime",120,1440),Triple("agents",1,100),Triple("objectives",1,50),Triple("environments",1,20)).forEach { (key, fallback, maximum) ->
        OutlinedTextField(value=(inherited(key)?.asInt ?: fallback).toString(),onValueChange={ value ->
          value.toIntOrNull()?.takeIf { it in 1..maximum }?.let { n -> policy=policy.deepCopy().apply { addProperty(key,n) } }
        },label={Text(key.replaceFirstChar { it.uppercase() }+" limit")},singleLine=true,modifier=Modifier.fillMaxWidth())
      }
      if(scope=="workspace") TextButton(onClick={policy=JsonObject()}) { Text("Inherit account settings") }
      Button(onClick={ submit(JsonObject().apply { addProperty("version",version);addProperty("scope",scope);add("changes",policy) }) },enabled=!state.computeBusy && !state.computeError && policy!=account,modifier=Modifier.fillMaxWidth()){Text("Save preferences")}
      if (!data.get("stopped").asBoolean) OutlinedButton(onClick={confirm=true},enabled=!state.computeBusy){Text("Emergency stop paid compute")}
      if(confirm) AlertDialog(onDismissRequest={confirm=false},title={Text("Block paid work?")},text={Text("This stops simulated cloud sessions and blocks paid work across this account. Local rehearsals are unaffected. No self-service reset.")},confirmButton={TextButton(onClick={confirm=false;submit(JsonObject().apply{addProperty("stop",true)})}){Text("Confirm stop")}},dismissButton={TextButton(onClick={confirm=false}){Text("Cancel")}})
    }
    OutlinedButton(onClick={submit(null)},enabled=!state.computeBusy){Text("Refresh saved settings")}
    TextButton(onClick=exit,enabled=!state.computeBusy){Text("Back")}
  }
}

@Composable
private fun RehearsalControls(data: JsonObject, busy: Boolean, error: Boolean, submit: (JsonObject?) -> Unit) {
  var expanded by remember { mutableStateOf(false) }
  var placement by remember { mutableStateOf("Local") }
  var hardware by remember { mutableStateOf("CPU") }
  var minutes by remember { mutableStateOf("1") }
  var agents by remember { mutableStateOf("1") }
  var workload by remember { mutableStateOf("workspace") }
  var pending by remember { mutableStateOf<JsonObject?>(null) }
  val cloudAllowed = data.get("pro")?.asBoolean == true && data.get("stopped")?.asBoolean == false
  val canStart = data.get("localRehearsal")?.asBoolean == true && (placement == "Local" || cloudAllowed)
  val quoteMinutes = minutes.toIntOrNull()?.takeIf { it in 1..120 }
  val quoteAgents = agents.toIntOrNull()?.takeIf { it in 1..15 }
  val rate = if(placement == "Local") 0 else when(hardware) { "Memory" -> 30; "GPU" -> 90; else -> 12 }
  val runs = data.getAsJsonArray("lab")
  OutlinedButton(onClick={expanded=!expanded},modifier=Modifier.fillMaxWidth()) { Text(if(expanded) "Hide rehearsals" else "Manage zero-spend rehearsals") }
  if(!expanded) return
  Text("Zero-spend rehearsal",style=MaterialTheme.typography.titleLarge)
  Text("Synthetic lifecycle only. No jobs or resources rented. Actual charges: $0.00.")
  Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
    listOf("Local","Cloud").forEach { value -> FilterChip(placement==value,{placement=value;hardware="CPU"},{Text(value)},enabled=!busy && pending==null && (value=="Local" || cloudAllowed)) }
  }
  if(!cloudAllowed) Text("Free supports local rehearsal. Cloud simulation requires active Pro and no account stop.")
  Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) {
    listOf("CPU","Memory","GPU").forEach { value -> FilterChip(hardware==value,{hardware=value},{Text(value)},enabled=!busy && pending==null && placement=="Cloud") }
  }
  OutlinedTextField(minutes,{minutes=it.filter(Char::isDigit).take(3)},label={Text("Duration (minutes)")},enabled=!busy && pending==null,singleLine=true,modifier=Modifier.fillMaxWidth())
  OutlinedTextField(agents,{agents=it.filter(Char::isDigit).take(2)},label={Text("Agents")},enabled=!busy && pending==null,singleLine=true,modifier=Modifier.fillMaxWidth())
  listOf("workspace","conversation","engineering","workforce","schedule").chunked(2).forEach { pair ->
    Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) { pair.forEach { value -> FilterChip(workload==value,{workload=value},{Text(value)},enabled=!busy && pending==null) } }
  }
  Text("Estimated simulated hold: "+(quoteMinutes?.let { (rate*it+59)/60 }?.toString() ?: "Invalid")+" US cents")
  Button(onClick={pending=JsonObject().apply {
    addProperty("action","start");addProperty("id",java.util.UUID.randomUUID().toString());addProperty("approved",true)
    add("quote",JsonObject().apply {addProperty("placement",placement);addProperty("hardware",hardware);addProperty("minutes",quoteMinutes);addProperty("agents",quoteAgents);addProperty("workload",workload)})
  }},enabled=!busy && !error && canStart && quoteMinutes!=null && quoteAgents!=null && pending==null,modifier=Modifier.fillMaxWidth()) {Text("Review rehearsal")}
  pending?.let { command ->
    AlertDialog(onDismissRequest={if(!busy) pending=null},title={Text("Confirm zero-spend rehearsal")},text={Text("Only synthetic usage is recorded. Cloud rehearsal requires saved access, spending and time limits. No actual charge.")},confirmButton={TextButton(onClick={pending=null;submit(command)},enabled=!busy){Text("Confirm rehearsal")}},dismissButton={TextButton(onClick={pending=null},enabled=!busy){Text("Cancel")}})
  }
  Text("Rehearsal history",style=MaterialTheme.typography.titleMedium)
  if(runs==null || runs.size()==0) Text("No rehearsals yet.")
  runs?.forEach { item ->
    val run=item.asJsonObject; val quote=run.getAsJsonObject("quote"); val status=run.get("status").asString
    Surface(shape=MaterialTheme.shapes.large,color=MaterialTheme.colorScheme.surfaceVariant,modifier=Modifier.fillMaxWidth()) {
      Column(Modifier.padding(12.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
        Text("${quote.get("placement")?.asString ?: "Cloud"} · ${quote.get("hardware").asString} · $status",style=MaterialTheme.typography.titleMedium)
        Text("${run.get("seconds").asInt}s · Held ${run.get("reserved").asInt}¢ · Used ${run.get("used").asInt}¢ simulated")
        Text("Checkpoint ${run.get("saved").asInt}s · ${run.get("reason").asString}")
        if(run.get("artifact")?.isJsonNull == false) Text(run.get("artifact").asString)
        if(status=="running" || status=="paused") {
          listOf(if(status=="running") "pause" else "resume","checkpoint","finish","terminate").chunked(2).forEach { actions ->
            Row(horizontalArrangement=Arrangement.spacedBy(8.dp)) { actions.forEach { action ->
              OutlinedButton(enabled=!busy && !error,onClick={submit(JsonObject().apply {addProperty("action",action);addProperty("id",run.get("id").asString)})},modifier=Modifier.weight(1f)) {Text(action.replaceFirstChar { it.uppercase() })}
            } }
          }
        }
      }
    }
  }
  OutlinedButton(onClick={submit(null)},enabled=!busy,modifier=Modifier.fillMaxWidth()) {Text("Refresh rehearsals")}
}
