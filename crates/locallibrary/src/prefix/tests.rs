use hegel::generators as gs;

use super::*;

/// Ids from a few characters, so prefixes of one another come up often.
fn ids(tc: &hegel::TestCase) -> Vec<String> {
    let id = gs::vecs(gs::sampled_from(vec!['2', '0', 'T', '_'])).max_size(5);
    tc.draw(gs::vecs(id).max_size(6)).into_iter().map(|c| c.into_iter().collect()).collect()
}

/// What's found starts with what was given; an id that is exactly what was given is found alone
/// (with its copies); and nothing is found only when no id starts with it.
#[hegel::test(test_cases = 200)]
fn prop_a_prefix_finds_the_ids_it_starts(tc: hegel::TestCase) {
    let ids = ids(&tc);
    let given: String = match tc.draw(gs::booleans()) {
        true if !ids.is_empty() => {
            let id = tc.draw(gs::sampled_from(ids.clone()));
            let cut = tc.draw(gs::integers::<usize>().max_value(id.len()));
            id[..cut].to_string()
        }
        _ => tc.draw(gs::vecs(gs::sampled_from(vec!['2', '0', 'T'])).max_size(4)).into_iter().collect(),
    };
    let found = by_prefix(ids.iter(), &given, |s| s.as_str());
    assert!(found.iter().all(|f| f.starts_with(&given)), "{found:?} from {given:?}");
    let exact = ids.iter().filter(|i| **i == given).count();
    match exact {
        0 => assert_eq!(found.len(), ids.iter().filter(|i| i.starts_with(&given)).count()),
        n => assert_eq!((found.len(), found.iter().all(|f| **f == given)), (n, true)),
    }
    assert_eq!(found.is_empty(), !ids.iter().any(|i| i.starts_with(&given)));
}

#[test]
fn a_whole_id_beats_a_longer_one_it_starts() {
    let ids = ["20261004T165600.123Z", "20261004T165600.123Z_"];
    assert_eq!(by_prefix(ids, "20261004T165600.123Z", |s| s), vec![ids[0]]);
    assert_eq!(by_prefix(ids, "20261004", |s| s), ids.to_vec());
    assert!(by_prefix(ids, "2025", |s| s).is_empty());
}
