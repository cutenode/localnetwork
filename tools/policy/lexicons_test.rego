package lexicons_test

import data.fixtures
import data.lexicons

test_fixture_passes if {
	count(lexicons.deny) == 0 with input as fixtures.repo
}

test_id_differs_from_path if {
	broken := {"id": "computer.localnetwork.tool.other"}
	"lexicons/computer/localnetwork/tool/record.json: its id should be computer.localnetwork.tool.record, the NSID its path spells" in lexicons.deny with input as fixtures.with_file("lexicons/computer/localnetwork/tool/record.json", broken)
}

test_document_without_id if {
	"lexicons/computer/localnetwork/tool/record.json: its id should be computer.localnetwork.tool.record, the NSID its path spells" in lexicons.deny with input as fixtures.with_file("lexicons/computer/localnetwork/tool/record.json", {})
}

test_group_of_no_tool if {
	repo := array.concat(fixtures.repo, [{"path": "lexicons/computer/localnetwork/gig/offer.json", "contents": {"id": "computer.localnetwork.gig.offer"}}])
	"lexicons/computer/localnetwork/gig/offer.json: put a tool's records under computer.localnetwork.<tool>, or add \"gig\" to the shared groups in tools/policy/lexicons.rego" in lexicons.deny with input as repo
}

test_vendored_third_party_lexicon if {
	repo := array.concat(fixtures.repo, [{"path": "lexicons/community/lexicon/calendar/rsvp.json", "contents": {"id": "community.lexicon.calendar.rsvp"}}])
	"lexicons/community/lexicon/calendar/rsvp.json: other authorities' lexicons come from the network, not the repo: add the NSID to the lexicon manifest instead" in lexicons.deny with input as repo
}

test_string_without_a_limit if {
	record := {"id": "computer.localnetwork.tool.record", "defs": {"main": {"type": "record", "record": {"type": "object", "properties": {
		"handle": {"type": "string", "maxLength": 253},
		"name": {"type": "string", "maxGraphemes": 64},
		"createdAt": {"type": "string", "format": "datetime"},
		"tags": {"type": "array", "items": {"type": "string"}},
	}}}}}
	denied := lexicons.deny with input as fixtures.with_file("lexicons/computer/localnetwork/tool/record.json", record)
	denied == {"lexicons/computer/localnetwork/tool/record.json: defs.main.record.properties.tags.items needs a maxLength (and a maxGraphemes, for text people write) or a format"}
}

test_misspelled_key_in_a_definition if {
	record := {"id": "computer.localnetwork.tool.record", "defs": {"main": {"type": "record", "key": "tid", "record": {"type": "object", "properties": {
		"name": {"type": "string", "maxlength": 64},
		"type": {"type": "string", "maxLength": 64},
	}}}}}
	denied := lexicons.deny with input as fixtures.with_file("lexicons/computer/localnetwork/tool/record.json", record)
	denied == {
		"lexicons/computer/localnetwork/tool/record.json: defs.main.record.properties.name has \"maxlength\", which a string definition doesn't have",
		"lexicons/computer/localnetwork/tool/record.json: defs.main.record.properties.name needs a maxLength (and a maxGraphemes, for text people write) or a format",
	}
}

test_a_space_keeps_the_name_happyview_reads if {
	space := {"id": "computer.localnetwork.space.personal", "defs": {"main": {
		"type": "space", "key": "literal:self", "title": "Personal", "name": "Personal",
		"collections": ["computer.localnetwork.locallibrary.draft"],
	}}}
	count(lexicons.deny) == 0 with input as fixtures.with_file("lexicons/computer/localnetwork/space/personal.json", space)
}

test_other_authorities_strings_are_theirs if {
	address := {"id": "community.lexicon.location.address", "defs": {"main": {"type": "string"}}}
	denied := lexicons.deny with input as fixtures.with_file("lexicons/community/lexicon/location/address.json", address)
	denied == {"lexicons/community/lexicon/location/address.json: other authorities' lexicons come from the network, not the repo: add the NSID to the lexicon manifest instead"}
}

network_lexicons := {"uses": "./.github/actions/network-lexicons"}

tests(steps) := {"true": ["workflow_dispatch"], "jobs": {"test": {"steps": steps}}}

archive(path) := {"uses": "actions/upload-artifact@abc", "with": {"name": "tests", "path": path}}

test_workspace_tests_without_network_lexicons if {
	repo := fixtures.with_file(".github/workflows/rust-tests.yml", tests([{"run": "cargo nextest run --workspace --locked"}]))
	".github/workflows/rust-tests.yml: job \"test\" runs the workspace's tests; add `uses: ./.github/actions/network-lexicons` before them" in lexicons.deny with input as repo
}

test_test_archive_without_network_lexicons if {
	every steps in [[archive("tests.tar.zst")], [network_lexicons, archive("tests.tar.zst")], [archive("tests.tar.zst\nlexicons/network/\n")]] {
		repo := fixtures.with_file(".github/workflows/rust-tests.yml", tests(steps))
		".github/workflows/rust-tests.yml: job \"test\" uploads the test archive without lexicons/network/; install them with ./.github/actions/network-lexicons and add the folder to the upload's path" in lexicons.deny with input as repo
	}
}

test_network_lexicons_installed if {
	steps := [network_lexicons, {"run": "cargo nextest run --workspace --locked"}, archive("tests.tar.zst\nlexicons/network/\n")]
	count(lexicons.deny) == 0 with input as fixtures.with_file(".github/workflows/rust-tests.yml", tests(steps))
}
