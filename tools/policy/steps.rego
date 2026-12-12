# What the runner needs of each step, in the workflows and the composite actions, which actionlint
# doesn't read.
package steps

import data.lib

# The runner won't load a step that uses an action and runs a command too: web-install's left every
# web job unable to start (#970).
deny contains msg if {
	some s in lib.steps
	s.step.uses
	some key in ["run", "shell"]
	s.step[key]
	msg := sprintf("%s: a step that uses %s can't have `%s`; give that its own step", [s.path, s.step.uses, key])
}
