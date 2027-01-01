import Foundation

enum AthenaSite: String {
    case workspace = "https://frontend-personal-assistant-production.up.railway.app"
    case lab = "https://athena-lab-athena-lab.up.railway.app"

    var entry: URL { URL(string: rawValue + "/mobile-lab.html")! }

    // The Lab popup inherits this list. The navigation delegate separately
    // restricts its top-level document to the issuer's sign-in page.
    var resourceRules: String {
        var rules = [#"{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}}"#,
                     #"{"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}}"#]
        for allowed in self == .lab ? [AthenaSite.lab, .workspace] : [.workspace] {
            let host = allowed.entry.host!.replacingOccurrences(of: ".", with: #"\\."#)
            for scheme in ["https", "wss"] {
                rules.append(#"{"trigger":{"url-filter":"^\#(scheme)://\#(host)/"},"action":{"type":"ignore-previous-rules"}}"#)
            }
        }
        return "[" + rules.joined(separator: ",") + "]"
    }

    func contains(_ url: URL?) -> Bool {
        guard let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        return parts.scheme == "https" && parts.percentEncodedHost == entry.host &&
            parts.user == nil && parts.password == nil && parts.port == nil &&
            parts.percentEncodedPath == entry.path && parts.query == nil
    }

    static func issuer(_ url: URL?, response: Bool = false) -> Bool {
        guard let url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        return parts.scheme == "https" && parts.percentEncodedHost == workspace.entry.host &&
            parts.user == nil && parts.password == nil && parts.port == nil &&
            parts.percentEncodedPath == "/lab-sign-in" && parts.query == nil &&
            ((response && parts.fragment == nil) ||
             parts.percentEncodedFragment?.range(of: #"^[A-Za-z0-9_-]{43}$"#, options: .regularExpression) != nil)
    }

    static func labRoute(_ url: URL) -> String? {
        let routes: Set<String> = ["overview", "studio", "ml", "quantum", "hybrid", "mathematics",
            "verification", "discovery", "experiments", "hardware", "advanced", "cryptography", "research", "settings"]
        let records: Set<String> = ["project", "graph", "revision", "experiment", "mlRun", "quantumRun", "hybridRun",
            "protocol", "discoveryCampaign", "campaign"]
        guard url.absoluteString.utf8.count <= 1200, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "athenalab", parts.percentEncodedHost == "open", parts.user == nil, parts.password == nil,
              parts.port == nil, parts.fragment == nil, parts.percentEncodedPath.hasPrefix("/lab/"),
              routes.contains(String(parts.percentEncodedPath.dropFirst(5))) else { return nil }
        let items = parts.queryItems ?? []
        guard Set(items.map(\.name)).count == items.count,
              items.allSatisfy({ records.contains($0.name) && $0.value.flatMap(UUID.init(uuidString:)) != nil }) else { return nil }
        var route = URLComponents()
        route.path = parts.path
        route.queryItems = items.isEmpty ? nil : items
        return route.string
    }
}
