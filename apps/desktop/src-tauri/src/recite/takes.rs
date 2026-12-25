//! What the reciter recited, kept on the device to be listened to again: each recital's
//! sound (`sound.pcm`, 16 kHz mono, 16 bits), and how it went, as the page tells it
//! (`review.json`). Only when the reciter wants it kept, and never sent anywhere.

use std::fs::{File, OpenOptions};
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{ipc, AppHandle, Manager, Runtime};

use super::segment::RATE;

/// The most recitals kept: the oldest goes once a new one is over. A minute is 2 MB.
const MOST: usize = 20;
const SOUND: &str = "sound.pcm";
const REVIEW: &str = "review.json";
const SAMPLE: u64 = 2;

/// A recital's sound as it is written.
pub struct Take {
    pub id: String,
    file: BufWriter<File>,
    /// How much it held before, an earlier recital of it going on: samples.
    pub before: u64,
}

impl Take {
    /// A new one, or one going on: an ayah of it recited again.
    pub fn open(folder: &Path, into: Option<&str>) -> Result<Self, String> {
        let id = match into {
            Some(id) => id.to_string(),
            None => {
                sweep(folder);
                let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|error| error.to_string())?;
                now.as_millis().to_string()
            }
        };
        let own = own_folder(folder, &id)?;
        std::fs::create_dir_all(&own).map_err(|error| error.to_string())?;
        let file = OpenOptions::new().create(true).append(true).open(own.join(SOUND)).map_err(|error| error.to_string())?;
        let before = file.metadata().map_err(|error| error.to_string())?.len() / SAMPLE;
        Ok(Self { id, file: BufWriter::new(file), before })
    }

    pub fn write(&mut self, sound: &[f32]) -> std::io::Result<()> {
        for sample in sound {
            self.file.write_all(&((sample.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes())?;
        }
        Ok(())
    }

    pub fn finish(mut self) -> std::io::Result<()> {
        self.file.flush()
    }
}

/// Where a recital is kept. Its name is a time, digits alone: nothing steps outside.
fn own_folder(folder: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(format!("no such recital: {id}"));
    }
    Ok(folder.join(id))
}

/// The recitals there are, the last first.
fn all(folder: &Path) -> Vec<String> {
    let mut ids: Vec<String> = std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| own_folder(folder, name).is_ok())
        .collect();
    ids.sort_by_key(|id| std::cmp::Reverse(id.parse::<u128>().unwrap_or(0)));
    ids
}

/// Lets go of those that came to nothing, with no review: given up, or cut short. Not
/// while one is being recited.
fn sweep(folder: &Path) {
    for id in all(folder) {
        let own = folder.join(&id);
        if !own.join(REVIEW).exists() {
            let _ = std::fs::remove_dir_all(own);
        }
    }
}

/// The same, as the app starts.
pub fn sweep_all<R: Runtime>(app: &AppHandle<R>) {
    if let Ok(folder) = folder(app) {
        sweep(&folder);
    }
}

/// Lets go of the oldest, past the most kept.
fn prune(folder: &Path) {
    for id in all(folder).into_iter().filter(|id| folder.join(id).join(REVIEW).exists()).skip(MOST) {
        let _ = std::fs::remove_dir_all(folder.join(id));
    }
}

/// The sound between two moments, in seconds, as it is kept.
fn sound(folder: &Path, id: &str, from: f64, to: f64) -> Result<Vec<u8>, String> {
    let mut file = File::open(own_folder(folder, id)?.join(SOUND)).map_err(|error| error.to_string())?;
    let length = file.metadata().map_err(|error| error.to_string())?.len() / SAMPLE;
    let at = |seconds: f64| ((seconds.max(0.0) * f64::from(RATE)) as u64).min(length);
    let (from, to) = (at(from), at(to));
    file.seek(SeekFrom::Start(from * SAMPLE)).map_err(|error| error.to_string())?;
    let mut bytes = Vec::new();
    file.take(to.saturating_sub(from) * SAMPLE).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    Ok(bytes)
}

