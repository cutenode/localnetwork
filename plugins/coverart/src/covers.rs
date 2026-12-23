//! A release group's front cover from the Cover Art Archive, made the image a candidate gives:
//! what locallibrary stages for players (a square JPEG, centre-cropped) at the larger size they
//! show, in the request's scratch folder for the host to read. The `cover` analyzer's is the
//! Cover Art Archive's own, which the host makes the size it keeps.

use std::io::Cursor;
use std::path::{Path, PathBuf};

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageError, ImageReader};
use loclib_plugin::{COVER_MIN_SIDE, Fetch, Host, IMAGE_MAX_DECODED, IMAGE_MAX_SIDE, RpcError};

/// Where the Cover Art Archive is.
const COVER_ART_ARCHIVE: &str = "https://coverartarchive.org";
/// The Cover Art Archive's thumbnail asked for: twice the size players show, so a cover that isn't
/// square still fills it once cropped.
const THUMBNAIL: &str = "front-500";
/// The larger size players show, which locallibrary scales artwork to (its `MEDIUM_SIZE`).
pub(crate) const SIZE: u32 = 240;
/// The JPEG quality locallibrary writes artwork at.
const QUALITY: u8 = 90;

/// Why there's no cover to take.
pub(crate) enum NoCover {
    /// What's there isn't an image: the decoder's word for why.
    NotAnImage(String),
    /// There's none, or it's an image locallibrary doesn't take as artwork.
    Unfit(String),
}

impl From<NoCover> for String {
    fn from(why: NoCover) -> String {
        match why {
            NoCover::NotAnImage(e) => format!("its cover isn't an image: {e}"),
            NoCover::Unfit(why) => why,
        }
    }
}

/// Release group `id`'s front cover as a JPEG of [`SIZE`] in `scratch` (its name there), or what
/// the warning says instead, the Cover Art Archive out of reach included. Fails when the hook is
/// cancelled, or the JPEG can't be written.
pub(crate) fn front(host: &Host, scratch: &Path, id: &str) -> Result<Result<String, String>, RpcError> {
    let (download, image) = match download(host, scratch, id) {
        Ok(Ok(got)) => got,
        Ok(Err(why)) => return Ok(Err(why.into())),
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
/// hook is cancelled, or the Cover Art Archive is out of reach or answers with what isn't an image.
pub(crate) fn front_as_it_is(host: &Host, scratch: &Path, id: &str) -> Result<Result<String, String>, RpcError> {
    match download(host, scratch, id)? {
        Ok((file, _)) => Ok(Ok(file.file_name().unwrap_or_default().to_string_lossy().into())),
        Err(NoCover::NotAnImage(e)) => {
            Err(RpcError::failed("external", format!("the Cover Art Archive's answer isn't an image: {e}")))
        }
        Err(why) => Ok(Err(why.into())),
    }
}

/// Release group `id`'s front cover downloaded into `scratch`: the file, and the image it holds;
/// or why there's none (the file gone). Fails when the hook is cancelled, the downloaded file
/// can't be read, or the Cover Art Archive is out of reach: the host gets no answer, or it answers
/// neither 200 nor 404.
fn download(host: &Host, scratch: &Path, id: &str) -> Result<Result<(PathBuf, DynamicImage), NoCover>, RpcError> {
    let url = format!("{COVER_ART_ARCHIVE}/release-group/{id}/{THUMBNAIL}");
    let download = scratch.join(format!("{THUMBNAIL}-{id}"));
    let fetched = host.fetch(&Fetch { into_blob: Some(download.clone()), ..Fetch::get(url) })?;
    eprintln!("coverart: Cover Art Archive {id}: {}", fetched.status);
    let image = match fetched.status {
        200 => {
            let read = std::fs::read(&download);
            usable(&read.map_err(|e| RpcError::failed("io", format!("{}: {e}", download.display())))?)
        }
        404 => Err(NoCover::Unfit("the Cover Art Archive has no front cover for it".into())),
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

/// `bytes` as an image locallibrary takes as artwork, or why they aren't one: decoded as the host
/// decodes a plugin's image, within [`IMAGE_MAX_SIDE`] and [`IMAGE_MAX_DECODED`], and at least
/// [`COVER_MIN_SIDE`] a side.
pub(crate) fn usable(bytes: &[u8]) -> Result<DynamicImage, NoCover> {
    let mut limits = image::Limits::default();
    (limits.max_image_width, limits.max_image_height) = (Some(IMAGE_MAX_SIDE), Some(IMAGE_MAX_SIDE));
    limits.max_alloc = Some(IMAGE_MAX_DECODED);
    let mut reader = ImageReader::new(Cursor::new(bytes)).with_guessed_format().expect("reading memory doesn't fail");
    reader.limits(limits);
    let image = reader.decode().map_err(|e| match e {
        ImageError::Limits(e) => NoCover::Unfit(format!("its cover is too large to read: {e}")),
        e => NoCover::NotAnImage(e.to_string()),
    })?;
    let (width, height) = (image.width(), image.height());
    match width < COVER_MIN_SIDE || height < COVER_MIN_SIDE {
        true => Err(NoCover::Unfit(format!("its cover is too small ({width} x {height} px)"))),
        false => Ok(image),
    }
}
