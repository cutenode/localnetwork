//! A program's pin: the CID of its bytes as an atproto blob has it, a CIDv1 of raw bytes with a
//! SHA-256 digest. A plugin's program is installed from a release only once its bytes
//! are the ones its blob's CID names (ADR 0008).

use jacquard_common::types::cid::{Cid, IpldCid};
use sha2::Digest;

/// A CID's codec for raw bytes, and its hash's code for SHA-256, as a blob's CID has them.
const RAW: u64 = 0x55;
const SHA2_256: u64 = 0x12;

/// Whether `bytes` are the ones `cid` names; why not, otherwise. A CID of another kind is refused
/// rather than trusted.
pub fn check(cid: &str, bytes: &[u8]) -> Result<(), String> {
    let parsed = Cid::str(cid).to_ipld().map_err(|e| format!("{cid} isn't a CID ({e})"))?;
    if parsed.codec() != RAW || parsed.hash().code() != SHA2_256 {
        return Err(format!("{cid} isn't the SHA-256 CID of a file"));
    }
    if parsed.hash().digest() != sha2::Sha256::digest(bytes).as_slice() {
        return Err(format!("its bytes aren't the ones {cid} names"));
    }
    Ok(())
}

/// The CID `bytes` have as a blob: what [`check`] holds them to.
pub fn of(bytes: &[u8]) -> String {
    let mut raw = vec![0x01, RAW as u8, SHA2_256 as u8, 32];
    raw.extend_from_slice(&sha2::Sha256::digest(bytes));
    IpldCid::try_from(raw.as_slice()).expect("a CIDv1 of a SHA-256 digest").to_string()
}

#[cfg(test)]
mod tests;
