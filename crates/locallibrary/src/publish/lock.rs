//! A published lock of an export's snapshot ([`crate::atmosphere::lexicon::LOCK`]) is keyed by its
//! label, so publishing a lock with the same label again replaces it: [`key`] makes the key, and
//! [`refuse_same_key`] keeps two labels that make the same key from replacing each other.

use crate::{Error, Result};

/// The record key a lock labelled `label` is published under: the label lowercased, each run of
/// characters other than `a` to `z` and `0` to `9` turned into one `-`, with none at either end
/// (`Friday at Tresor!` is `friday-at-tresor`). A label with no such letter or digit has no key.
pub fn key(label: &str) -> Result<String> {
    let mut key = String::with_capacity(label.len());
    for c in label.chars().map(|c| c.to_ascii_lowercase()) {
        if c.is_ascii_lowercase() || c.is_ascii_digit() {
            key.push(c);
        } else if !key.is_empty() && !key.ends_with('-') {
            key.push('-');
        }
    }
    if key.ends_with('-') {
        key.pop();
    }
    if key.is_empty() {
        return Err(Error::invalid(format!(
            "a lock's label needs a letter from a to z or a digit, which {label:?} hasn't"
        )));
    }
    Ok(key)
}

/// `label`'s key ([`key`]), refused when one of the labels already `published` makes the same key
/// but isn't the same label: publishing would replace that lock with this one.
pub fn refuse_same_key<'a>(label: &str, published: impl IntoIterator<Item = &'a str>) -> Result<String> {
    let key = key(label)?;
    let clash = published.into_iter().find(|other| *other != label && self::key(other).is_ok_and(|k| k == key));
    match clash {
        Some(other) => Err(Error::invalid(format!(
            "a lock labelled {other:?} is published under the key {key}, which {label:?} makes too: choose another label"
        ))),
        None => Ok(key),
    }
}

#[cfg(test)]
mod tests;
