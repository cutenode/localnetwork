# GitHub's docs give a needed job's result as success, failure, cancelled or skipped, but a call
# whose jobs GitHub cancelled on its own (a macOS leg that got no runner) ends `abandoned`. A
# condition that names only the failing results lets that through, as the passed gate's did for
# three merge queue groups with Windows failing (LOC-1703), so conditions name the results that pass.
package results

import data.lib

lets_unknown_results_pass := `\.result != '(failure|cancelled)'|!\s*contains\(needs\.\*\.result, '(failure|cancelled)'\)`

# Every job's and step's `if`, in workflows and composite actions, as {path, if}.
conditions contains {"path": path, "if": job["if"]} if {
	some path in lib.paths(".github/workflows/*.yml")
	some job in lib.file(path).jobs
}

conditions contains {"path": s.path, "if": s.step["if"]} if some s in lib.steps

deny contains msg if {
	some c in conditions
	regex.match(lets_unknown_results_pass, sprintf("%v", [c["if"]]))
	msg := sprintf("%s: `if: %s` lets through any result but failure and cancelled, and GitHub reports others (abandoned); check for success instead", [c.path, c["if"]])
}
