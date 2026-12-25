//! The speech model: Whisper small fine-tuned on Quran recitation
//! (deepdml/whisper-small-ar-quran-mix-norm, Apache-2.0), converted to whisper.cpp's GGML
//! and quantized to q5_0 by tools/recite-model/convert.sh.
//! Downloaded once, when the reciter first asks to recite, checked against its sha256.

use std::path::{Path, PathBuf};

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::io::AsyncWriteExt;

/// A file of the model: its name in the models folder, its name on the release, and what
/// it must be.
struct Part {
    name: &'static str,
    asset: &'static str,
    size: u64,
    sha256: &'static str,
}

const RELEASE: &str = "https://github.com/usamashehab/mushaf-desktop/releases/download/models-v1/";

const MODEL: Part = Part {
    name: "ggml-small-quran-q5_0.bin",
    asset: "ggml-small-quran-q5_0.bin",
    size: 175_209_680,
    sha256: "b49d456d8f082558a0232c9aafbeb5252a45009c9bc3a7361b3b62f602c72bb5",
};

/// The model's encoder again, for Core ML: on a phone whose GPU can't run the model, Core
/// ML's own arithmetic is several times as fast as whisper.cpp's. A folder, found beside
/// the model by its name; made by tools/recite-model/encoder.py for `PHONE_FRAMES`.
/// Without it the phone hears all the same, only later: it is asked for, not needed.
const ENCODER: [Part; 5] = [
    Part {
        name: "ggml-small-quran-encoder.mlmodelc/analytics/coremldata.bin",
        asset: "ggml-small-quran-encoder-analytics.bin",
        size: 243,
        sha256: "78cffc78a766b56c3bc2fac43aa9e13916d176d8dc191238ca1909fb6388c88a",
    },
    Part {
        name: "ggml-small-quran-encoder.mlmodelc/coremldata.bin",
        asset: "ggml-small-quran-encoder-coremldata.bin",
        size: 379,
        sha256: "e44099900c2003420b9af1b97746731a8803a3847764a423586dbb025ae93ddc",
    },
    Part {
        name: "ggml-small-quran-encoder.mlmodelc/metadata.json",
        asset: "ggml-small-quran-encoder-metadata.json",
        size: 1_945,
        sha256: "59e1a05b573da12a0dfa52cd5e0ca6debf55947d6c913587e48adcd9dbf5507f",
    },
    Part {
        name: "ggml-small-quran-encoder.mlmodelc/model.mil",
        asset: "ggml-small-quran-encoder-model.mil",
        size: 177_050,
        sha256: "9761add349b90691c07d6ab5ea3fbfc8a17d4b79fb9ee1f947f60baa16cfce53",
    },
    Part {
        name: "ggml-small-quran-encoder.mlmodelc/weights/weight.bin",
        asset: "ggml-small-quran-encoder-weight.bin",
        size: 87_896_896,
        sha256: "5c2b8c571874ee69bb6261c7463d91e46fc0d56f591b9aab21fd2e97b9ee1fe9",
    },
];

/// The files this device hears best with.
fn parts() -> impl Iterator<Item = &'static Part> {
    let encoder: &[Part] = if cfg!(target_os = "ios") && !super::has_gpu() { &ENCODER } else { &[] };
    std::iter::once(&MODEL).chain(encoder)
}

#[derive(Debug, Clone, Serialize)]
pub struct ModelState {
    pub ready: bool,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    pub bytes: u64,
    pub total: u64,
}

/// Where the model is: `MUSHAF_RECITE_MODEL` when set (development points it at a
/// converted file), else `models/` in the app's data folder.
pub fn path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    if let Some(file) = std::env::var_os("MUSHAF_RECITE_MODEL") {
        return Ok(PathBuf::from(file));
    }
    Ok(folder(app)?.join(MODEL.name))
}

fn folder<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|dir| dir.join("models")).map_err(|error| error.to_string())
}

