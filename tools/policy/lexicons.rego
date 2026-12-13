# Lexicons are filed by NSID, and a new group under computer.localnetwork is a tool's own
# (.github/NEW_PROJECT.md, "Lexicons, tokens and the website's tool pages").
package lexicons

import data.lib

# The lexicon documents: every JSON file under lexicons/ except the manifest `lex install` pins the network ones in.
documents := lib.paths("lexicons/**/*.json") - {"lexicons/network.json"}

# The website's records, which predate tool groups, and the groups several tools share. A new
# shared group goes here on purpose, named for what its records are.
shared := {"attribution", "audit", "booking", "defs", "directory", "dj", "epk", "event", "flags", "follow", "listing", "moderation", "party", "people", "performer", "permissions", "planner", "profile", "section", "show", "space", "staff", "venue"}

deny contains msg if {
	some path in documents
	want := replace(trim_suffix(trim_prefix(path, "lexicons/"), ".json"), "/", ".")
	object.get(lib.file(path), "id", null) != want
	msg := sprintf("%s: its id should be %s, the NSID its path spells", [path, want])
}

deny contains msg if {
	some path in documents
	startswith(path, "lexicons/computer/localnetwork/")
	group := trim_suffix(split(trim_prefix(path, "lexicons/computer/localnetwork/"), "/")[0], ".json")
	not allowed(group)
	msg := sprintf("%s: put a tool's records under computer.localnetwork.<tool>, or add %q to the shared groups in tools/policy/lexicons.rego", [path, group])
}

# Other authorities' lexicons come from the network, pinned in the manifest `lex install` reads, never vendored.
deny contains msg if {
	some path in documents
	not startswith(path, "lexicons/computer/")
	msg := sprintf("%s: other authorities' lexicons come from the network, not the repo: add the NSID to the lexicon manifest instead", [path])
}

# Every string in our lexicons has a limit: a format, or a maxLength (and a maxGraphemes, for text
# people write). goat's lint reports a missing one only at info level, beside lints we don't hold
# to, and without naming the field.
deny contains msg if {
	some path in documents
	startswith(path, "lexicons/computer/")
	some field in unlimited(lib.file(path))
	msg := sprintf("%s: %s needs a maxLength (and a maxGraphemes, for text people write) or a format", [path, field])
}

# Where each string without a limit is in `document`, as its keys joined with dots.
unlimited(document) := {concat(".", [sprintf("%v", [step]) | some step in at]) |
	walk(document, [at, value])
	value.type == "string"
	count(object.keys(value) & {"format", "maxLength", "maxGraphemes"}) == 0
}

# Every definition in our lexicons uses only the keys its type has, so a misspelled or miscased one (`maxlength`)
# fails. goat's unexpected-field lint sees only a document's top level: its definitions are decoded
# without DisallowUnknownFields. The keys are the Lexicon spec's, plus permission spaces'.
deny contains msg if {
	some path in documents
	startswith(path, "lexicons/computer/")
	some [at, key, type] in unknown_keys(lib.file(path))
	msg := sprintf("%s: %s has %q, which a %s definition doesn't have", [path, at, key, type])
}

# Each key in `document` that its definition's type doesn't have, as [where, key, type].
unknown_keys(document) := {[concat(".", [sprintf("%v", [step]) | some step in at]), key, value.type] |
	walk(document, [at, value])
	is_string(value.type)
	some key in ((object.keys(value) - definition_keys[value.type]) - {"type", "description"})
}

definition_keys := {
	"null": set(),
	"boolean": {"default", "const"},
	"integer": {"minimum", "maximum", "enum", "default", "const"},
	"string": {"format", "maxLength", "minLength", "maxGraphemes", "minGraphemes", "knownValues", "enum", "default", "const"},
	"bytes": {"minLength", "maxLength"},
	"cid-link": set(),
	"blob": {"accept", "maxSize"},
	"array": {"items", "minLength", "maxLength"},
	"object": {"properties", "required", "nullable"},
	"params": {"properties", "required"},
	"token": set(),
	"ref": {"ref"},
	"union": {"refs", "closed"},
	"unknown": set(),
	"record": {"key", "record"},
	"query": {"parameters", "output", "errors"},
	"procedure": {"parameters", "input", "output", "errors"},
	"subscription": {"parameters", "message", "errors"},
	"permission-set": {"title", "title:lang", "detail", "detail:lang", "permissions"},
	"permission": {"resource", "collection", "action", "lxm", "aud", "inheritAud", "accept", "authority", "skey", "spaceType", "manage"},
	"space": {"key", "title", "collections"},
}

allowed(group) if group in shared

allowed(group) if group in lib.apps

# A tool's OAuth permission set sits beside the groups, as locallibraryPublishing does.
allowed(group) if {
	some app in lib.apps
	group == sprintf("%sPublishing", [app])
}
