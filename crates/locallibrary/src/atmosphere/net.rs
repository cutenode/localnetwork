//! Requests to Atmosphere servers, through clients from here.
//!
//! Where a request goes is often someone else's say-so: a DID document names the account's data
//! server, that server's metadata names its authorization server and endpoints, and any of them
//! can answer with a redirect. Those requests only go to public https addresses
//! ([`crate::net::public`]). So do signing in and a client document the user names. The
//! signed-in account's own servers, and Local Network's directory and website (which may be on
//! this computer, for testing), are taken as they are, but their redirects too only go to public
//! https addresses. Answers are read up to [`MAX_BODY`].

use std::sync::OnceLock;

use jacquard_common::SmolStr;
use jacquard_common::http_client::HttpClient;
use jacquard_oauth::scopes::Scopes;

use crate::export::one_line;
pub(crate) use crate::net::{public, with_causes};

/// The most of an answer read: far more than any record, DID document or server metadata.
pub(crate) const MAX_BODY: usize = 1 << 20;

/// The most redirects followed.
const MAX_REDIRECTS: usize = 5;

/// Why a request wasn't sent, or its answer not read.
#[derive(Debug, thiserror::Error)]
pub(crate) enum NetError {
    #[error("{0}")]
    Refused(String),
    #[error("the answer is over {} MB", .0 >> 20)]
    TooBig(usize),
    #[error("{}", with_causes(.0))]
    Http(#[from] reqwest::Error),
}

/// The client whose redirects only go to public https addresses, at most five. Built once (see
/// [`crate::net::unpooled`]), and its requests go out on the shared [`crate::net::runtime`], whose
/// connections it keeps for later ones. Each request sets its own time limit.
pub(crate) fn client() -> Result<&'static reqwest::Client, String> {
    static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();
    let made = CLIENT.get_or_init(|| {
        let redirects = reqwest::redirect::Policy::custom(|attempt| {
            match redirect_refused(attempt.previous().len(), attempt.url().as_str()) {
                Some(why) => attempt.error(why),
                None => attempt.follow(),
            }
        });
        reqwest::Client::builder().redirect(redirects).build().map_err(|e| with_causes(&e))
    });
    made.as_ref().map_err(Clone::clone)
}

/// Why a redirect to `url` isn't followed, if it isn't, after `previous` requests in its chain
/// (reqwest counts the first one, which wasn't a redirect).
fn redirect_refused(previous: usize, url: &str) -> Option<String> {
    if previous > MAX_REDIRECTS {
        return Some("too many redirects".into());
    }
    public(url).err().map(|why| format!("redirected to an address that isn't public: {why}"))
}

/// An answer's body, up to [`MAX_BODY`].
pub(crate) async fn body(response: reqwest::Response) -> Result<Vec<u8>, NetError> {
    body_up_to(response, MAX_BODY).await
}

/// An answer's body, up to `most` bytes.
pub(crate) async fn body_up_to(mut response: reqwest::Response, most: usize) -> Result<Vec<u8>, NetError> {
    let mut out = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if out.len() + chunk.len() > most {
            return Err(NetError::TooBig(most));
        }
        out.extend_from_slice(&chunk);
    }
    Ok(out)
}

/// The HTTP client jacquard's identity resolution, OAuth and XRPC go through: [`client`]'s, and
/// with `public_only` (servers found from someone's handle or DID) only to [`public`] addresses.
#[derive(Clone)]
pub(crate) struct Http {
    client: &'static reqwest::Client,
    public_only: bool,
}

impl Http {
    pub(crate) fn new(public_only: bool) -> crate::Result<Http> {
        let client = client().map_err(|e| crate::Error::Account(format!("the network: {e}")))?;
        Ok(Http { client, public_only })
    }
}

impl HttpClient for Http {
    type Error = NetError;

    async fn send_http(&self, request: http::Request<Vec<u8>>) -> Result<http::Response<Vec<u8>>, NetError> {
        let url = request.uri().to_string();
        if self.public_only {
            public(&url).map_err(NetError::Refused)?;
        }
        let (parts, sent) = request.into_parts();
        let response = self.client.request(parts.method, &url).headers(parts.headers).body(sent).send().await?;
        let mut answer = http::Response::builder().status(response.status());
        if let Some(headers) = answer.headers_mut() {
            headers.extend(response.headers().clone());
        }
        let body = readable_scopes(body(response).await?)?;
        answer.body(body).map_err(|e| NetError::Refused(e.to_string()))
    }
}

/// jacquard-oauth 0.12.2 panics on a token answer that gives a scope it can't parse
/// (`client.rs:344-346`); refusing such an answer here makes signing in fail instead. It can't
/// parse `space:` scopes at all, which publishing's permission set gives for the personal space
/// ([`super::personal_space`]): those are taken out of the answer first, so the session never
/// holds them, and the space's server is the one to say what the session may do there.
fn readable_scopes(body: Vec<u8>) -> Result<Vec<u8>, NetError> {
    let Ok(mut answer) = serde_json::from_slice::<serde_json::Value>(&body) else { return Ok(body) };
    let Some(scope) = answer["scope"].as_str().filter(|_| answer["access_token"].is_string()) else {
        return Ok(body);
    };
    let is_space = |s: &&str| s.starts_with("space:") || s.starts_with("space?");
    let kept = scope.split(' ').filter(|s| !is_space(s)).collect::<Vec<_>>().join(" ");
    if Scopes::new(SmolStr::new(&kept)).is_err() {
        return Err(NetError::Refused(format!(
            "the server gave scopes this version of locallibrary can't read ({})",
            one_line(scope)
        )));
    }
    if kept == scope {
        return Ok(body);
    }
    answer["scope"] = kept.into();
    Ok(answer.to_string().into_bytes())
}

#[cfg(test)]
mod tests;
