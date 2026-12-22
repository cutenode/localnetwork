//! Ids given by any unique prefix of them: snapshots' and the changes `undo` lists.

/// Those of `items` whose id is `given`, else those whose id starts with it. One is the item
/// meant, more say `given` is ambiguous, and none that no id starts with it.
pub fn by_prefix<T>(items: impl IntoIterator<Item = T>, given: &str, id: impl Fn(&T) -> &str) -> Vec<T> {
    let mut found: Vec<T> = items.into_iter().filter(|t| id(t).starts_with(given)).collect();
    if found.iter().any(|t| id(t) == given) {
        found.retain(|t| id(t) == given);
    }
    found
}

#[cfg(test)]
mod tests;
