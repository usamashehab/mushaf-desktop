//! The speech model: Whisper small fine-tuned on Quran recitation
//! (deepdml/whisper-small-ar-quran-mix-norm, Apache-2.0), converted to whisper.cpp's GGML
//! and quantized to q5_0 by tools/recite-model/convert.sh.
//! Downloaded once, when the reciter first asks to recite, checked against its sha256.

use std::path::PathBuf;

use futures_util::StreamExt;
use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::io::AsyncWriteExt;

pub const NAME: &str = "ggml-small-quran-q5_0.bin";
pub const URL: &str = "https://github.com/usamashehab/mushaf-desktop/releases/download/models-v1/ggml-small-quran-q5_0.bin";
pub const SIZE: u64 = 175_209_680;
pub const SHA256: &str = "b49d456d8f082558a0232c9aafbeb5252a45009c9bc3a7361b3b62f602c72bb5";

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
    app.path()
        .app_data_dir()
        .map(|dir| dir.join("models").join(NAME))
        .map_err(|error| error.to_string())
}

/// There at its full size. Checked against its sha256 when downloaded, not at each start.
pub fn is_ready<R: Runtime>(app: &AppHandle<R>) -> bool {
    let overridden = std::env::var_os("MUSHAF_RECITE_MODEL").is_some();
    path(app)
        .ok()
        .and_then(|file| std::fs::metadata(file).ok())
        .is_some_and(|meta| overridden || meta.len() == SIZE)
}

#[tauri::command]
pub fn recite_model<R: Runtime>(app: AppHandle<R>) -> ModelState {
    ModelState { ready: is_ready(&app), size: SIZE }
}

/// Downloads the model, reporting `recite-model-progress`. Written under a temporary
/// name and renamed once its sha256 matches, so a broken download is never loaded.
#[tauri::command]
pub async fn download_recite_model<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    if is_ready(&app) {
        return Ok(());
    }
    #[cfg(target_os = "ios")]
    crate::ios::can_hear()?;
    let file = path(&app)?;
    if let Some(dir) = file.parent() {
        tokio::fs::create_dir_all(dir).await.map_err(|error| error.to_string())?;
        #[cfg(target_os = "ios")]
        crate::ios::leave_out_of_backup(dir);
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("mushaf-desktop/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .get(URL)
        .send()
        .await
        .and_then(|response| response.error_for_status())
        .map_err(|error| error.to_string())?;
    let partial = file.with_extension("part");
    let mut out = tokio::fs::File::create(&partial).await.map_err(|error| error.to_string())?;
    let mut hash = Sha256::new();
    let mut bytes = 0u64;
    let mut told = 0u64;
    let mut body = response.bytes_stream();
    let _ = app.emit("recite-model-progress", Progress { bytes: 0, total: SIZE });
    while let Some(chunk) = body.next().await {
        let chunk = chunk.map_err(|error| error.to_string())?;
        hash.update(&chunk);
        out.write_all(&chunk).await.map_err(|error| error.to_string())?;
        bytes += chunk.len() as u64;
        if bytes - told >= 1 << 20 || bytes == SIZE {
            told = bytes;
            let _ = app.emit("recite-model-progress", Progress { bytes, total: SIZE });
        }
    }
    out.flush().await.map_err(|error| error.to_string())?;
    drop(out);
    if bytes != SIZE || format!("{:x}", hash.finalize()) != SHA256 {
        let _ = tokio::fs::remove_file(&partial).await;
        return Err("the model downloaded does not match its checksum".into());
    }
    tokio::fs::rename(&partial, &file).await.map_err(|error| error.to_string())
}
