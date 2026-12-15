#![doc = include_str!("../README.md")]
#![warn(missing_docs)]
#![cfg_attr(docsrs, feature(doc_cfg))]

mod error;
pub mod masterdb;
pub mod onelibrary;
pub mod scratch;
/// Databases and drawn tracks for tests, in this crate and those built on it (the `test-util`
/// feature). Not part of the stable API.
#[cfg(any(test, feature = "test-util"))]
#[cfg_attr(docsrs, doc(cfg(feature = "test-util")))]
pub mod test_util;

pub use error::{Error, Refusal, Result};
