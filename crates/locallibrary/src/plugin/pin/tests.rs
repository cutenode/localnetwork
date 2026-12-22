use hegel::TestCase;
use hegel::generators as gs;

use super::*;

/// A blob's CID is the one any data server gives the same bytes.
#[test]
fn a_pin_is_the_cid_a_data_server_gives() {
    assert_eq!(of(b""), "bafkreihdwdcefgh4dqkjv67uzcmw7ojee6xedzdetojuzjevtenxquvyku");
}

/// Bytes pass their own pin and no other: a byte changed, added or taken away fails it, and so does
/// a CID of a record (DAG-CBOR) or what isn't a CID at all.
#[hegel::test(test_cases = 100)]
fn prop_bytes_pass_only_their_own_pin(tc: TestCase) {
    let bytes = tc.draw(gs::vecs(gs::integers::<u8>()).max_size(64));
    let pin = of(&bytes);
    assert_eq!(check(&pin, &bytes), Ok(()));
    let mut other = bytes.clone();
    match tc.draw(gs::integers::<u8>().max_value(2)) {
        0 if !other.is_empty() => {
            let at = tc.draw(gs::integers::<usize>().max_value(other.len() - 1));
            other[at] ^= tc.draw(gs::integers::<u8>().min_value(1));
        }
        1 if !other.is_empty() => drop(other.pop()),
        _ => other.push(tc.draw(gs::integers::<u8>())),
    }
    assert_eq!(check(&pin, &other), Err(format!("its bytes aren't the ones {pin} names")));
    let record = "bafyreifrkdbnkvfjujntdaeigolnrjj3srrs53tfixjhmacclps72qlov4";
    assert!(check(record, &bytes).unwrap_err().contains("isn't the SHA-256 CID of a file"));
    assert!(check("not-a-cid", &bytes).unwrap_err().contains("isn't a CID"));
}