/// The files not there yet at their full size. Checked against their sha256 when
/// downloaded, not at each start.
fn missing(folder: &Path, parts: impl Iterator<Item = &'static Part>) -> Vec<&'static Part> {
    parts.filter(|part| std::fs::metadata(folder.join(part.name)).map_or(true, |meta| meta.len() != part.size)).collect()
}

pub fn is_ready<R: Runtime>(app: &AppHandle<R>) -> bool {
    if let Some(file) = std::env::var_os("MUSHAF_RECITE_MODEL") {
        return Path::new(&file).is_file();
    }
    folder(app).is_ok_and(|folder| missing(&folder, std::iter::once(&MODEL)).is_empty())
}

/// Whether the model is all there, and if not how much there is to download.
#[tauri::command]
pub fn recite_model<R: Runtime>(app: AppHandle<R>) -> ModelState {
    let size = folder(&app).map_or(0, |folder| missing(&folder, parts()).iter().map(|part| part.size).sum());
    ModelState { ready: is_ready(&app), size }
}

/// Downloads what is missing of the model, reporting `recite-model-progress`. Each file is
/// written under a temporary name and renamed once its sha256 matches, so a broken download
/// is never loaded, and one cut short goes on with the files left.
#[tauri::command]
pub async fn download_recite_model<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if is_ready(&app) {
        return Ok(());
    }
    #[cfg(mobile)]
    crate::phone::can_hear()?;
    let folder = folder(&app)?;
    tokio::fs::create_dir_all(&folder).await.map_err(|error| error.to_string())?;
    #[cfg(target_os = "ios")]
    crate::phone::leave_out_of_backup(&folder);
    let client = reqwest::Client::builder()
        .user_agent(concat!("mushaf-desktop/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|error| error.to_string())?;
    let missing = missing(&folder, parts());
    let total = missing.iter().map(|part| part.size).sum();
    let mut bytes = 0;
    let _ = app.emit("recite-model-progress", Progress { bytes, total });
    for part in missing {
        let before = bytes;
        let downloaded = download(&client, &folder, part, |of_part| {
            bytes = before + of_part;
            let _ = app.emit("recite-model-progress", Progress { bytes, total });
        })
        .await;
        match downloaded {
            Err(error) if part.name == MODEL.name => return Err(error),
            // In parts it is no use: whisper.cpp does without it.
            Err(error) => {
                eprintln!("the phone's encoder was not downloaded: {error}");
                break;
            }
            Ok(()) => {}
        }
    }
    Ok(())
}

/// Downloads one file, telling how many of its bytes are in, a megabyte or so at a time.
async fn download(client: &reqwest::Client, folder: &Path, part: &Part, mut progress: impl FnMut(u64)) -> Result<(), String> {
    let file = folder.join(part.name);
    if let Some(dir) = file.parent() {
        tokio::fs::create_dir_all(dir).await.map_err(|error| error.to_string())?;
    }
    let response = client
        .get(format!("{RELEASE}{}", part.asset))
        .send()
        .await
        .and_then(|response| response.error_for_status())
        .map_err(|error| error.to_string())?;
    let partial = folder.join(format!("{}.part", part.asset));
    let mut out = tokio::fs::File::create(&partial).await.map_err(|error| error.to_string())?;
    let mut hash = Sha256::new();
    let mut bytes = 0u64;
    let mut told = 0u64;
    let mut body = response.bytes_stream();
    while let Some(chunk) = body.next().await {
        let chunk = chunk.map_err(|error| error.to_string())?;
        hash.update(&chunk);
        out.write_all(&chunk).await.map_err(|error| error.to_string())?;
        bytes += chunk.len() as u64;
        if bytes - told >= 1 << 20 || bytes == part.size {
            told = bytes;
            progress(bytes);
        }
    }
    out.flush().await.map_err(|error| error.to_string())?;
    drop(out);
    if bytes != part.size || format!("{:x}", hash.finalize()) != part.sha256 {
        let _ = tokio::fs::remove_file(&partial).await;
        return Err("the model downloaded does not match its checksum".into());
    }
    tokio::fs::rename(&partial, &file).await.map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_files_not_there_in_full_are_missing() {
        let folder = tempfile::tempdir().unwrap();
        let encoder = || ENCODER.iter();
        assert_eq!(missing(folder.path(), encoder()).len(), ENCODER.len());
        let part = &ENCODER[1];
        let file = folder.path().join(part.name);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, vec![0; part.size as usize - 1]).unwrap();
        assert_eq!(missing(folder.path(), encoder()).len(), ENCODER.len());
        std::fs::write(&file, vec![0; part.size as usize]).unwrap();
        let left = missing(folder.path(), encoder());
        assert!(left.len() == ENCODER.len() - 1 && left.iter().all(|left| left.name != part.name));
    }
}
