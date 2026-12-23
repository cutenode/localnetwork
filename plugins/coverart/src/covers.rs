//! A release group's front cover from the Cover Art Archive, made the image a candidate gives:
//! what locallibrary stages for players (a square JPEG, centre-cropped) at the larger size they
//! show, in the request's scratch folder for the host to read. The `cover` analyzer's is the
//! Cover Art Archive's own, which the host makes the size it keeps.

use std::path::{Path, PathBuf};

use image::DynamicImage;
use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use loclib_plugin::{Fetch, Host, RpcError};

/// Where the Cover Art Archive is.
const COVER_ART_ARCHIVE: &str = "https://coverartarchive.org";
/// The Cover Art Archive's thumbnail asked for: twice the size players show, so a cover that isn't
/// square still fills it once cropped.
const THUMBNAIL: &str = "front-500";
/// The larger size players show, which locallibrary scales artwork to (its `MEDIUM_SIZE`).
pub(crate) const SIZE: u32 = 240;
/// The JPEG quality locallibrary writes artwork at.
const QUALITY: u8 = 90;
/// The smallest image locallibrary takes as artwork, either way.
const SMALLEST: u32 = 16;

/// Release group `id`'s front cover as a JPEG of [`SIZE`] in `scratch` (its name there), or what
/// the warning says instead, the Cover Art Archive out of reach included. Fails when the hook is
/// cancelled, or the JPEG can't be written.
pub(crate) fn front(host: &Host, scratch: &Path, id: &str) -> Result<Result<String, String>, RpcError> {
    let (download, image) = match download(host, scratch, id) {
        Ok(Ok(got)) => got,
        Ok(Err(why)) => return Ok(Err(why)),
        Err(e) if e.kind() == Some("cancelled") => return Err(e),
        Err(e) => return Ok(Err(format!("its cover didn't download: {}", e.message))),
    };
    // Gone once read: the scratch folder only has so much room, which the covers take up.
    let _ = std::fs::remove_file(&download);
    let square = image.resize_to_fill(SIZE, SIZE, FilterType::Lanczos3).to_rgb8();
    let mut jpeg = Vec::new();
    square.write_with_encoder(JpegEncoder::new_with_quality(&mut jpeg, QUALITY)).expect("an image encodes into memory");
    let name = format!("cover-{id}.jpg");
    std::fs::write(scratch.join(&name), jpeg).map_err(|e| RpcError::failed("io", format!("{name}: {e}")))?;
    Ok(Ok(name))
}

/// Release group `id`'s front cover as the Cover Art Archive has it, [`THUMBNAIL`] sized, kept in
/// `scratch` (its name there) for the host to read as it is, or why there's none. Fails when the
/// hook is cancelled, or the Cover Art Archive is out of reach.
pub(crate) fn front_as_it_is(host: &Host, scratch: &Path, id: &str) -> Result<Result<String, String>, RpcError> {
    Ok(download(host, scratch, id)?.map(|(file, _)| file.file_name().unwrap_or_default().to_string_lossy().into()))
}

/// Release group `id`'s front cover downloaded into `scratch`: the file, and the image it holds;
/// or why there's none (the file gone). Fails when the hook is cancelled, or the Cover Art Archive
/// is out of reach: the host gets no answer, or it answers neither a cover nor 404.
fn download(host: &Host, scratch: &Path, id: &str) -> Result<Result<(PathBuf, DynamicImage), String>, RpcError> {
    let url = format!("{COVER_ART_ARCHIVE}/release-group/{id}/{THUMBNAIL}");
    let download = scratch.join(format!("{THUMBNAIL}-{id}"));
    let fetched = host.fetch(&Fetch { into_blob: Some(download.clone()), ..Fetch::get(url) })?;
    let body = std::fs::read(&download).unwrap_or_default();
    eprintln!("coverart: Cover Art Archive {id}: {}, {} bytes", fetched.status, body.len());
    let image = match fetched.status {
        200 => usable(&body),
        404 => Err("the Cover Art Archive has no front cover for it".into()),
        status => {
            let _ = std::fs::remove_file(&download);
            return Err(RpcError::failed("external", format!("the Cover Art Archive answered {status}")));
        }
    };
    if image.is_err() {
        let _ = std::fs::remove_file(&download);
    }
    Ok(image.map(|image| (download, image)))
}

/// `bytes` as an image locallibrary takes as artwork, or why they aren't one.
pub(crate) fn usable(bytes: &[u8]) -> Result<DynamicImage, String> {
    let image = image::load_from_memory(bytes).map_err(|e| format!("its cover isn't an image: {e}"))?;
    match image.width() < SMALLEST || image.height() < SMALLEST {
        true => Err(format!("its cover is too small ({} x {} px)", image.width(), image.height())),
        false => Ok(image),
    }
}