pub fn folder<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let folder = app.path().app_data_dir().map_err(|error| error.to_string())?.join("recitals");
    std::fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    #[cfg(target_os = "ios")]
    crate::phone::leave_out_of_backup(&folder);
    Ok(folder)
}

/// A recital kept, and how it went.
#[derive(Serialize)]
pub struct Kept {
    id: String,
    review: serde_json::Value,
}

#[tauri::command]
pub fn recitals<R: Runtime>(app: AppHandle<R>) -> Result<Vec<Kept>, String> {
    let folder = folder(&app)?;
    let read = |id: &String| serde_json::from_slice(&std::fs::read(folder.join(id).join(REVIEW)).ok()?).ok();
    Ok(all(&folder).into_iter().filter_map(|id| read(&id).map(|review| Kept { id, review })).collect())
}

#[tauri::command]
pub fn save_recital<R: Runtime>(app: AppHandle<R>, id: String, review: serde_json::Value) -> Result<(), String> {
    save(&folder(&app)?, &id, &review)
}

/// Written beside, then put in place: one cut short leaves the last.
fn save(folder: &Path, id: &str, review: &serde_json::Value) -> Result<(), String> {
    let own = own_folder(folder, id)?;
    // Deleted meanwhile, it stays so.
    if !own.exists() {
        return Ok(());
    }
    let partial = own.join("review.part");
    std::fs::write(&partial, review.to_string()).map_err(|error| error.to_string())?;
    std::fs::rename(partial, own.join(REVIEW)).map_err(|error| error.to_string())?;
    prune(folder);
    Ok(())
}

#[tauri::command]
pub fn delete_recital<R: Runtime>(app: AppHandle<R>, id: String) -> Result<(), String> {
    std::fs::remove_dir_all(own_folder(&folder(&app)?, &id)?).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn recital_sound<R: Runtime>(app: AppHandle<R>, id: String, from: f64, to: f64) -> Result<ipc::Response, String> {
    sound(&folder(&app)?, &id, from, to).map(ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a_folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("mushaf-takes-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    #[test]
    fn a_recital_is_kept_gone_on_with_and_heard_from_one_moment_to_another() {
        let folder = a_folder("kept");
        let mut take = Take::open(&folder, None).unwrap();
        take.write(&vec![0.5; RATE as usize]).unwrap();
        let id = take.id.clone();
        take.finish().unwrap();
        let mut again = Take::open(&folder, Some(&id)).unwrap();
        assert_eq!((again.id.as_str(), again.before), (id.as_str(), u64::from(RATE)));
        again.write(&vec![-0.5; RATE as usize]).unwrap();
        again.finish().unwrap();
        let bytes = sound(&folder, &id, 0.5, 1.5).unwrap();
        assert_eq!(bytes.len(), RATE as usize * 2);
        assert!(i16::from_le_bytes([bytes[0], bytes[1]]) > 16_000);
        assert!(i16::from_le_bytes([bytes[bytes.len() - 2], bytes[bytes.len() - 1]]) < -16_000);
        // Past its end, there is no more; and nothing outside the folder is reached.
        assert_eq!(sound(&folder, &id, 1.5, 9.0).unwrap().len(), RATE as usize);
        assert!(sound(&folder, "../kept", 0.0, 1.0).is_err());
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn only_the_last_are_kept_and_those_with_a_review() {
        let folder = a_folder("pruned");
        let review = serde_json::json!({ "v": 1 });
        for id in 1..=21 {
            std::fs::create_dir_all(folder.join(id.to_string())).unwrap();
            if id != 20 {
                save(&folder, &id.to_string(), &review).unwrap();
            }
        }
        // One begun takes no other's place yet: it may come to nothing.
        let new = Take::open(&folder, None).unwrap();
        let ids = all(&folder);
        assert_eq!(ids.len(), MOST + 1);
        assert_eq!(ids[0], new.id);
        assert!(ids.contains(&"1".to_string()) && !ids.contains(&"20".to_string()));
        save(&folder, &new.id, &review).unwrap();
        let ids = all(&folder);
        assert_eq!(ids.len(), MOST);
        assert!(ids.contains(&new.id) && !ids.contains(&"1".to_string()));
        std::fs::remove_dir_all(folder).unwrap();
    }
}
