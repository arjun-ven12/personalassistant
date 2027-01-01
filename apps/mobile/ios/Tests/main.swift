import Foundation

let workspace = AthenaSite.workspace
let lab = AthenaSite.lab
let entry = "/mobile-lab.html"
func url(_ value: String) -> URL { URL(string: value)! }

precondition(workspace.contains(url(workspace.rawValue + entry + "#/conversation")))
precondition(lab.contains(lab.entry))
for invalid in [lab.entry.absoluteString, workspace.rawValue + entry + "?redirect=x",
                workspace.rawValue + entry + "/", workspace.rawValue + ":443" + entry,
                workspace.rawValue + ".invalid" + entry, workspace.rawValue + "/lab-sign-in",
                "file:///mobile-lab.html", "https://user@" + workspace.entry.host! + entry] {
    precondition(!workspace.contains(url(invalid)))
}

let challenge = String(repeating: "A", count: 43)
let signIn = workspace.rawValue + "/lab-sign-in"
precondition(AthenaSite.issuer(url(signIn + "#" + challenge)))
precondition(AthenaSite.issuer(url(signIn), response: true))
for invalid in [signIn, signIn + "#bad", lab.rawValue + "/lab-sign-in#" + challenge,
                signIn + "?redirect=x#" + challenge] {
    precondition(!AthenaSite.issuer(url(invalid)))
}

let id = "550e8400-e29b-41d4-a716-446655440000"
let route = "athenalab://open/lab/studio"
precondition(AthenaSite.labRoute(url(route + "?project=" + id)) == "/lab/studio?project=" + id)
for invalid in [route + "?project=bad", route + "?project=" + id + "&project=" + id,
                route + "?other=" + id, route + "#x", route + "/bad", "athenalab://open/lab/unknown",
                "athenalab://other/lab/studio", "athenalab://open/lab/%73tudio",
                route + "?project=" + String(repeating: "a", count: 1200)] {
    precondition(AthenaSite.labRoute(url(invalid)) == nil)
}

for site in [workspace, lab] {
    let rules = try JSONSerialization.jsonObject(with: Data(site.resourceRules.utf8)) as! [[String: Any]]
    for rule in rules {
        let trigger = rule["trigger"] as! [String: String]
        _ = try NSRegularExpression(pattern: trigger["url-filter"]!)
    }
    precondition(rules.count == (site == .workspace ? 4 : 6))
}
print("Athena navigation policy checks passed.")
