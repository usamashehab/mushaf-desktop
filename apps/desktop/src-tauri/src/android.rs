//! What Android asks of an app that the desktops don't: leave to use the mic, other apps'
//! sound silenced for the recital, a screen kept lit while the reciter recites without
//! touching it, and the clock and buttons in the page's colours. Kotlin does the asking:
//! gen/android/app/src/main/java/app/mushaf/android/DevicePlugin.kt.

use serde::Serialize;
use tauri::plugin::{Builder, PluginHandle, TauriPlugin};
use tauri::{AppHandle, Manager, Runtime};

struct Device<R: Runtime>(PluginHandle<R>);

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("device")
        .setup(|app, api| {
            app.manage(Device(api.register_android_plugin("app.mushaf.android", "DevicePlugin")?));
            Ok(())
        })
        .build()
}

fn ask<R: Runtime>(app: &AppHandle<R>, command: &str, arguments: impl Serialize) -> Result<(), String> {
    let device = app.try_state::<Device<R>>().ok_or("the app is not ready yet")?;
    device.0.run_mobile_plugin::<serde_json::Value>(command, arguments).map(|_| ()).map_err(|error| error.to_string())
}

/// Asks, with nothing to do if it fails but to say so.
fn tell<R: Runtime>(app: &AppHandle<R>, command: &str, arguments: impl Serialize) {
    if let Err(error) = ask(app, command, arguments) {
        eprintln!("device: {command}: {error}");
    }
}

/// Whether the processor has the instructions the speech model is compiled for
/// (.cargo/config.toml): on one without, the model would crash the app.
pub fn can_hear() -> Result<(), String> {
    #[cfg(target_arch = "aarch64")]
    if std::arch::is_aarch64_feature_detected!("dotprod") && std::arch::is_aarch64_feature_detected!("fp16") {
        return Ok(());
    }
    Err("this phone's processor is too old to hear a recital".into())
}

/// Readies the phone for a recital: leave to use the mic, waiting for the answer the first
/// time, and other apps' sound silenced.
pub fn open_audio<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    ask(app, "openAudio", ())
}

/// Asks for the mic, the first time with the system's own dialog.
pub fn ask_for_mic<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    ask(app, "askForMicrophone", ())
}

/// Gives the sound back, so music the recital had silenced goes on.
pub fn close_audio<R: Runtime>(app: &AppHandle<R>) {
    tell(app, "closeAudio", ());
}

/// Keeps the screen from turning off, or lets it again.
pub fn keep_awake<R: Runtime>(app: &AppHandle<R>, on: bool) {
    tell(app, "keepAwake", serde_json::json!({ "on": on }));
}

/// The clock and buttons drawn over the page: light over a dark theme and dark over a
/// light one, whatever the system's own; with the theme that follows the system, its.
pub fn follow_theme<R: Runtime>(app: &AppHandle<R>, settings: &serde_json::Value) {
    let theme = settings.get("theme").and_then(|theme| theme.as_str()).unwrap_or("day");
    tell(app, "followTheme", serde_json::json!({ "theme": theme }));
}
